import Foundation
import Observation
import UIKit

/// Compte Movix relié à la télé : jeton et profil qui regarde (Trousseau),
/// derniers profils connus (UserDefaults), domaine du site pour les avatars.
/// Même rôle qu'`AccountManager.kt` d'Android TV : création, modification et
/// suppression des profils comprises (« Gérer les profils »).
@Observable
final class AccountManager {
    let api: AccountApi
    /// Code parental, du compte relié ou de la télé.
    let parental: ParentalLock

    private(set) var account: Account?
    /// Derniers profils connus : « Qui regarde ? » s'affiche sans attendre le réseau.
    private(set) var profiles: [LinkedProfile]
    /// Domaine actuel du site (`movix.dog`), qui sert les avatars `/avatars/…`.
    private(set) var siteHost: String?

    /// Compte oublié : « Se déconnecter », ou session supprimée sur le site.
    @ObservationIgnored var onSignedOut: (() -> Void)?

    @ObservationIgnored private let vault: AccountVault
    @ObservationIgnored private let defaults: UserDefaults
    @ObservationIgnored private var profilesReadAt: Date?
    /// Mode enfant réglé sur la télé, sans compte relié (0 : désactivé).
    private(set) var localLimit: Int

    static let profilesKey = "movix_tv_profiles"
    static let clientIdKey = "movix_tv_client_id"
    static let linkPromptedKey = "movix_tv_link_prompted"
    /// Dans UserDefaults, pas avec la bibliothèque : tvOS peut vider le cache,
    /// et le mode enfant ne doit pas disparaître avec lui.
    static let kidLimitKey = "movix_tv_kid_limit"

    /// Issue d'un réglage de profil envoyé au serveur. `refused` : le serveur a
    /// dit non (nom refusé, cinq profils déjà, profil supprimé entre-temps),
    /// réessayer tel quel ne changera rien. `code` : le compte a un code parental,
    /// pas donné ou faux ; le demander, puis recommencer avec. `signedOut` : session supprimée depuis le site.
    enum ProfileChange: Equatable { case ok, refused, code, network, signedOut }

    /// Issue d'une création ou d'une modification, et le profil gardé par le serveur.
    struct ProfileResult: Equatable {
        let change: ProfileChange
        var profile: LinkedProfile?
    }

    init(api: AccountApi, vault: AccountVault = KeychainVault(), defaults: UserDefaults = .standard) {
        self.api = api
        self.vault = vault
        self.defaults = defaults
        parental = ParentalLock(defaults: defaults)
        localLimit = AgeRules.storedLimit(defaults.string(forKey: Self.kidLimitKey))
        let cached = defaults.data(forKey: Self.profilesKey).flatMap { try? JSONDecoder().decode([LinkedProfile].self, from: $0) } ?? []
        var saved = vault.load()
        // Compte sans restriction connue : celle des profils gardés, s'ils la donnent.
        if var known = saved, known.ageRestriction == nil, let profile = cached.first(where: { $0.id == known.profileId }) {
            known.ageRestriction = Self.limit(of: profile)
            vault.save(known)
            saved = known
        }
        account = saved
        profiles = saved == nil ? [] : cached
        parental.ask = { [weak self] method, current, code in await self?.askParental(method, current: current, code: code) }
    }

    /// Restriction d'âge du profil qui regarde : 0 = aucune ; `nil` = compte
    /// relié dont la restriction n'est pas encore connue (rien ne doit s'afficher).
    var ageLimit: Int? {
        guard let account else { return localLimit }
        return account.ageRestriction.map { max($0, 0) }
    }

    @ObservationIgnored private var resolving: Task<Void, Never>?

    /// Restriction à appliquer ; inconnue (compte relié par une version qui ne
    /// la gardait pas), elle est demandée au serveur, une fois à la fois.
    /// `nil` : toujours illisible (hors ligne).
    func resolveAgeLimit() async -> Int? {
        if let limit = ageLimit { return limit }
        if resolving == nil {
            resolving = Task { _ = try? await self.loadProfiles() }
        }
        await resolving?.value
        resolving = nil
        return ageLimit
    }

