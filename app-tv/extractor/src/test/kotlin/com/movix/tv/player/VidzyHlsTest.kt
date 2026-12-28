package com.movix.tv.player

import org.junit.Assert.assertEquals
import org.junit.Test

class VidzyHlsTest {
    private val base = "https://u14.vidzy.org/hls/e77dd1f8d451"
    private val token = "s=LdjikcKNICzSIxWaUoK79w&e=1798505523"
    private val master = "$base/master.m3u8?$token"

    @Test
    fun copiesTheTokenToEveryChild() {
        assertEquals("$base/v_sd/index.m3u8?$token", VidzyHls.sign("$base/v_sd/index.m3u8", master))
        assertEquals("$base/a0/seg0001.ts?x=1&$token", VidzyHls.sign("$base/a0/seg0001.ts?x=1", master))
        assertEquals(master, VidzyHls.sign(master, master))
    }

    @Test
    fun neverGivesTheTokenToAnotherHost() {
        for (url in listOf(
            "https://cdn.example/hls/a.ts",
            "https://vidzy.org.example/hls/a.ts",
            "http://u14.vidzy.org/hls/a.ts",
            "https://u14.vidzy.org/hls2/a.ts",
        )) assertEquals(url, VidzyHls.sign(url, master))
    }

    @Test
    fun leavesOldLinksAlone() {
        val old = "https://v6.vidzy.cc/hls2/01/abc/master.m3u8?t=jeton&s=1&e=14400"
        val segment = "https://v6.vidzy.cc/hls2/01/abc/seg-1.ts"
        assertEquals(segment, VidzyHls.sign(segment, old))
    }
}
