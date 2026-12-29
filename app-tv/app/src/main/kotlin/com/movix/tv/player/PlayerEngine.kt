package com.movix.tv.player

import android.content.Context
import android.net.Uri
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.source.MediaSource
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import com.movix.tv.data.movix.StreamKind
import okhttp3.OkHttpClient

/**
 * Fabrique du lecteur, partagée par toute l'appli.
 *
 * Chaîne réseau d'une requête du lecteur (manifeste, segments, clés) :
 * OkHttp (DNS chiffré de Cloudflare, voir `CloudflareDns`),
 * libcurl-impersonate pour Fsvid/Vidzy ([CurlImpersonateDataSource], même
 * DNS) → en-têtes par hôte ([MediaHeaders]) →
 * déballage des segments PNG+MPEG-TS ([PngTsDataSource]) et retrait des blocs
 * des segments Vodix ([VodixBlocksDataSource]).
 */
class PlayerEngine(private val context: Context, private val http: OkHttpClient, private val lowRam: Boolean) {
    private fun upstream(): DataSource.Factory {
        val okHttp = OkHttpDataSource.Factory(playbackHttp)
        // Fsvid/Vidzy : profil Chrome complet ; OkHttp si la bibliothèque manque.
        val impersonated = if (CurlImpersonate.available) CurlImpersonateDataSource.Factory(context) else okHttp
        return HostRoutingDataSource.Factory(
            okHttp,
            impersonated,
            HostRoutingDataSource::needsBrowserImpersonation,
        )
    }

    private val playbackHttp: OkHttpClient by lazy {
        http.newBuilder().cookieJar(PlaybackCookieJar).addInterceptor(ManualGzipInterceptor).build()
    }

    /**
     * Usine de `DataSource` pour la source [sourceUrl] : [baseHeaders] + règles
     * par hôte sur chaque requête, et jeton de Vidzy ([VidzyHls]).
     */
    private fun dataSourceFactory(sourceUrl: String, baseHeaders: Map<String, String>): DataSource.Factory {
        val resolving = ResolvingDataSource.Factory(upstream()) { spec ->
            val url = spec.uri.toString()
            val signedUrl = VidzyHls.sign(url, sourceUrl)
            val signed = if (signedUrl == url) spec else spec.withUri(Uri.parse(signedUrl))
            val headers = MediaHeaders.apply(signedUrl, baseHeaders + spec.httpRequestHeaders)
            if (headers == spec.httpRequestHeaders) signed else signed.withRequestHeaders(headers)
        }
        return VodixBlocksDataSource.Factory(PngTsDataSource.Factory(resolving))
    }

    /** [dolby] : quand réencoder le son 5.1 en Dolby Digital ([DolbyAudioSink]) ; jamais pour les bandes-annonces. */
    fun newPlayer(audioLanguages: List<String> = listOf("fr", "fre", "fra"), dolby: DolbyMode = DolbyMode.NEVER): ExoPlayer {
        // Buffer plafonné en octets : sur 1 Go de RAM, un flux 1080p remplit
        // 50 s de tampon (≈ 60 Mo) et le système tue l'appli.
        val loadControl = DefaultLoadControl.Builder()
            .setTargetBufferBytes(if (lowRam) 16 * 1024 * 1024 else 48 * 1024 * 1024)
            .setPrioritizeTimeOverSizeThresholds(false)
            .setBufferDurationsMs(15_000, if (lowRam) 30_000 else 50_000, 1_500, 3_000)
            .build()
        val trackSelector = DefaultTrackSelector(context).apply {
            parameters = buildUponParameters()
                // Jamais plus que l'écran : décoder du 4K pour un écran 1080p
                // sature les petits SoC.
                .setViewportSizeToPhysicalDisplaySize(true)
                // Langue audio des réglages de lecture (français par défaut).
                .setPreferredAudioLanguages(*audioLanguages.toTypedArray())
                .build()
        }
        // FFmpeg (module ffmpeg/) seulement après le décodeur du système et le
        // passage direct vers l'ampli : le Dolby/DTS sort alors en PCM.
        val renderers = object : DefaultRenderersFactory(context) {
            override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink? {
                val sink = super.buildAudioSink(context, enableFloatOutput, enableAudioTrackPlaybackParams)
                if (sink == null || dolby == DolbyMode.NEVER) return sink
                return DolbyAudioSink(sink, { dolby == DolbyMode.ALWAYS || DolbyAudioSink.behindArc(context) })
            }
        }
            .setEnableDecoderFallback(true)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON)
        return ExoPlayer.Builder(context, renderers)
            .setLoadControl(loadControl)
            .setTrackSelector(trackSelector)
            .setAudioAttributes(AudioAttributes.Builder().setUsage(C.USAGE_MEDIA).setContentType(C.AUDIO_CONTENT_TYPE_MOVIE).build(), true)
            .setHandleAudioBecomingNoisy(true)
            .build()
    }

    /**
     * Bande-annonce YouTube : image et son en deux fichiers lus ensemble, ou un
     * seul fichier. OkHttp direct : ni en-têtes Movix ni déballage PNG.
     */
    fun trailerSource(videoUrl: String, audioUrl: String?, hls: Boolean, userAgent: String): MediaSource {
        val upstream = OkHttpDataSource.Factory(http).setUserAgent(userAgent)
        if (hls) {
            return androidx.media3.exoplayer.hls.HlsMediaSource.Factory(upstream)
                .createMediaSource(MediaItem.Builder().setUri(videoUrl).setMimeType(MimeTypes.APPLICATION_M3U8).build())
        }
        // Par morceaux : le CDN de YouTube refuse les requêtes « jusqu'à la fin » (403).
        val factory = androidx.media3.exoplayer.source.ProgressiveMediaSource.Factory(ChunkedDataSource.Factory(upstream))
        val video = factory.createMediaSource(MediaItem.fromUri(videoUrl))
        return if (audioUrl == null) video
        else androidx.media3.exoplayer.source.MergingMediaSource(video, factory.createMediaSource(MediaItem.fromUri(audioUrl)))
    }

    /** Source Media3 : type imposé (les URL du relais n'ont pas d'extension). */
    fun mediaSource(url: String, kind: StreamKind, headers: Map<String, String> = emptyMap()): MediaSource {
        val item = MediaItem.Builder()
            .setUri(url)
            .setMimeType(if (kind == StreamKind.HLS) MimeTypes.APPLICATION_M3U8 else null)
            .build()
        if (kind == StreamKind.HLS) {
            // Retard de départ des pistes fMP4, ignoré par Media3 : son
            // français de Vodix 2 s en avance sinon ([EditListHlsExtractorFactory]).
            return androidx.media3.exoplayer.hls.HlsMediaSource.Factory(dataSourceFactory(url, headers))
                .setExtractorFactory(EditListHlsExtractorFactory())
                // Sous-titres donnés par un fichier .vtt au lieu d'une playlist (Bravo).
                .setPlaylistParserFactory(DirectSubtitlePlaylistParserFactory())
                .createMediaSource(item)
        }
        return DefaultMediaSourceFactory(dataSourceFactory(url, headers)).createMediaSource(item)
    }
}
