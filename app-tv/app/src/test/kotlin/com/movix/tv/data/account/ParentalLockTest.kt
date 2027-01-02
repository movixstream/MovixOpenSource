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
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.boolean
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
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
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files

/** Code parental : cas partagés avec les autres télés, puis code du compte relié et compte délié. */
class ParentalLockTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/parental.json").readText()).jsonObject
    private val store = LocalStore(context, scope)
    private val server = MockWebServer()
    private val http = OkHttpClient()

    /** Code du compte, gardé par le serveur ; [answer] force sa réponse, [revoked] : session supprimée. */
    @Volatile private var accountCode: String? = null
    @Volatile private var answer: MockResponse? = null
    @Volatile private var revoked = false

    private fun dispatch(request: RecordedRequest): MockResponse {
        if (revoked) return MockResponse(code = 401)
        answer?.let { return it }
        val path = request.url.encodedPath
        if (request.method == "GET") {
            return MockResponse(body = """{"profiles":[{"id":"p","name":"Léa","ageRestriction":12},{"id":"q","name":"Noé"}],"parentalCode":${accountCode != null}}""")
        }
        val sent = request.body?.utf8()?.takeIf { it.isNotEmpty() }?.let { json.parseToJsonElement(it).jsonObject }
        val given = sent?.get("parentalCode")?.jsonPrimitive?.contentOrNull
        if (accountCode != null && given != accountCode) return refusal(403, if (given == null) "PARENTAL_CODE_REQUIRED" else "PARENTAL_CODE_WRONG")
        if (path == "/api/profiles/parental") accountCode = if (request.method == "DELETE") null else sent!!.getValue("code").jsonPrimitive.content
        return MockResponse(body = """{"success":true,"profile":{"id":"p","name":"Léa","ageRestriction":0}}""")
    }
    private fun refusal(status: Int, code: String?) = MockResponse(code = status, body = """{"success":false,"code":${code?.let { "\"$it\"" }}}""")

    private fun app() = server.url("/").let { url ->
        AccountManager(context, store, AccountApi(http, json, url), VipManager(MovixApi(http, json, url), scope, { null }, {}), json)
    }
    private val child = LinkPoll("approved", token = "t", userType = "oauth", userId = "u", profileId = "p", profile = LinkedProfile("p", "Léa", ageRestriction = 12))

    private fun each(rule: String, check: (JsonObject, String) -> Unit) =
        cases.getValue(rule).jsonArray.forEach { c -> c.jsonObject.let { check(it, it.getValue("name").jsonPrimitive.content) } }
    private fun JsonObject.int(key: String) = getValue(key).jsonPrimitive.int
    private fun JsonObject.limit(key: String) = getValue(key).jsonPrimitive.intOrNull
    private fun JsonObject.flag(key: String) = getValue(key).jsonPrimitive.boolean

    @Before
    fun clear() = runBlocking {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest) = this@ParentalLockTest.dispatch(request)
        }
        server.start()
        store.writeAll(store.snapshot().mapValues { null })
    }

    @After
    fun stop() {
        scope.cancel()
        server.close()
    }

    @Test
    fun `règles partagées`() {
        each("valid") { c, name -> assertEquals(name, c.flag("valid"), ParentalRules.isValid(c.getValue("code").jsonPrimitive.content)) }
        each("loosens") { c, name -> assertEquals(name, c.flag("loosens"), ParentalRules.loosens(c.limit("current"), c.int("target"))) }
        each("limitAfterSignOut") { c, name -> assertEquals(name, c.int("limit"), ParentalRules.limitAfterSignOut(c.limit("profile"), c.int("local"))) }
    }

    @Test
    fun `essais ratés et pause, appli relancée à chaque essai`() = each("attempts") { c, name ->
        runBlocking {
            ParentalLock(store).set("4821")
            c.getValue("tries").jsonArray.map { it.jsonObject }.forEach { t ->
                val lock = ParentalLock(store) { 1_000_000_000L + t.int("at") * 1000L }
                val outcome = lock.check(if (t.flag("right")) "4821" else "0000")
                assertEquals("$name, à ${t.int("at")} s", t.getValue("outcome").jsonPrimitive.content, outcome.name.lowercase())
            }
        }
    }

    @Test
    fun `le code n'est jamais gardé en clair et survit au redémarrage`() = runBlocking {
        ParentalLock(store).set("4821")
        assertFalse(Regex("\\b4821\\b").containsMatchIn(store.snapshot().toString()))
        val lock = ParentalLock(store).also { it.restore() }
        assertTrue(lock.locks(12))
        assertTrue(lock.locks(null))
        assertFalse(lock.locks(0))
        assertTrue(lock.guards(12, 0))
        assertFalse(lock.guards(12, 7))
        assertEquals(ParentalLock.Outcome.OK, lock.remove("4821"))
        assertFalse(lock.locks(12))
        assertFalse(ParentalLock(store).also { it.restore() }.hasCode.value)
    }

    @Test
    fun `compte délié, la limite reste seulement avec un code`() = runBlocking {
        val accounts = app()
        accounts.onLinked(child)
        accounts.logout(remote = false)
        assertEquals(0, accounts.limit.value)
        accounts.parental.set("4821")
        accounts.onLinked(child)
        accounts.logout(remote = false)
        assertEquals(12, accounts.limit.value)
        val restarted = app().also { it.restore() }
        assertEquals(12, restarted.limit.value)
        assertTrue(restarted.parental.locks(restarted.limit.value))
    }

    @Test
    fun `réponses du serveur, cas partagés`() = each("answers") { c, name ->
        runBlocking {
            answer = null
            accountCode = "4821"
            val accounts = app()
            accounts.onLinked(child)
            accounts.profiles()
            answer = refusal(c.int("status"), c.getValue("code").jsonPrimitive.contentOrNull)
            assertEquals(name, c.getValue("outcome").jsonPrimitive.content, accounts.parental.check("4821").name.lowercase())
        }
    }

    @Test
    fun `code du compte, appris avec les profils et vérifié par le serveur`() = runBlocking {
        accountCode = "4821"
        val accounts = app()
        accounts.onLinked(child)
        assertFalse(accounts.parental.hasCode.value)
        accounts.profiles()
        assertTrue(accounts.parental.ofAccount.value)
        assertTrue(accounts.parental.locks(12))
        assertEquals(ParentalLock.Outcome.WRONG, accounts.parental.check("0000"))
        assertEquals(ParentalLock.Outcome.OK, accounts.parental.check("4821"))
        assertFalse(Regex("\\b4821\\b").containsMatchIn(store.snapshot().toString()))
        val restarted = app().also { it.restore() }
        assertTrue(restarted.parental.ofAccount.value)
        assertTrue(restarted.parental.hasCode.value)
        accountCode = null
        accounts.profiles()
        assertFalse(accounts.parental.hasCode.value)
    }

    @Test
    fun `code créé, changé puis retiré depuis la télé, il vaut pour le compte`() = runBlocking {
        val accounts = app()
        accounts.onLinked(child)
        assertEquals(ParentalLock.Outcome.OK, accounts.parental.set("4821"))
        assertEquals("4821", accountCode)
        assertEquals(ParentalLock.Outcome.WRONG, accounts.parental.set("2468", "0000"))
        assertEquals(ParentalLock.Outcome.OK, accounts.parental.set("2468", "4821"))
        assertEquals("2468", accountCode)
        assertEquals(ParentalLock.Outcome.OK, accounts.parental.remove("2468"))
        assertEquals(null, accountCode)
        assertFalse(accounts.parental.hasCode.value)
    }

    @Test
    fun `liste des profils demandée avant la création du code, sa réponse en retard ne l'efface pas`() = runBlocking {
        val accounts = app()
        accounts.onLinked(child)
        val before = accounts.parental.version
        accounts.parental.set("4821")
        accounts.parental.noteAccountCode(false, before)
        assertTrue(accounts.parental.ofAccount.value)
        accounts.parental.noteAccountCode(false)
        assertFalse(accounts.parental.ofAccount.value)
    }

    @Test
    fun `code de la télé avant la liaison, gardé tant que le compte n'en a pas`() = runBlocking {
        val accounts = app()
        accounts.parental.set("4821")
        assertEquals(null, accountCode)
        accounts.onLinked(child)
        accounts.profiles()
        assertTrue(accounts.parental.hasCode.value)
        assertFalse(accounts.parental.ofAccount.value)
        assertEquals(ParentalLock.Outcome.OK, accounts.parental.check("4821"))
    }

    @Test
    fun `session supprimée, le dernier code donné protège encore la télé`() = runBlocking {
        accountCode = "4821"
        val accounts = app()
        accounts.onLinked(child)
        accounts.profiles()
        accounts.parental.check("4821")
        revoked = true
        accounts.profiles()
        assertEquals(null, accounts.current)
        assertEquals(12, accounts.limit.value)
        assertFalse(accounts.parental.ofAccount.value)
        assertEquals(ParentalLock.Outcome.OK, accounts.parental.check("4821"))
    }

    @Test
    fun `changements protégés, le code part au serveur et son absence se reconnaît`() = runBlocking {
        val accounts = app()
        accounts.onLinked(child)
        accounts.profiles()
        val other = LinkedProfile("q", "Noé")
        // Code créé entre-temps sur un autre appareil : la télé ne le connaît pas encore.
        accountCode = "4821"
        assertEquals(ProfileChange.CODE, accounts.setAgeLimit(0))
        assertTrue(accounts.parental.ofAccount.value)
        assertEquals(ProfileChange.CODE, accounts.createProfile("Zoé", 12).status)
        assertEquals(ProfileChange.CODE, accounts.updateProfile(child.profile!!, "Léa", "", 0).status)
        assertEquals(ProfileChange.CODE, accounts.deleteProfile(other))
        assertEquals(ProfileChange.CODE, accounts.deleteProfile(other, "0000"))
        assertEquals(ProfileChange.OK, accounts.setAgeLimit(0, "4821"))
        assertEquals(ProfileChange.OK, accounts.createProfile("Zoé", 12, parentalCode = "4821").status)
        assertEquals(ProfileChange.OK, accounts.updateProfile(child.profile!!, "Léa", "", 0, "4821").status)
        assertEquals(ProfileChange.OK, accounts.deleteProfile(other, "4821"))
    }

    private companion object {
        val dir: File = Files.createTempDirectory("movix-parental").toFile()
        val context = object : ContextWrapper(null) {
            override fun getApplicationContext(): Context = this
            override fun getFilesDir(): File = dir
        }
    }
}
