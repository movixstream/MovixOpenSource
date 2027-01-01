package com.movix.tv.ui.player

import android.content.Context
import android.util.Log
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.media3.common.C
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.VideoSize
import androidx.media3.common.text.CueGroup
import androidx.media3.exoplayer.ExoPlaybackException
import androidx.media3.exoplayer.ExoPlayer
import com.movix.tv.AppContainer
import com.movix.tv.data.account.WrappedTracker
import com.movix.tv.data.account.WrappedView
import com.movix.tv.data.local.Library
import com.movix.tv.data.local.FollowedSettings
import com.movix.tv.data.local.PlaybackPrefs
import com.movix.tv.data.local.SubtitleStyle
import com.movix.tv.data.local.TvKeys
import com.movix.tv.data.local.UiKeys
import com.movix.tv.data.local.UiPrefs
import com.movix.tv.data.local.WatchMarks
import com.movix.tv.data.local.WatchMeta
import com.movix.tv.data.movix.Lang
import com.movix.tv.data.movix.PlayRequest
import com.movix.tv.data.anime.AnimeMode
import com.movix.tv.data.anime.AnimeWork
import com.movix.tv.data.movix.ExtractionRace
import com.movix.tv.data.movix.PlaybackSource
import com.movix.tv.data.movix.ProbeOutcome
import com.movix.tv.data.movix.Provider
import com.movix.tv.data.movix.QualityResult
import com.movix.tv.data.movix.SourceSelector
import com.movix.tv.data.movix.StreamKind
import com.movix.tv.data.movix.SubtitleTrack
import com.movix.tv.data.tmdb.EpisodeDates
import com.movix.tv.data.tmdb.Episode
import com.movix.tv.data.party.PartyApi
import com.movix.tv.data.party.PartyPlayer
import com.movix.tv.data.party.WatchParty
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.player.DolbyMode
import com.movix.tv.player.Codecs
import com.movix.tv.player.SubtitleCue
import com.movix.tv.player.qualityLabel
import com.movix.tv.player.Subtitles
import com.movix.extract.Extraction
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.json.JsonObject
import okhttp3.Request
import kotlin.math.roundToInt

/** Ce que le lecteur ouvre : la demande de sources et de quoi titrer l'écran. */
@Immutable
data class PlayTarget(
    val request: PlayRequest,
    val title: String,
    val backdropPath: String?,
    /** Jour de sortie, si l'écran le connaît. */
    val day: String? = null,
)

enum class PlayerPhase { LOADING, NO_SOURCE, PLAYING }

enum class VideoFormat { FIT, FILL, STRETCH }

@Immutable
data class TrackOption(
    val label: String,
    val groupIndex: Int,
    val trackIndex: Int,
    val height: Int = 0,
    val number: Int = 0,
    /** Code de langue normalisé (« fr », « en »), `null` si le flux n'en donne pas. */
    val language: String? = null,
    val forced: Boolean = false,
    val isDefault: Boolean = false,
)

/** Types de passage de `api/segments` (Main API, `mediaSegments/constants.js`). */
enum class SegmentKind(
    /** Couleur sur la barre de progression, celle du site (`DEFAULT_SEGMENT_COLORS`, skipSegmentPrefs.ts). */
    val color: Long,
) {
    INTRO(0xFFFBBF24),
    RECAP(0xFF38BDF8),
    OUTRO(0xFFA78BFA),
    CREDITS(0xFFE879F9),
    PREVIEW(0xFF34D399);

    /** Générique de fin (outro ou crédits) : mène à l'épisode suivant. */
    val isEnd: Boolean get() = this == OUTRO || this == CREDITS

    companion object {
        fun of(type: String): SegmentKind? = when (type) {
            "intro" -> INTRO
            "recap" -> RECAP
            "outro" -> OUTRO
            "credits" -> CREDITS
            "preview" -> PREVIEW
            else -> null
        }
    }
}

@Immutable
data class Segment(val kind: SegmentKind, val range: LongRange)

/** Sous-titres choisis : aucun, un fichier externe de la source, ou une piste du flux. */
sealed interface SubtitleChoice {
    data object Off : SubtitleChoice
    data class External(val track: SubtitleTrack) : SubtitleChoice
    data class Embedded(val option: TrackOption) : SubtitleChoice
}

/**
 * Image ou son que l'appareil ne sait pas décoder sur la source en cours
 * (H.265, Dolby Digital Plus, DTS…). [video] / [audio] : noms affichés.
 */
@Immutable
data class FormatIssue(val video: String?, val audio: String?)

/** Avancement de « Vérifier la qualité » : sources mesurées sur le total. */
@Immutable
data class QualityProgress(val done: Int, val total: Int) {
    val running: Boolean get() = done < total
}

/**
 * État et commandes du lecteur. Un `ExoPlayer` par écran, libéré par
 * [release]. Toutes les méthodes s'appellent sur le fil principal.
 */
