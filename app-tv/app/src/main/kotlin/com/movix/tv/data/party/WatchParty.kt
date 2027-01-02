package com.movix.tv.data.party

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.movix.tv.data.movix.PlayRequest
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import java.util.UUID
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.roundToInt

/** Ce que le salon lit et commande du lecteur, sur le fil principal. */
interface PartyPlayer {
    val request: PlayRequest
    /** Vidéo ouverte et appli à l'écran : une pause de mise en veille n'est pas un geste. */
    val ready: Boolean
    /** Appli en veille. */
    val away: Boolean
    /** En secondes, comme le salon. */
    val position: Double
    /** `null` tant qu'elle n'est pas connue. */
    val duration: Double?
    /** Secondes déjà chargées devant la lecture. */
    val ahead: Double
    /** Réserve pleine : le lecteur ne charge plus rien. */
    val full: Boolean
    /** Lecture voulue, même pendant un chargement. */
    val playing: Boolean
    val rate: Double
    val buffering: Boolean
    val ended: Boolean
    fun play(on: Boolean)
    fun seek(position: Double)
    fun speed(rate: Double)
    fun open(request: PlayRequest, title: String)
    /** Fiche du titre en cours, pour l'annoncer au salon. */
    fun media(position: Double): JsonObject
}

@Serializable
data class PartyMessage(
    val id: String,
    val senderId: String? = null,
    val senderNickname: String = "",
    val text: String = "",
    /** Message du système en anglais ; absent d'un ancien serveur. */
    val textEn: String? = null,
    val type: String? = null,
    val timestamp: Double = 0.0,
) {
    val isSystem: Boolean get() = type == "system"
    fun textIn(language: String) = if (language == "en") textEn ?: text else text
}

@Serializable
data class ControlRequest(val participantId: String, val nickname: String = "")

data class PartyReaction(val id: String, val emoji: String, val nickname: String)

enum class PartyStatus { CONNECTING, CONNECTED, RECONNECTING, ENDED }
/** `DROPPED` : réseau perdu trop longtemps ; le salon existe peut-être encore. */
enum class PartyEnding { REMOVED, CLOSED, REFUSED, LIMITED, DROPPED }

/** Pause demandée par un invité. */
data class PartyVote(val nickname: String, val seconds: Int, val endTime: Double, val voted: Boolean = false)

/**
 * Salon en cours : chacun lit sa source, seule la position est commune. Même
 * logique que `app-webos/src/app/lib/party.ts` et que `WatchParty.swift`.
 * Tout se passe sur le fil de [scope].
 */
