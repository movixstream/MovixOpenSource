package com.movix.tv.data.account

import android.content.Context
import android.os.Build
import android.provider.Settings
import android.util.Base64
import com.movix.tv.data.age.AgeLimits
import com.movix.tv.data.age.AgeRules
import com.movix.tv.data.local.LocalStore
import com.movix.tv.data.local.TvKeys
import com.movix.tv.data.local.UiPrefs
import com.movix.tv.data.movix.VipManager
import com.movix.tv.data.movix.VipSubmitResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import java.util.UUID

/** Compte relié à la télé : jeton de session Movix (session « tv ») et profil choisi sur le site. */
@Serializable
data class Account(
    val token: String,
    val userType: String,
    val userId: String,
    val profileId: String,
    val profileName: String,
    val avatar: String? = null,
    val sessionId: String? = null,
    /**
     * Restriction d'âge du profil (0 = aucune, 7, 12, 16, 18). `null` : pas
     * encore connue (compte enregistré par une version qui ne la gardait pas) :
     * le catalogue attend de la connaître.
     */
    val ageRestriction: Int? = null,
)

/** Issue d'un réglage de profil demandé depuis la télé. */
enum class ProfileChange {
    OK,
    /** Le serveur a dit non (nom refusé, cinq profils déjà, profil supprimé entre-temps) : réessayer tel quel ne changera rien. */
    REFUSED,
    /** Serveur injoignable ou en panne : rien n'a changé, on peut réessayer. */
    NETWORK,
    /** Le compte a un code parental, pas donné ou faux : le demander, puis recommencer avec. */
    CODE,
    /** La session a été supprimée depuis le site : la télé n'est plus reliée. */
    SIGNED_OUT,
}

/** Profil créé ou modifié depuis la télé ([profile] : tel que le serveur l'a gardé, seulement si [status] vaut [ProfileChange.OK]). */
data class ProfileResult(val status: ProfileChange, val profile: LinkedProfile? = null)

