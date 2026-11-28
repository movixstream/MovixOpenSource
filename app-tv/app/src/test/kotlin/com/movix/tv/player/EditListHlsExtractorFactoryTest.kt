package com.movix.tv.player

import com.movix.tv.player.EditListHlsExtractorFactory.Companion.presentationOffsetUs
import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.ByteArrayOutputStream

/** Segments d'initialisation calqués sur ceux de Vodix (Game of Thrones S1E1, 2026-11-28). */
class EditListHlsExtractorFactoryTest {
    @Test
    fun frenchTrackStartingTwoSecondsLateIsShifted() {
        // Piste FR : vide de 2021 ms puis le son depuis 0.
        assertEquals(2_021_000L, presentationOffsetUs(init(movieTs = 1000, mediaTs = 48000, edits = listOf(2021L to -1L, 0L to 0L))))
    }

    @Test
    fun videoWhoseEmptyEditCancelsItsCompositionDelayIsUntouched() {
        // Image : vide de 83 ms, puis le média depuis 1992/24000 s (83 ms).
        assertEquals(0L, presentationOffsetUs(init(movieTs = 1000, mediaTs = 24000, edits = listOf(83L to -1L, 0L to 1992L))))
    }

    @Test
    fun singleEntryListIsLeftToMedia3() {
        assertEquals(0L, presentationOffsetUs(init(movieTs = 1000, mediaTs = 48000, edits = listOf(0L to 1024L))))
    }

    @Test
    fun noEditListOrGarbageGivesZero() {
        assertEquals(0L, presentationOffsetUs(init(movieTs = 1000, mediaTs = 48000, edits = null)))
        assertEquals(0L, presentationOffsetUs(ByteArray(0)))
        assertEquals(0L, presentationOffsetUs(byteArrayOf(0, 0, 0, 9, 'm'.code.toByte())))
    }

    @Test
    fun absurdOffsetIsIgnored() {
        assertEquals(0L, presentationOffsetUs(init(movieTs = 1000, mediaTs = 48000, edits = listOf(60_000L to -1L, 0L to 0L))))
    }

    private fun init(movieTs: Int, mediaTs: Int, edits: List<Pair<Long, Long>>?): ByteArray {
        val mvhd = box("mvhd", ByteArray(4) + ByteArray(8) + int(movieTs) + ByteArray(4))
        val elst = edits?.let { list ->
            box("edts", box("elst", ByteArray(4) + int(list.size) + list.fold(ByteArray(0)) { acc, (d, t) -> acc + int(d.toInt()) + int(t.toInt()) + int(0x10000) }))
        } ?: ByteArray(0)
        val mdhd = box("mdhd", ByteArray(4) + ByteArray(8) + int(mediaTs) + ByteArray(4))
        val trak = box("trak", box("tkhd", ByteArray(84)) + elst + box("mdia", mdhd))
        return box("ftyp", "iso5".toByteArray()) + box("moov", mvhd + trak + box("mvex", ByteArray(0)))
    }

    private fun box(type: String, body: ByteArray): ByteArray =
        ByteArrayOutputStream().apply { write(int(body.size + 8)); write(type.toByteArray()); write(body) }.toByteArray()

    private fun int(v: Int): ByteArray = byteArrayOf((v ushr 24).toByte(), (v ushr 16).toByte(), (v ushr 8).toByte(), v.toByte())
}
