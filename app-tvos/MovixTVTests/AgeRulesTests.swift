import Foundation
import Testing
@testable import MovixTV

/// Règles d'âge du site, reprises de `AgeRulesTest.kt`. Une erreur ici
/// montrerait à un enfant un titre que le site lui cache.
struct AgeRulesTests {
    @Test func certificationsReadLikeTheSite() {
        #expect(AgeRules.certificationAge("U") == 0)
        #expect(AgeRules.certificationAge("TP") == 0)
        #expect(AgeRules.certificationAge("PG") == 0)
        #expect(AgeRules.certificationAge("TV-Y") == 0)
        #expect(AgeRules.certificationAge("TV-Y7") == 7)
        #expect(AgeRules.certificationAge("12") == 12)
        #expect(AgeRules.certificationAge(" pg-13 ") == 13)
        #expect(AgeRules.certificationAge("MA 15+") == 15)
        #expect(AgeRules.certificationAge("16") == 16)
        #expect(AgeRules.certificationAge("tv-ma") == 17)
        #expect(AgeRules.certificationAge("R") == 17)
        #expect(AgeRules.certificationAge("18") == 18)
        #expect(AgeRules.certificationAge("21+") == 21)
    }

    @Test func emptyOrUnknownCertificationHasNoAge() {
        #expect(AgeRules.certificationAge(nil) == nil)
        #expect(AgeRules.certificationAge("") == nil)
        #expect(AgeRules.certificationAge("   ") == nil)
        #expect(AgeRules.certificationAge("NR") == nil)
        #expect(AgeRules.certificationAge("Unrated") == nil)
    }

    @Test func noRestrictionShowsEverything() {
        #expect(AgeRules.allows(limit: 0, age: nil))
        #expect(AgeRules.allows(limit: 0, age: 18))
        #expect(AgeRules.allows(limit: -1, age: 21))
    }

    @Test func unratedTitleHiddenFromMinorsVisibleAt18() {
        #expect(!AgeRules.allows(limit: 7, age: nil))
        #expect(!AgeRules.allows(limit: 12, age: nil))
        #expect(!AgeRules.allows(limit: 16, age: nil))
        #expect(AgeRules.allows(limit: 18, age: nil))
    }

    @Test func ageAtMostTheRestriction() {
        #expect(AgeRules.allows(limit: 12, age: 0))
        #expect(AgeRules.allows(limit: 12, age: 12))
        #expect(!AgeRules.allows(limit: 12, age: 13))
        #expect(AgeRules.allows(limit: 7, age: 6))
        #expect(!AgeRules.allows(limit: 7, age: 10))
        #expect(AgeRules.allows(limit: 18, age: 18))
        #expect(!AgeRules.allows(limit: 18, age: 19))
    }

    private func country(_ code: String, _ dates: (String, Int)...) -> AgeRules.ReleaseCountry {
        AgeRules.ReleaseCountry(country: code, dates: dates.map { AgeRules.ReleaseDate(certification: $0.0, type: $0.1) })
    }

    @Test func movieFranceBeforeUnitedStates() {
        // Classé R (17) aux États-Unis mais 12 en France : le site retient 12.
        #expect(AgeRules.movieAge([country("US", ("R", 3)), country("FR", ("12", 3))]) == 12)
    }

    @Test func movieTheatricalReleaseBeforeVideo() {
        #expect(AgeRules.movieAge([country("FR", ("16", 4), ("12", 3))]) == 12)
        // Pas de classification en salle : n'importe quelle sortie classée.
        #expect(AgeRules.movieAge([country("FR", ("", 3), ("16", 4))]) == 16)
        // Type inconnu : la première sortie classée.
        #expect(AgeRules.movieAge([AgeRules.ReleaseCountry(country: "FR", dates: [.init(certification: "10", type: nil)])]) == 10)
    }

    @Test func movieReadsEveryEntryOfACountry() {
        #expect(AgeRules.movieAge([country("FR", ("", 3)), country("FR", ("12", 3)), country("US", ("R", 3))]) == 12)
    }

    @Test func movieNextCountryWhenFranceHasNoRating() {
        #expect(AgeRules.movieAge([country("FR", ("", 3)), country("US", ("PG-13", 3))]) == 13)
        #expect(AgeRules.movieAge([country("FR", ("NR", 3)), country("US", ("PG-13", 3))]) == 13)
    }

    @Test func moviePreferredCountriesThenOthers() {
        // GB passe avant CA, et les deux avant l'Allemagne, quel que soit l'ordre de TMDB.
        #expect(AgeRules.movieAge([country("DE", ("16", 3)), country("CA", ("14A", 3)), country("GB", ("15", 3))]) == 15)
        // Seule une classification étrangère reconnue : elle compte.
        #expect(AgeRules.movieAge([country("DE", ("12", 3))]) == 12)
    }

