package com.movix.app.dns

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DnsMessageTest {
    private fun message(rcode: Int = 0, type: Int = 1, vararg ips: String): ByteArray {
        val name = byteArrayOf(5) + "Movix".toByteArray() + byteArrayOf(6) + "online".toByteArray() + byteArrayOf(0)
        var out = byteArrayOf(0, 0, 0x81.toByte(), (0x80 or rcode).toByte(), 0, 1, 0, ips.size.toByte(), 0, 0, 0, 0) +
            name + byteArrayOf(0, type.toByte(), 0, 1)
        for (ip in ips) {
            out += byteArrayOf(0xC0.toByte(), 12, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4) +
                ip.split('.').map { it.toInt().toByte() }.toByteArray()
        }
        return out
    }

    @Test
    fun realAddressIsAccepted() {
        assertFalse(DnsMessage.isRefused(message(ips = arrayOf("172.67.162.92"))))
        assertFalse(DnsMessage.isRefused(message(ips = arrayOf("0.0.0.0", "172.67.162.92"))))
    }

    @Test
    fun errorsAndFakeAddressesAreRefusals() {
        for (rcode in listOf(2, 3, 5)) assertTrue(DnsMessage.isRefused(message(rcode = rcode)))
        assertTrue(DnsMessage.isRefused(message()))
        assertTrue(DnsMessage.isRefused(message(ips = arrayOf("0.0.0.0"))))
        assertTrue(DnsMessage.isRefused(message(ips = arrayOf("127.0.0.1"))))
    }

    @Test
    fun missingIpv6OrHttpsRecordIsNormal() {
        assertFalse(DnsMessage.isRefused(message(type = 28)))
        assertFalse(DnsMessage.isRefused(message(type = 65)))
    }

    @Test
    fun truncatedMessagesNeverCrash() {
        val full = message(ips = arrayOf("172.67.162.92"))
        for (size in 0 until full.size) DnsMessage.isRefused(full.copyOf(size))
        for (size in 0 until full.size) DnsMessage.questionName(full.copyOf(size))
        assertTrue(DnsMessage.isRefused(full.copyOf(full.size - 1)))
        assertNull(DnsMessage.questionName(full.copyOf(15)))
    }

    @Test
    fun localNamesStayAtHome() {
        assertEquals("movix.online", DnsMessage.questionName(message()))
        assertFalse(DnsMessage.isLocalName("movix.online"))
        for (name in listOf("livebox", "tv.local", "box.lan", "1.1.168.192.in-addr.arpa")) assertTrue(name, DnsMessage.isLocalName(name))
    }
}
