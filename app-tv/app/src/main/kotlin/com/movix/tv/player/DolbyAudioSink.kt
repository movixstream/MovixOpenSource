package com.movix.tv.player

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackParameters
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.ForwardingAudioSink
import com.movix.ffmpeg.Ac3Encoder
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Quand envoyer le son 5.1 en Dolby Digital plutôt qu'en PCM. */
enum class DolbyMode(val id: String?) {
    /** Seulement derrière une prise ARC ou eARC : ces télés réduisent souvent le PCM 5.1 en stéréo. */
    AUTO(null),
    ALWAYS("1"),
    NEVER("0");

    companion object {
        fun of(id: String?): DolbyMode = entries.firstOrNull { it.id == id } ?: AUTO
    }
}

/** Une trame Dolby Digital à la fois ; voir [Ac3Encoder]. */
interface DolbyEncoder {
    fun encode(pcm: ByteBuffer, output: ByteBuffer): Int
    fun close()
}

/**
 * Réencode le son 5.1 décodé par la télé (AAC de Vodix, par exemple) en Dolby
 * Digital, que la barre de son ou l'ampli reçoit tel quel.
 *
 * Tout le reste passe sans changement : stéréo, son déjà en Dolby ou DTS,
 * sortie qui refuse le Dolby Digital, et vitesse de lecture autre que ×1 (un
 * flux encodé ne s'accélère pas).
 */
