package com.movix.tv.data.party

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import okhttp3.HttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.concurrent.TimeUnit

/** Protocole de Socket.IO (Engine.IO 4), réduit à ce que la WatchParty emploie : pas de dépendance de plus. */
sealed interface PartyPacket {
    /** [silence] : au-delà, la connexion est perdue ; [interval] : entre deux signes de vie. En millisecondes. */
    data class Open(val silence: Long, val interval: Long) : PartyPacket
    data object Ping : PartyPacket
    data object Closed : PartyPacket
    data object Refused : PartyPacket
    data class Joined(val id: String) : PartyPacket
    data class Event(val event: String, val payload: JsonElement) : PartyPacket
    data class Answer(val id: Int) : PartyPacket

    companion object {
        const val NAMESPACE = "/watchparty"
        /** Départ voulu : sans lui, le serveur croit à une coupure et garde la place. */
        const val LEAVE = "41$NAMESPACE,"
        private val MESSAGE = Regex("^4([0-4])$NAMESPACE,?(\\d*)([\\s\\S]*)$")

        fun read(text: String): PartyPacket? = runCatching {
            when (text.firstOrNull()) {
                '0' -> Json.parseToJsonElement(text.drop(1)).jsonObject.let { o ->
                    val interval = o.getValue("pingInterval").jsonPrimitive.long
                    return Open(interval + o.getValue("pingTimeout").jsonPrimitive.long, interval)
                }
                '1' -> return Closed
                '2' -> return Ping
                else -> Unit
            }
            val (kind, id, body) = MESSAGE.find(text)?.destructured ?: return null
            when (kind) {
                "0" -> Joined(Json.parseToJsonElement(body).jsonObject.getValue("sid").jsonPrimitive.content)
                "1" -> Closed
                "3" -> id.toIntOrNull()?.let(::Answer)
                "4" -> Refused
                else -> Json.parseToJsonElement(body).jsonArray.let { a ->
                    a[0].jsonPrimitive.takeIf { it.isString }?.let { Event(it.content, a.getOrNull(1) ?: JsonNull) }
                }
            }
        }.getOrNull()

        fun write(event: String, payload: JsonElement?, answer: Int?): String =
            "42$NAMESPACE,${answer ?: ""}${JsonArray(listOfNotNull(JsonPrimitive(event), payload))}"
    }
}

/**
 * Connexion à un salon. Une seule tentative : c'est au salon de recommencer.
 * [on] et [lost] arrivent sur le fil d'OkHttp ; [lost] une seule fois, avec l'âge de la coupure en
 * millisecondes : elle se compte depuis le premier signe de vie manqué, comme sur le serveur.
 */
class PartySocket(
    http: OkHttpClient,
    url: HttpUrl,
    private val on: (PartyPacket) -> Unit,
    private val lost: (ago: Long) -> Unit,
) : WebSocketListener() {
    @Volatile private var over = false
    @Volatile private var heard = now()
    @Volatile private var silence = 45_000L
    @Volatile private var interval = 25_000L
    /** Le serveur ne parle plus depuis trop longtemps : à regarder de temps en temps. */
    val silent: Boolean get() = now() - heard > silence

    // Une connexion permanente ne doit pas tomber sous les délais des appels ordinaires.
    private val ws = http.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).callTimeout(0, TimeUnit.MILLISECONDS).build()
        .newWebSocket(Request.Builder().url(url).build(), this)

    fun send(event: String, payload: JsonElement? = null, answer: Int? = null) {
        ws.send(PartyPacket.write(event, payload, answer))
    }

    fun leave() {
        over = true
        ws.send(PartyPacket.LEAVE)
        ws.close(1000, null)
    }

    /** Perdue sans que personne l'ait voulu. */
    fun lose() {
        if (over) return
        over = true
        ws.cancel()
        lost(maxOf(0, now() - heard - interval))
    }

    override fun onMessage(webSocket: WebSocket, text: String) {
        if (over) return
        heard = now()
        when (val p = PartyPacket.read(text)) {
            null -> Unit
            is PartyPacket.Open -> { silence = p.silence; interval = p.interval; webSocket.send("40${PartyPacket.NAMESPACE},") }
            PartyPacket.Ping -> webSocket.send("3")
            PartyPacket.Closed, PartyPacket.Refused -> lose()
            else -> on(p)
        }
    }
    override fun onClosing(webSocket: WebSocket, code: Int, reason: String) = lose()
    override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) = lose()

    private fun now() = System.nanoTime() / 1_000_000
}
