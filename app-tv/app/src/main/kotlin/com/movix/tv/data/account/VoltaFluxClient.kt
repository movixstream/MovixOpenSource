package com.movix.tv.data.account

import android.util.Log
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import okhttp3.HttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * Flux HLS VoltaFlux rendu par le serveur. L'URL doit être ouverte par le
 * lecteur dans la minute, se verrouille sur son réseau et ne vaut que pour
 * cet épisode : jamais mise en cache, jamais ouverte par un autre client.
 */
data class VoltaFluxStream(val url: String, val quality: String?, val label: String?, val expiresAtMs: Long?)

/**
 * URL des flux VoltaFlux pour l'appli télé : route ouverte de la Main API,
 * sans captcha, sans compte (seule une limite par IP côté serveur).
 */
class VoltaFluxClient(
    private val client: OkHttpClient,
    private val json: Json,
    private val baseUrl: HttpUrl,
) {
    private val jsonType = "application/json; charset=utf-8".toMediaType()

    /**
     * URL neuve du flux d'un film ([season] null) ou d'un épisode, pour la
     * télé [deviceId], ou `null` si le serveur refuse ou ne répond pas.
     */
    suspend fun resolve(tmdbId: Int, season: Int?, episode: Int?, deviceId: String): VoltaFluxStream? = withContext(Dispatchers.IO) {
        val body = buildJsonObject {
            put("kind", if (season == null) "movie" else "tv")
            put("tmdbId", tmdbId)
            if (season != null) {
                put("season", season)
                if (episode != null) put("episode", episode)
            }
            put("deviceId", cleanDeviceId(deviceId))
        }
        val req = Request.Builder()
            .url(baseUrl.newBuilder().addPathSegments(PATH).build())
            .post(body.toString().toRequestBody(jsonType))
            .build()
        runCatching {
            client.newCall(req).execute().use { res ->
                val root = runCatching { json.parseToJsonElement(res.body.string()) as? JsonObject }.getOrNull()
                fun str(k: String) = (root?.get(k) as? JsonPrimitive)?.contentOrNull
                if (!res.isSuccessful) {
                    // 429 : `reessayer` donne l'attente en secondes.
                    Log.w("MovixVoltaFlux", "refus ${res.code} ${str("error")}" + (str("reessayer")?.let { " (réessayer dans $it s)" } ?: ""))
                    return@use null
                }
                str("url")?.takeIf { it.startsWith("http") }?.let {
                    VoltaFluxStream(it, str("quality"), str("label"), (root?.get("expire_le") as? JsonPrimitive)?.longOrNull)
                }
            }
        }.onFailure { Log.w("MovixVoltaFlux", "resolve : ${it.javaClass.simpleName}") }.getOrNull()
    }

    companion object {
        const val PATH = "api/voltaflux/tv/resolve"

        /** Le serveur n'accepte que `A-Za-z0-9_.:-`, 64 caractères au plus. */
        fun cleanDeviceId(raw: String): String =
            raw.filter { it in 'A'..'Z' || it in 'a'..'z' || it in '0'..'9' || it in "_.:-" }.take(64)
    }
}