    /// Identifiant stable de la télé : une seule session par télé sur le site.
    func clientId() -> String {
        if let id = defaults.string(forKey: Self.clientIdKey) { return id }
        let id = UUID().uuidString.lowercased()
        defaults.set(id, forKey: Self.clientIdKey)
        return id
    }

    /// Nom montré sur le site (« Connecter Apple TV salon ? »), 40 caractères au plus.
    var deviceName: String {
        let name = UIDevice.current.name.trimmingCharacters(in: .whitespacesAndNewlines)
        return String((name.isEmpty ? "Apple TV" : name).prefix(40))
    }

    /// L'écran de liaison n'est proposé seul qu'une fois, au premier lancement.
    func takeLinkPrompt() -> Bool {
        guard account == nil, !defaults.bool(forKey: Self.linkPromptedKey) else { return false }
        defaults.set(true, forKey: Self.linkPromptedKey)
        return true
    }

    func refreshSiteHost() async {
        let host = await api.hosts.current()
        siteHost = ApiHostResolver.siteHost(ofApiHost: host)
    }

    /// Liaison confirmée sur le site : le compte est gardé. `nil` si la réponse est incomplète.
    func onLinked(_ poll: LinkPoll) -> Account? {
        guard let token = poll.token, let userType = poll.userType, let userId = poll.userId,
              let profileId = poll.profileId ?? poll.profile?.id else { return nil }
        let linked = Account(
            token: token,
            userType: userType,
            userId: userId,
            profileId: profileId,
            profileName: poll.profile?.name ?? "",
            avatar: poll.profile?.avatar,
            sessionId: Account.sessionId(ofToken: token),
            // Absente (serveur plus ancien) : inconnue, lue avec la liste des profils.
            ageRestriction: poll.profile.flatMap { $0.ageRestriction.map { max($0, 0) } }
        )
        setProfiles([])
        profilesReadAt = nil
        save(linked)
        return linked
    }

    /// Relit les profils du compte. Session supprimée depuis le site :
    /// déconnexion et liste vide. Autre erreur : levée.
    @discardableResult
    func loadProfiles() async throws -> [LinkedProfile] {
        guard let current = account else { return [] }
        let answer: AccountProfiles
        let seen = parental.version
        do {
            answer = try await api.profiles(token: current.token)
        } catch AccountError.sessionRevoked {
            signOutLocally()
            return []
        }
        // Déconnecté ou relié à un autre compte pendant l'appel : liste périmée.
        guard account?.token == current.token else { return profiles }
        let list = answer.profiles
        parental.noteAccountCode(answer.parentalCode, seen: seen)
        setProfiles(list)
        profilesReadAt = .now
        // Profil courant modifié sur le site (nom, avatar, restriction) : le compte suit.
        if var now = account, let profile = list.first(where: { $0.id == now.profileId }) {
            now.profileName = profile.name
            now.avatar = profile.avatar
            now.ageRestriction = Self.limit(of: profile)
            if now != account { save(now) }
        }
        return list
    }

    /// Relit les profils au plus toutes les `interval` : une restriction changée
    /// par un parent sur le site s'applique sur la télé.
    func refreshProfiles(every interval: Duration) async {
        guard account != nil else { return }
        if let at = profilesReadAt, Date.now.timeIntervalSince(at) < interval.seconds { return }
        _ = try? await loadProfiles()
    }

    /// La télé passe sur `profile` (même jeton : le serveur vérifie le profil à
    /// chaque appel). La bibliothèque est échangée par `SyncManager.switchProfile`.
    func use(_ profile: LinkedProfile) {
        guard var now = account else { return }
        now.profileId = profile.id
        now.profileName = profile.name
        now.avatar = profile.avatar
        now.ageRestriction = Self.limit(of: profile)
        save(now)
    }

