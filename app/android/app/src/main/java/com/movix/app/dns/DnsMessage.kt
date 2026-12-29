package com.movix.app.dns

/** Lecture minimale d'un message DNS (RFC 1035), pour savoir s'il faut demander ailleurs. */
internal object DnsMessage {
    private const val HEADER = 12
    private const val TYPE_A = 1

    /**
     * Vrai si le résolveur n'a pas donné le site : erreur (nom refusé ou
     * inconnu), aucune adresse IPv4, ou fausse adresse (0.0.0.0, 127.x). Une
     * absence de réponse aux autres types (IPv6, HTTPS) est normale.
     */
    fun isRefused(response: ByteArray): Boolean {
        if (response.size < HEADER) return true
        if (response[3].toInt() and 0x0F != 0) return true
        val questions = u16(response, 4)
        var pos = HEADER
        var type = 0
        repeat(questions) {
            pos = skipName(response, pos)
            if (pos + 4 > response.size) return true
            type = u16(response, pos)
            pos += 4
        }
        if (type != TYPE_A) return false
        repeat(u16(response, 6)) {
            pos = skipName(response, pos)
            if (pos + 10 > response.size) return true
            val length = u16(response, pos + 8)
            val data = pos + 10
            if (data + length > response.size) return true
            if (u16(response, pos) == TYPE_A && length == 4) {
                val first = response[data].toInt() and 0xFF
                if (first != 0 && first != 127) return false
            }
            pos = data + length
        }
        return true
    }

    /** Nom demandé, en minuscules ; `null` si la question est illisible. */
    fun questionName(query: ByteArray): String? {
        val labels = mutableListOf<String>()
        var pos = HEADER
        while (pos < query.size) {
            val length = query[pos].toInt() and 0xFF
            if (length == 0) return labels.joinToString(".").lowercase()
            if (length > 63 || pos + 1 + length > query.size) return null
            labels += String(query, pos + 1, length, Charsets.ISO_8859_1)
            pos += 1 + length
        }
        return null
    }

    /** Nom du réseau local (box, imprimante) : inutile de le demander à un deuxième résolveur. */
    fun isLocalName(name: String): Boolean =
        !name.contains('.') || LOCAL_SUFFIXES.any(name::endsWith)

    private val LOCAL_SUFFIXES = listOf(".local", ".lan", ".home", ".internal", ".arpa")

    private fun u16(bytes: ByteArray, at: Int) =
        ((bytes[at].toInt() and 0xFF) shl 8) or (bytes[at + 1].toInt() and 0xFF)

    private fun skipName(bytes: ByteArray, start: Int): Int {
        var pos = start
        while (pos < bytes.size) {
            val length = bytes[pos].toInt() and 0xFF
            if (length == 0) return pos + 1
            if (length and 0xC0 == 0xC0) return pos + 2
            pos += 1 + length
        }
        return bytes.size
    }
}
