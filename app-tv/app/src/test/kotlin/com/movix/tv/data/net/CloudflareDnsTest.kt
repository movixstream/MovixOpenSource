package com.movix.tv.data.net

import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import java.net.Inet4Address
import java.net.InetAddress

class CloudflareDnsTest {
    @Test
    fun ipv4FirstKeepsOnlyIpv4WhenPresent() {
        val v4 = InetAddress.getByName("1.2.3.4")
        val v6 = InetAddress.getByName("2001:db8::1")
        assertEquals(listOf(v4), CloudflareDns.ipv4First(listOf(v6, v4)))
        assertEquals(listOf(v6), CloudflareDns.ipv4First(listOf(v6)))
    }

    @Test
    fun literalAndLocalhostSkipCloudflare() {
        assertEquals(listOf(InetAddress.getByName("10.0.0.2")), CloudflareDns.lookup("10.0.0.2"))
        assertTrue(CloudflareDns.lookup("localhost").isNotEmpty())
    }

    /**
     * Essai réel : la résolution passe par Cloudflare et sert à une vraie requête.
     * Lancer : `MOVIX_LIVE=1 ./gradlew :app:testDebugUnitTest --tests "*CloudflareDnsTest*"`.
     */
    @Test
    fun resolvesThroughCloudflare() {
        assumeTrue("MOVIX_LIVE=1 pour l'essai réel", System.getenv("MOVIX_LIVE") == "1")
        val addresses = CloudflareDns.lookup("cloudflare.com")
        assertTrue(addresses.isNotEmpty() && addresses.all { it is Inet4Address })
        assertFalse("Cloudflare injoignable, repli sur le DNS du système", CloudflareDns.paused())
        val client = OkHttpClient.Builder().dns(CloudflareDns).build()
        val code = client.newCall(Request.Builder().url("https://api.movix.men/").build()).execute().use { it.code }
        assertTrue("réponse HTTP attendue, reçu $code", code in 100..599)
    }
}
