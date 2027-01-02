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
import kotlinx.serialization.json.int
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.io.File
import java.nio.file.Files

/** Code parental : cas partagés avec les autres télés, puis compte délié. */
class ParentalLockTest {
    private val json = Json { ignoreUnknownKeys = true }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val cases = json.parseToJsonElement(File("../../tests/fixtures/parental.json").readText()).jsonObject
    private val store = LocalStore(context, scope)

    private fun each(rule: String, check: (JsonObject, String) -> Unit) =
        cases.getValue(rule).jsonArray.forEach { c -> c.jsonObject.let { check(it, it.getValue("name").jsonPrimitive.content) } }
    private fun JsonObject.int(key: String) = getValue(key).jsonPrimitive.int
    private fun JsonObject.limit(key: String) = getValue(key).jsonPrimitive.intOrNull
    private fun JsonObject.flag(key: String) = getValue(key).jsonPrimitive.boolean

    @Before
    fun clear() = runBlocking { store.writeAll(store.snapshot().mapValues { null }) }

    @After
    fun stop() = scope.cancel()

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
        lock.remove()
        assertFalse(lock.locks(12))
        assertFalse(ParentalLock(store).also { it.restore() }.hasCode.value)
    }

    @Test
    fun `compte délié, la limite reste seulement avec un code`() = runBlocking {
        val url = "http://localhost:1/".toHttpUrl()
        val http = OkHttpClient()
        fun app() = AccountManager(context, store, AccountApi(http, json, url), VipManager(MovixApi(http, json, url), scope, { null }, {}), json)
        val child = LinkPoll("approved", token = "t", userType = "oauth", userId = "u", profileId = "p", profile = LinkedProfile("p", "Léa", ageRestriction = 12))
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

    private companion object {
        val dir: File = Files.createTempDirectory("movix-parental").toFile()
        val context = object : ContextWrapper(null) {
            override fun getApplicationContext(): Context = this
            override fun getFilesDir(): File = dir
        }
    }
}
