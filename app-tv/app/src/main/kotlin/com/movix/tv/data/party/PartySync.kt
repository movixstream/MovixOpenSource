package com.movix.tv.data.party

import com.movix.tv.data.movix.PlayRequest
import com.movix.tv.data.tmdb.MediaType
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/** Un seul nom par mode sur toutes les plateformes : Fluide, Synchro, Classique. */
@Serializable
enum class SyncMode(val id: String) {
    @SerialName("pro") FLUID("pro"),
    @SerialName("lossless") SYNCHRO("lossless"),
    @SerialName("classic") CLASSIC("classic");

    companion object { fun of(id: String?) = entries.firstOrNull { it.id == id } ?: CLASSIC }
}

@Serializable
data class PartyPlayback(
    val isPlaying: Boolean,
    val position: Double,
    val updatedAt: Double,
    val playbackRate: Double? = null,
) {
    val rate: Double get() = playbackRate?.takeIf { it > 0 } ?: 1.0
    /** Position du salon à l'heure du serveur [now], en secondes de vidéo. */
    fun positionAt(now: Double) = if (isPlaying) position + maxOf(0.0, now - updatedAt) / 1000 * rate else position
}

@Serializable
data class PartyMedia(
    val title: String = "",
    val mediaType: String? = null,
    val mediaId: String? = null,
    val seasonNumber: Int? = null,
    val episodeNumber: Int? = null,
    val isAnime: Boolean? = null,
) {
    /** Titre à lire ; `null` quand le salon ne dit pas lequel. */
    val request: PlayRequest?
        get() {
            val id = mediaId?.takeIf { it.isNotEmpty() && it.all { c -> c in '0'..'9' } }?.toIntOrNull() ?: return null
            if (mediaType != "tv") return PlayRequest(MediaType.MOVIE, id)
            return PlayRequest(MediaType.TV, id, seasonNumber ?: 1, episodeNumber?.takeIf { it > 0 } ?: 1, anime = isAnime == true)
        }
}

/** Le même film, ou le même épisode dans la même numérotation. */
fun PlayRequest.sameTitle(o: PlayRequest) =
    type == o.type && tmdbId == o.tmdbId && (!isTv || ((season ?: 1) == (o.season ?: 1) && (episode ?: 1).coerceAtLeast(1) == (o.episode ?: 1).coerceAtLeast(1) && isAnimeMode == o.isAnimeMode))

/** Titre d'un lecteur, sous la forme que donne le salon : les deux se comparent aussi en texte. */
val PlayRequest.shared: PlayRequest?
    get() = PartyMedia(mediaType = if (isTv) "tv" else "movie", mediaId = "$tmdbId", seasonNumber = season, episodeNumber = episode, isAnime = isAnimeMode).request

data class Seen(val at: Double, val position: Double, val playing: Boolean, val rate: Double)

sealed interface Gesture {
    data object Play : Gesture
    data object Pause : Gesture
    data object Seek : Gesture
    data class Speed(val rate: Double) : Gesture
}

/** `HOLD` : en avance, attendre sur place ; `WAIT` : en retard, demander au salon d'attendre ; `ASK` : loin, la vitesse corrige et la personne peut rejoindre. */
enum class PartyAction { RATE, JUMP, HOLD, WAIT, ASK }

/** [drift] : retard sur le salon, en secondes de vidéo ; négatif : avance. */
data class Move(val action: PartyAction, val rate: Double, val drift: Double)

/**
 * Règles d'un salon : port de `watchpartySyncEngine.ts` et de
 * `app-webos/src/app/lib/partyRules.ts`. Cas communs :
 * `watchparty-tv.json` et `watchpartySyncPolicy.json` (`tests/fixtures/`).
 */
class PartySync {
    var mode = SyncMode.CLASSIC
        set(value) { field = value; correcting = false }
    private var correcting = false
    private val samples = ArrayDeque<Pair<Double, Double>>()

    /** Heure du serveur moins celle de la télé, en millisecondes. */
    var offsetMs = 0.0; private set
    /** Aller-retour typique, en millisecondes : la médiane ignore une mesure isolée très lente. */
    val trip: Long?
        get() = samples.map { it.second }.sorted().let { t ->
            val middle = t.size / 2
            if (t.isEmpty()) null else (if (t.size % 2 == 1) t[middle] else (t[middle - 1] + t[middle]) / 2).roundToLong()
        }
    val calibrated: Boolean get() = samples.size >= CALIBRATED_SAMPLES

    fun addProbe(sent: Double, received: Double, server: Double) {
        val trip = received - sent
        samples.addLast(server - (sent + trip / 2) to trip)
        if (samples.size > SAMPLE_WINDOW) samples.removeFirst()
        // La mesure la plus rapide est la plus sûre.
        offsetMs = samples.minBy { it.second }.first
    }

