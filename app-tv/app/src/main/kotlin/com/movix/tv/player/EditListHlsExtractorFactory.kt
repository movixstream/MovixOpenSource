package com.movix.tv.player

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.common.DataReader
import androidx.media3.common.Format
import androidx.media3.common.util.ParsableByteArray
import androidx.media3.common.util.TimestampAdjuster
import androidx.media3.exoplayer.analytics.PlayerId
import androidx.media3.exoplayer.hls.DefaultHlsExtractorFactory
import androidx.media3.exoplayer.hls.HlsExtractorFactory
import androidx.media3.exoplayer.hls.HlsMediaChunkExtractor
import androidx.media3.extractor.ExtractorInput
import androidx.media3.extractor.ExtractorOutput
import androidx.media3.extractor.SeekMap
import androidx.media3.extractor.TrackOutput
import androidx.media3.extractor.text.SubtitleParser

/**
 * Applique le « retard de départ » des pistes HLS en fMP4 que Media3 ignore.
 *
 * Une piste qui commence après l'image (doublage français décalé de 2 s dans
 * le fichier d'origine, cas de Game of Thrones sur Vodix) porte dans son
 * segment d'initialisation une edit list à deux entrées : un vide (`media_time`
 * = -1) puis le reste de la piste. Media3 1.11 n'applique une edit list en
 * fMP4 que si elle a une seule entrée (`isEdtsListDurationForEntireMediaTimeline`) :
 * il lit alors ce son avec 2 s d'avance. Les navigateurs, eux, en tiennent compte.
 *
 * Le décalage est lu dans le segment d'initialisation, puis ajouté à l'heure de
 * chaque échantillon de la piste ([presentationOffsetUs]).
 */
