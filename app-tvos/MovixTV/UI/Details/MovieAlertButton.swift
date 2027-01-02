import SwiftUI

/// Délais proposés, pour un film comme pour une série.
private func delays(_ set: (Int) -> () -> Void) -> [DialogAction] {
    [DialogAction(label: "Le jour même", action: set(0)), DialogAction(label: "1 jour avant", action: set(1)), DialogAction(label: "7 jours avant", action: set(7))]
}

/// « M'alerter » pour toute une série : chaque nouvel épisode. Rien pour une série finie, sauf pour retirer une alerte posée.
struct ShowAlertButton: View {
    let details: Details
    @Environment(AppModel.self) private var model
    @State private var asking = false

    var body: some View {
        let raw = model.store[ReleaseAlerts.showsKey], id = details.item.id
        let alerted = ReleaseAlerts.hasShow(raw, id)
        if details.item.type == .tv, alerted || (details.status != nil && !details.ended) {
            Button {
                if alerted { model.store.set(ReleaseAlerts.showsKey, ReleaseAlerts.removeShow(raw, id)) } else { asking = true }
            } label: {
                Label(alerted ? "Alerte activée" : "M'alerter", systemImage: alerted ? "bell.fill" : "bell")
            }
            .buttonStyle(PillButtonStyle())
            .dialog("Quand te prévenir ?", message: "Tous les nouveaux épisodes", isPresented: $asking, stacked: true, actions: delays { days in
                { model.store.set(ReleaseAlerts.showsKey, ReleaseAlerts.addShow(model.store[ReleaseAlerts.showsKey], show: details.item, next: details.next, daysBefore: days)) }
            })
        }
    }
}

/// « M'alerter » pour un film pas encore sorti : la sortie attendue, puis le délai. Rien pour un film sorti.
struct MovieAlertButton: View {
    let item: MediaItem
    let releases: [MovieRelease: String]
    @Environment(AppModel.self) private var model
    @State private var choosing = false
    @State private var release: MovieRelease?

    var body: some View {
        let raw = model.store[ReleaseAlerts.moviesKey]
        let alerted = ReleaseAlerts.has(raw, item.id), awaited = ReleaseAlerts.awaited(releases)
        if item.type == .movie, alerted || !awaited.isEmpty {
            Button {
                if alerted {
                    model.store.set(ReleaseAlerts.moviesKey, ReleaseAlerts.remove(raw, item.id))
                } else if awaited.count == 1 {
                    release = awaited[0]
                } else {
                    choosing = true
                }
            } label: {
                Label(alerted ? "Alerte activée" : "M'alerter", systemImage: alerted ? "bell.fill" : "bell")
            }
            .buttonStyle(PillButtonStyle())
            .dialog("Quelle sortie attends-tu ?", message: "\(item.title)", isPresented: $choosing, stacked: true,
                    actions: awaited.map { choice in DialogAction(label: named(choice)) { release = choice } })
            .dialog("Quand te prévenir ?", message: named(release ?? .home), isPresented: Binding { release != nil } set: { if !$0 { release = nil } },
                    stacked: true, actions: delays(set))
        }
    }

    /// La sortie est retenue avec le bouton : elle est oubliée quand la boîte se ferme, avant l'action.
    private func set(_ days: Int) -> () -> Void {
        guard let release else { return {} }
        return {
            model.store.set(ReleaseAlerts.moviesKey, ReleaseAlerts.add(model.store[ReleaseAlerts.moviesKey], movie: item, release: release,
                                                                      airDate: releases[release], daysBefore: days))
        }
    }

    private func named(_ release: MovieRelease) -> LocalizedStringKey {
        let day = ReleaseCalendar.shortDate(releases[release], after: "", locale: L10n.locale) ?? String(localized: "Date à venir", bundle: L10n.bundle)
        return release == .home ? "Sortie à la maison · \(day)" : "Sortie au cinéma · \(day)"
    }
}