    /// Mode enfant : `limit` (0 = désactivé) devient la limite de ce qui est
    /// proposé. Compte relié : la restriction du profil qui regarde, gardée par
    /// le serveur (la même que sur le site) ; rien ne change tant qu'il n'a pas
    /// répondu. Sans compte : le réglage reste sur la télé.
    func setAgeLimit(_ limit: Int, parentalCode: String? = nil) async -> ProfileChange {
        let value = AgeRules.profileLimit(limit)
        guard let current = account else {
            saveLocalLimit(value)
            return .ok
        }
        do {
            let saved = try await api.updateProfileAge(token: current.token, profileId: current.profileId, age: value, parentalCode: parentalCode)
            guard var now = account, now.profileId == current.profileId else { return .ok }
            now.ageRestriction = Self.limit(of: saved)
            save(now)
            setProfiles(profiles.map { $0.id == saved.id ? saved : $0 })
            return .ok
        } catch {
            return change(after: error)
        }
    }

    private func saveLocalLimit(_ value: Int) {
        if value > 0 { defaults.set(String(value), forKey: Self.kidLimitKey) } else { defaults.removeObject(forKey: Self.kidLimitKey) }
        localLimit = value
    }

    // MARK: Gérer les profils

    /// Profil qui regarde absent de la dernière liste du serveur : supprimé
    /// depuis le site. La télé doit passer sur un autre profil.
    var currentProfileGone: Bool {
        guard let account, !profiles.isEmpty else { return false }
        return !profiles.contains { $0.id == account.profileId }
    }

    /// Crée un profil (nom, limite d'âge, avatar du site ; sans avatar, un de
    /// ceux que les autres profils n'ont pas). La télé reste sur son profil.
    func createProfile(name: String, limit: Int, avatar: String?, parentalCode: String? = nil) async -> ProfileResult {
        guard let current = account else { return ProfileResult(change: .signedOut) }
        guard let safeName = ProfileRules.profileName(name) else { return ProfileResult(change: .refused) }
        let safeAvatar = avatar.flatMap { ProfileRules.isSiteAvatar($0) ? $0 : nil }
            ?? ProfileRules.newProfileAvatar(taken: profiles.map(\.avatar))
        do {
            let created = try await api.createProfile(token: current.token, name: safeName, avatar: safeAvatar,
                                                      age: AgeRules.profileLimit(limit), parentalCode: parentalCode)
            if account?.token == current.token { keep(created) }
            return ProfileResult(change: .ok, profile: created)
        } catch {
            return ProfileResult(change: change(after: error))
        }
    }

    /// Enregistre `original` avec ce nom, cet avatar et cette limite : seuls
    /// les champs changés partent ; rien de changé, rien n'est envoyé. Le
    /// profil qui regarde : le compte de la télé suit (nom, avatar, limite d'âge).
    func updateProfile(_ original: LinkedProfile, name: String, avatar: String, limit: Int, parentalCode: String? = nil) async -> ProfileResult {
        guard let current = account else { return ProfileResult(change: .signedOut) }
        guard ProfileRules.profileName(name) != nil else { return ProfileResult(change: .refused) }
        let edit = ProfileRules.changes(original, name: name, avatar: avatar, limit: limit)
        if edit.isEmpty { return ProfileResult(change: .ok, profile: original) }
        do {
            let saved = try await api.updateProfile(token: current.token, profileId: original.id, edit: edit, parentalCode: parentalCode)
            guard account?.token == current.token else { return ProfileResult(change: .ok, profile: saved) }
            keep(saved)
            // Relu après l'appel : la télé a pu changer de profil entre-temps.
            if var now = account, now.profileId == saved.id {
                now.profileName = saved.name
                now.avatar = saved.avatar
                now.ageRestriction = Self.limit(of: saved)
                if now != account { save(now) }
            }
            return ProfileResult(change: .ok, profile: saved)
        } catch {
            return ProfileResult(change: change(after: error))
        }
    }