@Stable
class WatchParty(
    val ticket: PartyTicket,
    room: PartyRoom,
    /** Salon ouvert depuis ce lecteur, qui donne la première lecture. */
    leads: Boolean,
    private val api: PartyApi,
    private val scope: CoroutineScope,
    /** Profil sans limite d'âge : l'hôte choisit le titre, sans contrôle d'âge. Limite inconnue : `false`. */
    private val allowed: () -> Boolean,
    /** Geste refusé : seul l'hôte commande. */
    private val refused: () -> Unit,
    /** Nouvel essai : la vidéo a continué sans le salon, sa place est celle du lecteur. */
    private var stays: Boolean = false,
) {
    var room by mutableStateOf(room); private set
    var status by mutableStateOf(PartyStatus.CONNECTING); private set
    var ending by mutableStateOf<PartyEnding?>(null); private set
    var members by mutableStateOf<List<PartyMember>>(emptyList()); private set
    var messages by mutableStateOf<List<PartyMessage>>(emptyList()); private set
    /** Ce que les autres viennent de dire, à montrer un instant. */
    var recent by mutableStateOf<List<PartyMessage>>(emptyList()); private set
    /** Demandes de prendre les commandes, pour l'hôte. */
    var requests by mutableStateOf<List<ControlRequest>>(emptyList()); private set
    /** Synchro : qui le salon attend. */
    var waitingFor by mutableStateOf<List<PartyMember>>(emptyList()); private set
    /** Invité : lecture demandée alors que le salon est en pause ; elle partira avec lui. */
    var awaiting by mutableStateOf(false); private set
    var reactions by mutableStateOf<List<PartyReaction>>(emptyList()); private set
    /** Synchro : le salon vient de cesser d'attendre ce lecteur ; dit un instant. */
    var excluded by mutableStateOf(false); private set
    /** Retard en secondes, quand la personne peut choisir de rejoindre le salon ; négatif : avance. */
    var gap by mutableStateOf<Int?>(null); private set
    var vote by mutableStateOf<PartyVote?>(null); private set
    /** Secondes restantes pour voter, puis avant la fin de la pause minutée ; 0 : rien à montrer. */
    var voteLeft by mutableStateOf(0); private set
    var pauseLeft by mutableStateOf(0); private set
    /** Synchro : ce lecteur, en avance, repart dans tant de secondes. */
    var resumeIn by mutableStateOf(0); private set
    private var me by mutableStateOf<String?>(null)
    private var leads by mutableStateOf(leads)

    val isHost: Boolean get() = me != null && room.hostId == me
    val canControl: Boolean get() = isHost || room.controlMode == "democratic" || inControl(me)
    fun inControl(id: String?): Boolean = id in room.coHosts
    /** Le salon attend la vidéo de ce lecteur. */
    val waitedFor: Boolean get() = waitingFor.any { it.id == me }
    /** Le serveur ne laisse annuler une pause qu'à l'hôte et aux co-hôtes. */
    val canCancelPause: Boolean get() = pauseLeft > 0 && (isHost || inControl(me))
    fun isMine(m: PartyMessage) = m.senderId == me
    fun isMe(m: PartyMember) = m.id == me
    /** Les autres personnes du salon. */
    val others: List<PartyMember> get() = members.filter { it.id != me }
    /** Ceux que le salon attend, et que cette personne peut choisir de ne plus attendre. */
    val skippable: List<PartyMember> get() = if (canControl) waitingFor.filter { it.id != me } else emptyList()
    val canChat: Boolean get() = room.chatEnabled || isHost
    val asked: Boolean get() = requests.any { it.participantId == me }
    /** Salon conduit par quelqu'un d'autre : la suite vient de lui. */
    val guided: Boolean get() = !isHost && !leads

    private var socket: PartySocket? = null
    private val sync = PartySync().apply { mode = room.mode }
    private val probes = HashMap<String, Long>()
    private var lastProbe = 0L
    private var retries = 0
    private var job: Job? = null
    private var retry: Job? = null
    private val answers = HashMap<Int, () -> Unit>()
    private var lastAnswer = 0

    private var player: PartyPlayer? = null
    private var playback: PartyPlayback? = null
    /** Ordre daté dans le futur. */
    private var planned: PartyPlayback? = null
    /** Geste envoyé, réponse attendue : les états reçus entre-temps sont plus vieux que lui. */
    private var unanswered = 0L
    /** Pause ou saut pour soi, de qui n'a pas les commandes. */
    private var apart = false
    /** Lecteur déjà mis à sa place : ensuite, un écart ne le fait plus sauter. */
    private var placed = false
    /** Position à retrouver au lieu de celle du salon : appli relancée. */
    private var resumeAt: Double? = null
    /** Synchro : le salon a gardé la place et attend ce lecteur. */
    private var kept = false
    private var lostAt = 0L
    /** Retour après une coupure : le premier état du salon n'est pas un saut à suivre. */
    private var returning = false
    /** Synchro : quelqu'un a choisi de ne plus attendre ce lecteur, qui suit alors comme en Fluide. */
    private var skipped = false
    private var pauseEnd = 0.0
    private var savedAt = 0L
    private var driftToldAt = 0L
    private var seen: Seen? = null
    private var jumping = 0L
    /** Sauts encore permis : ce lecteur est à placer sur le salon. */
    private var placing = 0
    private var jumpedAt = 0L
    /** Temps que met la vidéo à repartir après un saut, ajouté aux suivants. */
    private var lead = 0.0
    private var measuring = false
    private var delaying = false
    private var needed = READY_AHEAD
    private var lastBeat = 0L
    private var endTold = false
    /** Hôte : le prochain titre est annoncé, sa vidéo pas encore lancée. */
    private var preparing = false
    private var reactedAt = 0L
    private var shared = room.media.request

    /** Mode que suit ce lecteur. */
    private val mode: SyncMode get() = if (skipped && room.mode == SyncMode.SYNCHRO) SyncMode.FLUID else room.mode

    init {
        api.lastSeat?.takeIf { it.roomId == ticket.roomId && it.media == shared.toString() }?.let { resumeAt = it.position }
    }

    fun start(player: PartyPlayer) {
        if (!allowed()) return finish(PartyEnding.LIMITED)
        this.player = player
        connect()
        job = scope.launch {
            while (isActive) {
                if (socket?.silent == true) socket?.lose()
                if (now() - lastProbe >= if (sync.calibrated) 30_000 else 1000) probe()
                tick()
                count()
                delay(TICK_MS)
            }
        }
    }

    fun leave() {
        job?.cancel()
        retry?.cancel()
        socket?.leave()
        socket = null
        player?.speed(1.0)
        player = null
    }

    private fun finish(why: PartyEnding) {
        if (status == PartyStatus.ENDED) return
        leave()
        ending = why
        status = PartyStatus.ENDED
    }

    // ---------- connexion ----------

    private fun connect() {
        var mine: PartySocket? = null
        mine = api.connect(ticket, on = { p -> scope.launch { if (mine === socket) receive(p) } }, lost = { ago -> scope.launch { if (mine === socket) lost(ago) } })
        socket = mine
    }

    private fun lost(ago: Long) {
        if (player == null) return
        socket = null
        answers.clear()
        seen = null
        unanswered = 0
        if (status == PartyStatus.CONNECTED) lostAt = now() - ago
        if (++retries > MAX_RETRIES) return finish(PartyEnding.DROPPED)
        status = PartyStatus.RECONNECTING
        retry = scope.launch {
            delay(minOf(15L, 1L shl minOf(retries - 1, 4)) * 1000)
            connect()
        }
    }

    private fun emit(event: String, payload: JsonElement? = null, answered: (() -> Unit)? = null) {
        val id = answered?.let { ++lastAnswer }
        if (id != null) answers[id] = answered
        socket?.send(event, payload, id)
    }

    private fun probe() {
        if (status != PartyStatus.CONNECTED) return
        val at = now()
        lastProbe = at
        // Les mesures restées sans réponse ne s'accumulent pas.
        probes.values.removeAll { at - it > 10_000 }
        val id = UUID.randomUUID().toString()
        probes[id] = at
        emit("sync:probe", buildJsonObject { put("probeId", id); put("clientSentAt", at); sync.trip?.let { put("rttMs", it) } })
    }

    private fun receive(p: PartyPacket) {
        when (p) {
            is PartyPacket.Joined -> {
                me = p.id
                retries = 0
                status = PartyStatus.CONNECTED
                // Finis pendant la coupure, ils resteraient ; le serveur renvoie la pause en cours.
                vote = null
                pauseEnd = 0.0
                if (lostAt != 0L && now() - lostAt > SHORT_CUT_MS) {
                    // Fluide : il garde sa position. Synchro : aussi, si le salon a gardé sa place (`seat:returned`) ou s’il est en pause pour lui seul.
                    if (mode == SyncMode.FLUID) {
                        returning = true
                        // Coupé pendant son placement : ce saut-là ne vaut plus.
                        placing = 0
                    } else if (!apart) placed = false
                }
                if (apart) stepAside()
                emit("playback:getState")
                probe()
            }
            is PartyPacket.Answer -> answers.remove(p.id)?.invoke()
            // Un message mal formé ne fait pas tomber le lecteur.
            is PartyPacket.Event -> runCatching { on(p.event, p.payload) }
            else -> Unit
        }
    }

    private fun on(event: String, p: JsonElement) {
        fun str(k: String) = p.jsonObject[k]?.jsonPrimitive?.contentOrNull
        fun <T> read(s: kotlinx.serialization.KSerializer<T>) = api.json.decodeFromJsonElement(s, p)
        when (event) {
            "room:info" -> {
                room = read(PartyRoom.serializer())
                members = room.participants
                sync.mode = mode
                titleMayHaveChanged()
            }
            "media:updated" -> { room = room.copy(media = read(PartyMedia.serializer())); titleMayHaveChanged() }
            "room:participants" -> members = read(ListSerializer(PartyMember.serializer()))
            // Tant que ce lecteur doit donner la première lecture, celle du salon ne vaut rien.
            "room:playback", "playback:state" -> if (!leads && now() - unanswered >= ANSWER_MS) follow(read(PartyPlayback.serializer()))
            "sync:modeChanged" -> {
                room = room.copy(syncMode = str("mode"))
                skipped = false
                apart = false
                awaiting = false
                placed = false
                resumeAt = null
                sync.mode = mode
                emit("playback:getState")
            }
            "sync:probeResult" -> {
                val sent = probes.remove(str("probeId")) ?: return
                val at = now()
                sync.addProbe(sent.toDouble(), at.toDouble(), p.jsonObject.getValue("serverSentAt").jsonPrimitive.doubleOrNull ?: return)
            }
            // L'historique arrive après l'annonce de notre propre entrée.
            "room:chat" -> {
                val m = read(PartyMessage.serializer())
                if (messages.any { it.id == m.id }) return
                messages = (messages + m).sortedBy { it.timestamp }.takeLast(200)
                show(m)
            }
            "message:deleted" -> messages = messages.filter { it.id != str("messageId") }
            "room:chatToggled" -> room = room.copy(chatEnabled = str("enabled") == "true")
            "control:state" -> {
                val next = read(PartyRoom.serializer())
                room = room.copy(controlMode = next.controlMode, coHosts = next.coHosts)
                requests = p.jsonObject["pendingRequests"]?.let { api.json.decodeFromJsonElement(ListSerializer(ControlRequest.serializer()), it) }.orEmpty()
            }
            "lossless:state" -> {
                waitingFor = p.jsonObject["waitingFor"]?.let { api.json.decodeFromJsonElement(ListSerializer(PartyMember.serializer()), it) }.orEmpty()
                delaying = waitingFor.any { it.id == me }
                val out = (p.jsonObject["excluded"] as? JsonArray)?.any { it.jsonPrimitive.contentOrNull == me } == true
                if (out && !skipped) { excluded = true; scope.launch { delay(SHOWN_MS); excluded = false } }
                skipped = out
                sync.mode = mode
                needed = (p.jsonObject["readyBuffers"] as? JsonObject)?.get(me ?: "")?.jsonPrimitive?.doubleOrNull ?: READY_AHEAD
            }
            "seat:returned" -> { kept = true; if (lostAt != 0L) placed = true }
            "reaction:received" -> {
                val next = PartyReaction(str("id")!!, str("emoji")!!, str("senderNickname").orEmpty())
                reactions = (reactions + next).takeLast(4)
                scope.launch { delay(REACTION_MS); reactions = reactions.filter { it !== next } }
            }
            "vote:started" -> {
                vote = PartyVote(str("requestedByNickname").orEmpty(), str("requestedDuration")!!.toDouble().roundToInt(), str("endTime")!!.toDouble())
                count()
            }
            "vote:ended" -> { vote = null; count() }
            "pause:timerStarted" -> { pauseEnd = str("endTime")!!.toDouble(); count() }
            "pause:timerCancelled" -> { pauseEnd = 0.0; count() }
            "room:kicked" -> finish(PartyEnding.REMOVED)
            "room:closed" -> finish(PartyEnding.CLOSED)
            // Salon disparu, jeton refusé ou salon plein : se reconnecter n'y changerait rien.
            "error" -> finish(PartyEnding.REFUSED)
        }
    }

    /** Seul dans le salon, il n'y a que sa propre arrivée à lire ; l'historique, lui, est déjà vieux. */
    private fun show(m: PartyMessage) {
        if (members.size < 2 || isMine(m) || serverNow - m.timestamp > FRESH_MS) return
        recent = (recent + m).sortedBy { it.timestamp }.takeLast(4)
        scope.launch { delay(SHOWN_MS); recent = recent - m }
    }

    // ---------- actions ----------

    fun say(text: String) = text.trim().take(MAX_MESSAGE).let { if (it.isNotEmpty()) emit("chat:message", buildJsonObject { put("text", it) }) }
    fun react(emoji: String) {
        if (now() - reactedAt < REACT_EVERY_MS) return
        reactedAt = now()
        emit("reaction:send", buildJsonObject { put("emoji", emoji) })
    }
    fun setSeats(wanted: Int) {
        val max = maxOf(wanted.coerceIn(SEATS), members.size)
        emit("room:setMaxParticipants", buildJsonObject { put("max", max) })
        room = room.copy(maxParticipants = max)
    }
    fun setMode(mode: SyncMode) = emit("sync:setMode", buildJsonObject { put("mode", mode.id) })
    fun setPublic(on: Boolean) {
        emit("room:setVisibility", buildJsonObject { put("isPublic", on) })
        room = room.copy(isPublic = on)
    }
    fun setChat(on: Boolean) = emit("room:toggleChat", buildJsonObject { put("enabled", on) })
    fun shareControl(on: Boolean) = emit("control:setMode", buildJsonObject { put("mode", if (on) "democratic" else "host-only") })
    fun stopWaiting(member: PartyMember) = emit("lossless:skip", buildJsonObject { put("participantId", member.id) })
    fun castVote(yes: Boolean) {
        val open = vote?.takeUnless { it.voted } ?: return
        emit("vote:cast", buildJsonObject { put("vote", yes) })
        vote = open.copy(voted = true)
    }
    fun cancelPause() = emit("pause:cancel")
    fun takeBack(participantId: String) = emit("control:revoke", buildJsonObject { put("participantId", participantId) })
    fun remove(participantId: String) = emit("participant:kick", buildJsonObject { put("participantId", participantId) })
    fun askControl() = emit("control:request")
    fun answer(participantId: String, yes: Boolean) =
        emit(if (yes) "control:approve" else "control:deny", buildJsonObject { put("participantId", participantId) })

    // ---------- titre ----------

    /** Titre changé par l'hôte : chacun ouvre le sien. */
    private fun titleMayHaveChanged() {
        val wanted = room.media.request ?: return
        val p = player ?: return
        if (!allowed()) return finish(PartyEnding.REFUSED)
        if (shared?.sameTitle(wanted) == true) return
        shared = wanted
        forgetLoading()
        if (p.request.sameTitle(wanted)) return
        playback = null
        planned = null
        resumeAt = null
        stays = false
        placed = false
        apart = false
        awaiting = false
        p.open(wanted, room.media.title)
    }

    /** Autre vidéo : elle ne charge pas comme la précédente. */
    private fun forgetLoading() {
        lead = 0.0
        measuring = false
    }

    // ---------- lecture ----------

    private fun now() = System.currentTimeMillis()
    private val serverNow: Double get() = now() + sync.offsetMs

    /** Comptes à rebours affichés. */
    private fun count() {
        // L'heure du serveur n'est pas encore connue.
        if (sync.trip == null) return
        voteLeft = vote?.let { PartySync.secondsLeft(it.endTime, serverNow) } ?: 0
        pauseLeft = PartySync.secondsLeft(pauseEnd, serverNow)
    }

    private fun follow(state: PartyPlayback) {
        val wait = state.updatedAt - serverNow
        if (wait > 20 && wait < 5000) {
            planned = state
            scope.launch { delay(wait.toLong()); tick() }
            return
        }
        planned = null
        adopt(state)
        if (room.mode == SyncMode.CLASSIC && isHost) align(state, exactly = true)
    }

    /** Quelqu'un a sauté ailleurs : ce lecteur le suit. */
    private fun adopt(state: PartyPlayback) {
        // Une pause arrive avec l'image du clic : elle semble reculer du délai des ordres.
        val same = playback?.isPlaying?.let { it == state.isPlaying } ?: true
        if (same && !apart && !returning && PartySync.roomJump(playback, state)) {
            placing = PLACEMENT_ATTEMPTS
            jumpedAt = 0
        }
        returning = false
        if (state.isPlaying) awaiting = false
        playback = state
    }
    /** « Rejoindre » : retour sur le salon. */
    fun rejoin() {
        if (apart) comeBack()
        placing = PLACEMENT_ATTEMPTS
        gap = null
        playback?.let { align(it, exactly = true) }
    }

    private fun stepAside() {
        apart = true
        // Fluide : en pause pendant son placement, il reprendra où il était, sans finir ce saut-là.
        if (mode == SyncMode.FLUID) placing = 0
        emitReport(waiting = false, position = null, ready = true, apart = true)
    }
    /** Fin de la pause pour soi : le salon compte de nouveau sur ce lecteur. */
    private fun comeBack() {
        apart = false
        emitReport(waiting = false, position = null, ready = false)
    }

    private fun look(p: PartyPlayer) = Seen(now().toDouble(), p.position, p.playing, p.rate)
    private fun atEnd(p: PartyPlayer) = p.ended || (p.duration ?: Double.MAX_VALUE) - 2 < p.position

    private fun tick() {
        val p = player ?: return
        // La limite peut arriver ou changer en cours de salon.
        if (!allowed()) return finish(PartyEnding.LIMITED)
        val told = shared
        val moved = isHost && !leads && told != null && !p.request.sameTitle(told)
        // L'hôte ouvre un autre titre : les autres le savent avant que sa vidéo se lance.
        if (moved && !preparing && status == PartyStatus.CONNECTED && !p.ready && !p.away) {
            preparing = true
            emit("media:preparing")
        }
        if (status != PartyStatus.CONNECTED || !p.ready) {
            seen = null
            gap = null
            resumeIn = 0
            // En veille, le salon l'attend (Synchro) comme tout lecteur en retard.
            val state = playback
            if (p.away && placed && !apart && state?.isPlaying == true && state.positionAt(serverNow) - p.position >= 1) report(p, waiting = true)
            return
        }
        planned?.takeIf { it.updatedAt <= serverNow + 20 }?.let { adopt(it); planned = null }
        if (moved) {
            // Épisode changé par l'hôte sur la télé : le salon suit une fois la vidéo lancée.
            shared = p.request.shared
            forgetLoading()
            leads = true
            preparing = false
            seen = null
            return emit("media:change", p.media(0.0))
        }
        if (jumping != 0L) {
            // Le lecteur annonce la nouvelle place avant d'avoir chargé : la mesure attend l'image.
            if (p.buffering && now() - jumping < 10_000) return
            jumping = 0
            seen = look(p)
        }
        val current = look(p)
        val before = seen
        seen = current
        val state = playback
        if (before == null) {
            endTold = false
            // Vidéo lancée : elle donne sa lecture au salon.
            if (leads && isHost) {
                leads = false
                placed = true
                tell(p, if (current.playing) "play" else "pause")
            }
            if (placed) return
        }
        if (!placed) { if (state != null) place(p, state); return }
        save(current.position)
        val gesture = PartySync.gesture(before ?: return, current)
        if (gesture != null || apart) resumeIn = 0
        when {
            gesture != null -> done(p, gesture)
            state != null && !apart -> keepUp(p, state)
            // Saut ou pause pour soi : la personne voit où est le salon, et peut le rejoindre.
            else -> gap = if (state != null) (state.positionAt(serverNow) - current.position).roundToInt().takeIf { it != 0 } else null
        }
        if (room.mode == SyncMode.CLASSIC && isHost && now() - lastBeat >= HEARTBEAT_MS) {
            lastBeat = now()
            tell(p, "heartbeat")
        }
    }

    /** Lecteur à placer : sur le salon, ou là où il en était s'il revient. */
    private fun place(p: PartyPlayer, state: PartyPlayback) {
        placed = true
        val stay = stays && mode == SyncMode.FLUID
        val back = if (stay) p.position else resumeAt.takeIf { !stays && (mode == SyncMode.FLUID || (mode == SyncMode.SYNCHRO && kept)) }
        resumeAt = null
        stays = false
        placing = if (back == null) PLACEMENT_ATTEMPTS else 0
        if (back == null) return align(state, exactly = true)
        setPlaying(p, state.isPlaying)
        setRate(p, state.rate)
        if (!stay) jumpTo(p, back)
    }
    private fun save(position: Double) {
        if (now() - savedAt < 1000) return
        savedAt = now()
        api.lastSeat = LastSeat(ticket.roomId, ticket.token, shared.toString(), position)
    }

    /** Fluide et Synchro : geste d'un invité sans contrôle, pour lui seul. */
    private fun alone(p: PartyPlayer, gesture: Gesture, end: Boolean) {
        val state = playback ?: return
        val synchro = mode == SyncMode.SYNCHRO
        when {
            gesture == Gesture.Pause -> if (!end) stepAside()
            // Fluide : la lecture reprend où elle était. Synchro : sur l'image du salon.
            gesture == Gesture.Play && state.isPlaying -> if (apart) { if (synchro) rejoin() else comeBack() }
            // Salon en pause : il repartira avec lui. Un second appui annule.
            gesture == Gesture.Play -> {
                setPlaying(p, false)
                if (awaiting) stepAside() else if (apart) comeBack()
                awaiting = !awaiting
            }
            gesture == Gesture.Seek && !synchro -> stepAside()
            else -> {
                refused()
                if (gesture is Gesture.Speed) setRate(p, state.rate)
                // Le salon l'attend déjà : son lecteur rattrape seul son chargement.
                else if (!apart && !delaying) align(state, exactly = true)
            }
        }
    }

    private fun done(p: PartyPlayer, gesture: Gesture) {
        val end = atEnd(p)
        if (!canControl && room.mode != SyncMode.CLASSIC) return alone(p, gesture, end)
        if (apart && canControl) {
            // Il a reçu les commandes pendant sa pause pour lui seul.
            if (gesture == Gesture.Play && playback?.isPlaying == true) return alone(p, gesture, end)
            comeBack()
        }
        awaiting = false
        if (!canControl) {
            // Classique : la pause ne vaut pas non plus pour lui seul, la lecture repart aussitôt, comme sur le site.
            if (gesture != Gesture.Pause || !end) playback?.let { align(it, exactly = true) }
            if (gesture != Gesture.Play && !end) refused()
            return
        }
        when {
            gesture is Gesture.Speed -> if (room.mode != SyncMode.CLASSIC) emit("playback:setRate", buildJsonObject { put("rate", gesture.rate) })
            // Une version plus courte chez un co-hôte n'arrête pas le salon.
            gesture == Gesture.Pause && p.ended -> { if (isHost && !endTold) tell(p, "ended"); endTold = true }
            else -> tell(p, when (gesture) { Gesture.Play -> "play"; Gesture.Pause -> "pause"; else -> "seek" })
        }
    }

    /** Dit au salon où en est ce lecteur ; un geste vaut tout de suite ici, sans attendre la réponse. */
    private fun tell(p: PartyPlayer, reason: String) {
        val playing = p.playing
        val position = p.position
        playback = PartyPlayback(playing, position, serverNow, playback?.playbackRate)
        val update = buildJsonObject { put("isPlaying", playing); put("position", position); put("reason", reason) }
        if (reason == "heartbeat") return emit("playback:update", update)
        planned = null
        val sent = now()
        unanswered = sent
        emit("playback:update", update) { if (unanswered == sent) unanswered = 0 }
    }

    private fun setRate(p: PartyPlayer, rate: Double) {
        if (abs(p.rate - rate) > 0.001) p.speed(rate)
        seen = seen?.copy(rate = rate)
    }
    private fun setPlaying(p: PartyPlayer, on: Boolean) {
        if (p.playing == on) return
        p.play(on)
        seen = seen?.copy(playing = on)
    }

    /** Garde le lecteur sur le salon, d'un passage à l'autre. */
    private fun keepUp(p: PartyPlayer, roomState: PartyPlayback) {
        val mode = mode
        // En classique, le lecteur de l'hôte est la référence : rien à corriger.
        if (mode == SyncMode.CLASSIC && isHost) return
        // L'hôte arrivé à la fin n'arrête pas les autres : le salon n'avance plus au-delà.
        val end = p.duration ?: Double.MAX_VALUE
        val state = if (roomState.isPlaying && roomState.positionAt(serverNow) > end) roomState.copy(position = end, updatedAt = serverNow) else roomState
        val m = sync.move(state, now().toDouble(), p.position, p.playing)
        // Écart de ce lecteur, pour le tableau de l'hôte.
        if (mode == SyncMode.SYNCHRO && now() - driftToldAt >= DRIFT_REPORT_MS) {
            driftToldAt = now()
            emit("sync:drift", buildJsonObject { put("seconds", (m.drift * 100).roundToInt() / 100.0) })
        }
        // Encore à placer : un saut, puis la vitesse.
        if (abs(m.drift) <= 1) placing = 0
        val asks = m.action == PartyAction.ASK && placing == 0
        gap = if (asks) m.drift.roundToInt() else null
        // Synchro : en avance, le lecteur attend que le salon le rejoigne.
        val holds = mode == SyncMode.SYNCHRO && state.isPlaying && !p.playing && m.drift < -0.1 && placing == 0
        resumeIn = if (holds) ceil(-m.drift / state.rate).toInt() else 0
        if (!state.isPlaying) {
            setPlaying(p, false)
            report(p, waiting = false)
            // Chacun s'arrête où il est ; en Synchro, le serveur échelonne la reprise.
            if (placing > 0 || (mode == SyncMode.CLASSIC && abs(m.drift) > 0.5)) align(state, exactly = true)
            return
        }
        if (!p.playing) {
            if (holds) return report(p, waiting = false)
            if (!atEnd(p)) { if (placing > 0 || mode == SyncMode.CLASSIC) align(state, exactly = false) else setPlaying(p, true) }
            return
        }
        if (p.buffering) {
            if (mode == SyncMode.SYNCHRO && m.drift >= 1 && placing == 0) report(p, waiting = true)
            return
        }
        if (measuring) {
            measuring = false
            lead = (lead + m.drift).coerceIn(0.0, 10.0)
        }
        if (placing > 0 && mode != SyncMode.CLASSIC) {
            if (now() - jumpedAt > JUMP_EVERY_MS) align(state, exactly = false)
            return
        }
        when {
            asks || m.action == PartyAction.RATE -> setRate(p, m.rate)
            m.action == PartyAction.HOLD -> setPlaying(p, false)
            m.action == PartyAction.WAIT -> report(p, waiting = true)
            // Un réseau lent ne rattrape rien en sautant sans cesse.
            now() - jumpedAt > JUMP_EVERY_MS -> align(state, exactly = false)
        }
        if (delaying) report(p, waiting = false)
    }

    /** Place le lecteur sur [state] : lecture ou pause, vitesse, et un saut s'il en est loin. */
    private fun align(state: PartyPlayback, exactly: Boolean) {
        val p = player ?: return
        val target = state.positionAt(serverNow)
        setPlaying(p, state.isPlaying)
        setRate(p, state.rate)
        if (abs(target - p.position) <= if (exactly && !state.isPlaying) 0.3 else 1.0) return
        if (placing > 0) placing--
        measuring = state.isPlaying
        // Synchro : l'image exacte, pour ne rien faire manquer à qui charge lentement.
        jumpTo(p, target + if (state.isPlaying && mode != SyncMode.SYNCHRO) lead else 0.0)
    }
    private fun jumpTo(p: PartyPlayer, position: Double) {
        jumpedAt = now()
        jumping = jumpedAt
        p.seek(position.coerceIn(0.0, maxOf(0.0, (p.duration ?: Double.MAX_VALUE) - 1)))
    }

    /** Synchro : où en est ce lecteur, et s'il peut repartir sans bloquer le salon. */
    private fun report(p: PartyPlayer, waiting: Boolean) {
        if (now() - lastBeat < HEARTBEAT_MS) return
        lastBeat = now()
        // Pas encore placé : sa position n'est pas celle d'où il repartira.
        if (placing > 0) return emitReport(waiting = false, position = null, ready = false)
        val rest = (p.duration ?: Double.MAX_VALUE) - p.position
        // Une vidéo lourde remplit la mémoire de la télé avant `needed` : elle ne serait jamais prête.
        // Au-delà de 1×, l'avance chargée se consomme plus vite.
        val ahead = needed * maxOf(1.0, playback?.rate ?: 1.0)
        val ready = p.ended || (!p.buffering && (p.ahead >= minOf(ahead, rest - 0.1) || (p.full && p.ahead >= READY_AHEAD)))
        emitReport(waiting, p.position, ready)
    }
    private fun emitReport(waiting: Boolean, position: Double?, ready: Boolean, apart: Boolean = false) {
        if (mode != SyncMode.SYNCHRO) return
        emit("lossless:report", buildJsonObject { put("waiting", waiting); put("position", position); put("ready", ready); if (apart) put("apart", true) })
    }

    companion object {
        val EMOJIS = listOf("😂", "❤️", "🔥", "👏", "😍", "🥳")
        private const val TICK_MS = 250L
        private const val DRIFT_REPORT_MS = 2000L
        private const val HEARTBEAT_MS = 1000L
        private const val JUMP_EVERY_MS = 6000L
        /** Sauts tentés pour placer le lecteur ; ensuite, la personne choisit. */
        private const val PLACEMENT_ATTEMPTS = 3
        private const val ANSWER_MS = 3000L
        /** Coupure trop courte pour être une absence (même délai que le serveur). */
        private const val SHORT_CUT_MS = 5000L
        private const val REACTION_MS = 3000L
        /** Une réaction par seconde au plus, comme sur le site. */
        private const val REACT_EVERY_MS = 1000L
        /** Places d'un salon, comme sur le site et le serveur. */
        private val SEATS = 2..50
        /** Le serveur garde un salon vide cinq minutes. */
        private const val MAX_RETRIES = 20
        const val MAX_MESSAGE = 500
        private const val FRESH_MS = 20_000
        private const val SHOWN_MS = 8_000L
        private const val READY_AHEAD = 3.0
    }
}