class DolbyAudioSink(
    sink: AudioSink,
    private val wanted: () -> Boolean,
    private val openEncoder: (sampleRate: Int) -> DolbyEncoder? = ::openAc3,
) : ForwardingAudioSink(sink) {
    private var config: AudioSink.AudioSinkConfig? = null
    private var encoder: DolbyEncoder? = null
    private var encoderFailed = false
    private var speed = 1f
    private var parameters = PlaybackParameters.DEFAULT
    /** La vitesse a changé : choisir de nouveau entre PCM et Dolby avant le prochain son. */
    private var reconfigure = false

    private val pcm = ByteBuffer.allocateDirect(Ac3Encoder.PCM_FRAME_BYTES).order(ByteOrder.nativeOrder())
    private var pcmTimeUs = 0L
    private val encoded = ByteBuffer.allocateDirect(Ac3Encoder.MAX_FRAME_BYTES)
    private var encodedTimeUs = 0L
    private var encodedPending = false
    private var ending = false

    /** Tampon en cours de lecture et sa position de départ, pour dater chaque trame. */
    private var input: ByteBuffer? = null
    private var inputStart = 0
    /** Part déjà encodée du tampon dont la fin part en PCM. */
    private var resumedOffsetUs = 0L

    override fun getFormatSupport(format: Format): Int {
        val support = super.getFormatSupport(format)
        // FFmpeg sort en virgule flottante s'il le peut ; l'encodeur veut du 16 bits.
        return if (format.pcmEncoding == C.ENCODING_PCM_FLOAT && support == AudioSink.SINK_FORMAT_SUPPORTED_DIRECTLY &&
            convertible(format.buildUpon().setPcmEncoding(C.ENCODING_PCM_16BIT).build())
        ) AudioSink.SINK_FORMAT_SUPPORTED_WITH_TRANSCODING else support
    }

    override fun configure(config: AudioSink.AudioSinkConfig) {
        this.config = config
        applyConfig(config)
    }

    private fun applyConfig(config: AudioSink.AudioSinkConfig) {
        clearBuffers()
        reconfigure = false
        closeEncoder()
        if (config.outputChannelMapping == null && convertible(config.format)) {
            encoder = openEncoder(config.format.sampleRate)
            encoderFailed = encoder == null
        }
        val target = if (encoder == null) config
        else AudioSink.AudioSinkConfig.Builder(dolbyFormat(config.format.sampleRate))
            .setTimeline(config.timeline)
            .setMediaPeriodId(config.mediaPeriodId)
            .build()
        super.configure(target)
    }

    private fun convertible(format: Format): Boolean =
        !encoderFailed && speed == 1f &&
            format.sampleMimeType == MimeTypes.AUDIO_RAW && format.pcmEncoding == C.ENCODING_PCM_16BIT &&
            format.channelCount == Ac3Encoder.CHANNELS && format.sampleRate == SAMPLE_RATE &&
            wanted() && super.supportsFormat(dolbyFormat(format.sampleRate))

    override fun handleBuffer(buffer: ByteBuffer, presentationTimeUs: Long, encodedAccessUnitCount: Int): Boolean {
        // Une trame déjà donnée à la sortie doit y passer en entier d'abord.
        if (!drainEncoded()) return false
        if (reconfigure) {
            // Le reste d'un tampon entamé repart dans le nouveau format, à sa date.
            val offsetUs = if (input === buffer) durationUs(buffer.position() - inputStart) else 0L
            config?.let { applyConfig(it); super.setPlaybackParameters(parameters) }
            if (offsetUs > 0 && encoder == null) resumedOffsetUs = offsetUs
        }
        if (encoder == null) {
            val done = super.handleBuffer(buffer, presentationTimeUs + resumedOffsetUs, encodedAccessUnitCount)
            if (done) resumedOffsetUs = 0L
            return done
        }
        if (input !== buffer) {
            input = buffer
            inputStart = buffer.position()
        }
        while (buffer.hasRemaining()) {
            if (pcm.position() == 0) pcmTimeUs = presentationTimeUs + durationUs(buffer.position() - inputStart)
            val count = minOf(buffer.remaining(), pcm.remaining())
            val part = buffer.duplicate().apply { limit(position() + count) }
            pcm.put(part)
            buffer.position(buffer.position() + count)
            if (!pcm.hasRemaining()) {
                encodeFrame()
                if (reconfigure) return handleBuffer(buffer, presentationTimeUs, encodedAccessUnitCount)
                if (!drainEncoded()) return false
            }
        }
        input = null
        return true
    }

    private fun encodeFrame() {
        pcm.clear()
        encoded.clear()
        val size = encoder?.encode(pcm, encoded) ?: -1
        pcm.clear()
        if (size <= 0) {
            // Encodeur en panne : le son continue en PCM.
            encoderFailed = true
            reconfigure = true
            return
        }
        encoded.limit(size)
        encodedTimeUs = pcmTimeUs
        encodedPending = true
    }

    /** `true` quand la sortie a pris toute la trame en attente. */
    private fun drainEncoded(): Boolean {
        if (!encodedPending) return true
        if (!super.handleBuffer(encoded, encodedTimeUs, 1)) return false
        encodedPending = false
        return true
    }

    override fun playToEndOfStream() {
        if (encoder != null && !ending) {
            ending = true
            if (pcm.position() > 0 && !encodedPending) {
                while (pcm.hasRemaining()) pcm.put(0)
                encodeFrame()
            }
        }
        if (drainEncoded()) super.playToEndOfStream()
    }

    override fun isEnded(): Boolean {
        if (ending && encodedPending) {
            // Le lecteur n'appelle `playToEndOfStream` qu'une fois : la fin part d'ici.
            runCatching { playToEndOfStream() }.onFailure { encodedPending = false }
        }
        return !encodedPending && super.isEnded()
    }

    override fun setPlaybackParameters(playbackParameters: PlaybackParameters) {
        val before = speed
        parameters = playbackParameters
        speed = playbackParameters.speed
        super.setPlaybackParameters(playbackParameters)
        val format = config?.format ?: return
        if (before != speed) reconfigure = convertible(format) != (encoder != null)
    }

    override fun handleDiscontinuity() {
        if (!encodedPending) pcm.clear()
        super.handleDiscontinuity()
    }

    override fun flush() {
        clearBuffers()
        super.flush()
    }

    override fun reset() {
        clearBuffers()
        closeEncoder()
        super.reset()
    }

    override fun release() {
        closeEncoder()
        super.release()
    }

    private fun clearBuffers() {
        pcm.clear()
        encodedPending = false
        ending = false
        input = null
        resumedOffsetUs = 0L
    }

    private fun closeEncoder() {
        encoder?.close()
        encoder = null
    }

    companion object {
        private const val SAMPLE_RATE = 48_000
        private const val BYTES_PER_SECOND = SAMPLE_RATE * Ac3Encoder.CHANNELS * 2L
        /** Débit maximal du format, accepté par l'ARC. */
        private const val BIT_RATE = 640_000

        private fun durationUs(bytes: Int): Long = bytes * 1_000_000L / BYTES_PER_SECOND

        private fun dolbyFormat(sampleRate: Int): Format = Format.Builder()
            .setSampleMimeType(MimeTypes.AUDIO_AC3)
            .setChannelCount(Ac3Encoder.CHANNELS)
            .setSampleRate(sampleRate)
            .build()

        private fun openAc3(sampleRate: Int): DolbyEncoder? = Ac3Encoder.open(sampleRate, BIT_RATE)?.let { ac3 ->
            object : DolbyEncoder {
                override fun encode(pcm: ByteBuffer, output: ByteBuffer) = ac3.encode(pcm, output)
                override fun close() = ac3.close()
            }
        }

        /** Une barre de son ou un ampli est branché sur la prise ARC ou eARC de la télé. */
        fun behindArc(context: Context): Boolean {
            val audio = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager ?: return false
            return audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any {
                it.type == AudioDeviceInfo.TYPE_HDMI_ARC || it.type == AudioDeviceInfo.TYPE_HDMI_EARC
            }
        }
    }
}