    /// Supprime `profile`, avec son historique et ses données sur le serveur :
    /// c'est définitif. Jamais le profil qui regarde ni le dernier du compte
    /// (`refused`). Déjà supprimé ailleurs : le but est atteint (`ok`).
    func deleteProfile(_ profile: LinkedProfile, parentalCode: String? = nil) async -> ProfileChange {
        guard let current = account else { return .signedOut }
        if ProfileRules.deleteBlock(profileId: profile.id, currentId: current.profileId, count: profiles.count) != nil {
            return .refused
        }
        do {
            try await api.deleteProfile(token: current.token, profileId: profile.id, parentalCode: parentalCode)
        } catch AccountError.http(404) {
            // Déjà supprimé : on l'oublie aussi.
        } catch {
            return change(after: error)
        }
        if account?.token == current.token { setProfiles(profiles.filter { $0.id != profile.id }) }
        return .ok
    }

    /// Profil créé ou modifié : remplacé (ou ajouté) dans les profils gardés.
    private func keep(_ profile: LinkedProfile) {
        if profiles.contains(where: { $0.id == profile.id }) {
            setProfiles(profiles.map { $0.id == profile.id ? profile : $0 })
        } else {
            setProfiles(profiles + [profile])
        }
    }

    /// Session supprimée depuis le site, vue par une page : compte délié tout de suite, elle demande de le relier.
    func leaveIfRevoked(_ error: Error, token: String) {
        if case AccountError.sessionRevoked = error, account?.token == token { signOutLocally() }
    }

    /// Erreur d'un réglage de profil : session supprimée (déconnexion), refus
    /// du serveur (4xx sauf 429) ou serveur injoignable.
    private func change(after error: Error) -> ProfileChange {
        switch error {
        case AccountError.sessionRevoked:
            signOutLocally()
            return .signedOut
        case AccountError.parental(let reason) where ParentalRules.outcome(refusal: reason) == .wrong:
            parental.noteAccountCode(true)
            return .code
        case AccountError.http(let code) where (400..<500).contains(code) && code != 429:
            return .refused
        default:
            return .network
        }
    }

    /// Code parental du compte, demandé au serveur ; `nil` sans compte relié.
    private func askParental(_ method: String, current: String?, code: String?) async -> ParentalLock.Outcome? {
        guard let token = account?.token else { return nil }
        do {
            try await api.parental(method, token: token, current: current, code: code)
            return .ok
        } catch AccountError.sessionRevoked {
            signOutLocally()
            return .offline
        } catch AccountError.parental(let reason) {
            return ParentalRules.outcome(refusal: reason)
        } catch {
            return .offline
        }
    }

    /// « Se déconnecter » : supprime aussi la session sur le serveur.
    func logout() async {
        guard let current = account else { return }
        if let sessionId = current.sessionId {
            await SyncManager.atMost(.seconds(5)) { await self.api.deleteSession(token: current.token, sessionId: sessionId) }
        }
        guard account?.token == current.token else { return }
        signOutLocally()
    }

    /// Session morte (supprimée sur le site) : on oublie le compte. Avec un code
    /// parental, la limite du profil reste sur la télé : perdre le compte ne la lève pas.
    func signOutLocally() {
        let wasLinked = account != nil
        if parental.hasCode, let account {
            saveLocalLimit(ParentalRules.limitAfterSignOut(profile: account.ageRestriction, local: localLimit))
        }
        save(nil)
        parental.noteUnlinked()
        setProfiles([])
        profilesReadAt = nil
        if wasLinked { onSignedOut?() }
    }

    private func save(_ value: Account?) {
        vault.save(value)
        account = value
    }

    private func setProfiles(_ list: [LinkedProfile]) {
        profiles = list
        if list.isEmpty {
            defaults.removeObject(forKey: Self.profilesKey)
        } else if let data = try? JSONEncoder().encode(list) {
            defaults.set(data, forKey: Self.profilesKey)
        }
    }

    /// Profil de la liste du serveur : restriction absente = aucune (comme le site).
    private static func limit(of profile: LinkedProfile) -> Int {
        max(profile.ageRestriction ?? 0, 0)
    }
}

private extension Duration {
    nonisolated var seconds: Double {
        let (s, atto) = components
        return Double(s) + Double(atto) / 1e18
    }
}
