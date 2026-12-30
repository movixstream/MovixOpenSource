package com.movix.tv.ui.live

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.VideoSize
import androidx.media3.exoplayer.ExoPlayer
import com.movix.tv.AppContainer
import com.movix.tv.data.live.LiveChannel
import com.movix.tv.data.live.LiveServer
import com.movix.tv.data.live.LiveStream
import com.movix.tv.data.local.UiKeys
import com.movix.tv.data.movix.StreamKind
import com.movix.tv.player.DolbyMode
import com.movix.tv.player.qualityLabel
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

enum class LivePhase { LOADING, PLAYING, FAILED }

/** Sans image au bout de ce délai, le serveur laisse la place au suivant. */
private const val PATIENCE_MS = 12_000L
/** Plus rien d'autre à essayer : un serveur endormi met parfois ce temps à répondre. */
private const val LAST_PATIENCE_MS = 25_000L
/** Le son joue depuis ce temps sans image : elle ne viendra pas. */
private const val BLIND_MS = 4_000L
/** Coupures réparées sur place avant de changer de serveur. */
private const val REPAIRS = 2

/** Lecture d'une chaîne : ses serveurs essayés l'un après l'autre, et le zapping (mêmes règles que `player/live.ts` de LG). */
@Stable
class LiveController(private val container: AppContainer, private val scope: CoroutineScope, private val channels: List<LiveChannel>, first: LiveChannel) : Player.Listener {
    val player: ExoPlayer = container.playerEngine.newPlayer(dolby = DolbyMode.of(container.store.values.value[UiKeys.DOLBY_51]))
    var phase by mutableStateOf(LivePhase.LOADING); private set
    var channel by mutableStateOf(first); private set
    var servers by mutableStateOf<List<LiveServer>>(emptyList()); private set
    var server by mutableStateOf<LiveServer?>(null); private set
    var buffering by mutableStateOf(false); private set
    var paused by mutableStateOf(false); private set
    var isPlaying by mutableStateOf(false); private set
    var quality by mutableStateOf<String?>(null); private set
    var aspect by mutableFloatStateOf(16f / 9f); private set

    private val tried = mutableSetOf<String>()
    private var attempt: Job? = null
    private var blind: Job? = null
    private var repairs = 0
    private var suspended = false

    init {
        player.addListener(this)
        open(first)
    }

    fun open(channel: LiveChannel) {
        this.channel = channel
        servers = channel.servers
        server = null
        tried.clear()
        play(null)
    }

    fun choose(server: LiveServer) {
        tried.clear()
        play(server)
    }

    /** Chaîne d'avant (-1) ou d'après (+1), en boucle. */
    fun zap(way: Int) {
        if (channels.size < 2) return
        open(channels[(channels.indexOfFirst { it.id == channel.id } + way).mod(channels.size)])
    }

    fun toggle() {
        if (player.playWhenReady) return player.pause()
        // Le direct reprend au présent.
        player.seekToDefaultPosition()
        player.play()
    }

    /** Écran éteint ou autre appli : la chaîne est coupée, puis rouverte au retour. */
    fun suspend() {
        if (suspended) return
        suspended = true
        stop()
    }

    fun resume() {
        if (!suspended) return
        suspended = false
        if (phase != LivePhase.FAILED) server?.let(::choose) ?: play(null)
    }

    fun release() {
        stop()
        player.release()
    }

    private fun stop() {
        attempt?.cancel()
        blind?.cancel()
        blind = null
        player.stop()
        player.clearMediaItems()
    }

    /** Essaie [chosen], puis chaque serveur pas encore essayé, jusqu'à la première image ([onRenderedFirstFrame]). */
    private fun play(chosen: LiveServer?) {
        stop()
        phase = LivePhase.LOADING
        quality = null
        repairs = 0
        attempt = scope.launch {
            // Rencontre : ses serveurs viennent avec leurs flux.
            if (servers.isEmpty()) servers = streams(channel.id).mapIndexed { i, s -> LiveServer(i.toString(), s.title, s) }
            var next = chosen
            while (true) {
                val at = next ?: servers.firstOrNull { it.id !in tried } ?: break
                next = null
                server = at
                tried += at.id
                val stream = at.stream ?: streams(at.id).firstOrNull() ?: continue
                player.setMediaSource(container.playerEngine.mediaSource(stream.url, StreamKind.HLS, stream.headers))
                player.prepare()
                player.play()
                delay(if (servers.all { it.id in tried }) LAST_PATIENCE_MS else PATIENCE_MS)
                blind?.cancel()
                blind = null
                player.stop()
            }
            phase = LivePhase.FAILED
        }
    }

    private suspend fun streams(id: String): List<LiveStream> = try {
        container.live.streams(id)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        android.util.Log.w("MovixLive", "flux de $id illisible : $e")
        emptyList()
    }

    override fun onRenderedFirstFrame() {
        if (phase != LivePhase.LOADING) return
        attempt?.cancel()
        blind?.cancel()
        blind = null
        phase = LivePhase.PLAYING
    }

    override fun onIsPlayingChanged(isPlaying: Boolean) {
        this.isPlaying = isPlaying
        if (isPlaying && phase == LivePhase.LOADING && blind == null) blind = scope.launch { delay(BLIND_MS); blind = null; play(null) }
    }

    override fun onPlayWhenReadyChanged(playWhenReady: Boolean, reason: Int) { paused = !playWhenReady }

    override fun onPlaybackStateChanged(playbackState: Int) { buffering = playbackState == Player.STATE_BUFFERING }

    override fun onVideoSizeChanged(videoSize: VideoSize) {
        if (videoSize.width <= 0 || videoSize.height <= 0) return
        aspect = videoSize.width * videoSize.pixelWidthHeightRatio / videoSize.height
        quality = qualityLabel(videoSize.width, videoSize.height)
    }

    override fun onPlayerError(error: PlaybackException) {
        android.util.Log.w("MovixLive", "serveur ${server?.id} : ${error.errorCodeName}")
        if (phase == LivePhase.PLAYING) {
            if (repairs++ < REPAIRS) {
                player.seekToDefaultPosition()
                player.prepare()
                return
            }
            // Coupée après avoir marché : les serveurs déjà essayés ont droit à un nouvel essai.
            tried.clear()
            server?.let { tried += it.id }
        }
        play(null)
    }
}
