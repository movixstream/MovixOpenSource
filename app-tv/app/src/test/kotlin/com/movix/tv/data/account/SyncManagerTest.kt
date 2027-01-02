package com.movix.tv.data.account

import android.content.Context
import android.content.ContextWrapper
import com.movix.tv.data.local.FollowedSettings
import com.movix.tv.data.local.LocalStore
import com.movix.tv.data.local.PlaybackPrefs
import com.movix.tv.data.local.Shelves
import com.movix.tv.data.local.TvKeys
import com.movix.tv.data.local.UiKeys
import com.movix.tv.data.local.UiPrefs
import com.movix.tv.data.movix.MovixApi
import com.movix.tv.data.movix.VipManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import mockwebserver3.SocketEffect
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files

/** Synchronisation de bout en bout, face à un petit serveur qui applique les opérations comme `/api/sync`. */
class SyncManagerTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val server = MockWebServer()

    /** Données de chaque profil sur le serveur. */
    private val profiles = mutableMapOf("p1" to mutableMapOf<String, String>(), "p2" to mutableMapOf())
    @Volatile private var offline = false
    /** Profils du compte. */
    @Volatile private var people = """[{"id":"p1","name":"A"},{"id":"p2","name":"B"}]"""
    /** Corps de la réponse de `/api/sync`. */
    @Volatile private var syncBody = "{}"
    /** Réponse de `/api/sync` ; `null` : pas de réponse. */
    @Volatile private var syncStatus: Int? = 200
    @Volatile private var dataBody: String? = null
    /** Réponse à la lecture du profil p1. */
    @Volatile private var p1Status = 200
    /** Appelé pendant un tirage, une fois les données lues et avant la réponse. */
    @Volatile private var duringPull: (() -> Unit)? = null
    /** Appelé pendant un envoi, avant la réponse. */
    @Volatile private var duringSync: (() -> Unit)? = null

    private lateinit var store: LocalStore
    private lateinit var accounts: AccountManager
    private lateinit var sync: SyncManager

    @Before
    fun setUp() = runBlocking {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (offline) return MockResponse(code = 503)
                val path = request.url.encodedPath
                if (path == "/api/sync") {
                    duringSync?.also { duringSync = null }?.invoke()
                    val status = syncStatus ?: return MockResponse.Builder().onResponseStart(SocketEffect.CloseSocket()).build()
                    if (status != 200) return MockResponse(code = status)
                    val body = json.parseToJsonElement(request.body!!.utf8()).jsonObject
                    val data = profiles.getValue(body.getValue("profileId").jsonPrimitive.content)
                    body.getValue("ops").jsonArray.forEach { apply(data, it.jsonObject) }
                    return MockResponse(body = syncBody)
                }
                if (path == "/api/check-vip") return MockResponse(body = """{"vip":true}""")
                if (path == "/api/profiles") return MockResponse(body = """{"profiles":$people,"parentalCode":true}""")
                val asked = path.split('/')[3]
                if (asked == "p1" && p1Status != 200) return MockResponse(code = p1Status)
                val data = profiles.getValue(asked)
                val body = dataBody ?: buildJsonObject { put("data", JsonObject(data.mapValues { JsonPrimitive(it.value) })) }.toString()
                duringPull?.also { duringPull = null }?.invoke()
                return MockResponse(body = body)
            }
        }
        server.start()
        store = LocalStore(context, scope)
        store.writeAll(store.snapshot().mapValues { null })
        startApp()
    }

    private suspend fun startApp() {
        val http = OkHttpClient()
        val api = AccountApi(http, json, server.url("/"))
        vip = VipManager(MovixApi(http, json, server.url("/")), scope, { vipKey }, { vipKey = it })
        accounts = AccountManager(context, store, api, vip, json)
        sync = SyncManager(scope, store, api, accounts, json)
        sync.start()
    }

    @After
    fun tearDown() {
        scope.cancel()
        server.close()
    }

    private fun apply(data: MutableMap<String, String>, op: JsonObject) {
        val key = op.getValue("key").jsonPrimitive.content
        val list = data[key]?.let { json.parseToJsonElement(it) as? JsonArray }.orEmpty()
        val item = op["value"]
        fun id(e: Any?) = (e as? JsonObject)?.get("id")
        when (val name = op.getValue("op").jsonPrimitive.content) {
            "set" -> data[key] = item!!.jsonPrimitive.content
            "remove" -> data.remove(key)
            "arrayAdd" -> if (list.none { id(it) == id(item) }) data[key] = JsonArray(list + item!!).toString()
            "arrayRemove" -> data[key] = JsonArray(list.filter { id(it) != id(item) }).toString()
            "objPatch" -> {
                val delta = op.getValue("delta").jsonObject
                val old = data[key]?.let { json.parseToJsonElement(it).jsonObject }.orEmpty()
                data[key] = JsonObject(old + delta["set"]?.jsonObject.orEmpty() - delta["remove"]?.jsonArray?.map { it.jsonPrimitive.content }.orEmpty().toSet()).toString()
            }
            else -> error(name)
        }
    }

    private var vipKey: String? = null
    private lateinit var vip: VipManager

    private suspend fun link(profile: String) {
        accounts.onLinked(LinkPoll("approved", token = "t", userType = "oauth", userId = "u-$profile", profileId = profile))
        val before = scope.coroutineContext.job.children.toSet()
        sync.onLinked()
        (scope.coroutineContext.job.children.toSet() - before).joinAll()
    }

    private suspend fun logout() {
        sync.flush()
        accounts.logout(remote = true)
    }

    private fun list(vararg ids: Int) = ids.joinToString(",", "[", "]") { """{"id":$it,"type":"movie"}""" }
    private fun ids(raw: String?) = raw?.let { v -> json.parseToJsonElement(v).jsonArray.map { it.jsonObject.getValue("id").jsonPrimitive.content.toInt() } }.orEmpty().toSet()
    private val p1 get() = profiles.getValue("p1")

    @Test
    fun `un titre commencé quitte « À voir » quand le serveur le dit, sans rien lui renvoyer`() = runBlocking {
        link("p1")
        p1["watchlist_movie"] = list(1, 2)
        sync.pull(force = true)
        // Le serveur retire le film en recevant la lecture.
        duringSync = { p1["watchlist_movie"] = list(2) }
        syncBody = """{"leftWatchlist":[{"mediaType":"movie","tmdbId":1}]}"""
        store.set("progress_1", """{"position":600,"duration":6000,"timestamp":"2027-01-02T10:00:00.000Z"}""")
        sync.flush()
        assertEquals(setOf(2), ids(store.snapshot()["watchlist_movie"]))
        assertNull(store.read(TvKeys.SYNC_OUTBOX))
    }

    @Test
    fun `une télé tout juste reliée sait que le compte a un code parental`() = runBlocking {
        link("p1")
        assertEquals(true, accounts.parental.hasCode.value)
    }

    @Test
    fun `nom et limite suivent le site, un profil supprimé est signalé jusqu'au choix d'un autre`() = runBlocking {
        link("p1")
        people = """[{"id":"p1","name":"Nouveau","avatar":"/avatars/x.png","ageRestriction":12},{"id":"p2","name":"B"}]"""
        accounts.profiles()
        assertEquals(listOf("Nouveau", "/avatars/x.png", 12), accounts.current!!.let { listOf(it.profileName, it.avatar, it.ageRestriction) })
        assertEquals(false, accounts.profileGone.value)
        people = """[{"id":"p2","name":"B"}]"""
        accounts.profiles()
        assertEquals(true, accounts.profileGone.value)
        assertEquals(true, sync.switchProfile(LinkedProfile("p2", "B")))
        assertEquals(false, accounts.profileGone.value)
    }

    @Test
    fun `une réponse de liaison incomplète ne relie rien`() = runBlocking {
        assertNull(accounts.onLinked(LinkPoll("approved", token = "t", userType = "oauth", userId = "u")))
        assertNull(accounts.current)
    }

    @Test
    fun `une restriction changée ailleurs s'applique sans quitter l'appli`() = runBlocking {
        link("p1")
        assertEquals(0, accounts.current?.ageRestriction)
        people = """[{"id":"p1","name":"A","ageRestriction":12},{"id":"p2","name":"B"}]"""
        sync.refresh()
        assertEquals(12, accounts.current?.ageRestriction)
    }

    @Test
    fun `un ajout de la télé garde ceux faits ailleurs entre-temps`() = runBlocking {
        p1[LIST] = list(1, 2)
        link("p1")
        p1[LIST] = list(1, 2, 3)
        store.set(LIST, list(4, 1, 2))
        sync.flush()
        assertEquals(setOf(1, 2, 3, 4), ids(p1[LIST]))
    }

    @Test
    fun `un retrait de la télé n'est pas annulé par un tirage`() = runBlocking {
        p1[LIST] = list(1, 2)
        link("p1")
        store.set(LIST, list(2))
        sync.pull(force = true)
        assertEquals(setOf(2), ids(p1[LIST]))
        assertEquals(setOf(2), ids(store.read(LIST)))
    }

    @Test
    fun `se déconnecter envoie les changements en attente`() = runBlocking {
        link("p1")
        store.set(LIST, list(5))
        logout()
        assertEquals(setOf(5), ids(p1[LIST]))
    }

    @Test
    fun `une déconnexion pendant un envoi ne laisse rien pour le compte suivant`() = runBlocking {
        p1[LIST] = list(1, 2)
        link("p1")
        profiles.getValue("p2")[LIST] = list(1, 2)
        store.set(LIST, list(4, 1, 2))
        lateinit var leaving: Job
        var left: String? = ""
        duringSync = {
            leaving = scope.launch { accounts.logout(remote = false) }
            while (accounts.current != null) Thread.sleep(5)
            left = runBlocking { store.read(LIST) }
        }
        sync.flush()
        leaving.join()
        assertNull("effacé sans attendre la fin de l'envoi", left)
        assertNull(store.read(LIST))
        assertNull(store.read(TvKeys.SYNC_OUTBOX))
        link("p2")
        assertEquals(setOf(1, 2), ids(profiles.getValue("p2")[LIST]))
        assertEquals(setOf(1, 2), ids(store.read(LIST)))
    }

    @Test
    fun `une clé VIP supprimée hors ligne quitte le profil et ne revient pas`() = runBlocking {
        link("p1")
        accounts.submitVip("VIP-abc")
        assertEquals("VIP-abc", p1["access_code"])
        offline = true
        accounts.removeVip()
        offline = false
        repeat(2) {
            sync.pull(force = true)
            assertNull(vipKey)
            assertNull(p1["access_code"])
        }
        assertNull(store.read(TvKeys.VIP_REMOVED))
        // Remise sur le site ensuite : la télé la reprend.
        p1["access_code"] = "VIP-abc"
        sync.pull(force = true)
        assertEquals("VIP-abc", vip.activeKey)
    }

    /** Cas communs à toutes les plateformes : `tests/fixtures/deconnexion.json`, à la racine du dépôt. */
    @Test
    fun `se déconnecter hors ligne efface tout de la télé et rien du compte`() = runBlocking {
        p1[LIST] = list(1, 2)
        link("p1")
        offline = true
        val cases = shared("deconnexion.json").getValue("logout").jsonArray.map { it.jsonObject }
        cases.forEach { store.set(it.getValue("key").jsonPrimitive.content, it.getValue("value").toString()) }
        store.set(TvKeys.PLAYER_PREFS, "{}")
        vipKey = "VIP-abc"
        vip.restore()
        logout()
        assertNull(vipKey)
        assertNull(vip.activeKey)
        cases.forEach { assertNull(it.getValue("name").jsonPrimitive.content, store.read(it.getValue("key").jsonPrimitive.content)) }
        assertNull(store.read(TvKeys.SYNC_OUTBOX))
        assertEquals("{}", store.read(TvKeys.PLAYER_PREFS))
        offline = false
        link("p1")
        assertEquals(mapOf(LIST to list(1, 2)), p1)
        assertEquals(setOf(1, 2), ids(store.read(LIST)))
    }

    @Test
    fun `la bibliothèque d'un compte n'est pas donnée au suivant`() = runBlocking {
        p1[LIST] = list(1)
        p1[PROGRESS] = progress(1)
        link("p1")
        offline = true
        store.set(LIST, list(9, 1))
        logout()
        offline = false
        profiles.getValue("p2")[LIST] = list(7)
        link("p2")
        assertEquals(mapOf(LIST to list(7)), profiles.getValue("p2"))
        assertEquals(setOf(7), ids(store.read(LIST)))
        assertNull(store.read(PROGRESS))
    }

    @Test
    fun `la bibliothèque d'une télé jamais reliée rejoint le compte`() = runBlocking {
        store.set(LIST, list(1))
        store.set(PROGRESS, progress(1))
        p1[LIST] = list(2)
        link("p1")
        assertEquals(setOf(1, 2), ids(p1[LIST]))
        assertEquals(progress(1), p1[PROGRESS])
    }

    @Test
    fun `une reprise supprimée sur le site ne revient pas`() = runBlocking {
        p1["user_language"] = "fr"
        p1[PROGRESS] = progress(1)
        link("p1")
        p1.remove(PROGRESS)
        sync.pull(force = true)
        assertNull(p1[PROGRESS])
        assertNull(store.read(PROGRESS))
    }

    @Test
    fun `une reprise envoyée pendant un tirage est gardée`() = runBlocking {
        link("p1")
        store.set(PROGRESS, progress(1))
        duringPull = { runBlocking { sync.flush() } }
        sync.pull(force = true)
        assertEquals(progress(1), p1[PROGRESS])
        assertEquals(progress(1), store.read(PROGRESS))
    }

    @Test
    fun `une réponse sans données ne vide pas la télé`() = runBlocking {
        p1[LIST] = list(1)
        p1[PROGRESS] = progress(1)
        link("p1")
        dataBody = """{"success":false}"""
        sync.pull(force = true)
        assertNotNull(store.read(LIST))
        assertNotNull(store.read(PROGRESS))
    }

    @Test
    fun `le refus de collecte du profil est suivi`() = runBlocking {
        p1["privacy_data_collection"] = "false"
        link("p1")
        assertEquals("false", store.read(TvKeys.DATA_COLLECTION))
        p1.clear()
        sync.pull(force = true)
        assertEquals("false", store.read(TvKeys.DATA_COLLECTION))
        profiles.getValue("p2")["user_language"] = "fr"
        sync.switchProfile(LinkedProfile("p2", "Autre", null))
        assertEquals("true", store.read(TvKeys.DATA_COLLECTION))
    }

    @Test
    fun `profil rendu vide par une panne - le choix de collecte connu reste, jamais celui d'un autre profil`() = runBlocking {
        p1["user_language"] = "fr"
        link("p1")
        p1.clear()
        sync.pull(force = true)
        assertEquals("true", store.read(TvKeys.DATA_COLLECTION))
        // p2 est vide aussi : son choix, peut-être un refus, n'est pas connu.
        sync.switchProfile(LinkedProfile("p2", "Autre", null))
        assertNull(store.read(TvKeys.DATA_COLLECTION))
        profiles.getValue("p2")["privacy_data_collection"] = "false"
        sync.pull(force = true)
        assertEquals("false", store.read(TvKeys.DATA_COLLECTION))
    }

    @Test
    fun `le choix de collecte est inconnu tant que le compte ne l'a pas donné`() = runBlocking {
        p1["user_language"] = "fr"
        assertNull(store.read(TvKeys.DATA_COLLECTION))
        link("p1")
        assertEquals("true", store.read(TvKeys.DATA_COLLECTION))
        logout()
        offline = true
        link("p2")
        assertNull(store.read(TvKeys.DATA_COLLECTION))
    }

    /** Cas communs à toutes les plateformes : `tests/fixtures/refus.json`, à la racine du dépôt. */
    @Test
    fun `un envoi refusé pour de bon ne bloque pas le changement de profil`() = runBlocking {
        shared("refus.json").getValue("refus").jsonArray.map { it.jsonObject }.forEachIndexed { film, case ->
            val name = case.getValue("name").jsonPrimitive.content
            val status = case.getValue("status").jsonPrimitive.intOrNull
            val dropped = case.getValue("dropped").jsonPrimitive.boolean
            assertEquals(name, dropped, SyncManager.isRefused(status))
            // 401 : la télé se déconnecte, il n'y a plus de profil à changer.
            if (status == 401) return@forEachIndexed
            syncStatus = 200
            link("p1")
            store.set(LIST, list(film))
            syncStatus = status
            assertEquals(name, dropped, sync.switchProfile(LinkedProfile("p2", "Autre", null)))
            assertEquals(name, if (dropped) "p2" else "p1", accounts.current?.profileId)
            if (!dropped) assertEquals(name, setOf(film), ids(store.read(LIST)))
        }
    }

    @Test
    fun `une liste perso en attente ne bloque pas la sortie d'un profil supprimé`() = runBlocking {
        for ((status, left) in listOf(500 to false, 404 to true)) {
            p1Status = 200
            syncStatus = 200
            link("p1")
            store.set(Shelves.LISTS, """[{"id":"$status","name":"Soirée","items":${list(status)}}]""")
            p1Status = status
            syncStatus = status
            assertEquals("$status", left, sync.switchProfile(LinkedProfile("p2", "Autre", null)))
            assertEquals("$status", if (left) "p2" else "p1", accounts.current?.profileId)
        }
    }

    private fun shared(name: String) =
        json.parseToJsonElement(generateSequence(File("").absoluteFile) { it.parentFile }.map { File(it, "tests/fixtures/$name") }.first { it.exists() }.readText()).jsonObject

    @Test
    fun `un titre ajouté ailleurs dans une liste perso juste avant l'envoi n'est pas perdu`() = runBlocking {
        fun lists(vararg ids: Int) = """[{"id":"100","name":"Soirée","items":${list(*ids)}}]"""
        fun items(raw: String?) = ids(json.parseToJsonElement(raw!!).jsonArray.single().jsonObject.getValue("items").toString())
        p1["custom_lists"] = lists(1)
        link("p1")
        p1["custom_lists"] = lists(2, 1)
        store.set("custom_lists", lists(3, 1))
        sync.flush()
        assertEquals(setOf(1, 2, 3), items(p1["custom_lists"]))
        assertEquals(setOf(1, 2, 3), items(store.read("custom_lists")))
    }

    @Test
    fun `les réglages de la télé partent une fois par profil, puis le compte commande`() = runBlocking {
        val p2 = profiles.getValue("p2")
        // Un profil entièrement vide passe pour une panne : rien n'y part.
        p1[LIST] = list(1)
        p2[LIST] = list(2)
        store.save(FollowedSettings(language = "en", saver = 600))
        store.savePlayback(null, PlaybackPrefs(version = "VOSTFR"))
        link("p1")
        assertEquals(listOf("en", "true", "600", null), listOf("user_language", "screensaver_enabled", "screensaver_timeout", "playerAutoNextEpisodePref").map(p1::get))
        assertEquals("VOSTFR", FollowedSettings.read(p1).version)
        // Changé sur le site : suivi, même pour revenir à l'origine ou tout effacer.
        p1["user_language"] = "fr"
        p1["screensaver_enabled"] = "false"
        sync.pull(force = true)
        assertEquals("fr", UiPrefs.language(store.snapshot()))
        assertEquals(0, UiPrefs.screensaverSeconds(store.snapshot()))
        p1 -= listOf("screensaver_enabled", "screensaver_timeout")
        sync.pull(force = true)
        assertEquals(300, UiPrefs.screensaverSeconds(store.snapshot()))
        assertNull(p1["screensaver_enabled"])
        // Autre profil, jamais réglé : le choix d'avant la mise à jour, pas celui du premier.
        sync.switchProfile(LinkedProfile("p2", "B", null))
        sync.flush()
        assertEquals("en", p2["user_language"])
        assertEquals(600, UiPrefs.screensaverSeconds(store.snapshot()))
        sync.switchProfile(LinkedProfile("p1", "A", null))
        sync.flush()
        assertEquals("fr", UiPrefs.language(store.snapshot()))
        assertNull(p1["screensaver_enabled"])
    }

    @Test
    fun `un réglage changé sur la télé envoie seulement son champ, une panne n'efface rien`() = runBlocking {
        p1["subtitleStyle"] = """{"version":3,"color":"#ffffff","delay":2}"""
        link("p1")
        val scope = UiPrefs.playbackScope("u-p1", "p1")
        store.save(FollowedSettings(subtitles = UiPrefs.subtitleStyle(store.snapshot()).copy(color = "yellow"), autoplay = false))
        store.savePlayback(scope, UiPrefs.playback(store.snapshot(), scope).copy(audio = "en"))
        p1["subtitleStyle"] = """{"version":3,"color":"#ffffff","delay":2,"fontFamily":"lexend"}"""
        sync.flush()
        assertEquals(json.parseToJsonElement("""{"version":3,"color":"#ffe066","delay":2,"fontFamily":"lexend"}"""), json.parseToJsonElement(p1["subtitleStyle"]!!))
        assertEquals("false", p1["playerAutoNextEpisodePref"])
        assertNull("rien d'autre que l'audio n'a changé", p1["settings_source_priority_prefs"])
        dataBody = """{"data":{}}"""
        sync.pull(force = true)
        assertEquals(false, UiPrefs.autoplayNext(store.snapshot()))
        assertEquals("yellow", UiPrefs.subtitleStyle(store.snapshot()).color)
    }

    @Test
    fun `« Langue de la télé » ne suit pas le compte, la déconnexion garde les derniers réglages`() = runBlocking {
        p1 += mapOf("user_language" to "en", "screensaver_enabled" to "true", "screensaver_timeout" to "30", "watchPartyNickname" to "Léa")
        link("p1")
        assertEquals("en", UiPrefs.language(store.snapshot()))
        store.set(UiKeys.LANGUAGE, UiKeys.FOLLOW_TV)
        sync.flush()
        assertNull(UiPrefs.language(store.snapshot()))
        assertEquals("en", p1["user_language"])
        store.save(FollowedSettings(language = "fr"))
        sync.flush()
        assertEquals("fr", p1["user_language"])
        logout()
        val left = store.snapshot()
        assertEquals(listOf("fr", 30, null, null), listOf(UiPrefs.language(left), UiPrefs.screensaverSeconds(left), UiPrefs.partyName(left), left["user_language"]))
    }

    private companion object {
        const val LIST = "watchlist_movie"
        const val PROGRESS = "progress_1"
        fun progress(minute: Int) = """{"position":600.0,"duration":6000.0,"timestamp":"2026-10-15T10:0$minute:00Z"}"""

        /** DataStore n'accepte qu'une instance par fichier : le même dossier sert à tous les tests. */
        val dir = Files.createTempDirectory("movix-sync").toFile().apply { deleteOnExit() }
        val context: Context = object : ContextWrapper(null) {
            override fun getApplicationContext() = this
            override fun getFilesDir() = dir
        }
    }
}
