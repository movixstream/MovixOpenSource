package com.movix.tv.player

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class DirectSubtitlePlaylistsTest {
    @Test
    fun subtitleFileBecomesAOneSegmentPlaylist() {
        // Master de Bravo relevé le 2026-12-12 : URI="subs_fre.vtt".
        val url = "https://cdn.example/film/subs_fre.vtt"
        val playlist = DirectSubtitlePlaylists.wrapper(url)!!
        assertTrue(playlist.startsWith("#EXTM3U\n"))
        assertTrue(playlist.endsWith("#EXT-X-ENDLIST\n"))
        // Un seul segment : le fichier lui-même.
        assertEquals(listOf(url), playlist.lines().filter { it.isNotEmpty() && !it.startsWith("#") })
    }

    @Test
    fun queryAndCaseDoNotHideTheFile() {
        assertTrue(DirectSubtitlePlaylists.wrapper("https://cdn.example/a/SUBS.VTT?token=1") != null)
        assertTrue(DirectSubtitlePlaylists.wrapper("https://cdn.example/a/subs.srt#x") != null)
    }

    @Test
    fun realPlaylistsAreLeftAlone() {
        assertNull(DirectSubtitlePlaylists.wrapper("https://cdn.example/film/subs/playlist.m3u8"))
        assertNull(DirectSubtitlePlaylists.wrapper("https://cdn.example/film/master.m3u8?file=subs.vtt"))
        assertNull(DirectSubtitlePlaylists.wrapper("https://relay.example/cinep-proxy?url=https%3A%2F%2Fcdn%2Fsubs.vtt&vttwrap=1"))
    }
}
