package com.movix.tv.player

import androidx.media3.common.C
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayOutputStream
import kotlin.random.Random

class VodixBlocksDataSourceTest {
    /** Flux en mémoire qui rend au plus [step] octets par lecture, comme un réseau. */
    private class Bytes(private val data: ByteArray, private val step: Int = 7_001) : (ByteArray, Int, Int) -> Int {
        private var pos = 0
        override fun invoke(buffer: ByteArray, offset: Int, length: Int): Int {
            if (pos >= data.size) return C.RESULT_END_OF_INPUT
            val n = minOf(length, step, data.size - pos)
            System.arraycopy(data, pos, buffer, offset, n)
            pos += n
            return n
        }
    }

    private fun block(chunkLen: Int): ByteArray {
        val out = ByteArray(VodixBlocks.BLOCK)
        out[0] = 0xff.toByte()
        out[1] = 0xfe.toByte()
        val length = chunkLen + VodixBlocks.BLOCK - 2
        out[2] = (length ushr 8).toByte()
        out[3] = length.toByte()
        return out
    }

    /** Plage d'un segment telle que l'écrit HostVideos (uploadBody), sans le premier bloc. */
    private fun range(payload: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        var off = 0
        while (off < payload.size) {
            val end = minOf(off + VodixBlocks.CHUNK, payload.size)
            if (off > 0) out.write(block(end - off))
            out.write(payload, off, end - off)
            off = end
        }
        return out.toByteArray()
    }

    private fun readAll(reader: VodixBlocksReader, step: Int = 50_000): ByteArray {
        val out = ByteArrayOutputStream()
        val buf = ByteArray(step)
        while (true) {
            val n = reader.read(buf, 0, buf.size)
            if (n == C.RESULT_END_OF_INPUT) break
            out.write(buf, 0, n)
        }
        return out.toByteArray()
    }

    @Test
    fun `un segment a blocs retrouve ses octets`() {
        for (size in listOf(VodixBlocks.CHUNK + 1, VodixBlocks.CHUNK * 3, 5_000_123)) {
            val payload = Random(size).nextBytes(size)
            val data = range(payload)
            val reader = VodixBlocksReader(Bytes(data))
            assertTrue(reader.probe(data.size.toLong()))
            assertArrayEquals(payload, readAll(reader))
            assertEquals(size.toLong(), VodixBlocks.strippedLength(data.size.toLong()))
        }
    }

    @Test
    fun `taille de plage inconnue`() {
        val payload = Random(3).nextBytes(300_000)
        val reader = VodixBlocksReader(Bytes(range(payload)))
        assertTrue(reader.probe(C.LENGTH_UNSET.toLong()))
        assertArrayEquals(payload, readAll(reader, 4_096))
    }

    @Test
    fun `un segment ancien format reste intact`() {
        val old = Random(9).nextBytes(2_000_000)
        val reader = VodixBlocksReader(Bytes(old))
        assertFalse(reader.probe(old.size.toLong()))
        assertArrayEquals(old, readAll(reader))
        // FF FE au bon endroit mais sans les zéros du bloc : pas un bloc.
        val lookalike = Random(10).nextBytes(200_000)
        System.arraycopy(block(VodixBlocks.CHUNK), 0, lookalike, VodixBlocks.CHUNK, 4)
        val other = VodixBlocksReader(Bytes(lookalike))
        assertFalse(other.probe(lookalike.size.toLong()))
        assertArrayEquals(lookalike, readAll(other))
    }

    @Test
    fun `un segment court reste intact`() {
        val small = Random(11).nextBytes(1_000)
        val reader = VodixBlocksReader(Bytes(small))
        assertFalse(reader.probe(small.size.toLong()))
        assertArrayEquals(small, readAll(reader))
    }
}
