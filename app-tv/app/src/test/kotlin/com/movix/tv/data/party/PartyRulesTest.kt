package com.movix.tv.data.party

import com.movix.tv.Fixtures
import com.movix.tv.data.movix.PlayRequest
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.list
import com.movix.tv.str
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Test

/** Mêmes cas que l'appli LG et le moteur du site. */
class PartyRulesTest {
    private val cases = Fixtures("watchparty-tv")
    private val json = Json { ignoreUnknownKeys = true }
    private fun JsonObject.num(name: String) = str(name)!!.toDouble()
    private fun JsonObject.seen(at: String) = Seen(num(at), num("position"), str("playing") == "true", num("rate"))

    @Test fun `code du salon`() = cases.each("code") { assertEquals(it.str("code"), PartySync.codeIn(it.str("typed")!!)) }

    @Test fun `messages lus`() = cases.each("read") { c ->
        val p = c["packet"].takeIf { it !is JsonNull }?.jsonObject
        val expected = when (p?.str("kind")) {
            null -> null
            "open" -> PartyPacket.Open(p.num("silence").toLong(), p.num("interval").toLong())
            "ping" -> PartyPacket.Ping
            "closed" -> PartyPacket.Closed
            "refused" -> PartyPacket.Refused
            "joined" -> PartyPacket.Joined(p.str("id")!!)
            "event" -> PartyPacket.Event(p.str("event")!!, p.getValue("payload"))
            else -> PartyPacket.Answer(p.num("id").toInt())
        }
        assertEquals(expected, PartyPacket.read(c.str("text")!!))
    }

    @Test fun `messages envoyes`() = cases.each("write") { c ->
        assertEquals(c.str("text"), PartyPacket.write(c.str("event")!!, c["payload"].takeIf { it !is JsonNull }, c.str("answer")?.toInt()))
    }

    @Test fun `titre du salon`() = cases.each("title") { c ->
        val r = c["request"].takeIf { it !is JsonNull }?.jsonObject
        val expected = r?.let {
            if (it.str("type") == "movie") PlayRequest(MediaType.MOVIE, it.num("id").toInt())
            else PlayRequest(MediaType.TV, it.num("id").toInt(), it.num("season").toInt(), it.num("episode").toInt(), anime = it.str("animeMode") == "true")
        }
        assertEquals(expected, json.decodeFromJsonElement(PartyMedia.serializer(), c.getValue("media")).request)
    }

    @Test fun `gestes`() = cases.each("gesture") { c ->
        val g = c["gesture"].takeIf { it !is JsonNull }?.jsonObject
        val expected = when (g?.str("kind")) {
            null -> null
            "play" -> Gesture.Play
            "pause" -> Gesture.Pause
            "seek" -> Gesture.Seek
            else -> Gesture.Speed(g.num("rate"))
        }
        assertEquals(expected, PartySync.gesture(c.getValue("seen").jsonObject.seen("at"), c.seen("now")))
    }

    @Test fun `suivi du salon`() = cases.each("move") { c ->
        val m = PartySync().apply { mode = SyncMode.of(c.str("mode")) }
            .move(PartyPlayback(true, 0.0, 0.0, c.num("roomRate")), 0.0, -c.num("drift"), true)
        assertEquals(c.str("action"), m.action.name.lowercase())
        assertEquals(c.num("rate"), m.rate, 1e-9)
    }

    /** Règle du site ; « away » et les attentes de la Synchro deviennent des actions. */
    @Test fun `regle du site`() = Fixtures("watchpartySyncPolicy").each("decide") { c ->
        val playing = c.str("roomPlaying") == "true"
        val sync = PartySync().apply { mode = SyncMode.of(c.str("mode")) }
        if (c.str("correcting") == "true") sync.move(PartyPlayback(true, 1.0, 0.0), 0.0, 0.0, true)
        val m = sync.move(PartyPlayback(playing, 0.0, 0.0, c.str("roomRate")?.toDouble()), 0.0, -c.num("drift"), c.str("localPlaying") == "true")
        assertEquals(c.num("rate"), m.rate, 1e-9)
        assertEquals(when (c.str("zone")) { "away" -> PartyAction.ASK; "behind" -> PartyAction.WAIT; "ahead" -> PartyAction.HOLD; else -> PartyAction.RATE }, m.action)
    }

    @Test fun `saut du salon`() = cases.each("roomJump") { c ->
        fun state(name: String) = c[name].takeIf { it !is JsonNull }?.let { json.decodeFromJsonElement<PartyPlayback>(it) }
        assertEquals(c.str("jump") == "true", PartySync.roomJump(state("before"), state("after")!!))
    }

    @Test fun `ecart affiche`() = cases.each("gap") { c -> assertEquals(c.str("text"), PartySync.gapText(c.num("seconds"))) }

    @Test fun `message sans mise en forme`() = cases.each("plain") { c -> assertEquals(c.str("plain"), PartySync.plain(c.str("text")!!)) }

    @Test fun `duree affichee`() = cases.each("length") { c -> assertEquals(c.str("text"), PartySync.gapText(c.num("seconds"))) }

    @Test fun `secondes restantes`() = cases.each("left") { c -> assertEquals(c.num("seconds").toInt(), PartySync.secondsLeft(c.num("end"), c.num("now"))) }

    @Test fun `horloge`() = Fixtures("watchpartySyncPolicy").each("clock") { c ->
        val sync = PartySync()
        c.list("samples").map { it.jsonObject }.forEach { s ->
            sync.addProbe(1000.0, 1000 + s.num("rttMs"), 1000 + s.num("offsetMs") + s.num("rttMs") / 2)
        }
        assertEquals(c.num("offsetMs"), sync.offsetMs, 1e-9)
        assertEquals(c.str("typicalRttMs")?.toLong(), sync.trip)
    }

    @Test fun `episode special reconnu`() {
        val special = PlayRequest(MediaType.TV, 1, 0, 2)
        val room = PartyMedia(mediaType = "tv", mediaId = "1", seasonNumber = 0, episodeNumber = 2).request!!
        assertEquals(true, special.sameTitle(room))
        assertEquals(false, special.sameTitle(PlayRequest(MediaType.TV, 1, 1, 2)))
    }

    @Test fun `message du systeme dans la langue de l'appli`() {
        val m = PartyMessage("1", text = "Paul a rejoint", textEn = "Paul joined", type = "system")
        assertEquals("Paul joined", m.textIn("en"))
        assertEquals("Paul a rejoint", m.textIn("fr"))
        assertEquals("Paul a rejoint", m.copy(textEn = null).textIn("en"))
    }

    /** Place gardée après un arrêt de l'appli : le titre se retrouve en texte. */
    @Test fun `titre du lecteur comme celui du salon`() {
        val lu = com.movix.tv.data.movix.PlayRequest(com.movix.tv.data.tmdb.MediaType.TV, 1, null, 3, imdbId = "tt1")
        assertEquals(PartyMedia(mediaType = "tv", mediaId = "1", seasonNumber = 1, episodeNumber = 3).request.toString(), lu.shared.toString())
    }
}
