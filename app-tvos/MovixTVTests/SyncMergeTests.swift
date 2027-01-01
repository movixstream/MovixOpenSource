import Foundation
import Testing
@testable import MovixTV

/// Fusion télé ↔ profil du serveur : mêmes cas que `SyncMergeTest.kt`, plus
/// les cas limites propres au JSON de Foundation (booléens, nombres).
struct SyncMergeTests {
    private func p(_ position: Int, _ timestamp: String) -> String {
        #"{"position":\#(position),"duration":3600,"timestamp":"\#(timestamp)"}"#
    }

    @Test func onlySiteKeysAreSynced() {
        #expect(SyncMerge.isSynced("progress_550"))
        #expect(SyncMerge.isSynced("progress_tv_1396_s1_e2"))
        #expect(SyncMerge.isSynced("continueWatching"))
        #expect(SyncMerge.isSynced("watchlist_movie"))
        #expect(SyncMerge.isSynced("watchlist_tv"))
        #expect(SyncMerge.isSynced("watched_movie"))
        #expect(SyncMerge.isSynced("watched_episodes_tv_1396"))
        #expect(!SyncMerge.isSynced("movix_tv_vip_key"))
        #expect(!SyncMerge.isSynced("access_code"))
        #expect(!SyncMerge.isSynced("progress_abc"))
        #expect(!SyncMerge.isSynced("watchlist_person"))
        #expect(!SyncMerge.isSynced("xprogress_1"))
        #expect(!SyncMerge.isSynced("progress_1_extra"))
        // Titre et images des cartes « Reprendre » : propres à la télé.
        #expect(!SyncMerge.isSynced(TvKeys.watchMeta))
    }

    @Test(arguments: ["settings_disable_history", "privacy_data_collection"])
    func siteSettingIsReceivedNeverSent(key: String) {
        let r = SyncMerge.merge(local: [key: "false"], remote: [key: "true"], pending: [key])
        #expect(r.applyLocal == [key: "true"])
        #expect(r.push.isEmpty)
        #expect(SyncMerge.merge(local: [key: "true"], remote: [:], pending: []).applyLocal.isEmpty)
        #expect(SyncMerge.ops(key: key, value: "false", base: nil).isEmpty)
        #expect(SyncMerge.ops(key: key, value: nil, base: "true").isEmpty)
    }

    @Test func newestProgressWinsBothWays() {
        let local = ["progress_1": p(100, "2026-10-15T10:00:00Z"), "progress_2": p(900, "2026-10-15T12:00:00Z")]
        let remote = ["progress_1": p(500, "2026-10-15T11:00:00Z"), "progress_2": p(300, "2026-10-15T09:00:00Z")]
        let r = SyncMerge.merge(local: local, remote: remote, pending: [])
        #expect(r.applyLocal == ["progress_1": remote["progress_1"]])
        #expect(r.push == ["progress_2"])
    }

    @Test func pendingOrNewProgressIsCopied() {
        let r = SyncMerge.merge(local: ["progress_1": p(1, "a")], remote: ["progress_2": p(2, "b")], pending: ["progress_1"])
        #expect(r.push == ["progress_1"])
        #expect(r.applyLocal == ["progress_2": p(2, "b")])
    }

    @Test func progressRemovedOnTheSiteIsRemovedHere() {
        let r = SyncMerge.merge(local: ["progress_1": p(1, "a"), "watched_tv": "[]"], remote: ["watched_tv": "[]"], pending: [])
        #expect(r.push.isEmpty)
        #expect(r.applyLocal == ["progress_1": nil])
    }

    @Test func progressRemovedHereStaysRemoved() {
        let old = p(1, "a")
        let r = SyncMerge.merge(local: [:], remote: ["progress_1": old], pending: ["progress_1"], base: ["progress_1": old])
        #expect(r.push == ["progress_1"])
        #expect(r.applyLocal.isEmpty)
        // Reprise entre-temps sur un autre appareil : elle revient.
        let resumed = SyncMerge.merge(local: [:], remote: ["progress_1": p(2, "b")], pending: ["progress_1"], base: ["progress_1": old])
        #expect(resumed.push.isEmpty)
        #expect(resumed.applyLocal == ["progress_1": p(2, "b")])
    }

    @Test func progressTieOrUnreadableStaysOnTheTv() {
        // Même horodatage, contenu différent : la télé renvoie la sienne.
        let tie = SyncMerge.merge(local: ["progress_1": p(1, "t")], remote: ["progress_1": p(2, "t")], pending: [])
        #expect(tie.applyLocal.isEmpty && tie.push == ["progress_1"])
        // Valeur du serveur illisible : son horodatage vaut "" et ne gagne jamais.
        let broken = SyncMerge.merge(local: ["progress_1": p(1, "t")], remote: ["progress_1": "{oops"], pending: [])
        #expect(broken.applyLocal.isEmpty && broken.push == ["progress_1"])
        // Valeur de la télé illisible : celle du serveur la remplace.
        let localBroken = SyncMerge.merge(local: ["progress_1": "[1]"], remote: ["progress_1": p(2, "t")], pending: [])
        #expect(localBroken.applyLocal == ["progress_1": p(2, "t")])
    }

