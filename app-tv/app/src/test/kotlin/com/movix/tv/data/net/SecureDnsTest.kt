package com.movix.tv.data.net

import okhttp3.Dns
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.io.IOException
import java.net.Inet4Address
import java.net.InetAddress
import java.net.UnknownHostException

class SecureDnsTest {
    private val good = listOf(InetAddress.getByName("1.2.3.4"))
    private val asked = mutableListOf<String>()
    private var now = 1_000L

    private fun resolver(name: String, answer: () -> List<InetAddress>) = DnsChain.Resolver(name) {
        object : Dns {
            override fun lookup(hostname: String): List<InetAddress> {
                asked += name
                return answer()
            }
        }
    }

    private fun chain(cloudflare: () -> List<InetAddress>, ns0: () -> List<InetAddress>, ns1: () -> List<InetAddress> = ns0) =
        DnsChain(
            listOf(listOf(resolver("cf", cloudflare)), listOf(resolver("ns0", ns0), resolver("ns1", ns1))),
            system = object : Dns {
                override fun lookup(hostname: String): List<InetAddress> {
                    asked += "box"
                    return listOf(InetAddress.getByName("9.9.9.9"))
                }
            },
            clock = { now },
        )

    private val refused = { throw UnknownHostException("refusé") }
    private val unreachable = { throw UnknownHostException("x").apply { initCause(IOException("coupé")) } }

    @Test
    fun cloudflareAnswersAloneAndIsCached() {
        val dns = chain({ good }, { good })
        assertEquals(good, dns.lookup("movix.test"))
        assertEquals(good, dns.lookup("movix.test"))
        assertEquals(listOf("cf"), asked)
    }

    @Test
    fun nameRefusedByCloudflareIsAskedToFdn() {
        val dns = chain(refused, { good })
        assertEquals(good, dns.lookup("movix.test"))
        assertEquals(listOf("cf", "ns0"), asked)
        // Un refus ne met personne de côté.
        assertTrue(dns.paused().isEmpty())
    }

    @Test
    fun fakeBlockingAddressCountsAsRefused() {
        val dns = chain({ listOf(InetAddress.getByName("0.0.0.0")) }, { good })
        assertEquals(good, dns.lookup("movix.test"))
        assertEquals(listOf("cf", "ns0"), asked)
    }

    @Test
    fun unreachableResolversAreSetAsideForAMinute() {
        val dns = chain(unreachable, unreachable, { good })
        assertEquals(good, dns.lookup("a.test"))
        assertEquals(listOf("cf", "ns0", "ns1"), asked)
        assertEquals(listOf("cf", "ns0"), dns.paused())
        asked.clear()
        dns.lookup("b.test")
        assertEquals(listOf("ns1"), asked)
        asked.clear()
        now += 60_001
        dns.lookup("c.test")
        assertEquals(listOf("cf", "ns0", "ns1"), asked)
    }

    @Test
    fun systemIsTheLastResort() {
        val dns = chain(refused, refused)
        assertEquals("9.9.9.9", dns.lookup("box.lan").single().hostAddress)
        // Refusé par le premier serveur de FDN : le second dirait pareil.
        assertEquals(listOf("cf", "ns0", "box"), asked)
    }

    @Test
    fun ipv4FirstKeepsOnlyIpv4WhenPresent() {
        val v4 = InetAddress.getByName("1.2.3.4")
        val v6 = InetAddress.getByName("2001:db8::1")
        assertEquals(listOf(v4), SecureDns.ipv4First(listOf(v6, v4)))
        assertEquals(listOf(v6), SecureDns.ipv4First(listOf(v6)))
    }

    @Test
    fun literalAndLocalhostSkipResolvers() {
        assertEquals(listOf(InetAddress.getByName("10.0.0.2")), SecureDns.lookup("10.0.0.2"))
        assertTrue(SecureDns.lookup("localhost").isNotEmpty())
        chain({ good }, { good }).lookup("salon.local")
        assertEquals(listOf("box"), asked)
    }

    /**
     * Essai réel : chaque résolveur répond et sert à une vraie requête.
     * Lancer : `MOVIX_LIVE=1 ./gradlew :app:testDebugUnitTest --tests "*SecureDnsTest*"`.
     */
    @Test
    fun everyResolverAnswersForReal() {
        assumeTrue("MOVIX_LIVE=1 pour l'essai réel", System.getenv("MOVIX_LIVE") == "1")
        for (resolver in SecureDns.resolvers()) {
            val addresses = resolver.dns.lookup("movix.online")
            assertTrue(resolver.name, addresses.any { it is Inet4Address })
        }
        val client = OkHttpClient.Builder().dns(SecureDns).build()
        val code = client.newCall(Request.Builder().url("https://api.movix.men/").build()).execute().use { it.code }
        assertTrue("réponse HTTP attendue, reçu $code", code in 100..599)
        assertTrue(SecureDns.paused().isEmpty())
    }
}
