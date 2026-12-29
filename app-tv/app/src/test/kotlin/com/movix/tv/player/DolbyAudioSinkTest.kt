package com.movix.tv.player

import androidx.media3.common.C
import androidx.media3.common.Format
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackParameters
import androidx.media3.exoplayer.audio.AudioSink
import com.movix.ffmpeg.Ac3Encoder
import java.lang.reflect.Proxy
import java.nio.ByteBuffer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DolbyAudioSinkTest {
    private data class Write(val mime: String?, val timeUs: Long, val bytes: Int)

    /** Fausse sortie : retient les réglages et les sons reçus. */
    private class Output(val acceptsDolby: Boolean = true) {
        val formats = mutableListOf<Format>()
        val writes = mutableListOf<Write>()
        /** Nombre de refus avant de prendre le prochain son. */
        var refusals = 0
        var ended = false

        val sink = Proxy.newProxyInstance(AudioSink::class.java.classLoader, arrayOf(AudioSink::class.java)) { _, method, args ->
            when (method.name) {
                "configure" -> { formats += (args[0] as AudioSink.AudioSinkConfig).format; null }
                "supportsFormat" -> (args[0] as Format).sampleMimeType != MimeTypes.AUDIO_AC3 || acceptsDolby
                "getFormatSupport" -> AudioSink.SINK_FORMAT_SUPPORTED_DIRECTLY
                "handleBuffer" -> if (refusals > 0) { refusals--; false } else {
                    val buffer = args[0] as ByteBuffer
                    writes += Write(formats.last().sampleMimeType, args[1] as Long, buffer.remaining())
                    buffer.position(buffer.limit())
                    true
                }
                "playToEndOfStream" -> { ended = true; null }
                "isEnded" -> ended
                "hasPendingData" -> !ended
                "getPlaybackParameters" -> PlaybackParameters.DEFAULT
                else -> null
            }
        } as AudioSink
    }

    private class FakeEncoder(var broken: Boolean = false) : DolbyEncoder {
        var closed = false
        override fun encode(pcm: ByteBuffer, output: ByteBuffer) = if (broken) -1 else 2560
        override fun close() { closed = true }
    }

    private fun pcm(channels: Int = 6, encoding: Int = C.ENCODING_PCM_16BIT) = Format.Builder()
        .setSampleMimeType(MimeTypes.AUDIO_RAW).setPcmEncoding(encoding).setChannelCount(channels).setSampleRate(48_000).build()

    private fun AudioSink.open(format: Format) = configure(AudioSink.AudioSinkConfig.Builder(format).build())

    /** Rend le même tampon jusqu'à ce qu'il soit pris, comme le lecteur. */
    private fun AudioSink.feed(bytes: Int, timeUs: Long) {
        val buffer = ByteBuffer.allocateDirect(bytes)
        repeat(50) { if (handleBuffer(buffer, timeUs, 1)) return }
        error("tampon jamais pris")
    }

    private val frame = Ac3Encoder.PCM_FRAME_BYTES

    @Test
    fun `le 5,1 sort en trames Dolby datées, quelle que soit la taille des tampons`() {
        val out = Output()
        val sink = DolbyAudioSink(out.sink, { true }, { FakeEncoder() })
        sink.open(pcm())
        assertEquals(listOf(MimeTypes.AUDIO_AC3), out.formats.map { it.sampleMimeType })
        // Tampons AAC : 1024 échantillons, 21 333 µs ; trois font deux trames de 1536.
        val aac = 1024 * 12
        out.refusals = 1
        sink.feed(aac, 1_000_000)
        sink.feed(aac, 1_021_333)
        sink.feed(aac, 1_042_666)
        assertEquals(listOf(Write(MimeTypes.AUDIO_AC3, 1_000_000, 2560), Write(MimeTypes.AUDIO_AC3, 1_031_999, 2560)), out.writes)
    }

    @Test
    fun `stéréo, sortie sans Dolby et réglage coupé restent en PCM`() {
        listOf(
            Triple(pcm(channels = 2), true, true),
            Triple(pcm(), false, true),
            Triple(pcm(), true, false),
        ).forEach { (format, acceptsDolby, wanted) ->
            val out = Output(acceptsDolby)
            val sink = DolbyAudioSink(out.sink, { wanted }, { FakeEncoder() })
            sink.open(format)
            sink.feed(1200, 0)
            assertEquals(listOf(Write(MimeTypes.AUDIO_RAW, 0, 1200)), out.writes)
        }
    }

    @Test
    fun `une autre vitesse repasse en PCM, puis la vitesse normale en Dolby`() {
        val out = Output()
        val sink = DolbyAudioSink(out.sink, { true }, { FakeEncoder() })
        sink.open(pcm())
        sink.feed(frame, 0)
        sink.setPlaybackParameters(PlaybackParameters(1.5f))
        sink.feed(frame, 32_000)
        sink.setPlaybackParameters(PlaybackParameters.DEFAULT)
        sink.feed(frame, 64_000)
        assertEquals(listOf(MimeTypes.AUDIO_AC3, MimeTypes.AUDIO_RAW, MimeTypes.AUDIO_AC3), out.writes.map { it.mime })
        assertEquals(listOf(0L, 32_000L, 64_000L), out.writes.map { it.timeUs })
    }

    @Test
    fun `changer de vitesse au milieu d'un tampon ne perd ni la trame en attente ni la fin`() {
        val out = Output()
        val sink = DolbyAudioSink(out.sink, { true }, { FakeEncoder() })
        sink.open(pcm())
        val buffer = ByteBuffer.allocateDirect(frame * 2)
        out.refusals = 1
        assertFalse(sink.handleBuffer(buffer, 0, 1))
        sink.setPlaybackParameters(PlaybackParameters(2f))
        assertTrue(sink.handleBuffer(buffer, 0, 1))
        assertEquals(listOf(Write(MimeTypes.AUDIO_AC3, 0, 2560), Write(MimeTypes.AUDIO_RAW, 32_000, frame)), out.writes)
    }

    @Test
    fun `un encodeur en panne laisse le son en PCM`() {
        val out = Output()
        val sink = DolbyAudioSink(out.sink, { true }, { FakeEncoder(broken = true) })
        sink.open(pcm())
        sink.feed(frame * 2, 0)
        sink.feed(frame, 64_000)
        assertEquals(MimeTypes.AUDIO_RAW, out.formats.last().sampleMimeType)
        assertEquals(Write(MimeTypes.AUDIO_RAW, 64_000, frame), out.writes.last())
    }

    @Test
    fun `la fin de la vidéo envoie la dernière trame, même si la sortie est pleine`() {
        val out = Output()
        val encoder = FakeEncoder()
        val sink = DolbyAudioSink(out.sink, { true }, { encoder })
        sink.open(pcm())
        sink.feed(1200, 0)
        out.refusals = 2
        sink.playToEndOfStream()
        assertFalse(sink.isEnded)
        assertTrue(sink.isEnded)
        assertEquals(listOf(Write(MimeTypes.AUDIO_AC3, 0, 2560)), out.writes)
        sink.release()
        assertTrue(encoder.closed)
    }
}
