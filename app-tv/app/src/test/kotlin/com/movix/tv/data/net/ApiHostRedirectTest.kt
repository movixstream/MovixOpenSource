package com.movix.tv.data.net

import android.content.ContextWrapper
import android.content.SharedPreferences
import com.movix.tv.data.movix.MovixApi
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Before
import org.junit.Test
import java.io.IOException
import java.lang.reflect.Proxy
import java.net.InetAddress
import java.net.UnknownHostException
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Un domaine de l'API qui redirige vers un autre domaine est remplacé, comme
 * un domaine en panne. Seuls les domaines de [moved] et [good] existent.
 */
class ApiHostRedirectTest {
    private val server = MockWebServer()
    private val moved = mutableSetOf("api.movix.miami")
    private val good = mutableSetOf("api.movix.luxe", "ailleurs.test")
    /** Réponse de movix.online, injoignable si elle est vide. */
    private var announced = ""
    private val hostsWithKey = CopyOnWriteArrayList<String>()

    @Before
    fun setUp() {
        server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val host = request.url.host
                if (host == "movix.online") return MockResponse(body = announced)
                if (request.headers["x-access-key"] != null) hostsWithKey += host
                return if (host in moved) {
                    MockResponse.Builder().code(302).setHeader("Location", "http://ailleurs.test:${server.port}/").build()
                } else {
                    MockResponse.Builder().apply { if (request.method != "HEAD") body("""{"vip":true}""") }.build()
                }
            }
        }
        server.start()
    }

    @After
    fun tearDown() = server.close()

    /** Les sondes du résolveur partent en https : elles sont ramenées au serveur local, redirections comprises. */
    private val base = OkHttpClient.Builder()
        .dns(object : Dns {
            override fun lookup(hostname: String): List<InetAddress> =
                if (hostname in moved || hostname in good || hostname == "movix.online" && announced.isNotEmpty()) listOf(InetAddress.getLoopbackAddress()) else throw UnknownHostException(hostname)
        })
        .addInterceptor { chain ->
            val url = chain.request().url.newBuilder().scheme("http").port(server.port).build()
            chain.proceed(chain.request().newBuilder().url(url).build())
        }
        .build()

    private fun resolver(kept: String?): ApiHostResolver {
        val editor = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences.Editor::class.java)) { self, method, _ ->
            if (method.returnType == SharedPreferences.Editor::class.java) self else null
        }
        val prefs = Proxy.newProxyInstance(javaClass.classLoader, arrayOf(SharedPreferences::class.java)) { _, method, _ ->
            when (method.name) { "edit" -> editor; "getString" -> kept; else -> null }
        } as SharedPreferences
        val context = object : ContextWrapper(null) {
            override fun getSharedPreferences(name: String?, mode: Int) = prefs
        }
        return ApiHostResolver(context, base, Json)
    }

    private fun api(hosts: ApiHostResolver) = MovixApi(
        base.newBuilder().addInterceptor(ApiHostInterceptor(hosts)).build(),
        Json,
        "http://api.movix.men:${server.port}/".toHttpUrl(),
    )

    @Test
    fun aDomainThatRedirectsIsReplaced() {
        val hosts = resolver(kept = "api.movix.miami")
        assertEquals(true, runBlocking { api(hosts).checkVip("VIP-essai") }.vip)
        assertEquals(listOf("api.movix.miami", "api.movix.luxe"), hostsWithKey)
        assertEquals("api.movix.luxe", hosts.current())
    }

    @Test
    fun searchSkipsADomainThatRedirects() = assertEquals("api.movix.luxe", resolver(kept = null).current())

    /** Tous redirigent : la clé ne va jamais ailleurs. */
    @Test
    fun allDomainsRedirect() {
        moved += "api.movix.luxe"
        good -= "api.movix.luxe"
        assertThrows(IOException::class.java) { runBlocking { api(resolver(kept = "api.movix.miami")).checkVip("VIP-essai") } }
        assertEquals(listOf("api.movix.miami"), hostsWithKey)
    }

    /** Un domaine qui renvoie ailleurs n'est jamais retenu, même seul. */
    @Test
    fun aRedirectingDomainIsNeverKept() {
        good -= "api.movix.luxe"
        val hosts = resolver(kept = "api.movix.miami")
        assertThrows(IOException::class.java) { runBlocking { api(hosts).checkVip("VIP-essai") } }
        assertEquals("api.movix.men", hosts.current())
        assertEquals("api.movix.men", resolver(kept = null).current())
    }

    private fun announce(vararg domains: String) {
        announced = domains.joinToString(",", """{"active":[""", "]}") { """{"url":"https://$it"}""" }
    }

    /** Domaine inconnu : proposé, jamais utilisé avant l'accord. */
    @Test
    fun anUnknownDomainWaitsForConsent() {
        announce("inconnu.test")
        good += "api.inconnu.test"
        val hosts = resolver(kept = "api.inconnu.test")
        assertEquals("api.movix.luxe", hosts.current())
        assertEquals("inconnu.test", hosts.proposed.value)
        assertEquals(true, runBlocking { api(hosts).checkVip("VIP-essai") }.vip)
        assertEquals(listOf("api.movix.luxe"), hostsWithKey)
        hosts.accept("inconnu.test")
        assertEquals("api.inconnu.test", hosts.current())
        assertEquals(null, hosts.proposed.value)
    }

    @Test
    fun aRefusedDomainIsNotProposedAgain() {
        announce("inconnu.test")
        good += "api.inconnu.test"
        val hosts = resolver(kept = null)
        hosts.current()
        hosts.refuse("inconnu.test")
        hosts.refresh(failed = "api.movix.luxe")
        assertEquals(null, hosts.proposed.value)
    }

    /** Une adresse connue est encore annoncée et répond : rien à demander. */
    @Test
    fun nothingIsAskedWhileAKnownDomainIsAnnounced() {
        announce("inconnu.test", "movix.luxe")
        good += "api.inconnu.test"
        val hosts = resolver(kept = null)
        assertEquals("api.movix.luxe", hosts.current())
        assertEquals(null, hosts.proposed.value)
    }
}