@Stable
class PlayerController(
    private val container: AppContainer,
    private val scope: CoroutineScope,
    initial: PlayTarget,
) {
    /** Profil dont on lit et retient les préférences de lecture (`null` sans compte relié). */
    private val prefScope: String?
        get() = container.accounts.current?.let { UiPrefs.playbackScope(it.userId, it.profileId) }

    // Langue audio préférée dès la création (rappelée à chaque source par resetTracks).
    val player: ExoPlayer = container.playerEngine.newPlayer(
        PlaybackPrefs.audioLanguages(UiPrefs.playback(container.store.values.value, prefScope).audio),
        DolbyMode.of(container.store.values.value[UiKeys.DOLBY_51]),
    )

    var target by mutableStateOf(initial); private set
    var phase by mutableStateOf(PlayerPhase.LOADING); private set
    var episodeTitle by mutableStateOf<String?>(null); private set
    var sources by mutableStateOf<List<PlaybackSource>>(emptyList()); private set
    var deviceSources by mutableStateOf<List<PlaybackSource>>(emptyList()); private set
    /** Lecteurs embed à ouvrir dans le lecteur web (souris virtuelle). */
    var webSources by mutableStateOf<List<PlaybackSource>>(emptyList()); private set
    /** Lecteur web ouvert par-dessus le lecteur natif, ou `null`. */
    var webSource by mutableStateOf<PlaybackSource?>(null); private set
    var current by mutableStateOf<PlaybackSource?>(null); private set
    /** Message passager (source en panne…), effacé après quelques secondes. */
    var notice by mutableStateOf<Notice?>(null); private set
    /** Format illisible ici : la lecture est en pause et l'écran propose de changer de lecteur. */
    var formatIssue by mutableStateOf<FormatIssue?>(null); private set

    var isPlaying by mutableStateOf(false); private set
    /** Vidéo arrivée au bout, sans que la suite soit partie. */
    var ended by mutableStateOf(false); private set
    /** Liste des épisodes ouverte : on en choisit un, la suite ne part pas toute seule. */
    var choosingEpisode = false
    /** Pourquoi aucune source ne se lance ; lu en [PlayerPhase.NO_SOURCE]. */
    var reason by mutableStateOf<(Context) -> String>({ it.getString(com.movix.tv.R.string.player_no_source) }); private set
    var buffering by mutableStateOf(true); private set
    var positionMs by mutableLongStateOf(0L); private set
    var durationMs by mutableLongStateOf(0L); private set
    var bufferedMs by mutableLongStateOf(0L); private set
    var videoAspect by mutableFloatStateOf(16f / 9f); private set
    var videoHeight by mutableIntStateOf(0); private set
    /** « 1080p » : calculé sur la largeur aussi (un 1920×872 n'est pas du « 872p »). */
    var qualityText by mutableStateOf<String?>(null); private set

    var videoTracks by mutableStateOf<List<TrackOption>>(emptyList()); private set
    var audioTracks by mutableStateOf<List<TrackOption>>(emptyList()); private set
    var embeddedTextTracks by mutableStateOf<List<TrackOption>>(emptyList()); private set
    /** Sous-titres Shegu et OpenSubtitles du titre (langue de l'appli d'abord). */
    var searchedSubtitles by mutableStateOf<List<SubtitleTrack>>(emptyList()); private set
    var selectedVideo by mutableStateOf<TrackOption?>(null); private set
    var selectedAudio by mutableStateOf<TrackOption?>(null); private set
    var subtitle by mutableStateOf<SubtitleChoice>(SubtitleChoice.Off); private set
    var subtitleText by mutableStateOf<String?>(null); private set
    /** Filtre de langue des sous-titres (« fr »…), `null` : toutes. */
    var subtitleLang by mutableStateOf<String?>(null)
    /** Langue vers laquelle les sous-titres sont traduits, `null` : pas de traduction. */
    var translateTo by mutableStateOf<String?>(null); private set
    /** Texte source → traduction, rempli au fil de la traduction. */
    private val translations = androidx.compose.runtime.mutableStateMapOf<String, String>()
    private val pendingTranslations = HashSet<String>()
    private var translateJob: Job? = null
    /** Sous-titre affiché : sa traduction quand elle est prête, sinon l'original. */
    val shownSubtitle: String? get() = subtitleText?.let { translations[it] ?: it }
    var subtitleOffsetMs by mutableLongStateOf(0L); private set
    var speed by mutableFloatStateOf(1f); private set
    var format by mutableStateOf(VideoFormat.FIT); private set

    /** Passages connus (route `api/segments`, comme le lecteur du site). */
    var segments by mutableStateOf<List<Segment>>(emptyList()); private set
    var next by mutableStateOf<Pair<Int, Int>?>(null); private set
    /** Fiche TMDB de l'épisode suivant (titre, image) pour la carte de fin et le bouton. */
    var nextEpisode by mutableStateOf<Episode?>(null); private set
    /** Saisons de la série (panneau Épisodes). */
    var seasonNumbers by mutableStateOf<List<Int>>(emptyList()); private set
    /** Saisons dont le premier épisode n'est pas sorti. */
    var upcomingSeasons by mutableStateOf<Set<Int>>(emptySet()); private set
    /** Mode anime : nom de chaque saison d'anime-sama (rang → nom) ; vide sinon. */
    var seasonLabels by mutableStateOf<Map<Int, String>>(emptyMap()); private set
    /** Épisode d'anime-sama numéroté comme sur le site ([PlayRequest.anime]). */
    val isAnimeMode: Boolean get() = target.request.isAnimeMode
    /** Épisodes par saison, gardés pour toute la séance (même série). */
    private val seasonEpisodes = androidx.compose.runtime.mutableStateMapOf<Int, List<Episode>>()

    /** « Tu regardes toujours ? » affiché : lecture en pause, l'épisode suivant attend. */
    var stillWatching by mutableStateOf(false); private set
    /** Épisodes lancés d'affilée sans aucune touche de télécommande. */
    private var autoChained = 0

    /** Texte de l'écran d'attente : recherche des sources, puis extraction sur la télé. */
    var loadingText by mutableIntStateOf(com.movix.tv.R.string.player_loading); private set
    /** Lecteur en cours d'extraction sur la télé (panneau Source). */
    var extractingId by mutableStateOf<String?>(null); private set
    /**
     * Sources du serveur tombées en panne et lecteurs dont l'extraction a échoué
     * ([PlaybackSource.id]) : leur ligne reste dans le panneau Source, marquée
     * « ne répond pas », et OK dessus refait un essai.
     */
    var extractFailed by mutableStateOf<Set<String>>(emptySet()); private set

    /** Extractions de cette séance, par lien embed (succès comme échecs). */
    private val extracted = HashMap<String, Extraction>()
    private val inFlight = HashMap<String, Deferred<Extraction>>()
    private var deviceJob: Job? = null
    private var extractAllJob: Job? = null
    /** Extractions de fond et de « Vérifier la qualité » : deux tours à la fois ([extractInTurn]). */
    private val extractPermits = Semaphore(2)

    /** « Vérifier la qualité » : résultat par source ([PlaybackSource.id]), gardé jusqu'au changement d'épisode. */
    val quality = androidx.compose.runtime.mutableStateMapOf<String, QualityResult>()
    /** Avancement de la vérification, `null` tant qu'elle n'a pas été lancée sur cet épisode. */
    var qualityCheck by mutableStateOf<QualityProgress?>(null); private set
    private var qualityJob: Job? = null

    /** Version préférée (réglages de lecture) lue au chargement de l'épisode : ordre des sources. */
    private var preferredVersion = Lang.VF
    /** Notes des sources lues avant le lancement, pour les bascules en cas de panne. */
    private var ratings: Map<String, SourceSelector.Rating> = emptyMap()
    /** Qualité maximale de cette télé, 0 = sans limite. */
    private val maxQuality: Int get() = UiPrefs.maxQuality(container.store.values.value)
    /** Préférences retenues pendant cette séance, en attendant que le stockage les republie. */
    private var savedPrefs: PlaybackPrefs? = null
    /** Sous-titres choisis à la main depuis le lancement de la source : l'automatisme n'y touche plus. */
    private var subsManual = false
    /** L'automatisme a trouvé une piste dans la langue voulue : il s'arrête là. */
    private var subsAutoDone = false
    /** Langue choisie à la main sur une source précédente : cherchée dans la nouvelle. */
    private var subsLang: String? = null
    /** Son d'office déjà décidé pour la source en cours. */
    private var audioAutoDone = false

    private var externalCues: List<SubtitleCue> = emptyList()
    private var embeddedCueText: String? = null
    private val failed = HashSet<String>()
    private var kindRetried = false
    /** Source choisie à la main : gardée même si son format est illisible ici. */
    private var picked: String? = null
    /** Demande d'URL d'une source à la demande (VoltaFlux) en cours. */
    private var urlJob: Job? = null
    /** URL déjà redemandée après une erreur, et position de la lecture à ce moment-là. */
    private var urlRetried = false
    private var urlRetryAtMs = 0L
    private var loadJob: Job? = null
    private var startWatch: Job? = null
    private var subsJob: Job? = null
    private var noticeJob: Job? = null
    private var segmentsRequested = false

    /** Choix du compte pour les passages, lus au lancement de chaque titre. */
    var skipSettings = SkipSettings.of(null); private set

    /** Début des passages déjà sautés tout seuls : revenir en arrière permet de les revoir. */
    private val autoSkipped = HashSet<Long>()
    private var metaWritten = false
    private var pendingStartMs = 0L
    /** Appli en fond ou télé en veille ([onBackground]) : rien ne lance la lecture d'office. */
    private var away = !container.inForeground

    /**
     * Temps de visionnage du Wrapped : compté pendant la lecture (ou lecteur
     * web ouvert), appli au premier plan. Horloge `elapsedRealtime` : la veille
     * de la télé crée un trou, que le tracker ne compte pas.
     */
    private val wrapped = WrappedTracker<WrappedView>(
        now = android.os.SystemClock::elapsedRealtime,
        send = { view, seconds ->
            // Collecte refusée sur le site, ou choix pas encore reçu : rien ne part.
            container.store.get(TvKeys.DATA_COLLECTION) != "true" || container.wrapped.track(container.accounts.current, view, seconds)
        },
        ownerScope = scope,
        detachedScope = container.appScope,
    )

    private val listener = object : Player.Listener {
        override fun onIsPlayingChanged(playing: Boolean) {
            isPlaying = playing
            if (!playing) saveProgress()
        }

        override fun onPlaybackStateChanged(state: Int) {
            buffering = state == Player.STATE_BUFFERING || state == Player.STATE_IDLE
            ended = state == Player.STATE_ENDED
            if (state == Player.STATE_READY) {
                startWatch?.cancel()
                durationMs = player.duration.coerceAtLeast(0)
                onReady()
            }
            if (state == Player.STATE_ENDED) {
                saveProgress(ended = true)
                val autoplay = UiPrefs.autoplayNext(container.store.values.value)
                if (!guided && !choosingEpisode && EndOfVideo.of(next != null, autoplay) == EndOfVideo.SUITE) autoAdvance()
            }
        }

        override fun onPlayerError(error: PlaybackException) {
            Log.w("MovixPlayer", "erreur ${error.errorCodeName} sur ${current?.label}", error)
            val parsing = error.errorCode in PARSING_ERRORS
            val s = current ?: return
            if (error.errorCode in DECODER_ERRORS) {
                val format = (error as? ExoPlaybackException)?.rendererFormat
                val name = Codecs.displayName(format?.sampleMimeType, format?.codecs)
                val video = format?.sampleMimeType?.let(Codecs::isVideo) ?: (error.errorCode != PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED)
                startWatch?.cancel()
                reportFormatIssue(if (video) FormatIssue(name, null) else FormatIssue(null, name))
                return
            }
            if (s.onDemand) {
                // URL à usage unique refusée (403) ou expirée : une neuve est
                // demandée au serveur. Deux erreurs au même endroit : source suivante.
                val position = player.currentPosition.takeIf { it > 0 } ?: pendingStartMs
                if (!urlRetried || kotlin.math.abs(position - urlRetryAtMs) >= URL_RETRY_GAP_MS) {
                    urlRetried = true
                    urlRetryAtMs = position
                    prepare(s, position)
                    return
                }
                failOver(position)
                return
            }
            if (parsing && !kindRetried) {
                // Les URL du relais n'ont pas d'extension : on a peut-être pris
                // un fichier MP4 pour du HLS, ou l'inverse. Un essai avec l'autre type.
                kindRetried = true
                val flipped = s.copy(kind = if (s.kind == StreamKind.HLS) StreamKind.FILE else StreamKind.HLS)
                current = flipped
                prepare(flipped, player.currentPosition.coerceAtLeast(pendingStartMs))
                return
            }
            failOver()
        }

        override fun onTracksChanged(tracks: Tracks) = readTracks(tracks)

        override fun onVideoSizeChanged(videoSize: VideoSize) {
            if (videoSize.width > 0 && videoSize.height > 0) {
                videoAspect = videoSize.width * videoSize.pixelWidthHeightRatio / videoSize.height
                videoHeight = videoSize.height
                qualityText = qualityLabel(videoSize.width, videoSize.height)
            }
        }

        override fun onCues(cueGroup: CueGroup) {
            embeddedCueText = cueGroup.cues.mapNotNull { it.text?.toString() }.joinToString("\n").ifBlank { null }
            if (subtitle is SubtitleChoice.Embedded) {
                subtitleText = embeddedCueText
                // Piste du flux : on n'en connaît que la réplique en cours, traduite à la volée.
                embeddedCueText?.let(::translateLive)
            }
        }
    }

    init {
        player.addListener(listener)
        // Pistes de texte du flux coupées par défaut : seules les choisies s'affichent.
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true).build()
        scope.launch { tick() }
        scope.launch { wrapped.run() }
        load()
    }

    private val progressKey: String
        get() = with(target.request) {
            if (isTv) Library.episodeProgressKey(tmdbId, season ?: 1, episode ?: 1) else Library.movieProgressKey(tmdbId)
        }

    // ---------- chargement ----------

    private fun load() {
        loadJob?.cancel()
        urlJob?.cancel()
        deviceJob?.cancel()
        extractAllJob?.cancel()
        // Résultats de « Vérifier la qualité » : ceux de l'épisode d'avant ne valent plus.
        qualityJob?.cancel(); quality.clear(); qualityCheck = null
        phase = PlayerPhase.LOADING
        loadingText = com.movix.tv.R.string.player_loading
        extracted.clear(); inFlight.values.forEach { it.cancel() }; inFlight.clear(); extractingId = null; extractFailed = emptySet()
        sources = emptyList(); deviceSources = emptyList(); webSources = emptyList(); webSource = null; current = null
        searchedSubtitles = emptyList()
        failed.clear(); ratings = emptyMap(); segments = emptyList(); next = null; nextEpisode = null; episodeTitle = null
        skipSettings = SkipSettings.of(container.store.values.value[SkipSettings.KEY]); autoSkipped.clear()
        segmentsRequested = false; metaWritten = false; formatIssue = null; stillWatching = false
        // Nouvel épisode : les préférences décident à nouveau (un choix manuel ne vaut que pour l'épisode).
        subsManual = false; subsAutoDone = false; subsLang = null
        applySubtitle(SubtitleChoice.Off)
        subtitleOffsetMs = keptOffset()
        picked = null
        preferredVersion = SourceSelector.versionOf(prefs().version)
        val prefer = preferredVersion
        player.stop()
        loadJob = scope.launch {
            // Reprise lancée depuis l'accueil : même mode que la fiche (anime
            // d'office quand anime-sama a l'œuvre et cet épisode).
            target.request.let { r ->
                if (r.isTv && r.anime == null) target = target.copy(request = r.copy(anime = animeModeByDefault(r)))
            }
            launch { loadMeta() }
            // Ouvert sans titre (reprise d'une entrée venue du site) : on le complète.
            if (target.title.isBlank() || target.backdropPath == null) launch {
                val d = runCatching { container.catalog.info(target.request.type, target.request.tmdbId) }.getOrNull() ?: return@launch
                target = target.copy(title = target.title.ifBlank { d.item.title }, backdropPath = target.backdropPath ?: d.item.backdropPath)
            }
            var req = target.request
            if (!req.isTv && req.imdbId == null) {
                val imdb = withTimeoutOrNull(4_000) {
                    runCatching { container.catalog.info(MediaType.MOVIE, req.tmdbId).imdbId }.getOrNull()
                }
                req = req.copy(imdbId = imdb)
            }
            launch { loadSearchedSubtitles(req) }
            // Les lecteurs s'extraient sur la télé : le moteur se prépare
            // (≈ 0,2 s) pendant que les routes répondent.
            launch(Dispatchers.Default) { runCatching { container.extractor.warmUp() } }
            // SwiftFlux : route ouverte aux télés, sans compte.
            val swiftflux: (suspend (Int) -> Pair<String, String?>?)? = container.swiftflux.let { client ->
                val s = if (req.isTv) req.season ?: 1 else null
                val e = if (req.isTv) req.episode ?: 1 else null
                { index -> client.resolve(req.tmdbId, s, e, index)?.let { it.url to it.quality } }
            }
            val quality = prefs().quality
            val limit = maxQuality
            // Une route lente ne retarde pas le départ : ses sources rejoignent la liste ensuite.
            val all = ArrayList<PlaybackSource>()
            var listed = false
            val loading = launch {
                container.sources.load(req, container.vip.activeKey, swiftflux = swiftflux) { found ->
                    all += found
                    // Avant, tout est classé d'un coup.
                    if (listed) sources = sources + SourceSelector.playable(found, prefer).filter { s -> sources.none { it.id == s.id } }
                }
            }
            LaunchWait.await(loading, byQuality = quality != "manual" || limit > 0) { LaunchWait.ready(all, prefer) }
            val early = all.size
            val ranked = SourceSelector.playable(all, prefer)
            // Seuls les liens que le userscript sait extraire sont proposés sur
            // la télé (les autres échouaient en « Unknown embed type ») ; leur
            // hébergeur est celui qu'il reconnaît. Le reste passe au lecteur web.
            setExtractable(all.toList(), prefer)
            // Le serveur n'annonce souvent que « HD » : on lit les playlists
            // pour ne pas démarrer en 360p quand une source 720p+ existe.
            // L'ordre obtenu sert aussi aux bascules en cas de panne.
            // Les codecs aussi : H.265 ou son Dolby/DTS sans décodeur passent en dernier.
            val candidates = SourceSelector.probeCandidates(ranked, req.isTv)
            ratings = if (quality == "manual" && limit == 0) {
                val variants = container.streamProbe.variants(candidates)
                withContext(Dispatchers.Default) {
                    variants.mapNotNull { (id, v) -> SourceSelector.rate(v, container.codecSupport::supports)?.let { id to it } }.toMap()
                }
            } else {
                probeAll(candidates, limit)
            }
            // Arrivées pendant la mesure : à la fin de la liste.
            val during = SourceSelector.playable(all.toList(), prefer).filter { s -> ranked.none { it.id == s.id } }
            sources = SourceSelector.byQuality(ranked, ratings, prefer, quality, limit) + during
            listed = true
            val first = SourceSelector.pick(sources, req.isTv)
            Log.i("MovixPlayer", "sources lues ${ratings.size} : " + sources.take(8).joinToString { s ->
                val r = ratings[s.id]
                "${s.label}=${r?.height ?: SourceSelector.declaredHeight(s) ?: "?"}" + (r?.unsupported?.takeIf { it.isNotEmpty() }?.let { " (illisible : $it)" } ?: "")
            })
            val saved = Library.progress(container.store.values.value, progressKey)
            val start = saved?.takeIf { !Library.isFinished(it) }?.let { (it.position * 1000).toLong() } ?: 0L
            if (first == null) {
                // Rien de jouable côté serveur : extraction sur la télé.
                val ok = playFromDevice(start)
                extractAllInBackground()
                if (ok) {
                    loading.join()
                    sayMissingLanguage(all)
                } else fail()
                return@launch
            }
            // Langue préférée absente du serveur, ou seulement au-dessus de la
            // qualité maximale, mais à extraire sur la télé : une série
            // d'extractions d'abord, sinon le serveur.
            val onDevice = SourceSelector.deviceCandidates(deviceSources, prefer).filter { it.id !in failed }.mapTo(HashSet()) { it.language }
            val fromDevice = SourceSelector.extractFirst(first.language, SourceSelector.overLimit(first, ratings, limit), prefer, onDevice)
            if (fromDevice != null) {
                // Le serveur a de quoi lire : pas d'attente des lecteurs lents ici.
                if (playFromDevice(start, only = fromDevice, maxBatches = 1, waitSlow = false)) {
                    extractAllInBackground()
                    loading.join()
                    // Trop grande sur le serveur, une autre langue a pu être extraite à sa place.
                    sayMissingLanguage(all)
                    if (all.size > early) addExtractable(all, prefer)
                    return@launch
                }
                loadingText = com.movix.tv.R.string.player_loading
            }
            phase = PlayerPhase.PLAYING
            play(first, start)
            extractAllInBackground()
            // Une route lente peut encore apporter la langue voulue, et d'autres lecteurs à extraire.
            loading.join()
            sayMissingLanguage(all)
            if (all.size > early) addExtractable(all, prefer)
        }
    }

    /** Lecteurs que la télé sait extraire, et ceux du lecteur web. */
    private suspend fun setExtractable(all: List<PlaybackSource>, prefer: Lang) {
        val device = SourceSelector.deviceOnly(all, prefer)
        val types = runCatching { container.extractor.embedTypes(device.mapNotNull { it.embedUrl }) }.getOrDefault(emptyMap())
        deviceSources = if (types.isEmpty()) device else device.mapNotNull { s ->
            types[s.embedUrl]?.let { type -> s.copy(host = type, label = com.movix.tv.data.movix.SourceParsers.extractedLabel(type, s.language, s.langTag)) }
        }
        webSources = SourceSelector.webCandidates(all, prefer)
    }

    private suspend fun addExtractable(all: List<PlaybackSource>, prefer: Lang) {
        setExtractable(all, prefer)
        extractAllInBackground()
    }

    /** Rien dans la langue voulue : la suivante est lancée, et on le dit. [found] : toutes les sources trouvées. */
    private fun sayMissingLanguage(found: List<PlaybackSource>) {
        val launched = current?.language ?: return
        if (!SourceSelector.languageMissing(preferredVersion, launched, found.map { it.language })) return
        showNotice(com.movix.tv.R.string.player_language_missing, preferredVersion.name, launched.name)
    }

    /** Sonde pour choisir par qualité : un lien qui ne répond pas passe en dernier au lieu de rester inconnu. */
    private suspend fun probeAll(candidates: List<PlaybackSource>, limit: Int): Map<String, SourceSelector.Rating> = coroutineScope {
        candidates.map { s ->
            async(Dispatchers.Default) {
                when (val outcome = container.streamProbe.probe(s, QUALITY_LAUNCH_MS)) {
                    ProbeOutcome.Unreachable -> SourceSelector.Rating(null, dead = true)
                    ProbeOutcome.Unknown -> null
                    is ProbeOutcome.Found -> SourceSelector.rate(outcome.variants, container.codecSupport::supports, limit)
                }?.let { s.id to it }
            }
        }.awaitAll().filterNotNull().toMap()
    }

    /**
     * Extrait tous les lecteurs extractibles pendant la lecture, chacun à son
     * tour ([extractInTurn]) : ceux qui marchent rejoignent la liste
     * (lançables tout de suite), ceux qui échouent gardent leur ligne,
     * marquée « ne répond pas ». La liste ne bouge pas sous le focus, et une
     * télé ou une connexion lente ne vide plus « Extraction sur la télé ».
     */
    private fun extractAllInBackground() {
        extractAllJob?.cancel()
        val todo = SourceSelector.deviceCandidates(deviceSources, preferredVersion).filter { s -> sources.none { it.id == s.id } }
        if (todo.isEmpty()) return
        extractAllJob = scope.launch {
            todo.map { s ->
                launch {
                    val e = extractInTurn(s).await()
                    if (e.ok) {
                        val playable = toPlayable(s, e)
                        if (sources.none { it.id == playable.id }) sources = sources + playable
                    } else {
                        markExtractFailed(s)
                    }
                }
            }
        }
    }

    /** Mode anime par défaut d'une reprise, comme la fiche ([AnimeMode.onByDefault]). */
    private suspend fun animeModeByDefault(req: PlayRequest): Boolean {
        if (!AnimeMode.onByDefault(req.tmdbId)) return false
        val animation = withTimeoutOrNull(6_000) {
            runCatching { container.catalog.info(MediaType.TV, req.tmdbId).animation }.getOrNull()
        } ?: return false
        if (!animation) return false
        val work = withTimeoutOrNull(15_000) { container.animeWorks.series(req.tmdbId) } ?: return false
        return AnimeMode.episode(work, req.season ?: 1, req.episode ?: 1) != null
    }

    private suspend fun animeWork(): AnimeWork? = container.animeWorks.series(target.request.tmdbId)

    /** Shegu et OpenSubtitles en parallèle ; une série cherche d'abord son id IMDb. */
    private suspend fun loadSearchedSubtitles(req: PlayRequest) {
        // Numéros d'anime-sama : les sous-titres de l'épisode TMDB seraient ceux d'un autre.
        if (req.isAnimeMode) return
        val imdb = req.imdbId ?: if (req.isTv) withTimeoutOrNull(4_000) {
            runCatching { container.catalog.info(MediaType.TV, req.tmdbId).imdbId }.getOrNull()
        } else null
        searchedSubtitles = container.externalSubtitles.search(
            req.tmdbId, imdb, if (req.isTv) req.season ?: 1 else null, if (req.isTv) req.episode ?: 1 else null, container.uiLanguage(),
        )
        Log.i("MovixSubs", "${searchedSubtitles.size} sous-titres Shegu/OpenSubtitles")
        // Arrivés après le début de la lecture : la langue voulue est peut-être là.
        autoSubtitles()
    }

    /** Titre de l'épisode, épisode suivant et saisons (série seulement). */
    private suspend fun loadMeta() {
        val req = target.request
        if (!req.isTv) return
        val s = req.season ?: 1
        val e = req.episode ?: 1
        val episodes = episodesOf(s)
        episodeTitle = episodes.firstOrNull { it.number == e }?.title?.takeIf { it.isNotBlank() }
        val hasNextHere = episodes.any { it.number == e + 1 }
        val show = if (req.isAnimeMode) null else runCatching { container.catalog.info(MediaType.TV, req.tmdbId) }.getOrNull()
        if (seasonNumbers.isEmpty()) {
            seasonNumbers = if (req.isAnimeMode) {
                val seasons = animeWork()?.seasons.orEmpty()
                seasonLabels = seasons.withIndex().mapNotNull { (i, s) -> s.name.takeIf { it.isNotBlank() }?.let { i + 1 to it } }.toMap()
                seasons.indices.map { it + 1 }
            } else {
                upcomingSeasons = show?.upcomingSeasons.orEmpty()
                show?.seasonNumbers.orEmpty()
            }
        }
        next = when {
            show != null -> Library.nextEpisode(show.episodeCounts, show.lastAired, s, e)
            !req.isAnimeMode -> Library.nextUnread(episodes.associate { it.number to it.airDate }, s, e)
            hasNextHere -> s to e + 1
            else -> seasonNumbers.firstOrNull { it > s }?.let { it to 1 }
        }
        nextEpisode = next?.let { (ns, ne) -> episodesOf(ns).firstOrNull { it.number == ne } }
    }

    /**
     * Épisodes de la saison [season] (TMDB, ou anime-sama en mode anime), mis
     * en cache ; liste vide en cas d'échec (non gardée).
     */
    suspend fun episodesOf(season: Int): List<Episode> {
        seasonEpisodes[season]?.let { return it }
        val list = if (isAnimeMode) {
            animeWork()?.let { w -> AnimeMode.season(w, season)?.let(AnimeMode::episodes) } ?: return emptyList()
        } else {
            runCatching { container.catalog.episodes(target.request.tmdbId, season) }.getOrNull() ?: return emptyList()
        }
        seasonEpisodes[season] = list
        return list
    }

    /** Épisodes déjà chargés de [season], `null` sinon (lu par l'écran, se met à jour seul). */
    fun cachedEpisodes(season: Int): List<Episode>? = seasonEpisodes[season]

    private fun play(source: PlaybackSource, startMs: Long) {
        current = source
        kindRetried = false
        urlRetried = false
        formatIssue = null
        resetTracks()
        prepare(source, startMs)
        // Sous-titres selon la préférence (par défaut : français d'office pour une VOSTFR).
        startAutoSubtitles()
    }

    /** Nouvelle source : les pistes choisies sur l'autre ne valent plus ; langue audio préférée. */
    private fun resetTracks() {
        selectedAudio = null
        audioAutoDone = false
        selectedVideo = null
        // Une piste choisie à la main passe outre ; seules des pistes trop grandes : la plus basse.
        val ceiling = SourceSelector.ceiling(maxQuality)
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
            .clearOverridesOfType(C.TRACK_TYPE_VIDEO)
            .setMaxVideoSize(if (ceiling == Int.MAX_VALUE) ceiling else ceiling * 16 / 9, ceiling)
            .setPreferredAudioLanguages(*PlaybackPrefs.audioLanguages(prefs().audio).toTypedArray())
            .build()
    }

    private fun prepare(source: PlaybackSource, startMs: Long) {
        pendingStartMs = startMs
        urlJob?.cancel()
        startWatch?.cancel()
        val url = source.streamUrl
        if (url != null) {
            start(source, url, startMs)
            return
        }
        // Source à la demande : l'URL est demandée maintenant et remise aussitôt
        // au lecteur, sans jamais rejoindre la liste des sources.
        // Vidé : la durée et la position de la vidéo d'avant ne doivent plus compter.
        player.stop()
        player.clearMediaItems()
        urlJob = scope.launch {
            val fresh = freshUrl(source)
            if (current?.id != source.id) return@launch
            if (fresh == null) failOver(startMs) else start(source, fresh, startMs)
        }
    }

    /**
     * URL neuve d'une source à la demande (VoltaFlux), pour l'épisode en
     * cours, ou `null` si le serveur refuse ou tarde.
     */
    private suspend fun freshUrl(source: PlaybackSource): String? {
        if (source.provider != Provider.VOLTAFLUX) return null
        val req = target.request
        return withTimeoutOrNull(URL_TIMEOUT_MS) {
            runCatching {
                container.voltaflux.resolve(
                    req.tmdbId,
                    if (req.isTv) req.season ?: 1 else null,
                    if (req.isTv) req.episode ?: 1 else null,
                    container.accounts.clientId(),
                )
            }.getOrNull()
        }?.url
    }

    private fun start(source: PlaybackSource, url: String, startMs: Long) {
        player.setMediaSource(container.playerEngine.mediaSource(url, source.kind, source.headers), startMs)
        player.prepare()
        // Source prête pendant que l'appli est en fond (chargement, bascule) : elle attend en pause.
        player.playWhenReady = !away
        player.setPlaybackSpeed(speed)
        startWatch?.cancel()
        // 45 s sans démarrer : source suivante (même règle que le lecteur du site).
        startWatch = scope.launch {
            delay(45_000)
            if (player.playbackState != Player.STATE_READY) failOver()
        }
    }

    /** [at] : position de reprise quand le lecteur n'a encore rien chargé (URL à la demande refusée). */
    private fun failOver(at: Long? = null) {
        val s = current ?: return
        failed += s.id
        extractFailed = extractFailed + s.id
        val position = at ?: player.currentPosition.takeIf { it > 0 } ?: pendingStartMs
        val left = sources.filter { it.id !in failed }
        // Les lecteurs extraits pendant la lecture sont en fin de liste : ils passent avant une image trop grande.
        val nextSource = left.firstOrNull { it.language == left.first().language && !SourceSelector.overLimit(it, ratings, maxQuality) } ?: left.firstOrNull()
        showNotice(com.movix.tv.R.string.player_source_failed)
        if (nextSource != null) {
            play(nextSource, position)
            return
        }
        // Sources du serveur épuisées : on passe aux lecteurs à extraire sur la télé.
        if (deviceJob?.isActive == true) return
        player.stop()
        deviceJob = scope.launch {
            if (!playFromDevice(position)) fail()
        }
    }

    /** Rien à lancer : la vraie raison, comme sur le site. */
    private suspend fun fail() {
        reason = whyNone()
        phase = PlayerPhase.NO_SOURCE
    }

    private suspend fun whyNone(): (Context) -> String {
        val req = target.request
        fun say(res: Int, vararg args: Any): (Context) -> String = { it.getString(res, *args) }
        val show = attempt { container.catalog.info(req.type, req.tmdbId) }
            ?: return { "${it.getString(com.movix.tv.R.string.error_title)}. ${it.getString(com.movix.tv.R.string.error_body)}" }
        if (!req.isTv) return show.item.date.let { day -> if (EpisodeDates.upcoming(day) != null) ({ EpisodeDates.releasing(it, day).orEmpty() }) else say(com.movix.tv.R.string.player_no_source) }
        val season = req.season ?: 1
        val episode = req.episode ?: 1
        val episodes = episodesOf(season)
        val mine = episodes.firstOrNull { it.number == episode }
        val seasons = if (req.isAnimeMode) animeWork()?.seasons?.indices?.map { it + 1 }.orEmpty() else show.seasonNumbers
        return when {
            mine == null && season !in seasons -> say(com.movix.tv.R.string.player_season_missing, season)
            mine == null && episodes.isNotEmpty() -> say(com.movix.tv.R.string.player_episode_missing, episode, season)
            EpisodeDates.upcoming(mine?.airDate) != null -> ({ EpisodeDates.label(it, mine?.airDate).orEmpty() })
            else -> say(if (req.isAnimeMode) com.movix.tv.R.string.player_players_down else com.movix.tv.R.string.player_no_source)
        }
    }

    // ---------- extraction sur la télé ----------

    /**
     * Extrait les lecteurs embed sur la télé, trois à la fois, dans l'ordre de
     * [SourceSelector.deviceCandidates], et lance le premier qui marche.
     * [only] : cette langue seulement ; [maxBatches] : séries de trois au plus.
     * `false` si aucun n'a donné de flux.
     *
     * Une série a [EXTRACT_START_WAIT_MS] pour donner un flux, puis la
     * suivante part : un hébergeur muet ne retarde pas le lancement. Ses
     * lecteurs lents continuent pourtant ([EXTRACT_TIMEOUT_MS]) et comptent
     * dès qu'ils finissent. [waitSlow] : après la dernière série, attendre
     * ceux qui restent plutôt que d'annoncer « aucune source » (télé ou
     * connexion lente, où rien ne répond en 3 s).
     */
    private suspend fun playFromDevice(startMs: Long, only: Lang? = null, maxBatches: Int = Int.MAX_VALUE, waitSlow: Boolean = true): Boolean {
        val candidates = SourceSelector.deviceCandidates(deviceSources, preferredVersion)
            .filter { it.id !in failed && (only == null || it.language == only) }
        if (candidates.isEmpty()) return false
        loadingText = com.movix.tv.R.string.player_extracting
        val batches = candidates.chunked(3).take(maxBatches)
        val tried = ArrayList<PlaybackSource>()
        val jobs = ArrayList<Deferred<Extraction>>()
        for ((n, batch) in batches.withIndex()) {
            val from = jobs.size
            batch.forEach { s -> tried += s; jobs += extractAsync(s) }
            val wait = if (waitSlow && n == batches.lastIndex) Long.MAX_VALUE else EXTRACT_START_WAIT_MS
            val index = ExtractionRace.firstGood(jobs, { it.ok }, waitMs = wait, graceFrom = from)
            tried.forEachIndexed { i, s -> if (ExtractionRace.done(jobs[i])?.ok == false) markExtractFailed(s) }
            if (index != null) {
                // Les autres extractions continuent en arrière-plan : leurs
                // résultats (en cache) servent aux bascules suivantes.
                val playable = toPlayable(tried[index], jobs[index].await())
                sources = sources.filterNot { it.id == playable.id } + playable
                phase = PlayerPhase.PLAYING
                play(playable, startMs)
                return true
            }
        }
        return false
    }

    /** Extraction ratée : plus essayée d'office, sa ligne marquée dans le panneau Source. */
    private fun markExtractFailed(s: PlaybackSource) {
        failed += s.id
        extractFailed = extractFailed + s.id
    }

    /**
     * Extraction d'un lecteur, lancée une seule fois par lien : déjà faite,
     * elle est rendue telle quelle ; en cours, c'est la même qu'on reçoit.
     * Elle a [EXTRACT_TIMEOUT_MS] pour finir, quel que soit le temps que
     * l'appelant choisit de l'attendre.
     */
    private fun extractAsync(source: PlaybackSource): Deferred<Extraction> {
        val embed = source.embedUrl ?: return CompletableDeferred(Extraction("", null, error = "no_embed"))
        extracted[embed]?.let { return CompletableDeferred(it) }
        // Déjà en cours (premier lancement et extraction de fond) : la même.
        inFlight[embed]?.let { return it }
        val job = scope.async {
            val result = try {
                container.extractor.extract(embed, EXTRACT_TIMEOUT_MS)
            } catch (e: Throwable) {
                // Nouvel épisode : rien à retenir, surtout pas un faux échec pour ce lien.
                if (e is CancellationException) throw e
                Extraction(embed, null, error = e.toString())
            }
            Log.i("MovixExtract", "${source.host ?: "?"} ${if (result.ok) "ok" else "échec (${result.error})"} en ${result.elapsedMs} ms")
            extracted[embed] = result
            inFlight.remove(embed)
            result
        }
        inFlight[embed] = job
        return job
    }

    private suspend fun extract(source: PlaybackSource): Extraction = extractAsync(source).await()

    /**
     * Extraction à son tour, pour le fond et « Vérifier la qualité » : deux
     * lecteurs à la fois, [EXTRACT_START_WAIT_MS] chacun. Un lecteur plus
     * lent laisse sa place au suivant et finit derrière : un hébergeur muet
     * ne retient pas la file, un boîtier lent n'est pas coupé pour autant.
     */
    private suspend fun extractInTurn(s: PlaybackSource): Deferred<Extraction> = extractPermits.withPermit {
        extractAsync(s).also { job -> withTimeoutOrNull(EXTRACT_START_WAIT_MS) { job.join() } }
    }

    private fun toPlayable(source: PlaybackSource, e: Extraction): PlaybackSource = source.copy(
        streamUrl = e.url,
        headers = e.headers,
        kind = if (e.isHls == false) StreamKind.FILE else StreamKind.HLS,
        subtitles = source.subtitles + e.subtitles.map { SubtitleTrack(it.url, it.label, it.lang, it.format, it.isDefault) },
        extracted = true,
    )

    private fun onReady() {
        if (!metaWritten) {
            metaWritten = true
            container.appScope.launch {
                // Reprise depuis une entrée sans fiche : titre et image demandés à TMDB,
                // sinon la rangée « Reprendre » garderait une carte vide.
                val req0 = target.request
                val details = if (target.title.isBlank() || target.backdropPath == null) {
                    runCatching { container.catalog.info(req0.type, req0.tmdbId) }.getOrNull()
                } else null
                val title = target.title.ifBlank { details?.item?.title.orEmpty() }
                val backdrop = target.backdropPath ?: details?.item?.backdropPath
                val values = container.store.values.value
                // Résumé, note et année déjà trouvés par l'accueil : gardés.
                val known = Library.watchMeta(values)[progressKey]
                val meta = (known ?: WatchMeta(title, lang = container.titleLanguage())).copy(
                    title = title, backdropPath = backdrop ?: known?.backdropPath, episodeName = episodeTitle ?: known?.episodeName,
                )
                container.store.set(TvKeys.WATCH_META, Library.putWatchMeta(values, progressKey, meta))
                // Même liste « Reprendre » que le site (synchronisée) : le titre et
                // l'épisode ouverts sur la télé y remontent en tête.
                val req = target.request
                if (!Library.historyDisabled(values)) container.store.set(
                    Library.CONTINUE_KEY,
                    Library.touchContinue(container.store.values.value, req.type, req.tmdbId, req.season, req.episode),
                )
            }
        }
        if (!segmentsRequested && durationMs > 0) {
            segmentsRequested = true
            scope.launch { loadSegments() }
        }
    }

    private suspend fun loadSegments() {
        val req = target.request
        // Passages relevés sur la numérotation TMDB : faux pour un épisode d'anime-sama.
        if (req.isAnimeMode || skipSettings.allOff) return
        val body = withContext(Dispatchers.IO) {
            runCatching {
                container.movix.segments(if (req.isTv) "tv" else "movie", req.tmdbId, (durationMs / 1000).toInt(), req.season, req.episode)
            }.getOrNull()
        } ?: return
        val root = runCatching { container.json.parseToJsonElement(body) }.getOrNull() as? JsonObject ?: return
        if (req != target.request) return
        segments = SkipRules.segments(root, durationMs / 1000.0, skipSettings)
    }

    /** Générique de fin, dans la seconde moitié (pas celui d'ouverture) : c'est lui qui mène à la suite. */
    fun isClosing(s: Segment): Boolean = s.kind.isEnd && durationMs > 0 && s.range.first >= durationMs / 2

    private val activeSegment: Segment?
        get() = segments.firstOrNull { positionMs in it.range && it.range.last - positionMs > 1_000 }

    /** Passage en cours à proposer de sauter (intro, récap, générique, aperçu), ou `null`. */
    val offeredSegment: Segment?
        get() = activeSegment?.takeIf { skipSettings.offers(it, positionMs) }

    /** Passage à sauter tout seul, une fois. Un générique qui mène au bout termine la vidéo, comme si elle s'achevait. */
    private fun autoSkip() {
        val s = activeSegment ?: return
        if (guided || skipSettings.mode(s.kind) != SkipMode.AUTO || !autoSkipped.add(s.range.first)) return
        val end = s.range.last + 1
        val to = if (s.kind.isEnd && durationMs - end < 5_000) durationMs else end
        player.seekTo(to)
        positionMs = to
    }

    /**
     * Fin d'épisode façon Netflix : générique de fin annoncé, ou à défaut les
     * 25 dernières secondes, quand un épisode suivant existe.
     */
    val nearEnd: Boolean
        get() {
            if (next == null || durationMs <= 0 || durationMs - positionMs <= 1_000) return false
            val outro = segments.firstOrNull { isClosing(it) }?.range?.first
            return if (outro != null) positionMs >= outro else durationMs - positionMs <= 25_000
        }

    /** Saute le passage en cours ; un générique qui va jusqu'au bout ferme le film ou lance la suite. Dans un salon, le lecteur reste ouvert : le fermer en ferait sortir. */
    fun skipSegment(onEnd: () -> Unit) {
        val s = activeSegment ?: return
        val to = s.range.last + 1
        if (s.kind.isEnd && durationMs > 0 && durationMs - to < 5_000 && (if (next != null) !guided else party == null)) {
            if (next != null) playNext() else onEnd()
            return
        }
        player.seekTo(to)
        positionMs = to
    }

    // ---------- boucle : position, sous-titres, sauvegarde ----------

    private suspend fun tick() {
        var n = 0
        while (scope.isActive) {
            updateWrapped()
            if (phase == PlayerPhase.PLAYING) {
                positionMs = player.currentPosition.coerceAtLeast(0)
                bufferedMs = player.bufferedPosition.coerceAtLeast(0)
                if (player.duration > 0) durationMs = player.duration
                autoSkip()
                if (subtitle is SubtitleChoice.External) {
                    val t = Subtitles.textAt(externalCues, positionMs - subtitleOffsetMs)
                    if (t != subtitleText) { subtitleText = t; t?.let(::translateLive) }
                }
                // Toutes les 10 s pendant la lecture.
                if (++n % 40 == 0 && isPlaying) saveProgress()
            }
            delay(250)
        }
    }

    private fun updateWrapped() {
        // Épisode suivant, mode anime décidé : le reste part à l'ancienne cible.
        WrappedView.of(target.request)?.let(wrapped::setTarget)
        wrapped.setActive((phase == PlayerPhase.PLAYING && isPlaying) || webSource != null)
        wrapped.setVisible(container.inForeground)
    }

    fun saveProgress(ended: Boolean = false) {
        if (phase != PlayerPhase.PLAYING) return
        val dur = (player.duration.takeIf { it > 0 } ?: return) / 1000.0
        val credits = segments.firstOrNull { isClosing(it) }?.let { it.range.first / 1000.0 }
        val pos = Library.positionToSave(player.currentPosition / 1000.0, dur, ended, credits) ?: return
        val key = progressKey
        val req = target.request
        val title = target.title
        // Portée de l'appli : l'écriture finit même quand l'écran se ferme.
        container.appScope.launch {
            val values = container.store.values.value
            container.store.set(key, Library.encodeProgress(pos, dur))
            if (req.isTv) {
                Library.markOnFinish(values, req.tmdbId, req.season ?: 1, req.episode ?: 1, pos, dur)
                    ?.let { container.store.set(Library.watchedEpisodesKey(req.tmdbId), it) }
            } else if (Library.crossesFinish(values, key, pos, dur)) {
                WatchMarks.mark(values, MediaType.MOVIE, WatchMarks.Title(req.tmdbId, title, null), emptyList())
                    .forEach { (k, v) -> container.store.set(k, v) }
            }
        }
    }

    // ---------- commandes ----------

    fun togglePlay() = playOrPause(player.playbackState == Player.STATE_ENDED || !player.playWhenReady)

    fun playOrPause(on: Boolean) {
        if (on && player.playbackState == Player.STATE_ENDED) player.seekTo(0)
        player.playWhenReady = on
    }

    /** Touche Lecture : ne met jamais en pause. */
    fun resume() { if (!player.playWhenReady || player.playbackState == Player.STATE_ENDED) togglePlay() }

    /** Touche Pause : ne relance jamais. */
    fun pause() { player.playWhenReady = false }

    fun seekBy(deltaMs: Long) {
        val dur = player.duration.takeIf { it > 0 } ?: Long.MAX_VALUE
        val to = (player.currentPosition + deltaMs).coerceIn(0, dur)
        player.seekTo(to)
        positionMs = to
    }

    fun selectSource(source: PlaybackSource) {
        if (source.id == current?.id) return
        // URL à la demande encore attendue : le lecteur est vide, sa position ne vaut rien.
        val position = if (urlJob?.isActive == true) pendingStartMs else player.currentPosition.coerceAtLeast(0)
        picked = source.id
        if (source.playable) {
            failed.remove(source.id)
            extractFailed = extractFailed - source.id
            rememberVersion(source)
            play(source, position)
            return
        }
        // Lecteur à extraire : on garde la vidéo en cours tant que l'extraction n'a pas abouti.
        if (source.embedUrl == null || extractingId != null) return
        extractingId = source.id
        // Nouvel essai demandé : l'échec d'avant ne vaut plus.
        extractFailed = extractFailed - source.id
        scope.launch {
            extracted.remove(source.embedUrl)
            val e = extract(source)
            extractingId = null
            if (!e.ok) {
                extractFailed = extractFailed + source.id
                showNotice(com.movix.tv.R.string.player_extract_failed)
                return@launch
            }
            val playable = toPlayable(source, e)
            sources = sources.filterNot { it.id == playable.id } + playable
            failed.remove(playable.id)
            phase = PlayerPhase.PLAYING
            rememberVersion(playable)
            play(playable, position)
        }
    }

    /** Source choisie à la main : sa version (VF, VOSTFR, VO) devient la préférée pour la suite. */
    private fun rememberVersion(source: PlaybackSource) {
        if (source.language == Lang.UNKNOWN) return
        rememberChoice { it.copy(version = source.language.name) }
    }

    /** Ouvre [source] dans le lecteur web ; le lecteur natif se met en pause (sa position est gardée). */
    fun openWeb(source: PlaybackSource) {
        if (source.embedUrl == null) return
        saveProgress()
        player.playWhenReady = false
        startWatch?.cancel()
        webSource = source
    }

    fun closeWeb() {
        webSource = null
    }

    /** « Autre lecteur » : le lecteur web suivant de la liste, ou retour au lecteur s'il n'y en a plus. */
    fun nextWeb() {
        val list = webSources
        val i = list.indexOfFirst { it.embedUrl == webSource?.embedUrl }
        val next = list.getOrNull(i + 1)
        if (next != null) {
            webSource = next
        } else {
            webSource = null
            showNotice(com.movix.tv.R.string.player_web_none_left)
        }
    }

    fun playNext() {
        val (s, e) = next ?: return
        playEpisode(s, e)
    }

    /** Lance l'épisode [episode] de la saison [season] (panneau Épisodes, épisode suivant). */
    fun playEpisode(season: Int, episode: Int) {
        if (guided) return
        val req = target.request
        if ((req.season ?: 1) == season && (req.episode ?: 1) == episode) return
        saveProgress()
        target = target.copy(request = req.copy(season = season, episode = episode))
        load()
    }

    /**
     * Épisode suivant lancé sans touche (compte à rebours, fin d'épisode).
     * Après [STILL_WATCHING_AFTER] d'affilée, on met en pause et on demande
     * « Tu regardes toujours ? » au lieu de lancer le suivant.
     */
    fun autoAdvance() {
        if (next == null || stillWatching || away) return
        if (autoChained >= STILL_WATCHING_AFTER) {
            player.playWhenReady = false
            stillWatching = true
            return
        }
        autoChained++
        playNext()
    }

    /** Touche de télécommande : le compteur d'épisodes enchaînés repart à zéro. */
    fun userActivity() {
        autoChained = 0
    }

    /** « Continuer » : lance l'épisode suivant. */
    fun continueWatching() {
        stillWatching = false
        autoChained = 0
        playNext()
    }

    /** Écrit le style des sous-titres choisi dans le panneau (appliqué en direct). */
    fun setSubtitleStyle(style: SubtitleStyle) {
        container.appScope.launch { container.store.save(FollowedSettings(subtitles = style)) }
    }

    fun selectVideo(option: TrackOption?) {
        selectedVideo = option
        val params = player.trackSelectionParameters.buildUpon().clearOverridesOfType(C.TRACK_TYPE_VIDEO)
        if (option != null) {
            val group = player.currentTracks.groups.getOrNull(option.groupIndex) ?: return
            params.addOverride(TrackSelectionOverride(group.mediaTrackGroup, option.trackIndex))
        }
        player.trackSelectionParameters = params.build()
    }

    fun selectAudio(option: TrackOption) {
        applyAudio(option)
        option.language?.let { lang -> rememberChoice { it.copy(audio = lang) } }
    }

    private fun applyAudio(option: TrackOption) {
        val group = player.currentTracks.groups.getOrNull(option.groupIndex) ?: return
        selectedAudio = option
        player.trackSelectionParameters = player.trackSelectionParameters.buildUpon()
            .clearOverridesOfType(C.TRACK_TYPE_AUDIO)
            .addOverride(TrackSelectionOverride(group.mediaTrackGroup, option.trackIndex))
            .build()
        // Le son change de langue, donc peut-être de version : la préférence de
        // sous-titres de celle-ci s'applique, sauf choix manuel.
        if (!subsManual) {
            subsAutoDone = false
            autoSubtitles()
        }
    }

    /**
     * Sous-titres choisis dans le panneau : appliqués, gardés pour l'épisode
     * (l'automatisme n'y touche plus) et retenus comme préférence de la
     * version en cours (VF, VOSTFR ou VO).
     */
    fun chooseSubtitle(choice: SubtitleChoice) {
        subsManual = true
        applySubtitle(choice)
        val lang = subtitleLang(choice) ?: return // langue inconnue : rien à retenir
        val version = subtitleVersion().name
        rememberChoice { it.withSubtitles(version, lang) }
    }

    private fun subtitleLang(choice: SubtitleChoice): String? = when (choice) {
        SubtitleChoice.Off -> SubtitleAuto.OFF
        is SubtitleChoice.External -> SubtitleAuto.langOf(choice.track.lang)
        is SubtitleChoice.Embedded -> SubtitleAuto.langOf(choice.option.language)
    }

    /**
     * Nouvelle source : un choix manuel encore valable (sous-titres coupés,
     * fichier trouvé en ligne, le même pour toutes les sources) est gardé ;
     * sinon sa langue est cherchée dans la nouvelle source. Sans choix
     * manuel, l'automatisme repart de zéro.
     */
    private fun startAutoSubtitles() {
        val s = subtitle
        if (subsManual && (s == SubtitleChoice.Off || (s is SubtitleChoice.External && s.track.source != null))) return
        if (subsManual) subsLang = subtitleLang(s)
        subsManual = false
        subsAutoDone = false
        if (s != SubtitleChoice.Off) applySubtitle(SubtitleChoice.Off)
        autoSubtitles()
    }

    /**
     * Préférence de sous-titres de la version en cours, tant que rien n'a été
     * choisi à la main ni trouvé. Rappelé quand les pistes du flux puis les
     * sous-titres en ligne arrivent : appliqués dès que la langue voulue paraît.
     */
    private fun autoSubtitles() {
        if (subsManual || subsAutoDone) return
        val source = current ?: return
        val pref = subsLang ?: prefs().subtitlesFor(subtitleVersion().name)
        when (val pick = SubtitleAuto.pick(pref, source, embeddedTextTracks, searchedSubtitles, selectedAudio?.language)) {
            null -> Unit
            SubtitleChoice.Off -> if (subtitle != SubtitleChoice.Off) applySubtitle(SubtitleChoice.Off)
            else -> {
                subsAutoDone = true
                if (pick != subtitle) applySubtitle(pick)
            }
        }
    }

    /** Version (VF, VOSTFR, VO) qui sert de clé aux sous-titres : le son lu, sinon la source. */
    private fun subtitleVersion(): Lang = SubtitleAuto.version(current?.language, selectedAudio?.language)

    // ---------- préférences de lecture ----------

    private fun prefs(): PlaybackPrefs = savedPrefs ?: UiPrefs.playback(container.store.values.value, prefScope)

    /** Retient un choix fait pendant la lecture, si « Retenir mes derniers choix » est ouvert (par défaut). */
    private fun rememberChoice(update: (PlaybackPrefs) -> PlaybackPrefs) {
        val now = prefs()
        if (!now.remember) return
        val next = update(now)
        if (next == now) return
        savedPrefs = next
        val scope = prefScope
        // Portée de l'appli : l'écriture finit même si le lecteur se ferme.
        container.appScope.launch { container.store.savePlayback(scope, next) }
    }

    private fun applySubtitle(choice: SubtitleChoice) {
        subtitle = choice
        subtitleText = null
        subsJob?.cancel()
        externalCues = emptyList()
        val params = player.trackSelectionParameters.buildUpon().clearOverridesOfType(C.TRACK_TYPE_TEXT)
        when (choice) {
            SubtitleChoice.Off, is SubtitleChoice.External -> params.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            is SubtitleChoice.Embedded -> {
                params.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
                player.currentTracks.groups.getOrNull(choice.option.groupIndex)?.let {
                    params.addOverride(TrackSelectionOverride(it.mediaTrackGroup, choice.option.trackIndex))
                }
            }
        }
        player.trackSelectionParameters = params.build()
        if (choice is SubtitleChoice.External) {
            subsJob = scope.launch {
                // gzip (OpenSubtitles), UTF-16, UTF-8 ou Windows-1252 : voir ExternalSubtitles.decode.
                val raw = withContext(Dispatchers.IO) {
                    runCatching {
                        val req = Request.Builder().url(choice.track.url).header("User-Agent", com.movix.tv.data.subs.ExternalSubtitles.USER_AGENT)
                            .apply { choice.track.headers.forEach { (k, v) -> header(k, v) } }.build()
                        container.http.newCall(req).execute().use { if (it.isSuccessful) com.movix.tv.data.subs.ExternalSubtitles.decode(it.body.bytes()) else null }
                    }.getOrNull()
                }
                val cues = raw?.let { withContext(Dispatchers.Default) { Subtitles.parse(it) } }.orEmpty()
                if (cues.isEmpty()) {
                    subtitle = SubtitleChoice.Off
                    showNotice(com.movix.tv.R.string.player_subtitles_failed)
                    return@launch
                }
                externalCues = cues
                if (translateTo != null) translateAll()
            }
        }
    }

    // ---------- traduction des sous-titres ----------

    /** Traduit les sous-titres vers [lang] (« fr »…), ou coupe la traduction avec `null`. */
    fun setTranslation(lang: String?) {
        translateTo = lang
        translationFailed = false
        translateJob?.cancel()
        translations.clear(); pendingTranslations.clear()
        if (lang == null) return
        translateAll()
        subtitleText?.let(::translateLive)
    }

    /**
     * Fichier externe : toutes les répliques, par paquets de 60 en partant de
     * la position de lecture (l'écran a vite sa traduction), puis le début.
     */
    private fun translateAll() {
        val lang = translateTo ?: return
        val cues = externalCues.takeIf { subtitle is SubtitleChoice.External && it.isNotEmpty() } ?: return
        translateJob?.cancel()
        translateJob = scope.launch {
            val at = cues.indexOfFirst { it.endMs >= positionMs - subtitleOffsetMs }.coerceAtLeast(0)
            val ordered = cues.drop(at) + cues.take(at)
            for (chunk in ordered.map { it.text }.distinct().filter { it !in translations }.chunked(60)) {
                val done = container.subtitleTranslator.translate(chunk, lang)
                if (translateTo != lang) return@launch
                keepTranslations(done)
            }
        }
    }

    private var translationFailed = false

    /** Rien en retour : le texte d'origine reste, et on le dit une fois. */
    private fun keepTranslations(done: Map<String, String>) {
        translations.putAll(done)
        if (done.isNotEmpty() || translationFailed) return
        translationFailed = true
        showNotice(com.movix.tv.R.string.player_translate_failed)
    }

    /** Réplique affichée pas encore traduite : demandée seule, tout de suite. */
    private fun translateLive(text: String) {
        val lang = translateTo ?: return
        if (text in translations || !pendingTranslations.add(text)) return
        scope.launch {
            val done = container.subtitleTranslator.translate(listOf(text), lang)
            if (translateTo == lang) keepTranslations(done)
            pendingTranslations.remove(text)
        }
    }

    fun changeOffset(deltaMs: Long) {
        subtitleOffsetMs = (subtitleOffsetMs + deltaMs).coerceIn(-30_000, 30_000)
        val kept = "$progressKey $subtitleOffsetMs"
        container.appScope.launch { container.store.set(TvKeys.SUB_OFFSET, kept) }
    }

    /** Décalage réglé pour cette même vidéo ; une autre repart à zéro, comme sur le site. */
    private fun keptOffset(): Long =
        container.store.values.value[TvKeys.SUB_OFFSET]?.takeIf { it.substringBeforeLast(' ') == progressKey }?.substringAfterLast(' ')?.toLongOrNull() ?: 0L

    fun changeSpeed(value: Float) {
        speed = value
        player.playbackParameters = PlaybackParameters(value)
    }

    fun changeFormat(value: VideoFormat) {
        format = value
    }

    /** Le lecteur prend déjà la langue réglée : reste le son d'origine d'une version originale sous-titrée. */
    private fun autoAudio() {
        if (audioAutoDone || audioTracks.isEmpty()) return
        audioAutoDone = true
        val original = preferredVersion != Lang.VF || current?.language == Lang.VOSTFR
        val option = audioTracks.getOrNull(SubtitleAuto.audio(audioTracks.map { it.language }, prefs().audio, original)) ?: return
        if (option != selectedAudio) applyAudio(option)
    }

    private fun readTracks(tracks: Tracks) {
        val video = ArrayList<TrackOption>()
        val audio = ArrayList<TrackOption>()
        val text = ArrayList<TrackOption>()
        tracks.groups.forEachIndexed { gi, group ->
            for (ti in 0 until group.length) {
                if (!group.isTrackSupported(ti)) continue
                val f = group.getTrackFormat(ti)
                when (group.type) {
                    C.TRACK_TYPE_VIDEO -> if (f.height > 0) video += TrackOption(qualityLabel(f.width, f.height) ?: "${f.height}p", gi, ti, f.height)
                    C.TRACK_TYPE_AUDIO -> audio += TrackOption(trackName(f.label), gi, ti, number = audio.size + 1, language = languageCode(f.language))
                    C.TRACK_TYPE_TEXT -> {
                        // Sans déclaration CLOSED-CAPTIONS dans la playlist, Media3 ajoute
                        // d'office une piste CEA-608 vide (sans nom ni langue) : on la cache.
                        val cc = f.sampleMimeType == androidx.media3.common.MimeTypes.APPLICATION_CEA608 ||
                            f.sampleMimeType == androidx.media3.common.MimeTypes.APPLICATION_CEA708
                        if (!cc || !f.label.isNullOrBlank() || languageCode(f.language) != null) {
                            text += TrackOption(
                                trackName(f.label), gi, ti, number = text.size + 1, language = languageCode(f.language),
                                forced = f.selectionFlags and C.SELECTION_FLAG_FORCED != 0, isDefault = f.selectionFlags and C.SELECTION_FLAG_DEFAULT != 0,
                            )
                        }
                    }
                }
                if (group.type == C.TRACK_TYPE_AUDIO && group.isTrackSelected(ti) && selectedAudio == null) {
                    selectedAudio = audio.last()
                }
            }
        }
        videoTracks = video.sortedByDescending { it.height }.distinctBy { it.label }
        audioTracks = audio
        embeddedTextTracks = text
        checkFormats(tracks)
        autoAudio()
        // Pistes du flux connues (et langue du son lu) : la préférence de sous-titres peut s'y trouver.
        autoSubtitles()
    }

    /**
     * Image ou son présents dans le flux mais sans aucune piste décodable
     * ici : Media3 lirait alors sans image ou sans son, sans erreur.
     */
    private fun checkFormats(tracks: Tracks) {
        if (tracks.groups.isEmpty() || formatIssue != null) return
        fun unsupported(type: Int): String? {
            val groups = tracks.groups.filter { it.type == type && it.length > 0 }
            if (groups.isEmpty() || groups.any { g -> (0 until g.length).any(g::isTrackSupported) }) return null
            val f = groups.first().getTrackFormat(0)
            return Codecs.displayName(f.sampleMimeType, f.codecs)
        }
        val video = unsupported(C.TRACK_TYPE_VIDEO)
        val audio = unsupported(C.TRACK_TYPE_AUDIO)
        if (video != null || audio != null) reportFormatIssue(FormatIssue(video, audio))
    }

    private fun reportFormatIssue(issue: FormatIssue) {
        Log.w("MovixPlayer", "format illisible sur ${current?.label} : $issue")
        // Une autre source peut se lire ici : elle part toute seule. Sinon on dit pourquoi et on laisse choisir.
        val id = current?.id
        if (id != picked && sources.any { it.id != id && it.id !in failed }) {
            failOver()
            return
        }
        formatIssue = issue
        player.playWhenReady = false
    }

    /** « Fermer » : on reste sur ce lecteur (sans son, par exemple) et la lecture reprend. */
    fun dismissFormatIssue() {
        formatIssue = null
        if (player.playbackState != Player.STATE_IDLE) player.playWhenReady = true
    }

    /**
     * Nom donné par le flux, sauf s'il n'est qu'un code de langue (« fre »,
     * « eng ») ou un « Track 1 » générique : l'écran nomme alors la langue,
     * traduite dans la langue de l'appli.
     */
    private fun trackName(label: String?): String {
        val l = label?.trim().orEmpty()
        if (l.isEmpty() || GENERIC_TRACK.matches(l)) return ""
        return if (languageCode(l) != null && l.length <= 3) "" else l
    }

    /** « fre », « fra », « fr-FR » → « fr » ; `null` pour « und » ou un code inconnu. */
    private fun languageCode(raw: String?): String? {
        val code = androidx.media3.common.util.Util.normalizeLanguageCode(raw?.trim()?.takeIf { it.isNotEmpty() } ?: return null)
            ?.substringBefore('-')?.lowercase() ?: return null
        if (code == "und" || code == "mul" || code == "zxx") return null
        return code.takeIf { it.length in 2..3 && java.util.Locale(it).getDisplayLanguage(java.util.Locale.ENGLISH) != it }
    }

    /** Message de 4 s : un texte et ses valeurs. */
    class Notice(val res: Int, vararg val args: String)

    internal fun showNotice(res: Int, vararg args: String) {
        notice = Notice(res, *args)
        noticeJob?.cancel()
        noticeJob = scope.launch { delay(4_000); notice = null }
    }

    /**
     * Appli quittée ou télé en veille : pause, position enregistrée. Jusqu'à
     * [onForeground], ni la fin d'un chargement ni l'épisode suivant ne relancent la lecture.
     */
    fun onBackground() {
        away = true
        // En lecture, onIsPlayingChanged enregistre la position ; en pause, un déplacement ne l'est pas encore.
        if (!player.isPlaying) saveProgress()
        player.playWhenReady = false
    }

    /** Retour dans l'appli : la lecture reste en pause, OK la relance. */
    fun onForeground() {
        away = false
    }

    fun release() {
        saveProgress()
        // Lecteur fermé : le reste du temps part tout de suite.
        wrapped.setTarget(null)
        startWatch?.cancel()
        loadJob?.cancel()
        urlJob?.cancel()
        extractAllJob?.cancel()
        qualityJob?.cancel()
        player.removeListener(listener)
        player.release()
    }

    // ---------- salon WatchParty ----------

    var party by mutableStateOf<WatchParty?>(null)
    /** Salon conduit par quelqu'un d'autre : épisodes, passages et suite viennent de lui. */
    val guided: Boolean get() = party?.guided == true

    /** Ce que le salon lit et commande d'ici. */
    val partyPlayer = object : PartyPlayer {
        override val request get() = target.request
        override val ready get() = phase == PlayerPhase.PLAYING && metaWritten && !away && webSource == null && formatIssue == null
        override val away get() = this@PlayerController.away
        override val position get() = player.currentPosition / 1000.0
        override val duration get() = player.duration.takeIf { it > 0 }?.let { it / 1000.0 }
        override val ahead get() = player.totalBufferedDuration / 1000.0
        override val full get() = !player.isLoading
        override val playing get() = player.playWhenReady && !ended
        override val rate get() = player.playbackParameters.speed.toDouble()
        override val buffering get() = player.playbackState == Player.STATE_BUFFERING || player.playbackState == Player.STATE_IDLE
        override val ended get() = player.playbackState == Player.STATE_ENDED
        override fun play(on: Boolean) { player.playWhenReady = on }
        override fun seek(position: Double) { player.seekTo((position * 1000).toLong()) }
        override fun speed(rate: Double) {
            player.playbackParameters = PlaybackParameters(rate.toFloat())
            // Le menu montre la vitesse du salon, pas ses petites corrections.
            speed = (rate * 4).roundToInt() / 4f
        }
        override fun open(request: PlayRequest, title: String) {
            saveProgress()
            if (request.type != target.request.type || request.tmdbId != target.request.tmdbId || request.isAnimeMode != isAnimeMode) {
                seasonEpisodes.clear()
                seasonNumbers = emptyList()
                seasonLabels = emptyMap()
            }
            target = PlayTarget(request, title, null)
            load()
        }
        override fun media(position: Double) = PartyApi.media(target.request, target.title, target.backdropPath, listOfNotNull(current) + sources, position, container.apiHost.site)
    }

    // ---------- « Vérifier la qualité » ----------

    /**
     * Lignes « Extraction sur la télé » du panneau Source, dans un ordre fixe
     * (celui des lecteurs trouvés) : un lecteur extrait garde sa place, sa
     * version lançable remplaçant l'autre. Avant, il remontait en tête du
     * groupe et les lignes bougeaient sous le focus à chaque extraction
     * finie. Au plus [MAX_DEVICE_ROWS] lecteurs encore à extraire.
     */
    fun deviceRows(): List<PlaybackSource> {
        val done = sources.filter { it.extracted }.associateBy { it.id }
        val listed = deviceSources.mapTo(HashSet()) { it.id }
        var pending = 0
        return (deviceSources.map { done[it.id] ?: it } + done.values.filter { it.id !in listed })
            .filter { it.playable || pending++ < MAX_DEVICE_ROWS }
    }

    /**
     * Mesure la qualité d'image réelle de toutes les sources du panneau :
     * celles du serveur, celles déjà extraites sur la télé et celles à
     * extraire (extraites d'abord, deux à la fois comme l'extraction de
     * fond). Rien n'est lancé ni coupé : playlist maîtresse ou en-tête MP4
     * seulement ([com.movix.tv.data.movix.StreamProbe.probe]), [QUALITY_PROBES]
     * sondes à la fois, [QUALITY_PROBE_MS] au plus par source. Chaque
     * résultat s'affiche dès qu'il arrive ; tous restent jusqu'au changement
     * d'épisode. Sans effet si une vérification tourne déjà.
     */
    fun checkQuality() {
        if (qualityJob?.isActive == true) return
        val targets = (sources.filter { !it.extracted } + deviceRows()).distinctBy { it.id }
        quality.clear()
        targets.forEach { quality[it.id] = QualityResult.Checking }
        qualityCheck = QualityProgress(0, targets.size)
        if (targets.isEmpty()) return
        val probes = Semaphore(QUALITY_PROBES)
        var done = 0
        qualityJob = scope.launch {
            targets.map { s ->
                launch {
                    val result = try {
                        measure(s, probes)
                    } catch (e: CancellationException) {
                        // Extraction annulée par un autre (nouvel épisode) : ici on continue.
                        if (!isActive) throw e
                        QualityResult.Unavailable
                    } catch (e: Exception) {
                        Log.w("MovixQuality", "${s.label} : $e")
                        QualityResult.Unavailable
                    }
                    quality[s.id] = result
                    done++
                    qualityCheck = QualityProgress(done, targets.size)
                }
            }.joinAll()
            Log.i("MovixQuality", "vérification finie : " + targets.joinToString { s ->
                when (val r = quality[s.id]) {
                    is QualityResult.Measured -> "${s.label}=${r.rating.height ?: "?"}" + if (r.rating.playableHere) "" else " (illisible)"
                    else -> "${s.label}=${r?.javaClass?.simpleName}"
                }
            })
        }
    }

    /** Qualité d'une source : extraite d'abord si besoin, puis sondée, sans rien lire de la vidéo. */
    private suspend fun measure(s: PlaybackSource, probes: Semaphore): QualityResult {
        // À la demande (VoltaFlux) : rien à sonder sans brûler son URL à usage unique.
        if (s.onDemand) return QualityResult.Unknown
        val stream = if (s.playable) s else {
            // L'attente de son tour ne compte pas dans le délai : seule l'extraction elle-même est bornée.
            val job = extractInTurn(s)
            val e = withTimeoutOrNull(EXTRACT_WAIT_MS) { job.await() }
            if (e == null || !e.ok) return QualityResult.Unavailable
            // Extraite : lançable tout de suite, comme avec l'extraction de fond (même ligne, même place).
            toPlayable(s, e).also { p -> if (sources.none { it.id == p.id }) sources = sources + p }
        }
        return when (val outcome = probes.withPermit { container.streamProbe.probe(stream, QUALITY_PROBE_MS) }) {
            ProbeOutcome.Unreachable -> QualityResult.Unavailable
            ProbeOutcome.Unknown -> QualityResult.Unknown
            is ProbeOutcome.Found -> withContext(Dispatchers.Default) { SourceSelector.rate(outcome.variants, container.codecSupport::supports) }
                ?.let { QualityResult.Measured(it) } ?: QualityResult.Unknown
        }
    }

    private companion object {
        /** Épisodes enchaînés seuls avant « Tu regardes toujours ? ». */
        const val STILL_WATCHING_AFTER = 3
        /**
         * « Vérifier la qualité » : sondes à la fois, délai par source (rien
         * n'attend cette mesure : elle est plus patiente que la sonde du
         * lancement), garde autour d'une extraction.
         */
        const val QUALITY_PROBES = 3
        /** Sonde avant le lancement quand la qualité décide. */
        const val QUALITY_LAUNCH_MS = 4_000L
        const val QUALITY_PROBE_MS = 16_000L
        const val EXTRACT_WAIT_MS = 15_000L
        /** Attente de l'URL d'une source à la demande, et avance minimale entre deux redemandes après erreur. */
        const val URL_TIMEOUT_MS = 10_000L
        const val URL_RETRY_GAP_MS = 30_000L
        /**
         * Personne n'attend un lien plus de 3 s : un hébergeur en panne
         * (Uqload le 2026-12-03) faisait attendre le lancement jusqu'à 25 s.
         * L'extraction, elle, a 25 s pour finir derrière, comme sur LG et Apple
         * TV : une télé ou une connexion lente perdrait sinon tous ses lecteurs.
         */
        const val EXTRACT_START_WAIT_MS = 3_000L
        const val EXTRACT_TIMEOUT_MS = 25_000L
        /** Lecteurs encore à extraire montrés dans le panneau Source. */
        const val MAX_DEVICE_ROWS = 30
        val GENERIC_TRACK = Regex("""(?i)(track|piste|audio|sound|son|subtitle|sous-titres?)\s*#?\d*|\d+""")
        val PARSING_ERRORS = setOf(
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_MALFORMED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_MALFORMED,
            PlaybackException.ERROR_CODE_PARSING_CONTAINER_UNSUPPORTED,
            PlaybackException.ERROR_CODE_PARSING_MANIFEST_UNSUPPORTED,
        )
        val DECODER_ERRORS = setOf(
            PlaybackException.ERROR_CODE_DECODER_INIT_FAILED,
            PlaybackException.ERROR_CODE_DECODER_QUERY_FAILED,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_EXCEEDS_CAPABILITIES,
            PlaybackException.ERROR_CODE_DECODING_FORMAT_UNSUPPORTED,
            PlaybackException.ERROR_CODE_AUDIO_TRACK_INIT_FAILED,
        )
    }
}