class EditListHlsExtractorFactory(
    private val inner: HlsExtractorFactory = DefaultHlsExtractorFactory(),
) : HlsExtractorFactory {

    override fun createExtractor(
        uri: Uri,
        format: Format,
        muxedCaptionFormats: List<Format>?,
        timestampAdjuster: TimestampAdjuster,
        responseHeaders: Map<String, List<String>>,
        sniffingExtractorInput: ExtractorInput,
        playerId: PlayerId,
    ): HlsMediaChunkExtractor {
        val offsetUs = runCatching { presentationOffsetUs(peekHead(sniffingExtractorInput)) }.getOrDefault(0L)
        sniffingExtractorInput.resetPeekPosition()
        val extractor = inner.createExtractor(uri, format, muxedCaptionFormats, timestampAdjuster, responseHeaders, sniffingExtractorInput, playerId)
        return if (offsetUs == 0L) extractor else ShiftedChunkExtractor(extractor, offsetUs)
    }

    override fun setSubtitleParserFactory(subtitleParserFactory: SubtitleParser.Factory): HlsExtractorFactory {
        inner.setSubtitleParserFactory(subtitleParserFactory)
        return this
    }

    override fun experimentalParseSubtitlesDuringExtraction(parseSubtitlesDuringExtraction: Boolean): HlsExtractorFactory {
        inner.experimentalParseSubtitlesDuringExtraction(parseSubtitlesDuringExtraction)
        return this
    }

    override fun experimentalSetCodecsToParseWithinGopSampleDependencies(codecsToParseWithinGopSampleDependencies: Int): HlsExtractorFactory {
        inner.experimentalSetCodecsToParseWithinGopSampleDependencies(codecsToParseWithinGopSampleDependencies)
        return this
    }

    override fun getOutputTextFormat(sourceFormat: Format): Format = inner.getOutputTextFormat(sourceFormat)

    /** Le début du segment (un segment d'initialisation fait moins d'1 Ko chez Vodix). */
    private fun peekHead(input: ExtractorInput): ByteArray {
        val buffer = ByteArray(PEEK_LIMIT)
        var filled = 0
        while (filled < buffer.size) {
            val read = input.peek(buffer, filled, buffer.size - filled)
            if (read == C.RESULT_END_OF_INPUT) break
            filled += read
        }
        return buffer.copyOf(filled)
    }

    /** L'extracteur de Media3, dont les échantillons sont décalés de [offsetUs]. */
    private class ShiftedChunkExtractor(private val inner: HlsMediaChunkExtractor, private val offsetUs: Long) : HlsMediaChunkExtractor {
        override fun init(extractorOutput: ExtractorOutput) = inner.init(ShiftedOutput(extractorOutput, offsetUs))
        override fun read(extractorInput: ExtractorInput): Boolean = inner.read(extractorInput)
        override fun isPackedAudioExtractor(): Boolean = inner.isPackedAudioExtractor
        override fun isReusable(): Boolean = inner.isReusable
        override fun recreate(): HlsMediaChunkExtractor = ShiftedChunkExtractor(inner.recreate(), offsetUs)
        override fun onTruncatedSegmentParsed() = inner.onTruncatedSegmentParsed()
    }

    private class ShiftedOutput(private val inner: ExtractorOutput, private val offsetUs: Long) : ExtractorOutput {
        override fun track(id: Int, type: Int): TrackOutput = ShiftedTrack(inner.track(id, type), offsetUs)
        override fun endTracks() = inner.endTracks()
        override fun seekMap(seekMap: SeekMap) = inner.seekMap(seekMap)
    }

    private class ShiftedTrack(private val inner: TrackOutput, private val offsetUs: Long) : TrackOutput {
        override fun format(format: Format) = inner.format(format)
        override fun durationUs(durationUs: Long) = inner.durationUs(durationUs)
        override fun sampleData(input: DataReader, length: Int, allowEndOfInput: Boolean, sampleDataPart: Int): Int =
            inner.sampleData(input, length, allowEndOfInput, sampleDataPart)
        override fun sampleData(data: ParsableByteArray, length: Int, sampleDataPart: Int) = inner.sampleData(data, length, sampleDataPart)
        override fun sampleMetadata(timeUs: Long, flags: Int, size: Int, offset: Int, cryptoData: TrackOutput.CryptoData?) =
            inner.sampleMetadata(timeUs + offsetUs, flags, size, offset, cryptoData)
    }

    companion object {
        private const val PEEK_LIMIT = 64 * 1024

        /** Au-delà, l'en-tête est jugé faux : rien n'est décalé. */
        private const val MAX_OFFSET_US = 10_000_000L

        /**
         * Décalage à ajouter aux échantillons de la piste d'un segment
         * d'initialisation fMP4 ([init]), en microsecondes : durée du vide de
         * tête (unité du `mvhd`) moins le début du média (`media_time` de
         * l'entrée suivante, unité du `mdhd`). 0 si l'edit list n'a pas cette
         * forme (Media3 traite déjà celle à une seule entrée), si le fichier
         * a plusieurs pistes, ou s'il ne commence pas par un `moov`.
         */
        fun presentationOffsetUs(init: ByteArray): Long {
            val moov = children(init, 0, init.size).firstOrNull { it.type == "moov" } ?: return 0
            val inMoov = children(init, moov.body, moov.end)
            val movieTimescale = inMoov.firstOrNull { it.type == "mvhd" }?.let { timescale(init, it) } ?: return 0
            val traks = inMoov.filter { it.type == "trak" }
            if (traks.size != 1) return 0
            val inTrak = children(init, traks[0].body, traks[0].end)
            val elst = inTrak.firstOrNull { it.type == "edts" }
                ?.let { edts -> children(init, edts.body, edts.end).firstOrNull { it.type == "elst" } } ?: return 0
            val mediaTimescale = inTrak.firstOrNull { it.type == "mdia" }
                ?.let { mdia -> children(init, mdia.body, mdia.end).firstOrNull { it.type == "mdhd" } }
                ?.let { timescale(init, it) } ?: return 0
            if (movieTimescale <= 0 || mediaTimescale <= 0) return 0

            val version = init[elst.body].toInt() and 0xff
            val count = u32(init, elst.body + 4)
            val entrySize = if (version == 1) 20 else 12
            if (count != 2L || elst.body + 8 + 2 * entrySize > elst.end) return 0
            fun entry(i: Int): Pair<Long, Long> {
                val p = elst.body + 8 + i * entrySize
                return if (version == 1) u64(init, p) to u64(init, p + 8)
                else u32(init, p) to u32(init, p + 4).toInt().toLong() // media_time signé (-1 = vide)
            }
            val (emptyDuration, emptyMediaTime) = entry(0)
            val (_, mediaTime) = entry(1)
            if (emptyMediaTime != -1L || mediaTime < 0) return 0
            val offsetUs = emptyDuration * 1_000_000 / movieTimescale - mediaTime * 1_000_000 / mediaTimescale
            return if (offsetUs in -MAX_OFFSET_US..MAX_OFFSET_US) offsetUs else 0
        }

        private class Box(val type: String, val body: Int, val end: Int)

        private fun children(b: ByteArray, from: Int, to: Int): List<Box> {
            val out = mutableListOf<Box>()
            var off = from
            while (off + 8 <= to) {
                var size = u32(b, off)
                var header = 8
                if (size == 1L) {
                    if (off + 16 > to) break
                    size = u64(b, off + 8)
                    header = 16
                } else if (size == 0L) {
                    size = (to - off).toLong()
                }
                if (size < header || off + size > to) break
                out += Box(String(b, off + 4, 4, Charsets.ISO_8859_1), off + header, (off + size).toInt())
                off += size.toInt()
            }
            return out
        }

        /** `timescale` d'un `mvhd` ou d'un `mdhd` (après version, drapeaux et dates). */
        private fun timescale(b: ByteArray, box: Box): Long {
            val version = b[box.body].toInt() and 0xff
            val at = box.body + 4 + if (version == 1) 16 else 8
            return if (at + 4 <= box.end) u32(b, at) else 0
        }

        private fun u32(b: ByteArray, at: Int): Long =
            ((b[at].toLong() and 0xff) shl 24) or ((b[at + 1].toLong() and 0xff) shl 16) or
                ((b[at + 2].toLong() and 0xff) shl 8) or (b[at + 3].toLong() and 0xff)

        private fun u64(b: ByteArray, at: Int): Long = (u32(b, at) shl 32) or u32(b, at + 4)
    }
}
