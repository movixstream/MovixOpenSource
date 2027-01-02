package com.movix.tv.data.party

import com.movix.tv.data.movix.MovixHttpException
import com.movix.tv.data.movix.PlayRequest
import com.movix.tv.data.movix.PlaybackSource
import com.movix.tv.data.movix.Provider
import com.movix.tv.data.movix.StreamKind
import android.content.SharedPreferences
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.put
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

@Serializable
data class PublicParty(
    val code: String,
    val title: String = "",
    val participantCount: Int = 0,
    val maxParticipants: Int = 0,
    val seasonNumber: Int? = null,
    val episodeNumber: Int? = null,
) {
    val isFull: Boolean get() = participantCount >= maxParticipants
}

/** Place prise dans un salon, à occuper dans le lecteur. */
data class PartySeat(val ticket: PartyTicket, val room: PartyRoom)

data class PartyTicket(val roomId: String, val roomCode: String, val token: String, val nickname: String)

/** Place dans le dernier salon, gardée si l'appli s'arrête : la lecture reprendra où elle en était. [media] : titre auquel vaut la position. */
@Serializable
data class LastSeat(val roomId: String, val token: String, val media: String, val position: Double)

@Serializable
data class PartyMember(val id: String, val nickname: String = "")

@Serializable
data class PartyRoom(
    val hostId: String? = null,
    val isPublic: Boolean = false,
    val syncMode: String? = null,
    val maxParticipants: Int = 10,
    val chatEnabled: Boolean = true,
    val controlMode: String? = null,
    val coHosts: List<String> = emptyList(),
    val media: PartyMedia = PartyMedia(),
    val participants: List<PartyMember> = emptyList(),
) {
    val mode: SyncMode get() = SyncMode.of(syncMode)
}

/** Salons de la WatchParty ; l'hôte est remplacé par le domaine du moment, comme pour la Main API. */
class PartyApi(
    private val http: OkHttpClient,
    json: Json,
    private val prefs: SharedPreferences,
    private val base: HttpUrl = "https://watchparty.movix.men/".toHttpUrl(),
) {
    // Le serveur met `null` là où il n'a rien.
    internal val json = Json(json) { ignoreUnknownKeys = true; coerceInputValues = true }

    var lastSeat: LastSeat?
        get() = prefs.getString("seat", null)?.let { runCatching { json.decodeFromString(LastSeat.serializer(), it) }.getOrNull() }
        set(value) = prefs.edit().putString("seat", value?.let { json.encodeToString(LastSeat.serializer(), it) }).apply()

    suspend fun publicRooms(): List<PublicParty> =
        json.decodeFromJsonElement(kotlinx.serialization.builtins.ListSerializer(PublicParty.serializer()), call("public")["rooms"] ?: JsonArray(emptyList()))

    /** Ce que passe le salon [code], avant d'y entrer. */
    suspend fun info(code: String): PartyMedia = json.decodeFromJsonElement(PartyMedia.serializer(), call("info/$code").getValue("room"))

    suspend fun join(code: String, nickname: String): PartyTicket =
        ticket(call("join", buildJsonObject { put("roomCode", code); put("nickname", nickname); lastSeat?.let { put("token", it.token) } }), "token", code, nickname)

    suspend fun create(nickname: String, media: JsonObject, mode: SyncMode): PartyTicket =
        ticket(call("create", buildJsonObject {
            put("nickname", nickname)
            put("media", media)
            put("syncMode", mode.id)
            put("isPublic", false)
            put("maxParticipants", 10)
        }), "hostToken", null, nickname)

    suspend fun room(t: PartyTicket): PartyRoom =
        json.decodeFromJsonElement(PartyRoom.serializer(), call("room/${t.roomId}", token = t.token).getValue("room"))

    fun connect(t: PartyTicket, on: (PartyPacket) -> Unit, lost: (Long) -> Unit) = PartySocket(
        http,
        base.newBuilder().addPathSegments("socket.io/")
            .addQueryParameter("EIO", "4").addQueryParameter("transport", "websocket")
            .addQueryParameter("roomId", t.roomId).addQueryParameter("nickname", t.nickname).addQueryParameter("token", t.token).build(),
        on, lost,
    )

    private fun ticket(o: JsonObject, token: String, code: String?, nickname: String): PartyTicket {
        fun str(k: String) = (o[k] as? kotlinx.serialization.json.JsonPrimitive)?.content
        return PartyTicket(str("roomId")!!, str("roomCode") ?: code!!, str(token)!!, nickname)
    }

    private suspend fun call(path: String, body: JsonObject? = null, token: String? = null): JsonObject = withContext(Dispatchers.IO) {
        val url = base.newBuilder().addPathSegments("api/watchparty/$path").apply { if (token != null) addQueryParameter("token", token) }.build()
        val req = Request.Builder().url(url).apply { if (body != null) post(body.toString().toRequestBody("application/json".toMediaType())) }.build()
        http.newCall(req).execute().use { res ->
            if (!res.isSuccessful) throw MovixHttpException(res.code, "watchparty/$path ${res.code}")
            json.parseToJsonElement(res.body.string()).jsonObject
        }
    }

    companion object {
        /** Adresse du site tant que le domaine du moment n'est pas connu. */
        const val SITE = "movix.online"

        /** Ce que le salon annonce du titre : sa fiche, et les flux que le site sait lire. */
        fun media(request: PlayRequest, title: String, backdropPath: String?, sources: List<PlaybackSource>, position: Double, site: String?): JsonObject {
            // Page du titre sur le site, donnée aux invités quand aucun flux ne se partage.
            val page = "https://${site ?: SITE}/watch/" + if (request.isTv) "tv/${request.tmdbId}/s/${request.season ?: 1}/e/${request.episode ?: 1}" else "movie/${request.tmdbId}"
            // Une adresse à usage unique, liée à l'appareil ou à des en-têtes ne se lit pas chez les autres.
            val streams = sources.filter { it.streamUrl != null && it.headers.isEmpty() && !it.onDemand && !it.extracted && it.provider != Provider.VODIX }
                .distinctBy { it.streamUrl }.take(12)
                .map { s -> buildJsonObject { put("url", s.streamUrl); put("label", s.label); put("type", if (s.kind == StreamKind.HLS) "hls" else "file") } }
            return buildJsonObject {
                put("src", streams.firstOrNull()?.get("url") ?: kotlinx.serialization.json.JsonPrimitive(page))
                put("title", title)
                put("position", position)
                put("mediaType", if (request.isTv) "tv" else "movie")
                put("mediaId", request.tmdbId.toString())
                put("isAnime", request.isAnimeMode)
                put("nexusSources", JsonArray(streams))
                if (request.isTv) { put("seasonNumber", request.season ?: 1); put("episodeNumber", request.episode ?: 1) }
                if (backdropPath != null) put("poster", "https://image.tmdb.org/t/p/w1280$backdropPath")
            }
        }
    }
}