class AccountManager(
    private val context: Context,
    private val store: LocalStore,
    private val api: AccountApi,
    private val vip: VipManager,
    private val json: Json,
) : AgeLimits {
    val parental = ParentalLock(store, ::askParental)

    private val _state = MutableStateFlow<Account?>(null)
    val state: StateFlow<Account?> = _state.asStateFlow()
    val current: Account? get() = _state.value
    private val _profileGone = MutableStateFlow(false)
    /** Profil qui regarde absent de la dernière liste du serveur : supprimé depuis le site. */
    val profileGone: StateFlow<Boolean> = _profileGone.asStateFlow()
    /** Compte oublié : « Se déconnecter », ou session supprimée sur le site. */
    var onSignedOut: suspend () -> Unit = {}

    // Inconnue tant que le compte enregistré n'a pas été relu (rien n'est montré avant).
    private val _limit = MutableStateFlow<Int?>(null)
    /** Restriction d'âge du profil qui regarde ([AgeLimits.limit]) ; 0 sans compte relié. */
    override val limit: StateFlow<Int?> = _limit.asStateFlow()
    @Volatile private var restored = false

    // Une seule lecture des profils à la fois pour connaître ou rafraîchir la restriction.
    private val limitLock = Mutex()
    @Volatile private var profilesReadAt = 0L

    // Mode enfant gardé sur la télé : il vaut tant qu'aucun compte n'est relié
    // (avec un compte, c'est la restriction du profil qui regarde).
    @Volatile private var localLimit = 0

    /** Publie le compte ; la restriction d'abord, pour que ceux qui suivent le compte la lisent à jour. */
    private fun publish(account: Account?) {
        if (account?.profileId != current?.profileId) _profileGone.value = false
        _limit.value = if (account == null) localLimit else account.ageRestriction?.let(AgeRules::profileLimit)
        _state.value = account
    }

    private suspend fun save(account: Account) {
        store.writeAll(mapOf(TvKeys.ACCOUNT to json.encodeToString(Account.serializer(), account)))
        publish(account)
    }

    suspend fun restore() {
        parental.restore()
        localLimit = AgeRules.storedLimit(store.read(TvKeys.KID_LIMIT))
        val saved = store.read(TvKeys.ACCOUNT)?.let { runCatching { json.decodeFromString(Account.serializer(), it) }.getOrNull() }
        // Compte enregistré sans la restriction : celle des profils gardés sur la télé, s'ils la donnent.
        val account = if (saved != null && saved.ageRestriction == null) {
            val cached = store.read(PROFILES_CACHE)?.let { runCatching { json.decodeFromString(profileList, it) }.getOrNull() }.orEmpty()
            val known = AgeRules.limitOf(saved.profileId, cached)
            if (known == null) saved
            else saved.copy(ageRestriction = known).also { store.writeAll(mapOf(TvKeys.ACCOUNT to json.encodeToString(Account.serializer(), it))) }
        } else saved
        publish(account)
        restored = true
    }

    /** Identifiant stable de la télé (réutilisé à chaque liaison : une seule session par télé sur le site). */
    suspend fun clientId(): String =
        store.read(TvKeys.CLIENT_ID) ?: UUID.randomUUID().toString().also { store.writeAll(mapOf(TvKeys.CLIENT_ID to it)) }

    /** Nom affiché sur le site (« Connecter Fire TV ? »). */
    fun deviceName(): String {
        val named = runCatching { Settings.Global.getString(context.contentResolver, "device_name") }.getOrNull()
        val model = Build.MODEL.orEmpty()
        val name = when {
            !named.isNullOrBlank() -> named
            model.startsWith("AFT") -> "Fire TV"
            model.isNotBlank() -> model
            else -> "Télé Android"
        }
        return name.take(40)
    }

    /** Liaison réussie : enregistre le compte et importe la clé VIP du profil (revérifiée). */
    suspend fun onLinked(poll: LinkPoll): Account? {
        val token = poll.token ?: return null
        val account = Account(
            token = token,
            userType = poll.userType ?: return null,
            userId = poll.userId ?: return null,
            profileId = poll.profileId ?: poll.profile?.id ?: return null,
            profileName = poll.profile?.name.orEmpty(),
            avatar = poll.profile?.avatar,
            sessionId = sessionIdOf(token),
            // Absente (serveur plus ancien) : inconnue, demandée avec la liste des profils.
            ageRestriction = poll.profile?.ageRestriction?.let(AgeRules::profileLimit),
        )
        store.writeAll(mapOf(TvKeys.ACCOUNT to json.encodeToString(Account.serializer(), account), PROFILES_CACHE to null))
        profilesReadAt = 0L
        publish(account)
        poll.vip?.accessKey?.takeIf { poll.vip.active && it.isNotBlank() }?.let { runCatching { vip.submit(it) } }
        return account
    }

    /**
     * Profils du compte, lus sur le serveur puis gardés sur la télé : « Qui
     * regarde ? » s'affiche au lancement sans attendre le réseau. Session
     * supprimée depuis le site : déconnexion et liste vide. Autre erreur : levée.
     * Le nom, l'avatar et la restriction d'âge du profil courant suivent la liste (changés sur le site).
     */
    suspend fun profiles(): List<LinkedProfile> {
        val account = current ?: return emptyList()
        val seen = parental.version
        val answer = try {
            api.profiles(account.token)
        } catch (e: SessionRevokedException) {
            logout(remote = false)
            return emptyList()
        }
        val list = answer.profiles
        if (current?.token == account.token) parental.noteAccountCode(answer.parentalCode, seen)
        store.writeAll(mapOf(PROFILES_CACHE to json.encodeToString(profileList, list)))
        profilesReadAt = System.currentTimeMillis()
        // Compte relu : le profil a pu changer entre-temps (« Qui regarde ? »).
        current?.let { now ->
            val mine = list.firstOrNull { it.id == now.profileId }
            _profileGone.value = mine == null && list.isNotEmpty()
            val next = mine?.let { now.copy(profileName = it.name, avatar = it.avatar, ageRestriction = AgeRules.profileLimit(it.ageRestriction)) }
            if (next != null && next != now) save(next)
        }
        return list
    }

    /** Restriction inconnue : la liste des profils est demandée (une fois à la fois). */
    override suspend fun resolve(): Int? {
        if (!restored) restore()
        if (current == null) return localLimit
        _limit.value?.let { return it }
        return limitLock.withLock {
            _limit.value ?: run {
                runCatching { profiles() }.onFailure { android.util.Log.w("MovixAccount", "restriction d'âge illisible : $it") }
                _limit.value
            }
        }
    }

    /**
     * Relit les profils au plus toutes les [minIntervalMs] : une restriction
     * changée par un parent sur le site s'applique sur la télé.
     */
    suspend fun refreshProfiles(minIntervalMs: Long) {
        if (current == null || System.currentTimeMillis() - profilesReadAt < minIntervalMs) return
        limitLock.withLock {
            if (System.currentTimeMillis() - profilesReadAt < minIntervalMs) return
            runCatching { profiles() }
        }
    }

    /** Derniers profils connus (vide sans compte ou avant le premier appel). */
    suspend fun cachedProfiles(): List<LinkedProfile> {
        if (current == null) return emptyList()
        return store.read(PROFILES_CACHE)?.let { runCatching { json.decodeFromString(profileList, it) }.getOrNull() }.orEmpty()
    }

    /** Range [profile] (modifié ou créé depuis la télé) dans les profils gardés : « Qui regarde ? » le montre sans attendre le réseau. */
    private suspend fun cacheProfile(profile: LinkedProfile) {
        val list = cachedProfiles()
        val next = if (list.any { it.id == profile.id }) list.map { if (it.id == profile.id) profile else it } else list + profile
        store.writeAll(mapOf(PROFILES_CACHE to json.encodeToString(profileList, next)))
    }

    /** Retire le profil [profileId] (supprimé) des profils gardés sur la télé. */
    private suspend fun uncacheProfile(profileId: String) {
        val list = cachedProfiles()
        if (list.none { it.id == profileId }) return
        store.writeAll(mapOf(PROFILES_CACHE to json.encodeToString(profileList, list.filter { it.id != profileId })))
    }

    /**
     * Mode enfant : [limit] (0 = désactivé, sinon 7, 12, 16 ou 18) devient la
     * limite d'âge de ce qui est proposé.
     *
     * Compte relié : c'est la restriction du profil qui regarde, enregistrée sur
     * le serveur (la même que sur le site) ; rien ne change sur la télé tant que
     * le serveur n'a pas répondu, et c'est la valeur qu'il a gardée qui
     * s'applique. Sans compte : le réglage reste sur la télé.
     */
    suspend fun setAgeLimit(limit: Int, parentalCode: String? = null): ProfileChange {
        val value = AgeRules.profileLimit(limit)
        val account = current
        if (account == null) {
            saveLocalLimit(value)
            // Un compte relié entre-temps garde la restriction de son profil.
            if (current == null) _limit.value = value
            return ProfileChange.OK
        }
        val saved = try {
            api.updateProfileAge(account.token, account.profileId, value, parentalCode)
        } catch (e: SessionRevokedException) {
            logout(remote = false)
            return ProfileChange.SIGNED_OUT
        } catch (e: ProfileRefusedException) {
            return refusal(e)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("MovixAccount", "mode enfant non enregistré : $e")
            return ProfileChange.NETWORK
        }
        cacheProfile(saved)
        // Profil changé pendant l'appel (« Qui regarde ? ») : sa restriction n'est pas celle-ci.
        current?.takeIf { it.profileId == saved.id }?.let { save(it.copy(ageRestriction = AgeRules.profileLimit(saved.ageRestriction))) }
        return ProfileChange.OK
    }

    /**
     * Nouveau profil du compte, créé depuis « Qui regarde ? » : [name], sa
     * limite d'âge [limit] et son [avatar] (chemin du site ; absent ou hors du
     * site : un des avatars proposés d'office). La télé reste sur le profil
     * actuel : c'est l'écran qui propose de basculer.
     */
    suspend fun createProfile(name: String, limit: Int, avatar: String? = null, parentalCode: String? = null): ProfileResult {
        val account = current ?: return ProfileResult(ProfileChange.SIGNED_OUT)
        val safeName = ProfileRules.profileName(name) ?: return ProfileResult(ProfileChange.REFUSED)
        val safeAvatar = avatar?.takeIf(ProfileRules::isSiteAvatar) ?: ProfileRules.newProfileAvatar(cachedProfiles().map { it.avatar })
        val created = try {
            api.createProfile(account.token, safeName, safeAvatar, AgeRules.profileLimit(limit), parentalCode)
        } catch (e: SessionRevokedException) {
            logout(remote = false)
            return ProfileResult(ProfileChange.SIGNED_OUT)
        } catch (e: ProfileRefusedException) {
            return ProfileResult(refusal(e))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("MovixAccount", "profil non créé : $e")
            return ProfileResult(ProfileChange.NETWORK)
        }
        cacheProfile(created)
        return ProfileResult(ProfileChange.OK, created)
    }

    /**
     * « Gérer les profils » : enregistre [original] avec ce [name], cet
     * [avatar] et cette limite d'âge [limit]. Seuls les champs changés partent
     * ([ProfileRules.changes]) ; rien de changé : rien n'est envoyé. Si c'est
     * le profil en cours, le compte de la télé suit (nom, avatar, et la limite
     * d'âge appliquée au catalogue, tout de suite).
     */
    suspend fun updateProfile(original: LinkedProfile, name: String, avatar: String, limit: Int, parentalCode: String? = null): ProfileResult {
        val account = current ?: return ProfileResult(ProfileChange.SIGNED_OUT)
        if (ProfileRules.profileName(name) == null) return ProfileResult(ProfileChange.REFUSED)
        val edit = ProfileRules.changes(original, name, avatar, limit)
        if (edit.isEmpty) return ProfileResult(ProfileChange.OK, original)
        val saved = try {
            api.updateProfile(account.token, original.id, edit, parentalCode)
        } catch (e: SessionRevokedException) {
            logout(remote = false)
            return ProfileResult(ProfileChange.SIGNED_OUT)
        } catch (e: ProfileRefusedException) {
            return ProfileResult(refusal(e))
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("MovixAccount", "profil non modifié : $e")
            return ProfileResult(ProfileChange.NETWORK)
        }
        cacheProfile(saved)
        // Relu après l'appel : le profil a pu changer entre-temps (« Qui regarde ? »).
        current?.let { now -> ProfileRules.accountAfterSave(now, saved)?.let { save(it) } }
        return ProfileResult(ProfileChange.OK, saved)
    }

    /**
     * Supprime [profile] du compte, et sur le serveur son historique et ses
     * données : c'est définitif. Jamais le profil en cours ni le dernier
     * ([ProfileRules.canDelete]) : [ProfileChange.REFUSED]. Profil déjà
     * supprimé ailleurs : le but est atteint, [ProfileChange.OK].
     */
    suspend fun deleteProfile(profile: LinkedProfile, parentalCode: String? = null): ProfileChange {
        val account = current ?: return ProfileChange.SIGNED_OUT
        if (!ProfileRules.canDelete(profile.id, account.profileId, cachedProfiles().size)) return ProfileChange.REFUSED
        try {
            api.deleteProfile(account.token, profile.id, parentalCode)
        } catch (e: SessionRevokedException) {
            logout(remote = false)
            return ProfileChange.SIGNED_OUT
        } catch (e: ProfileRefusedException) {
            if (e.code != 404) return refusal(e)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("MovixAccount", "profil non supprimé : $e")
            return ProfileChange.NETWORK
        }
        uncacheProfile(profile.id)
        return ProfileChange.OK
    }

    /**
     * Bascule le compte sur [profile] (même jeton : le serveur vérifie à chaque
     * appel que le profil appartient au compte). La bibliothèque est échangée
     * par [SyncManager.switchProfile], qui appelle cette fonction.
     */
    internal suspend fun useProfile(profile: LinkedProfile) {
        val account = current ?: return
        // Profil de la liste du serveur : restriction absente = aucune (comme le site).
        val next = account.copy(
            profileId = profile.id,
            profileName = profile.name,
            avatar = profile.avatar,
            ageRestriction = AgeRules.profileLimit(profile.ageRestriction),
        )
        save(next)
    }

    /**
     * Clé VIP du profil (`access_code`) lue au changement de profil et à chaque
     * tirage ([VipProfileRule]) : la télé sans VIP la prend (revérifiée par le
     * serveur) ; un profil sans clé reçoit celle de la télé.
     */
    internal suspend fun syncProfileVip(account: Account, raw: String?) {
        // Déconnecté ou relié à un autre compte depuis la lecture du profil.
        fun same() = current?.token == account.token
        if (!same()) return
        val key = VipProfileRule.profileKey(raw)
        val removed = store.read(TvKeys.VIP_REMOVED)
        if (removed != null && removed != key) store.set(TvKeys.VIP_REMOVED, null)
        when (VipProfileRule.action(vip.state.value, key, removed)) {
            VipProfileRule.Action.REMOVE -> sendVip(account, VipProfileRule.removeOps)
            VipProfileRule.Action.IMPORT -> runCatching { vip.submit(key!!, wanted = ::same) }
            VipProfileRule.Action.SHARE -> shareVip()
            VipProfileRule.Action.NONE -> Unit
        }
    }

    /** Clé tapée dans les réglages : vérifiée, puis rangée dans le profil pour tout le compte. */
    suspend fun submitVip(raw: String): VipSubmitResult {
        val result = vip.submit(raw, typed = true)
        if (result == VipSubmitResult.OK) {
            store.set(TvKeys.VIP_REMOVED, null)
            shareVip()
        }
        return result
    }

    /**
     * « Supprimer la clé » : retirée aussi du profil, sinon la synchronisation la
     * remettrait. Notée jusqu'à ce que le profil ne l'ait plus : le serveur peut ne pas répondre.
     */
    suspend fun removeVip() {
        val key = vip.state.value.key
        vip.clear()
        val account = current ?: return
        store.set(TvKeys.VIP_REMOVED, key)
        sendVip(account, VipProfileRule.removeOps)
    }

    /**
     * Range la clé VIP de la télé dans le profil qui regarde ; le serveur la
     * recopie dans les autres profils du compte. Échec réseau : réessayé au
     * prochain tirage si le profil n'a toujours pas de clé.
     */
    private suspend fun shareVip() {
        val account = current ?: return
        sendVip(account, VipProfileRule.shareOps(vip.state.value))
    }

    private suspend fun sendVip(account: Account, ops: List<SyncOp>) {
        try {
            api.sync(account.token, account.userType, account.userId, account.profileId, ops)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("MovixAccount", "clé VIP non envoyée au compte : ${e.message}")
        }
    }

    /**
     * Déconnexion. [remote] : supprime aussi la session côté serveur (bouton
     * « Se déconnecter ») ; sinon la session est déjà morte (supprimée sur le site).
     * La bibliothèque (reprise, listes, vus) est effacée de la télé, jamais du
     * compte ; les réglages restent.
     * Avec un code parental, la limite du profil reste aussi : perdre le compte ne la lève pas.
     */
    suspend fun logout(remote: Boolean) {
        val account = current ?: return
        // Le serveur peut ne pas répondre : la télé oublie le compte quand même.
        if (remote) withTimeoutOrNull(5_000) { account.sessionId?.let { api.deleteSession(account.token, it) } }
        if (parental.hasCode.value) saveLocalLimit(ParentalRules.limitAfterSignOut(account.ageRestriction, localLimit))
        val values = store.snapshot()
        store.writeAll(
            SyncManager.libraryKeys(values).plus(listOf(TvKeys.ACCOUNT, TvKeys.VIP_REMOVED, PROFILES_CACHE)).associateWith { null } +
                UiPrefs.keep(values, UiPrefs.playbackScope(account.userId, account.profileId)),
        )
        parental.noteUnlinked()
        publish(null)
        vip.clear()
        onSignedOut()
    }

    /** Refus du serveur ; un code parental créé ou changé ailleurs est retenu. */
    private suspend fun refusal(e: ProfileRefusedException): ProfileChange {
        if (!e.wantsCode) return ProfileChange.REFUSED
        parental.noteAccountCode(true)
        return ProfileChange.CODE
    }

    /** Code parental du compte, demandé au serveur ; `null` sans compte relié. */
    private suspend fun askParental(method: String, given: String?, code: String?): ParentalLock.Outcome? {
        val account = current ?: return null
        return try {
            api.parental(method, account.token, given, code)
        } catch (e: SessionRevokedException) {
            logout(remote = false)
            ParentalLock.Outcome.OFFLINE
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("MovixAccount", "code parental non vérifié : $e")
            ParentalLock.Outcome.OFFLINE
        }
    }

    private suspend fun saveLocalLimit(value: Int) {
        store.writeAll(mapOf(TvKeys.KID_LIMIT to value.takeIf { it > 0 }?.toString()))
        localLimit = value
    }

    private val profileList = ListSerializer(LinkedProfile.serializer())

    companion object {
        /** Profils du compte relié (JSON), pour « Qui regarde ? ». Jamais synchronisé. */
        const val PROFILES_CACHE = "movix_tv_profiles"

        /** `sessionId` de la charge utile du JWT (sans vérifier la signature : seul le serveur le fait). */
        fun sessionIdOf(token: String): String? = runCatching {
            val payload = token.split('.')[1]
            val bytes = Base64.decode(payload, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
            (Json.parseToJsonElement(String(bytes)).jsonObject["sessionId"] as? JsonPrimitive)?.contentOrNull
        }.getOrNull()
    }
}