    @Test func movieWithoutKnownRating() {
        #expect(AgeRules.movieAge([AgeRules.ReleaseCountry]()) == nil)
        #expect(AgeRules.movieAge([country("FR", ("", 3)), country("US", ("NR", 3)), country("XX", ("?", 1))]) == nil)
    }

    @Test func seriesFranceFirstThenUsGbCaJp() {
        #expect(AgeRules.tvAge([TmdbRating(country: "US", rating: "TV-MA"), TmdbRating(country: "FR", rating: "12")]) == 12)
        #expect(AgeRules.tvAge([TmdbRating(country: "FR", rating: ""), TmdbRating(country: "US", rating: "TV-14")]) == 14)
        // Le Japon passe avant les autres pays pour une série.
        #expect(AgeRules.tvAge([TmdbRating(country: "DE", rating: "16"), TmdbRating(country: "JP", rating: "G")]) == 0)
        #expect(AgeRules.tvAge([TmdbRating(country: "KR", rating: "15")]) == 15)
        #expect(AgeRules.tvAge([]) == nil)
        #expect(AgeRules.tvAge([TmdbRating(country: "US", rating: "NR")]) == nil)
        // Pays ou classification absents : sans effet.
        #expect(AgeRules.tvAge([TmdbRating(country: nil, rating: nil), TmdbRating(country: nil, rating: "12")]) == 12)
    }

    @Test func profileRestrictionFromServer() {
        // Champ absent ou à 0 : aucune restriction (le site lit `ageRestriction || 0`).
        #expect(AgeRules.profileLimit(nil) == 0)
        #expect(AgeRules.profileLimit(0) == 0)
        #expect(AgeRules.profileLimit(-4) == 0)
        #expect(AgeRules.profileLimit(12) == 12)
    }

    @Test func profileRestrictionFoundInList() {
        let list = [LinkedProfile(id: "a", name: "Parent"), LinkedProfile(id: "b", name: "Léa", ageRestriction: 7)]
        #expect(AgeRules.limitOf(profileId: "b", profiles: list) == 7)
        #expect(AgeRules.limitOf(profileId: "a", profiles: list) == 0)
        // Profil absent de la liste : la restriction reste inconnue.
        #expect(AgeRules.limitOf(profileId: "z", profiles: list) == nil)
    }

    @Test func unreadableServerRestrictionIsStrict() throws {
        // Décodage de `GET /api/profiles` : une restriction illisible prend la plus stricte.
        let json = #"[{"id":"a","ageRestriction":"12"},{"id":"b","ageRestriction":"douze"},{"id":"c","ageRestriction":12.0},{"id":"d","ageRestriction":null},{"id":"e"},{"id":"f","ageRestriction":true}]"#
        let profiles = try JSONDecoder().decode([LinkedProfile].self, from: Data(json.utf8))
        #expect(profiles.map(\.ageRestriction) == [12, AgeRules.unreadableLimit, 12, nil, nil, AgeRules.unreadableLimit])
        #expect(AgeRules.unreadableLimit == 7)
    }

    // Mode enfant gardé sur la télé (pas de compte relié). Une valeur abîmée
    // ne doit jamais valoir « désactivé » : l'enfant verrait tout le catalogue.
    @Test func kidModeStoredOnTheTv() {
        #expect(AgeRules.storedLimit(nil) == 0)
        #expect(AgeRules.storedLimit("") == 0)
        #expect(AgeRules.storedLimit("0") == 0)
        #expect(AgeRules.storedLimit("7") == 7)
        #expect(AgeRules.storedLimit(" 12 ") == 12)
        #expect(AgeRules.storedLimit("16") == 16)
        #expect(AgeRules.storedLimit("18") == 18)
        #expect(AgeRules.storedLimit("abc") == AgeRules.unreadableLimit)
        #expect(AgeRules.storedLimit("9") == AgeRules.unreadableLimit)
        #expect(AgeRules.storedLimit("-3") == AgeRules.unreadableLimit)
    }

    @Test func offeredValuesAreTheServerOnes() {
        // Le serveur remplace toute autre valeur par 0 : le mode enfant serait coupé sans le dire.
        let server: Set<Int> = [0, 7, 12, 16, 18]
        #expect(!AgeRules.choices.isEmpty)
        #expect(AgeRules.choices.allSatisfy(server.contains))
        #expect(AgeRules.choices.first == 0)
        // Une restriction déjà posée sur le site reste affichée comme choisie, même hors de la liste courte.
        #expect(AgeRules.choicesFor(18).contains(18))
        #expect(AgeRules.choicesFor(12) == AgeRules.choices)
        #expect(AgeRules.choicesFor(nil) == AgeRules.choices)
    }
}
