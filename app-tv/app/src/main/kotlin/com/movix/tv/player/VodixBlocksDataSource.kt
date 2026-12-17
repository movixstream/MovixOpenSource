package com.movix.tv.player

import android.net.Uri
import androidx.media3.common.C
import androidx.media3.datasource.DataSource
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.TransferListener

/**
 * Blocs de marqueur des segments Vodix (HostVideos `api/internal/tiktok`).
 *
 * Depuis le 17 décembre 2026, TikTok efface tout ce qui suit la fin (EOI) des
 * images de sa bibliothèque. Vodix range donc chaque segment dans des
 * commentaires JPEG (`FF FE`), avant l'EOI : le segment est découpé en tranches
 * de [CHUNK] octets, chacune précédée d'un bloc de [BLOCK] octets (marqueur,
 * longueur, puis des zéros). La plage HLS d'un segment commence après son
 * premier bloc et contient les suivants : il faut les retirer avant
 * l'extracteur fMP4. Les segments plus anciens n'ont pas de blocs : on ne
 * retire rien tant que le premier bloc attendu n'est pas reconnu.
 */
object VodixBlocks {
    const val BLOCK = 188
    const val CHUNK = 188 * 347 // 65 236 octets

    /**
     * Vrai si [buf] (les [count] premiers octets d'une plage) porte un bloc à
     * l'octet [CHUNK]. [rangeLength] est la taille de la plage si elle est
     * connue : la longueur écrite dans le bloc doit alors tomber juste.
     */
    fun hasBlocks(buf: ByteArray, count: Int, rangeLength: Long): Boolean {
        if (count < CHUNK + BLOCK) return false
        if (buf[CHUNK] != 0xff.toByte() || buf[CHUNK + 1] != 0xfe.toByte()) return false
        val length = ((buf[CHUNK + 2].toInt() and 0xff) shl 8) or (buf[CHUNK + 3].toInt() and 0xff)
        val chunk = length - (BLOCK - 2)
        if (chunk < 1 || chunk > CHUNK) return false
        if (rangeLength != C.LENGTH_UNSET.toLong()) {
            val expected = minOf(CHUNK.toLong(), rangeLength - CHUNK - BLOCK)
            if (chunk.toLong() != expected) return false
        }
        for (i in CHUNK + 4 until CHUNK + BLOCK) if (buf[i] != 0.toByte()) return false
        return true
    }

    /** Taille du segment une fois les blocs retirés, pour une plage de [range] octets. */
    fun strippedLength(range: Long): Long = range - BLOCK * ((range - 1) / (CHUNK + BLOCK))
}

/**
 * Lecture d'une plage Vodix qui saute les blocs à la volée. Logique pure,
 * sans Android : testable sur la JVM. La sonde lit la première tranche et le
 * bloc qui la suit ; sans bloc, tout est rendu tel quel.
 */
class VodixBlocksReader(private val upstream: (ByteArray, Int, Int) -> Int) {
    private var prefix = ByteArray(0)
    private var prefixPos = 0
    private var prefixEnd = 0
    private var stripping = false
    private var leftInChunk = 0
    private var ended = false

    /** Sonde le début de la plage ; vrai si elle porte des blocs. */
    fun probe(rangeLength: Long): Boolean {
        val buf = ByteArray(VodixBlocks.CHUNK + VodixBlocks.BLOCK)
        val count = fill(buf, 0, buf.size)
        stripping = VodixBlocks.hasBlocks(buf, count, rangeLength)
        prefix = buf
        prefixPos = 0
        // Avec des blocs, la sonde s'arrête juste après le premier : on ne rend
        // que la première tranche, la suivante commence chez upstream.
        prefixEnd = if (stripping) VodixBlocks.CHUNK else count
        leftInChunk = VodixBlocks.CHUNK
        ended = count < buf.size
        return stripping
    }

    private fun fill(buf: ByteArray, from: Int, until: Int): Int {
        var count = from
        while (count < until) {
            val n = upstream(buf, count, until - count)
            if (n == C.RESULT_END_OF_INPUT) break
            count += n
        }
        return count
    }

    fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (length == 0) return 0
        if (prefixPos < prefixEnd) {
            val n = minOf(length, prefixEnd - prefixPos)
            System.arraycopy(prefix, prefixPos, buffer, offset, n)
            prefixPos += n
            return n
        }
        if (!stripping) return if (ended) C.RESULT_END_OF_INPUT else upstream(buffer, offset, length)
        if (leftInChunk == 0) {
            // Saute le bloc qui précède la tranche suivante.
            val skip = ByteArray(VodixBlocks.BLOCK)
            if (fill(skip, 0, skip.size) < skip.size) return C.RESULT_END_OF_INPUT
            leftInChunk = VodixBlocks.CHUNK
        }
        val n = upstream(buffer, offset, minOf(length, leftInChunk))
        if (n == C.RESULT_END_OF_INPUT) return n
        leftInChunk -= n
        return n
    }
}

/**
 * Enveloppe un `DataSource` avec [VodixBlocksReader]. Seules les plages HLS de
 * taille connue, hors début de fichier, assez longues pour porter un bloc,
 * sont sondées : c'est la forme des segments Vodix (une image TikTok, plage
 * après l'en-tête JPEG). Le reste passe sans copie.
 */
class VodixBlocksDataSource(private val upstream: DataSource) : DataSource {
    private var reader: VodixBlocksReader? = null

    override fun addTransferListener(transferListener: TransferListener) = upstream.addTransferListener(transferListener)

    override fun open(dataSpec: DataSpec): Long {
        val length = upstream.open(dataSpec)
        val range = dataSpec.length
        if (dataSpec.position == 0L || range == C.LENGTH_UNSET.toLong() || range <= VodixBlocks.CHUNK + VodixBlocks.BLOCK) {
            reader = null
            return length
        }
        val r = VodixBlocksReader(upstream::read)
        val stripped = r.probe(range)
        reader = r
        return if (!stripped || length == C.LENGTH_UNSET.toLong()) length else VodixBlocks.strippedLength(length)
    }

    override fun read(buffer: ByteArray, offset: Int, length: Int): Int =
        reader?.read(buffer, offset, length) ?: upstream.read(buffer, offset, length)

    override fun getUri(): Uri? = upstream.uri

    override fun getResponseHeaders(): Map<String, List<String>> = upstream.responseHeaders

    override fun close() {
        reader = null
        upstream.close()
    }

    class Factory(private val upstream: DataSource.Factory) : DataSource.Factory {
        override fun createDataSource(): DataSource = VodixBlocksDataSource(upstream.createDataSource())
    }
}
