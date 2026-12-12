package com.movix.tv.data.movix

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test

/**
 * Essai réel, sur PC : Bravo sans clé VIP. La vraie Main API rend l'adresse
 * directe du CDN, lue ici avec les en-têtes de [SourceParsers.BRAVO_HEADERS].
 * Harry Potter et la Chambre des secrets (TMDB 672).
 *
 * Lancer : `MOVIX_LIVE=1 ./gradlew :app:testDebugUnitTest --tests "*BravoLiveTest*"`.
 */
class BravoLiveTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun directAddressPlaysWithTheSiteHeaders() = runBlocking {
        assumeTrue("MOVIX_LIVE=1 pour l'essai réel", System.getenv("MOVIX_LIVE") == "1")
        val http = OkHttpClient()
        val api = MovixApi(http, json, "https://api.movix.men/".toHttpUrl())
        val body = api.getSource("api/purstream/movie/672/stream", emptyMap())
        val sources = SourceParsers.purstream(body?.let { json.parseToJsonElement(it.body) })
        assertTrue("aucune source Bravo", sources.isNotEmpty())
        val first = sources.first { it.kind == StreamKind.HLS }
        assertEquals(SourceParsers.BRAVO_HEADERS, first.headers)

        fun get(headers: Map<String, String>): Pair<Int, String> =
            http.newCall(Request.Builder().url(first.streamUrl!!).apply { headers.forEach { (k, v) -> header(k, v) } }.build())
                .execute().use { it.code to it.body.string().take(4_000) }

        val (bare, _) = get(emptyMap())
        val (code, playlist) = get(first.headers)
        println("Bravo ${first.label} : hôte ${first.streamUrl!!.toHttpUrl().host}, sans en-tête HTTP $bare, avec en-têtes HTTP $code")
        assertEquals(200, code)
        assertTrue(playlist.take(200), playlist.startsWith("#EXTM3U"))
        // La sonde de l'appli lit la qualité avec les mêmes en-têtes.
        val found = StreamProbe(http).probe(first, 16_000)
        println("sonde : $found")
        assertTrue("$found", found is ProbeOutcome.Found)
    }
}