    fun move(room: PartyPlayback, now: Double, position: Double, playing: Boolean): Move {
        val drift = room.positionAt(now + offsetMs) - position
        val real = drift / room.rate
        val late = abs(real)
        val moving = room.isPlaying && playing
        if (mode == SyncMode.SYNCHRO) {
            val rate = if (moving && late >= SYNCHRO_DEAD_ZONE && real < SYNCHRO_WAIT && real > -SYNCHRO_HOLD) around(real * SYNCHRO_GAIN, SYNCHRO_MAX_DELTA) else 1.0
            val action = when {
                real >= SYNCHRO_WAIT -> PartyAction.WAIT
                real <= -SYNCHRO_HOLD -> PartyAction.HOLD
                else -> PartyAction.RATE
            }
            return Move(action, room.rate * rate, drift)
        }
        // Classique : la règle du site, un saut au-delà du seuil et jamais de vitesse corrigée.
        if (mode == SyncMode.CLASSIC) {
            val far = abs(drift) > if (room.isPlaying) CLASSIC_JUMP else PAUSED_JUMP
            return Move(if (far) PartyAction.JUMP else PartyAction.RATE, room.rate, drift)
        }
        val away = late >= FLUID_AWAY
        correcting = moving && (late >= FLUID_DEAD_ZONE || (correcting && late >= FLUID_SETTLE))
        val rate = if (correcting) around(real * FLUID_GAIN, FLUID_MAX_DELTA) else 1.0
        return Move(if (away) PartyAction.ASK else PartyAction.RATE, room.rate * rate, drift)
    }

    private fun around(delta: Double, most: Double) = (1 + delta).coerceIn(1 - most, 1 + most)

    companion object {
        const val CALIBRATED_SAMPLES = 3
        private const val SAMPLE_WINDOW = 8
        private const val FLUID_DEAD_ZONE = 0.5
        private const val FLUID_SETTLE = 0.1
        private const val FLUID_GAIN = 0.06
        private const val FLUID_MAX_DELTA = 0.03
        private const val FLUID_AWAY = 5.0
        private const val CLASSIC_JUMP = 1.5
        private const val PAUSED_JUMP = 0.5
        private const val SYNCHRO_DEAD_ZONE = 0.05
        private const val SYNCHRO_GAIN = 0.2
        private const val SYNCHRO_MAX_DELTA = 0.05
        private const val SYNCHRO_WAIT = 1.0
        private const val SYNCHRO_HOLD = 1.0
        private const val CODE_LENGTH = 6

        /** Vrai saut dans la lecture du salon, et non sa simple progression (`isTimelineJump` du site). */
        fun roomJump(before: PartyPlayback?, after: PartyPlayback): Boolean {
            if (before == null) return true
            val elapsed = if (before.isPlaying) (after.updatedAt - before.updatedAt) / 1000 * before.rate else 0.0
            return abs(after.position - (before.position + elapsed)) > 1
        }

        private val CODE = Regex("`+([^`]*)`+")
        private val LINK = Regex("""!?\[([^\]]*)\]\([^)]*\)""")
        private val STRONG = Regex("""(\*\*|__|~~)(\S(?:.*?\S)?)\1""")
        private val SLANTED = Regex("""(^|[^\w*_])([*_])(\S(?:.*?\S)?)\2(?![\w*_])""")
        private val LINE = Regex("""^ {0,3}(?:#{1,6}|>) +""", RegexOption.MULTILINE)
        /** Message du site sans ses signes de mise en forme (gras, lien, code…), que les télés n'affichent pas. */
        fun plain(text: String): String =
            text.replace(CODE, "$1").replace(LINK, "$1").replace(STRONG, "$2").replace(SLANTED, "$1$3").replace(LINE, "")

        /** Écart avec le salon, écrit comme sur le site. */
        fun gapText(seconds: Double): String {
            val total = abs(seconds).roundToInt()
            val minutes = total / 60
            if (total < 60) return "$total s"
            val (whole, rest) = if (minutes < 60) "$minutes min" to total % 60 else "${minutes / 60} h" to minutes % 60
            return if (rest == 0) whole else "$whole %02d".format(rest)
        }

        /** Secondes restantes avant [end], à l'heure du serveur [now]. */
        fun secondsLeft(end: Double, now: Double): Int = ceil((end - now) / 1000).toInt().coerceAtLeast(0)

        /** Code du salon, tapé seul ou dans l'adresse d'invitation. */
        fun codeIn(typed: String): String? = typed.trim().split('?', '#').first().substringAfterLast('/').uppercase()
            .filter { it in 'A'..'Z' || it in '0'..'9' }.takeIf { it.length == CODE_LENGTH }

        /** Geste de la personne, d'où qu'il vienne : le lecteur a changé sans que le salon l'ait demandé. */
        fun gesture(seen: Seen, now: Seen): Gesture? {
            if (now.playing != seen.playing) return if (now.playing) Gesture.Play else Gesture.Pause
            val moved = now.position - seen.position
            val most = if (seen.playing) (now.at - seen.at) / 1000 * maxOf(now.rate, seen.rate) else 0.0
            // Une vidéo qui charge avance moins ; seul un vrai saut recule ou dépasse.
            if (moved < -0.75 || moved > most + 0.75) return Gesture.Seek
            if (now.playing && abs(now.rate - seen.rate) > 0.1) return Gesture.Speed((now.rate * 4).roundToInt() / 4.0)
            return null
        }
    }
}
