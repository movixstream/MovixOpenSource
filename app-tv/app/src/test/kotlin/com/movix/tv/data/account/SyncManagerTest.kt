package com.movix.tv.data.account

import android.content.Context
import android.content.ContextWrapper
import com.movix.tv.data.local.LocalStore
import com.movix.tv.data.movix.MovixApi
import com.movix.tv.data.movix.VipManager
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Before
import org.junit.Test
import java.nio.file.Files

/** Synchronisation de bout en bout, face à un petit serveur qui applique les opérations comme `/api/sync`. */
class SyncManagerTest {
    private val json = Json { ignoreUnknownKeys = true; explicitNulls = false }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val server = MockWebServer()

    /** Données de chaque profil sur le serveur. */
    private val profiles = mutableMapOf("p1" to mutableMapOf<String, String>(), "p2" to mutableMapOf())
    @Volatile private var offline = false
    @Volatile private var dataBody: String? = null
    /** Appelé pendant un tirage, une fois les données lues et avant la réponse. */
    @Volatile private var duringPull: (() -> Unit)? = null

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
                    val body = json.parseToJsonElement(request.body!!.utf8()).jsonObject
                    val data = profiles.getValue(body.getValue("profileId").jsonPrimitive.content)
                    body.getValue("ops").jsonArray.forEach { apply(data, it.jsonObject) }
                    return MockResponse(body = "{}")
                }
                val data = profiles.getValue(path.split('/')[3])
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
        accounts = AccountManager(context, store, api, VipManager(MovixApi(http, json, server.url("/")), scope, { null }, {}), json)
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
            else -> error(name)
        }
    }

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
    fun `un retrait fait avant une déconnexion hors ligne part au retour sur le même compte`() = runBlocking {
        p1[LIST] = list(1, 2)
        link("p1")
        offline = true
        store.set(LIST, list(2))
        logout()
        startApp()
        offline = false
        link("p1")
        assertEquals(setOf(2), ids(p1[LIST]))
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
