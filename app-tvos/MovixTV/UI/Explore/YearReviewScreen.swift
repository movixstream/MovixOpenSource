import Charts
import SwiftUI

/// Bilan de l'année ; le récit animé reste sur le site.
struct YearScreen: View {
    @Environment(AppModel.self) private var model
    @Environment(Router.self) private var router
    @State private var year = YearAnswer.defaultYear()
    @State private var answer: YearAnswer?
    @State private var failed = false
    @State private var attempt = 0

    private struct Query: Hashable { var year: Int, attempt: Int, profile: String? }

    private var locale: Locale { model.language.locale }
    private var years: [Int] { (YearAnswer.firstYear...max(YearAnswer.firstYear, Calendar.current.component(.year, from: Date()))).reversed() }

    var body: some View {
        ZStack {
            Theme.background.ignoresSafeArea()
            ScrollView(.vertical) {
                VStack(alignment: .leading, spacing: 48) {
                    HStack(spacing: 48) {
                        ScreenTitle(text: Text("Mon année"))
                        HStack(spacing: 16) {
                            ForEach(years, id: \.self) { value in
                                Button { year = value } label: { Text(verbatim: "\(value)") }.buttonStyle(PillButtonStyle(selected: value == year))
                            }
                        }
                        .focusSection()
                    }
                    if model.accounts.account == nil {
                        Text("Lie ton compte Movix pour voir ton année.").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
                    } else if failed {
                        MessageView(title: "Bilan injoignable", message: "Vérifie la connexion, puis réessaie.", action: "Réessayer") { attempt += 1 }
                    } else if let answer {
                        if let review = answer.wrapped { content(review) } else { notYet(answer.progress?.completionPercent ?? 0) }
                    } else {
                        ProgressView().frame(maxWidth: .infinity, minHeight: 400)
                    }
                }
                .padding(.leading, 120)
                .padding(.trailing, 80)
                .padding(.vertical, 72)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollClipDisabled()
        }
        .ignoresSafeArea()
        .toolbar(.hidden, for: .navigationBar)
        .task(id: Query(year: year, attempt: attempt, profile: model.accounts.account?.profileId)) {
            (answer, failed) = (nil, false)
            guard let account = model.accounts.account else { return }
            do {
                let found = try await model.accounts.api.yearReview(year, token: account.token, profileId: account.profileId)
                if !Task.isCancelled { answer = found }
            } catch { if !Task.isCancelled { failed = true } }
        }
    }

    private func notYet(_ percent: Int) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("Pas encore de bilan").font(Theme.display(44)).foregroundStyle(Theme.text)
            Text("Il faut avoir regardé un peu plus de titres sur le site cette année-là.").font(Theme.body(28)).foregroundStyle(Theme.textMuted)
            ProgressBar(ratio: Double(percent) / 100, height: 10).frame(width: 600).accessibilityLabel(Text("Avancement"))
        }
        .padding(.top, 60)
    }

    @ViewBuilder
    private func content(_ review: YearReview) -> some View {
        HStack(alignment: .top, spacing: 28) {
            VStack(alignment: .leading, spacing: 4) {
                Text(verbatim: duration(review.stats.totalMinutes)).font(Theme.display(110, extraBold: true)).foregroundStyle(Theme.accent)
                Text("regardées en \(String(review.year))").font(Theme.body(30)).foregroundStyle(Theme.textMuted)
            }
            .fixedSize()
            .padding(.trailing, 40)
            number(review.stats.uniqueTitles, "Titres")
            if let days = review.stats.totalActiveDays { number(days, "Jours actifs") }
            if let streak = review.stats.longestStreak { number(streak, "Jours d'affilée") }
            if let percentile = review.stats.percentile { number(percentile, "des membres ont moins regardé", suffix: " %") }
        }
        // Le serveur n'écrit le profil qu'en français.
        if let persona = review.persona, locale.language.languageCode == .french {
            HStack(spacing: 28) {
                Text(verbatim: persona.emoji).font(.system(size: 60)).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 6) {
                    Text(verbatim: persona.title).font(Theme.display(38)).foregroundStyle(Theme.text)
                    Text(verbatim: persona.subtitle).font(Theme.body(26)).foregroundStyle(Theme.textMuted)
                }
            }
            .accessibilityElement(children: .combine)
        }
        let top = Array(review.topContent.filter { $0.item != nil }.prefix(5))
        if !top.isEmpty {
            VStack(alignment: .leading, spacing: 24) {
                Text("Tes titres de l'année").font(Theme.display(34)).foregroundStyle(Theme.text)
                HStack(alignment: .top, spacing: Theme.Layout.rowSpacing) {
                    ForEach(Array(top.enumerated()), id: \.offset) { _, title in tile(title) }
                }
            }
            .focusSection()
        }
        let months = review.monthlyGraph.contains { $0.minutes > 0 }
        if months || !review.topGenres.isEmpty {
            // Atteignable à la télécommande, pour que l'écran défile jusqu'ici.
            HStack(alignment: .top, spacing: 80) {
                if months {
                    VStack(alignment: .leading, spacing: 24) {
                        Text("Mois par mois").font(Theme.display(34)).foregroundStyle(Theme.text)
                        chart(review.monthlyGraph)
                    }
                }
                if !review.topGenres.isEmpty { genres(Array(review.topGenres.prefix(5))) }
            }
            .focusable()
        }
        Text("Compte ce que tu as regardé sur le site, pas dans l'appli.").font(Theme.body(24)).foregroundStyle(Theme.textMuted)
    }

    private func number(_ value: Int, _ label: LocalizedStringKey, suffix: String = "") -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(verbatim: value.formatted(.number.locale(locale)) + suffix).font(Theme.display(52)).foregroundStyle(Theme.text)
            Text(label).font(Theme.body(24)).foregroundStyle(Theme.textMuted).lineLimit(2)
        }
        .frame(width: 210, height: 140, alignment: .topLeading)
        .padding(24)
        .background(RoundedRectangle(cornerRadius: Theme.Layout.cornerRadius).fill(Theme.surface))
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func tile(_ title: YearReview.Title) -> some View {
        if let item = title.item {
            Button { router.open(item) } label: {
                VStack(alignment: .leading, spacing: 14) {
                    PosterCard(item: item)
                    VStack(alignment: .leading, spacing: 4) {
                        Text(verbatim: title.title).font(Theme.body(22, weight: .medium)).foregroundStyle(Theme.text)
                        Text(verbatim: duration(title.minutes)).font(Theme.body(22)).foregroundStyle(Theme.textMuted)
                    }
                    .lineLimit(1)
                }
                .frame(width: Theme.Layout.poster.width, alignment: .leading)
            }
            .buttonStyle(CardButtonStyle())
        }
    }

    private func genres(_ genres: [YearReview.Genre]) -> some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("Genres").font(Theme.display(34)).foregroundStyle(Theme.text)
            ForEach(Array(genres.enumerated()), id: \.offset) { _, genre in
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        Text(verbatim: genre.name)
                        Spacer()
                        Text(verbatim: "\(genre.percent) %").monospacedDigit().foregroundStyle(Theme.textMuted)
                    }
                    .font(Theme.body(26))
                    .foregroundStyle(Theme.text)
                    ProgressBar(ratio: Double(genre.percent) / 100)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .frame(width: 480)
    }

    private func chart(_ months: [YearReview.Month]) -> some View {
        let names = DateFormatter()
        names.locale = locale
        let symbols = names.shortStandaloneMonthSymbols ?? []
        // Des catégories : sur un axe numérique, une barre en proportion n'a pas de largeur.
        return Chart(months, id: \.month) { month in
            BarMark(x: .value(Text("Mois"), String(month.month)), y: .value(Text("Heures"), Double(month.minutes) / 60), width: .ratio(0.62))
                .foregroundStyle(Theme.accent)
                .cornerRadius(6)
        }
        .chartXScale(domain: (1...12).map(String.init))
        .chartXAxis {
            AxisMarks { mark in
                AxisValueLabel {
                    if let month = mark.as(String.self).flatMap(Int.init), symbols.indices.contains(month - 1) {
                        Text(verbatim: symbols[month - 1]).font(Theme.body(20)).foregroundStyle(Theme.textMuted)
                    }
                }
            }
        }
        .chartYAxis {
            AxisMarks(values: .automatic(desiredCount: 3)) { mark in
                AxisGridLine().foregroundStyle(Theme.chip)
                AxisValueLabel {
                    if let hours = mark.as(Double.self) { Text(verbatim: "\(Int(hours)) h").font(Theme.body(20)).foregroundStyle(Theme.textMuted) }
                }
            }
        }
        .frame(width: 1080, height: 340)
    }

    private func duration(_ minutes: Int) -> String {
        let units: Set<Duration.UnitsFormatStyle.Unit> = minutes >= 60 ? [.hours] : [.minutes]
        return Duration.seconds(minutes * 60).formatted(.units(allowed: units, width: .narrow).locale(locale))
    }
}
