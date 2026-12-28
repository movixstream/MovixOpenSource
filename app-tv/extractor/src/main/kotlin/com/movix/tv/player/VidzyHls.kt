package com.movix.tv.player

import java.net.URI

/**
 * Jeton de lecture de Vidzy. Depuis le 2026-12-28, le master porte `?s=…&e=…`
 * mais ses playlists donnent des adresses qui ne l'ont pas, refusées en 403 :
 * on le recopie sur chaque requête, comme leur lecteur. Même règle dans
 * server.py (`sign_vidzy_hls_url`) et `src/utils/vidzyHls.ts`.
 */
object VidzyHls {
    private val HOST = Regex("""(?:^|\.)vidzy\.(?:org|cc)$""", RegexOption.IGNORE_CASE)

    /** [url] avec le jeton de [masterUrl] ; inchangée hors de Vidzy ou si elle en a déjà un. */
    fun sign(url: String, masterUrl: String): String {
        val masterParams = params(masterUrl) ?: return url
        val signature = masterParams.firstOrNull { it.startsWith("s=") } ?: return url
        val expires = masterParams.firstOrNull { it.startsWith("e=") } ?: return url
        val own = params(url) ?: return url
        if (own.any { it.startsWith("s=") }) return url
        return "$url${if (own.isEmpty()) "?" else "&"}$signature&$expires"
    }

    // Paramètres d'un média `/hls/…` de Vidzy (vides s'il n'en a pas), sinon null.
    private fun params(url: String): List<String>? {
        val uri = runCatching { URI(url) }.getOrNull() ?: return null
        val host = uri.host ?: return null
        if (!uri.scheme.equals("https", ignoreCase = true) || !HOST.containsMatchIn(host)) return null
        if (uri.rawPath?.startsWith("/hls/") != true) return null
        return uri.rawQuery.orEmpty().split('&').filter(String::isNotEmpty)
    }
}