    @Test func numericTimestampsCompareAsText() {
        // Comme sur Android : comparaison de chaînes, un nombre devient son texte.
        let local = #"{"timestamp":1700000000000}"#
        let remote = #"{"timestamp":1800000000000}"#
        let r = SyncMerge.merge(local: ["progress_7": local], remote: ["progress_7": remote], pending: [])
        #expect(r.applyLocal == ["progress_7": remote])
    }

    @Test func serverWinsWhenNothingPending() {
        let r = SyncMerge.merge(
            local: ["watchlist_movie": #"[{"id":1,"type":"movie"}]"#, "watched_tv": "[]"],
            remote: ["watchlist_movie": #"[{"id":2,"type":"movie"}]"#],
            pending: []
        )
        #expect(r.applyLocal["watchlist_movie"] == .some(#"[{"id":2,"type":"movie"}]"#))
        // Clé absente du serveur : supprimée sur la télé (entrée présente, valeur nil).
        #expect(r.applyLocal.keys.contains("watched_tv"))
        #expect(r.applyLocal["watched_tv"] == .some(nil))
        #expect(r.push.isEmpty)
    }

    @Test func pendingListIsUnitedThenPushed() {
        let r = SyncMerge.merge(
            local: ["watchlist_movie": #"[{"id":1,"type":"movie","title":"local"}]"#],
            remote: ["watchlist_movie": #"[{"id":2,"type":"movie"},{"id":1,"type":"movie","title":"serveur"}]"#],
            pending: ["watchlist_movie"]
        )
        let merged = r.applyLocal["watchlist_movie"]!!
        #expect(merged.contains(#""id":2"#) && merged.contains("local") && !merged.contains("serveur"))
        #expect(r.push == ["watchlist_movie"])
    }

    @Test func pendingDeletionIsPushedNotRestored() {
        // Clé supprimée sur la télé, en attente : la suppression part, rien n'est réécrit.
        let r = SyncMerge.merge(local: [:], remote: ["watchlist_tv": #"[{"id":3,"type":"tv"}]"#], pending: ["watchlist_tv"])
        #expect(r.applyLocal.isEmpty)
        #expect(r.push == ["watchlist_tv"])
    }

    @Test func pendingObjectsAreUnited() {
        #expect(SyncMerge.union(#"{"S1E2":true}"#, #"{"S1E1":true}"#) == #"{"S1E1":true,"S1E2":true}"#)
        // Même clé des deux côtés : la télé l'emporte.
        #expect(SyncMerge.union(#"{"a":1}"#, #"{"a":2,"b":3}"#) == #"{"a":1,"b":3}"#)
    }

    @Test func continueWatchingKeepsTitlesOfBothSides() {
        // Télé utilisée sans compte puis reliée : les titres du compte restent.
        let tv = #"{"movies":[{"id":1,"lastAccessed":"2026-12-02"}],"tv":[]}"#
        let server = #"{"movies":[{"id":2,"lastAccessed":"2026-12-01"},{"id":1,"lastAccessed":"2026-12-03"}],"tv":[{"id":9,"lastAccessed":"2026-12-01"}]}"#
        #expect(SyncMerge.union(tv, server)
            == #"{"movies":[{"id":1,"lastAccessed":"2026-12-03"},{"id":2,"lastAccessed":"2026-12-01"}],"tv":[{"id":9,"lastAccessed":"2026-12-01"}]}"#)
    }

    @Test func onlyTvChangesWinOverTheServer() {
        let base = #"[{"id":1},{"id":2},{"id":3,"n":0}]"#
        // Télé : 1 retiré, 4 ajouté. Serveur : 2 retiré, 3 modifié, 5 ajouté.
        #expect(SyncMerge.union(#"[{"id":4},{"id":2},{"id":3,"n":0}]"#, #"[{"id":1},{"id":3,"n":1},{"id":5}]"#, base: base)
            == #"[{"id":4},{"id":3,"n":1},{"id":5}]"#)
    }

    // MARK: Envoi

    @Test func listChangesBecomeDeltas() {
        #expect(SyncMerge.ops(key: "watchlist_tv", value: #"[{"id":3},{"id":2,"n":1}]"#, base: #"[{"id":1},{"id":2}]"#) == [
            SyncOp(key: "watchlist_tv", change: .arrayRemove(#"{"id":1}"#)),
            SyncOp(key: "watchlist_tv", change: .arrayRemove(#"{"id":2}"#)),
            SyncOp(key: "watchlist_tv", change: .arrayAdd(#"{"id":3}"#)),
            SyncOp(key: "watchlist_tv", change: .arrayAdd(#"{"id":2,"n":1}"#)),
        ])
        #expect(SyncMerge.ops(key: "watchlist_tv", value: "[]", base: nil).isEmpty)
    }

    @Test func objectChangesBecomeAPatch() {
        #expect(SyncMerge.ops(key: "watched_episodes_tv_1", value: #"{"S1E1":true,"S1E2":true}"#, base: #"{"S1E1":true,"S1E9":true}"#) == [
            SyncOp(key: "watched_episodes_tv_1", change: .objPatch(#"{"set":{"S1E2":true}}"#)),
            SyncOp(key: "watched_episodes_tv_1", change: .objPatch(#"{"remove":["S1E9"]}"#)),
        ])
        #expect(SyncMerge.ops(key: "continueWatching", value: #"{"movies":[{"id":1,"lastAccessed":"b"}],"tv":[]}"#,
                              base: #"{"movies":[{"id":1,"lastAccessed":"a"},{"id":2}],"tv":[]}"#) == [
            SyncOp(key: "continueWatching", change: .objPatch(#"{"set":{"movies":{"__arrayPatch":{"add":[{"id":1,"lastAccessed":"b"}]}}}}"#)),
            SyncOp(key: "continueWatching", change: .objPatch(#"{"set":{"movies":{"__arrayPatch":{"remove":[{"id":2}]}}}}"#)),
        ])
    }

    @Test func longPatchesStayUnderTheServerLimit() {
        let watched = (1...250).map { "\"S1E\($0)\":true" }.joined(separator: ",")
        #expect(SyncMerge.ops(key: "watched_episodes_tv_1", value: "{\(watched)}", base: nil).count == 3)
    }

    @Test func progressAndRemovalsStayWhole() {
        #expect(SyncMerge.ops(key: "progress_1", value: p(9, "t"), base: p(1, "s")) == [SyncOp(key: "progress_1", value: p(9, "t"))])
        #expect(SyncMerge.ops(key: "watchlist_tv", value: nil, base: "[]") == [SyncOp(key: "watchlist_tv", value: nil)])
    }

    @Test func booleansStayBooleans() {
        // Un booléen de Foundation est un NSNumber : il ne doit devenir ni 1 ni 0.
        #expect(SyncMerge.union(#"{"x":false}"#, #"{"y":true}"#) == #"{"x":false,"y":true}"#)
        // Identité : `true` et `1` sont deux éléments distincts.
        let united = SyncMerge.union(#"[{"id":true}]"#, #"[{"id":1}]"#)
        #expect(united == #"[{"id":true},{"id":1}]"#)
    }

    @Test func listIdentityUsesSeasonAndEpisode() {
        let united = SyncMerge.union(
            #"[{"id":5,"type":"tv","season":1,"episode":2}]"#,
            #"[{"id":5,"type":"tv","season":1,"episode":3},{"id":5,"type":"tv","season":1,"episode":2,"from":"serveur"}]"#
        )
        #expect(united == #"[{"episode":2,"id":5,"season":1,"type":"tv"},{"episode":3,"id":5,"season":1,"type":"tv"}]"#)
        // Identifiant texte et nombre : même texte, même élément.
        #expect(SyncMerge.union(#"[{"id":"9"}]"#, #"[{"id":9}]"#) == #"[{"id":"9"}]"#)
    }

    @Test func elementsWithoutIdentityAreComparedWhole() {
        #expect(SyncMerge.union(#"[1,"a",{"x":1}]"#, #"["a",2,{"x":1},{"x":2}]"#) == #"[1,"a",{"x":1},2,{"x":2}]"#)
    }

    @Test func slashesAreNotEscaped() {
        #expect(SyncMerge.union(#"[{"id":1,"poster":"/a.jpg"}]"#, "[]") == #"[{"id":1,"poster":"/a.jpg"}]"#)
    }

    @Test func otherShapesKeepTheTvValue() {
        #expect(SyncMerge.union("[1]", #"{"a":1}"#) == "[1]")
        #expect(SyncMerge.union("not json", "[1]") == "not json")
        #expect(SyncMerge.union("[1]", "not json") == "[1]")
        #expect(SyncMerge.union(#""texte""#, #""autre""#) == #""texte""#)
    }

    @Test func nonSyncedKeysAreIgnored() {
        let r = SyncMerge.merge(
            local: ["movix_tv_tmdb_key": "x", TvKeys.watchMeta: "{}"],
            remote: ["access_code": "VIP", TvKeys.watchMeta: #"{"a":1}"#],
            pending: ["movix_tv_tmdb_key", TvKeys.watchMeta]
        )
        #expect(r.applyLocal.isEmpty && r.push.isEmpty)
    }

    @Test func equalValuesChangeNothing() {
        let same = ["watchlist_tv": "[]", "progress_1": p(1, "t")]
        let r = SyncMerge.merge(local: same, remote: same, pending: ["watchlist_tv"])
        #expect(r.applyLocal.isEmpty && r.push.isEmpty)
    }
}
