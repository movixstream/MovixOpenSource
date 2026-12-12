package com.movix.tv.player

import android.net.Uri
import androidx.media3.exoplayer.hls.playlist.DefaultHlsPlaylistParserFactory
import androidx.media3.exoplayer.hls.playlist.HlsMediaPlaylist
import androidx.media3.exoplayer.hls.playlist.HlsMultivariantPlaylist
import androidx.media3.exoplayer.hls.playlist.HlsPlaylist
import androidx.media3.exoplayer.hls.playlist.HlsPlaylistParserFactory
import androidx.media3.exoplayer.upstream.ParsingLoadable
import java.io.InputStream

/**
 * Sous-titres HLS déclarés par un fichier et non par une playlist.
 *
 * Certains masters (Bravo) écrivent
 * `#EXT-X-MEDIA:TYPE=SUBTITLES,URI="subs_fre.vtt"` : l'adresse mène droit au
 * fichier WebVTT. Media3 y attend une playlist et s'arrête sur une erreur de
 * lecture dès que la piste est choisie. Comme le site
 * (`rewriteCinepSubtitleUris`) et le relais du serveur (`vttwrap`), on lit à
 * la place une playlist d'un seul segment : le fichier lui-même.
 */
object DirectSubtitlePlaylists {
    /** Playlist d'un segment pour [url] si c'est un fichier de sous-titres (`.vtt`, `.srt`), sinon `null`. */
    fun wrapper(url: String): String? {
        val path = url.substringBefore('#').substringBefore('?').lowercase()
        if (!path.endsWith(".vtt") && !path.endsWith(".srt")) return null
        return "#EXTM3U\n" +
            "#EXT-X-VERSION:3\n" +
            "#EXT-X-TARGETDURATION:999999\n" +
            "#EXT-X-MEDIA-SEQUENCE:0\n" +
            "#EXTINF:999999.0,\n" +
            "$url\n" +
            "#EXT-X-ENDLIST\n"
    }
}

/** Lecteur de playlists HLS qui accepte un fichier de sous-titres là où une playlist est attendue. */
class DirectSubtitlePlaylistParserFactory(
    private val inner: HlsPlaylistParserFactory = DefaultHlsPlaylistParserFactory(),
) : HlsPlaylistParserFactory {
    override fun createPlaylistParser(): ParsingLoadable.Parser<HlsPlaylist> = Wrapping(inner.createPlaylistParser())

    override fun createPlaylistParser(
        multivariantPlaylist: HlsMultivariantPlaylist,
        previousMediaPlaylist: HlsMediaPlaylist?,
    ): ParsingLoadable.Parser<HlsPlaylist> = Wrapping(inner.createPlaylistParser(multivariantPlaylist, previousMediaPlaylist))

    private class Wrapping(private val parser: ParsingLoadable.Parser<HlsPlaylist>) : ParsingLoadable.Parser<HlsPlaylist> {
        override fun parse(uri: Uri, inputStream: InputStream): HlsPlaylist =
            parser.parse(uri, DirectSubtitlePlaylists.wrapper(uri.toString())?.byteInputStream() ?: inputStream)
    }
}
