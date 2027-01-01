package com.movix.tv.ui.player

import androidx.compose.runtime.snapshotFlow
import com.movix.tv.ui.components.MaskedImage
import com.movix.tv.data.local.Library
import com.movix.tv.data.local.AntiSpoiler
import android.view.SurfaceView
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.border
import android.os.SystemClock
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onKeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.local.SubtitleStyle
import com.movix.tv.data.local.UiPrefs
import com.movix.tv.data.movix.PlayRequest
import com.movix.tv.data.party.PartyEnding
import com.movix.tv.data.party.PartySeat
import com.movix.tv.data.party.PartyStatus
import com.movix.tv.data.party.SyncMode
import com.movix.tv.data.party.WatchParty
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.account.Qr
import com.movix.tv.ui.components.Spinner
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.embed.EmbedView
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.TmdbImage
import com.movix.tv.ui.components.rememberAgeLimit
import com.movix.tv.data.party.sameTitle
import com.movix.tv.ui.party.PlayerNotices
import com.movix.tv.ui.party.PartyPage
import com.movix.tv.ui.party.PartyPanel
import com.movix.tv.ui.party.partyName
import com.movix.tv.ui.party.partyProblem
import com.movix.tv.ui.profiles.rememberSiteHost
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import com.movix.tv.ui.theme.subtitleFontFamily
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

private const val HIDE_AFTER_MS = 5_000L
private const val SEEK_STEP_MS = 10_000L
private const val INVITE_MS = 90_000L
/** Salon perdu : « Réessayer » reste proposé ce temps-là. */
private const val RETRY_MS = 60_000L

/**
 * Lecteur plein écran (maquette 3 et 4). Contrôles cachés : gauche/droite =
 * ±10 s, OK = pause ; toute autre touche les montre, et ils disparaissent
 * après 5 s sans touche pendant la lecture.
 */
@Composable
fun PlayerScreen(target: PlayTarget, onExit: () -> Unit, seat: PartySeat? = null) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    val c = remember { PlayerController(container, scope, target) }
    /** [leads] : salon ouvert ici, qui part de cette lecture ; [stays] : la vidéo n'a pas quitté l'écran. */
    fun sit(place: PartySeat, leads: Boolean, stays: Boolean = false) {
        val made = WatchParty(
            place.ticket, place.room, leads, container.party, scope,
            allowed = { container.catalog.ageLimit.value == 0 },
            refused = { c.showNotice(if (c.party?.room?.coHosts.isNullOrEmpty()) R.string.party_guided else R.string.party_guided_cohosts) },
            stays = stays,
        )
        c.party = made
        made.start(c.partyPlayer)
    }
    DisposableEffect(Unit) {
        seat?.let { sit(it, leads = false) }
        onDispose { c.party?.leave(); c.release() }
    }
    // Pas d'écran de veille pendant la lecture.
    DisposableEffect(Unit) { com.movix.tv.ui.home.PlaybackActivity.begin(); onDispose { com.movix.tv.ui.home.PlaybackActivity.end() } }

    val values by container.store.values.collectAsState()
    var controls by remember { mutableStateOf(true) }
    var panel by remember { mutableStateOf<PanelPage?>(null) }
    var episodesOpen by remember { mutableStateOf(false) }
    // « Regarder ensemble » : page ouverte, invitation à l'écran, salon en cours d'ouverture.
    var partyPage by remember { mutableStateOf<PartyPage?>(null) }
    var invited by remember { mutableStateOf(false) }
    var opening by remember { mutableStateOf(false) }
    /** Salon perdu avec le réseau, et le titre qu'il passait. */
    var lost by remember { mutableStateOf<Pair<PartySeat, PlayRequest>?>(null) }
    val party = c.party
    val limited = rememberAgeLimit() != 0
    val site = rememberSiteHost()
    fun leaveParty() {
        c.party?.leave()
        c.party = null
        invited = false
    }
    /** Salon privé pour le titre en cours, avec son invitation à l'écran. */
    fun openParty(mode: SyncMode) {
        if (opening) return
        opening = true
        scope.launch {
            try {
                val name = container.partyName().ifBlank { "Android TV" }
                val ticket = container.party.create(name, c.partyPlayer.media(c.positionMs / 1000.0), mode)
                val room = container.party.room(ticket)
                sit(PartySeat(ticket, room), leads = true)
                invited = true
                partyPage = null
                if (room.mode != mode) c.showNotice(R.string.party_mode_missing)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                c.showNotice(partyProblem(e))
            } finally {
                opening = false
            }
        }
    }
    LaunchedEffect(party?.status) {
        if (party?.status != PartyStatus.ENDED) return@LaunchedEffect
        c.showNotice(
            when (party.ending) {
                PartyEnding.REMOVED -> R.string.party_removed
                PartyEnding.CLOSED -> R.string.party_closed
                PartyEnding.LIMITED -> R.string.party_limited
                PartyEnding.DROPPED -> R.string.party_dropped
                else -> R.string.party_refused
            },
        )
        if (party.ending == PartyEnding.DROPPED) lost = PartySeat(party.ticket, party.room) to c.target.request
        leaveParty()
    }
    // « Réessayer » n'est proposé qu'un moment, et pour ce titre.
    LaunchedEffect(lost) { if (lost != null) { delay(RETRY_MS); lost = null } }
    // Quelqu'un est venu : l'invitation a servi. Un départ ne la ferme pas.
    LaunchedEffect(party) {
        var before = 0
        snapshotFlow { party?.members?.size ?: 0 }.collect { n -> if (n > 1 && n > before) invited = false; before = n }
    }
    // Oubliée, elle ne reste pas sur l'image.
    LaunchedEffect(invited) { if (invited) { delay(INVITE_MS); invited = false } }
    var lastKey by remember { mutableLongStateOf(0L) }
    var seekFlash by remember { mutableLongStateOf(0L) }
    val rootRequester = remember { FocusRequester() }
    val playRequester = remember { FocusRequester() }
    val cornerRequester = remember { FocusRequester() }
    var focusLost by remember { mutableStateOf(false) }
    // Appli quittée (Accueil, autre appli) : pause et position enregistrée ; au
    // retour, la lecture attend en pause, contrôles affichés.
    LifecycleEventEffect(Lifecycle.Event.ON_START) { c.onForeground(); controls = true }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { c.onBackground() }
    // Veille sans onStop ni onStart (appli restée au premier plan) : même chose.
    LaunchedEffect(c) { container.sleeps.collect { c.onBackground() } }
    LaunchedEffect(c) { container.wakeups.collect { if (container.inForeground) { c.onForeground(); controls = true } } }

    // Façon Netflix : bouton « Passer l'intro / le récap / le générique » sur
    // le passage en cours ; en fin d'épisode, carte « Épisode suivant » avec
    // compte à rebours qui lance la suite (Retour : on regarde le générique).
    // Enchaînement coupé dans les réglages : la carte reste, sans compte à rebours.
    // Retour ferme le bouton « Passer… » de ce passage, comme sur Netflix,
    // au lieu de quitter l'épisode.
    var creditsKept by remember(c.target.request) { mutableStateOf(false) }
    var dismissedSegment by remember(c.target.request) { mutableStateOf<Segment?>(null) }
    val segment = c.offeredSegment?.takeUnless { (c.guided && c.party?.canControl != true) || (!c.guided && c.isClosing(it) && c.next != null && !creditsKept) || it == dismissedSegment }
    // Au bout de la vidéo, la carte revient même si on l'avait fermée pour regarder le générique.
    val nextCard = !c.guided && ((c.nearEnd && !creditsKept) || (c.ended && c.next != null)) && !c.stillWatching
    val autoplay = UiPrefs.autoplayNext(values)
    var countdown by remember { mutableIntStateOf(NEXT_COUNTDOWN_S) }
    LaunchedEffect(episodesOpen) { c.choosingEpisode = episodesOpen }
    // Vidéo finie : les commandes ne se cachent plus seules et masqueraient le compte à rebours.
    LaunchedEffect(c.ended, episodesOpen) { if (c.ended && !episodesOpen && nextCard) controls = false }
    // Film ou dernier épisode au bout : rien à proposer, la vidéo se ferme, sauf dans un salon, qu'on quitterait.
    val finished = c.party == null && c.ended && c.phase == PlayerPhase.PLAYING && EndOfVideo.of(c.next != null, autoplay) == EndOfVideo.FERME
    LaunchedEffect(finished, episodesOpen) { if (finished && !episodesOpen) onExit() }
    LaunchedEffect(nextCard, c.isPlaying, c.ended, autoplay, episodesOpen) {
        if (!nextCard || !autoplay || episodesOpen) { countdown = NEXT_COUNTDOWN_S; return@LaunchedEffect }
        if (!c.isPlaying && !c.ended) return@LaunchedEffect
        while (countdown > 0) { delay(1_000); countdown-- }
        c.autoAdvance()
    }
    val subStyle = remember(values) { UiPrefs.subtitleStyle(values) }

    // Bouton du coin : ce que propose le salon, sinon passer le passage en cours.
    val voting = c.party?.takeIf { it.vote?.voted == false && it.voteLeft > 0 }
    val pausing = c.party?.takeIf { voting == null && it.canCancelPause }
    val away = c.party?.takeIf { voting == null && pausing == null && it.gap != null }
    val holding = c.party?.takeIf { voting == null && pausing == null && away == null && it.skippable.isNotEmpty() }
    val retry = lost?.takeIf { c.party == null && !limited && segment == null && it.second.sameTitle(c.target.request) }?.first
    /** Vote, fin de pause, nouvel essai : jamais sur un OK donné à la vidéo, il faut aller sur le bouton. */
    val chosen = voting != null || pausing != null || retry != null
    val cornerLabel = when {
        voting != null -> stringResource(R.string.party_no)
        pausing != null -> stringResource(R.string.party_cancel_pause)
        retry != null -> stringResource(R.string.party_retry)
        away != null -> stringResource(R.string.party_rejoin)
        holding != null && holding.waitingFor.size > 1 -> stringResource(R.string.party_stop_waiting_for, holding.skippable.first().nickname)
        holding != null -> stringResource(R.string.party_stop_waiting)
        else -> segment?.let { stringResource(skipLabel(it.kind)) }
    }
    fun corner() = voting?.castVote(false) ?: pausing?.cancelPause() ?: retry?.let { lost = null; sit(it, leads = false, stays = true) } ?: away?.rejoin() ?: holding?.run { stopWaiting(skippable.first()) } ?: c.skipSegment(onExit)

    fun back() {
        when {
            c.webSource != null -> c.closeWeb()
            c.stillWatching -> onExit()
            episodesOpen -> episodesOpen = false
            panel != null -> panel = panel?.parent
            partyPage != null -> partyPage = partyPage?.parent
            c.formatIssue != null -> c.dismissFormatIssue()
            nextCard -> if (c.ended) onExit() else creditsKept = true
            controls && c.phase == PlayerPhase.PLAYING -> controls = false
            segment != null -> dismissedSegment = segment
            else -> onExit()
        }
    }
    val seekRule = remember(c) { SeekRule() }
    fun seek(way: Int) {
        c.seekBy(way * seekRule.press(SystemClock.uptimeMillis()))
        seekFlash = System.nanoTime()
    }

    // Retour est aussi traité dans onPreviewKeyEvent : sinon Compose s'en sert
    // d'abord pour faire sortir le focus du groupe courant (un appui perdu par
    // niveau de panneau). Ce gestionnaire ne sert qu'en l'absence de focus.
    BackHandler { back() }

    // Lecteur web (souris virtuelle) : remplace tout l'écran, Retour y revient.
    c.webSource?.let { web ->
        val url = web.embedUrl ?: return@let
        EmbedView(url, container.embedFilter, onClose = c::closeWeb, onNext = c::nextWeb, referer = web.pageReferer)
        return
    }

    // Disparition des contrôles après 5 s sans touche, seulement pendant la lecture.
    LaunchedEffect(controls, lastKey, c.isPlaying, panel, partyPage, episodesOpen, voting != null) {
        if (controls && c.isPlaying && voting == null && panel == null && partyPage == null && !episodesOpen) {
            delay(HIDE_AFTER_MS)
            controls = false
        }
    }
    val overlay = episodesOpen || c.stillWatching
    LaunchedEffect(controls, panel, partyPage, c.phase, c.formatIssue, overlay, nextCard) {
        delay(16)
        // La fenêtre « format non pris en charge », le panneau Épisodes et
        // « Tu regardes toujours ? » gardent le focus.
        if (panel == null && partyPage == null && c.formatIssue == null && !overlay) runCatching {
            when {
                !controls || c.phase != PlayerPhase.PLAYING -> rootRequester.requestFocus()
                // La suite, puis ce que propose le salon, est choisie d'abord ; en pause, OK relance plutôt la vidéo.
                nextCard || holding != null || (away != null && c.isPlaying) -> cornerRequester.requestFocus()
                else -> playRequester.requestFocus()
            }
        }
    }
    // Le bouton du coin disparaît avec le focus, qui retombe sur le fond ou nulle part : il revient sur la lecture.
    LaunchedEffect(focusLost) {
        if (focusLost && controls && c.phase == PlayerPhase.PLAYING && panel == null && partyPage == null && c.formatIssue == null && !overlay) runCatching { playRequester.requestFocus() }
    }
    // Un choix à faire : les boutons se montrent.
    LaunchedEffect(voting != null, retry != null) { if (voting != null || retry != null) controls = true }
    // En pause, les contrôles restent visibles ; à la fin, ils laissent la place à la carte « Épisode suivant ».
    LaunchedEffect(c.isPlaying) { if (!c.isPlaying && c.phase == PlayerPhase.PLAYING && !c.buffering && !(c.ended && nextCard)) controls = true }

    Box(
        Modifier
            .fillMaxSize()
            .background(Color.Black)
            .focusRequester(rootRequester)
            .onFocusChanged { focusLost = it.isFocused || !it.hasFocus }
            .onPreviewKeyEvent { e ->
                if (e.key == Key.Back || e.key == Key.Escape) {
                    if (e.type == KeyEventType.KeyUp) { c.userActivity(); back() }
                    return@onPreviewKeyEvent true
                }
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                lastKey = System.nanoTime()
                // Toute touche remet à zéro le compteur de « Tu regardes toujours ? ».
                c.userActivity()
                when (e.key) {
                    Key.MediaPlayPause -> { c.togglePlay(); return@onPreviewKeyEvent true }
                    Key.MediaPlay -> { c.resume(); return@onPreviewKeyEvent true }
                    Key.MediaPause -> { c.pause(); return@onPreviewKeyEvent true }
                    Key.MediaStop -> { onExit(); return@onPreviewKeyEvent true }
                    Key.MediaFastForward -> { seek(1); return@onPreviewKeyEvent true }
                    Key.MediaRewind -> { seek(-1); return@onPreviewKeyEvent true }
                    Key.MediaNext -> { c.playNext(); return@onPreviewKeyEvent true }
                }
                if (panel != null || partyPage != null || controls || overlay || c.formatIssue != null || c.phase != PlayerPhase.PLAYING) return@onPreviewKeyEvent false
                when (e.key) {
                    Key.DirectionLeft -> { seek(-1); true }
                    Key.DirectionRight -> { seek(1); true }
                    Key.DirectionCenter, Key.Enter, Key.NumPadEnter -> {
                        when {
                            nextCard -> c.playNext()
                            cornerLabel != null && !chosen -> corner()
                            else -> { c.togglePlay(); controls = true }
                        }
                        true
                    }
                    else -> { controls = true; true }
                }
            }
            .focusable(),
    ) {
        VideoSurface(c)

        when (c.phase) {
            PlayerPhase.LOADING -> Waiting(c.target, stringResource(c.loadingText))
            // Rien de lisible nativement mais des lecteurs embed : on propose le lecteur web.
            PlayerPhase.NO_SOURCE -> c.webSources.firstOrNull()?.let { web ->
                Waiting(target, stringResource(R.string.player_web_offer), action = stringResource(R.string.player_web_open), onAction = { c.openWeb(web) })
            } ?: Waiting(c.target, c.reason(LocalContext.current), site = watchPage(site, c.target.request), action = stringResource(R.string.player_back), onAction = onExit)
            PlayerPhase.PLAYING -> Unit
        }

        if (c.phase == PlayerPhase.PLAYING && c.buffering) {
            Spinner(Modifier.align(Alignment.Center))
        }

        // Sous-titres, au style choisi : plus haut quand la barre est affichée,
        // ou toujours avec la position « Plus haut ».
        c.shownSubtitle?.let { text ->
            val raised = subStyle.position == "raised"
            val bottom = when {
                controls -> if (raised) 200.dp else 150.dp
                else -> if (raised) 140.dp else 44.dp
            }
            Box(Modifier.fillMaxWidth().align(Alignment.BottomCenter).padding(bottom = bottom, start = 80.dp, end = 80.dp), contentAlignment = Alignment.Center) {
                SubtitleText(text, subStyle)
            }
        }

        AnimatedVisibility(controls && !overlay && c.phase == PlayerPhase.PLAYING && c.formatIssue == null, enter = fadeIn(tween(160)), exit = fadeOut(tween(200))) {
            Controls(
                c, playRequester, cornerRequester,
                onSettings = { panel = PanelPage.MAIN },
                onSubtitles = { panel = PanelPage.SUBTITLES },
                onAudio = { panel = PanelPage.AUDIO },
                onEpisodes = { episodesOpen = true },
                onParty = { partyPage = PartyPage.MAIN }.takeUnless { limited },
                cornerLabel = cornerLabel,
                onCorner = ::corner,
                nextCard = if (!nextCard) null else { m -> NextEpisodeCard(c, countdown.takeIf { autoplay }, m, onOk = c::playNext) },
                onSeek = ::seek,
                onYes = voting?.let { { it.castVote(true) } },
            )
        }

        // Contrôles cachés : barre seule pendant 1,5 s après un saut.
        if (!controls && c.phase == PlayerPhase.PLAYING) {
            var flash by remember { mutableStateOf(false) }
            LaunchedEffect(seekFlash) { if (seekFlash != 0L) { flash = true; delay(1_500); flash = false } }
            if (flash) {
                Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(120.dp).background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.7f)))))
                Progress(c, Modifier.align(Alignment.BottomCenter).padding(start = 48.dp, end = 48.dp, bottom = 30.dp))
            }
            when {
                overlay -> Unit
                nextCard -> NextEpisodeCard(c, countdown.takeIf { autoplay }, Modifier.align(Alignment.BottomEnd).padding(end = 48.dp, bottom = SKIP_BOTTOM))
                cornerLabel != null && !chosen -> OkHint(cornerLabel, Modifier.align(Alignment.BottomEnd).padding(end = 48.dp, bottom = SKIP_BOTTOM))
            }
        }

        if (episodesOpen && c.phase == PlayerPhase.PLAYING) {
            EpisodesPanel(c, onClose = { episodesOpen = false })
        }

        if (c.stillWatching) {
            StillWatching(c, onContinue = c::continueWatching, onStop = onExit)
        }

        PlayerNotices(c.notice?.let { stringResource(it.res, *it.args) }, party, low = controls && !overlay && c.phase == PlayerPhase.PLAYING, invited, site)

        panel?.let { page ->
            PlayerPanel(c, page, onPage = { panel = it }, onClose = { panel = null })
        }

        partyPage?.takeUnless { limited }?.let { page ->
            PartyPanel(
                party, page, onPage = { partyPage = it }, invited, onInvite = { invited = !invited },
                onCreate = ::openParty, onLeave = { leaveParty(); partyPage = null },
            )
        }

        // Sous le panneau des sources : « Changer de lecteur » l'ouvre par-dessus.
        val issue = c.formatIssue
        if (issue != null && panel == null) {
            FormatDialog(issue, onChange = { panel = PanelPage.SOURCE }, onClose = c::dismissFormatIssue)
        }
    }
}

/** Fenêtre « format non pris en charge » : changer de lecteur, ou fermer et rester. */
@Composable
private fun FormatDialog(issue: FormatIssue, onChange: () -> Unit, onClose: () -> Unit) {
    val requester = remember { FocusRequester() }
    var hasFocus by remember { mutableStateOf(false) }
    val message = when {
        issue.video != null && issue.audio != null -> stringResource(R.string.player_format_both, issue.video, issue.audio)
        issue.video != null -> stringResource(R.string.player_format_video, issue.video)
        else -> stringResource(R.string.player_format_audio, issue.audio ?: "?")
    }
    Box(Modifier.fillMaxSize().background(MovixColors.Ink.copy(alpha = 0.8f)), contentAlignment = Alignment.Center) {
        Column(
            Modifier.width(520.dp).background(MovixColors.Panel, RoundedCornerShape(14.dp)).padding(28.dp),
        ) {
            Text(stringResource(R.string.player_format_title), style = MovixType.Panel.copy(fontSize = 22.sp))
            Spacer(Modifier.height(12.dp))
            Text(message, style = MovixType.Body.copy(fontSize = 15.sp, lineHeight = 22.sp, color = MovixColors.Text))
            Spacer(Modifier.height(6.dp))
            Text(stringResource(R.string.player_format_hint), style = MovixType.Body)
            Spacer(Modifier.height(22.dp))
            Row(
                Modifier.onFocusChanged { hasFocus = it.hasFocus },
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                PillButton(stringResource(R.string.player_format_change), onChange, Modifier.focusRequester(requester))
                PillButton(stringResource(R.string.player_format_close), onClose)
            }
        }
    }
    // La fenêtre arrive pendant que le lecteur change d'état (pause,
    // contrôles) : on redemande le focus tant qu'il n'est pas pris.
    LaunchedEffect(Unit) {
        repeat(20) {
            delay(50)
            if (hasFocus) return@LaunchedEffect
            runCatching { requester.requestFocus() }
        }
    }
}

/** Surface vidéo : `SurfaceView` (jamais `TextureView`, plus lente), cadrée selon le format choisi. */
@Composable
private fun VideoSurface(c: PlayerController) {
    val aspect = c.videoAspect
    val format = c.format
    Layout(
        content = {
            AndroidView(
                factory = { ctx -> SurfaceView(ctx).apply { c.player.setVideoSurfaceView(this) } },
                onRelease = { c.player.clearVideoSurfaceView(it) },
                // Écran gardé allumé pendant la lecture seulement : en pause, la télé peut se mettre en veille.
                update = { it.keepScreenOn = c.isPlaying },
            )
        },
        modifier = Modifier.fillMaxSize().clipToBounds(),
    ) { measurables, constraints ->
        val w0 = constraints.maxWidth
        val h0 = constraints.maxHeight
        val screen = w0.toFloat() / h0
        val (w, h) = when (format) {
            VideoFormat.STRETCH -> w0 to h0
            VideoFormat.FIT -> if (screen > aspect) (h0 * aspect).roundToInt() to h0 else w0 to (w0 / aspect).roundToInt()
            VideoFormat.FILL -> if (screen > aspect) w0 to (w0 / aspect).roundToInt() else (h0 * aspect).roundToInt() to h0
        }
        val p = measurables.first().measure(Constraints.fixed(w, h))
        layout(w0, h0) { p.place((w0 - w) / 2, (h0 - h) / 2) }
    }
}

/** Page de lecture du site, donnée en QR quand rien ne se lance ici. */
private fun watchPage(host: String?, r: PlayRequest): String =
    "https://${host ?: "movix.online"}/watch/" + if (r.isTv) "tv/${r.tmdbId}/s/${r.season ?: 1}/e/${r.episode ?: 1}" else "movie/${r.tmdbId}"

@Composable
private fun Waiting(target: PlayTarget, message: String, action: String? = null, site: String? = null, onAction: () -> Unit = {}) {
    val requester = remember { FocusRequester() }
    Box(Modifier.fillMaxSize()) {
        TmdbImage(TmdbImage.backdrop(target.backdropPath), 960.dp, 540.dp, Modifier.fillMaxSize())
        Box(Modifier.fillMaxSize().background(MovixColors.Ink.copy(alpha = 0.78f)))
        Column(Modifier.padding(start = 140.dp, top = 150.dp).width(520.dp)) {
            Text(target.title, style = MovixType.Title, maxLines = 2)
            Spacer(Modifier.height(14.dp))
            Text(message, style = MovixType.Body)
            if (action != null) {
                Spacer(Modifier.height(18.dp))
                PillButton(action, onAction, Modifier.focusRequester(requester))
                LaunchedEffect(Unit) { delay(32); runCatching { requester.requestFocus() } }
            } else {
                Spacer(Modifier.height(18.dp))
                Spinner()
            }
        }
        if (site != null) Column(Modifier.align(Alignment.TopEnd).padding(end = 80.dp, top = 130.dp).width(200.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(Modifier.size(200.dp).background(MovixColors.Text, RoundedCornerShape(16.dp)).padding(16.dp)) { Qr(site, Modifier.fillMaxSize()) }
            Spacer(Modifier.height(14.dp))
            Text(stringResource(R.string.player_watch_site), style = MovixType.Meta)
        }
    }
}

@Composable
private fun Controls(
    c: PlayerController,
    playRequester: FocusRequester,
    cornerRequester: FocusRequester,
    onSettings: () -> Unit,
    onSubtitles: () -> Unit,
    onAudio: () -> Unit,
    onEpisodes: () -> Unit,
    /** « Regarder ensemble » ; `null` : profil limité, pas de salon. */
    onParty: (() -> Unit)?,
    /** « Rejoindre » le salon, ou « Passer… » le passage en cours. */
    cornerLabel: String?,
    onCorner: () -> Unit,
    /** Carte de l'épisode suivant, à la place du bouton du coin. */
    nextCard: (@Composable (Modifier) -> Unit)?,
    onSeek: (Int) -> Unit,
    /** Vote d'une pause : « Oui », à gauche de « Non ». */
    onYes: (() -> Unit)?,
) {
    val context = LocalContext.current
    var nextFocused by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxWidth().height(120.dp).background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.75f), Color.Transparent))))
        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(190.dp).background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.88f)))))

        Column(Modifier.padding(start = 48.dp, top = 24.dp)) {
            val req = c.target.request
            if (req.isTv) {
                Text(c.target.title, style = MovixType.Kicker)
                Spacer(Modifier.height(4.dp))
                val s = req.season ?: 1
                val e = req.episode ?: 1
                Text(
                    // Mode anime : « Saga 2 Alabasta · Episode 62 », les noms d'anime-sama.
                    if (c.isAnimeMode) listOfNotNull(c.seasonLabels[s], c.episodeTitle).joinToString(" · ").ifEmpty { context.getString(R.string.player_episode_short, s, e) }
                    else c.episodeTitle?.takeUnless { _ -> c.hidesSpoiler(s, e) { it.episodeNames } }?.let { context.getString(R.string.player_episode_title, s, e, it) } ?: context.getString(R.string.player_episode_short, s, e),
                    style = MovixType.Panel.copy(fontSize = 20.sp),
                )
            } else {
                Text(c.target.title, style = MovixType.Panel.copy(fontSize = 20.sp))
            }
        }

        // Bouton « Rejoindre » ou « Passer… » juste au-dessus de la barre, à droite (Haut depuis la barre).
        if (nextCard != null) {
            nextCard(Modifier.align(Alignment.BottomEnd).padding(end = 48.dp, bottom = SKIP_BOTTOM).focusRequester(cornerRequester))
        } else if (cornerLabel != null) {
            Row(Modifier.align(Alignment.BottomEnd).padding(end = 48.dp, bottom = SKIP_BOTTOM), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                val dark = MovixColors.Ink.copy(alpha = 0.85f)
                if (onYes != null) PillButton(stringResource(R.string.party_yes), onYes, idle = dark)
                PillButton(cornerLabel, onCorner, Modifier.focusRequester(cornerRequester), idle = dark)
            }
        }

        // Haut depuis les boutons : la barre prend le focus, Gauche/Droite déplacent la lecture.
        Progress(c, Modifier.align(Alignment.BottomCenter).padding(start = 48.dp, end = 48.dp, bottom = 66.dp), onSeek = onSeek)

        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(start = 48.dp, end = 48.dp, bottom = 16.dp).height(48.dp)) {
            Row(Modifier.align(Alignment.CenterStart), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                c.current?.langLabel?.let { Chip(it) }
                c.qualityText?.let { Chip(it) }
            }
            Row(Modifier.align(Alignment.Center), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                CircleButton(MovixIcons.Back, { c.seekBy(-SEEK_STEP_MS) }, badge = "10")
                CircleButton(if (c.isPlaying || c.party?.awaiting == true) MovixIcons.Pause else MovixIcons.Play, c::togglePlay, Modifier.focusRequester(playRequester), size = 48)
                CircleButton(MovixIcons.Forward, { c.seekBy(SEEK_STEP_MS) }, badge = "10")
            }
            Row(Modifier.align(Alignment.CenterEnd), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (c.next != null && !c.guided) {
                    PillButton(
                        stringResource(R.string.party_next), c::playNext,
                        Modifier.onFocusChanged { nextFocused = it.hasFocus }, icon = MovixIcons.Next,
                    )
                }
                if (c.target.request.isTv && !c.guided) CircleButton(PlayerIcons.Episodes, onEpisodes)
                CircleButton(MovixIcons.Subtitles, onSubtitles)
                CircleButton(MovixIcons.Audio, onAudio)
                CircleButton(MovixIcons.Gear, onSettings)
                if (onParty != null) CircleButton(if (c.party != null) MovixIcons.PeopleFull else MovixIcons.People, onParty)
            }
        }

        // Bouton « Épisode suivant » sélectionné : aperçu de l'épisode au-dessus, comme Netflix.
        if (nextCard == null && nextFocused && c.next != null && !c.guided) {
            NextEpisodeInfo(
                c,
                Modifier.align(Alignment.BottomEnd)
                    .padding(end = 48.dp, bottom = SKIP_BOTTOM + if (cornerLabel != null) 48.dp else 0.dp)
                    .width(NEXT_CARD_WIDTH)
                    .background(MovixColors.Ink.copy(alpha = 0.88f), RoundedCornerShape(12.dp))
                    .padding(10.dp),
            )
        }
    }
}

/** Hauteur du bouton « Passer… » et de la carte « Épisode suivant » : juste au-dessus de la barre. */
private val SKIP_BOTTOM = 124.dp

/**
 * Barre de progression. [onSeek] donné : elle prend le focus (Haut depuis
 * les boutons) et Gauche/Droite déplacent la lecture ([onSeek], voir [SeekRule]). Les passages connus (intro, récap,
 * générique…) y sont tracés aux couleurs du site.
 */
@Composable
private fun Progress(c: PlayerController, modifier: Modifier = Modifier, onSeek: ((Int) -> Unit)? = null) {
    val dur = c.durationMs
    val played = if (dur > 0) (c.positionMs.toFloat() / dur).coerceIn(0f, 1f) else 0f
    val buffered = if (dur > 0) (c.bufferedMs.toFloat() / dur).coerceIn(0f, 1f) else 0f
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val keys = if (onSeek == null) Modifier else Modifier
        .onKeyEvent { e ->
            if (e.type != KeyEventType.KeyDown) return@onKeyEvent false
            when (e.key) {
                Key.DirectionLeft -> { onSeek(-1); true }
                Key.DirectionRight -> { onSeek(1); true }
                Key.DirectionCenter, Key.Enter, Key.NumPadEnter -> { c.togglePlay(); true }
                else -> false
            }
        }
        .focusable(interactionSource = source)
    Column(modifier.fillMaxWidth().then(keys)) {
        Canvas(Modifier.fillMaxWidth().height(17.dp)) {
            val y = size.height / 2
            val th = (if (focused) 7 else 4).dp.toPx()
            val r = CornerRadius(th / 2)
            drawRoundRect(MovixColors.Track, Offset(0f, y - th / 2), Size(size.width, th), r)
            drawRoundRect(Color.White.copy(alpha = 0.35f), Offset(0f, y - th / 2), Size(size.width * buffered, th), r)
            drawRoundRect(MovixColors.Red, Offset(0f, y - th / 2), Size(size.width * played, th), r)
            // Passages par-dessus : leurs teintes restent lisibles sur le rouge comme sur le gris.
            if (dur > 0 && c.skipSettings.showMarkers) for (s in c.segments) {
                val x0 = size.width * (s.range.first.toFloat() / dur).coerceIn(0f, 1f)
                val x1 = size.width * ((s.range.last + 1).toFloat() / dur).coerceIn(0f, 1f)
                if (x1 > x0) drawRoundRect(Color(c.skipSettings.color(s.kind)), Offset(x0, y - th / 2), Size(x1 - x0, th), r)
            }
            val thumb = Offset(size.width * played, y)
            if (focused) drawCircle(MovixColors.Text.copy(alpha = 0.3f), 13.dp.toPx(), thumb)
            drawCircle(MovixColors.Text, (if (focused) 8.5 else 6.5).dp.toPx(), thumb)
        }
        Spacer(Modifier.height(4.dp))
        Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            val timeStyle = MovixType.Meta.copy(fontSize = 12.sp, fontFeatureSettings = "tnum")
            Text(formatTime(c.positionMs), style = timeStyle)
            Text(if (dur > 0) "−" + formatTime(dur - c.positionMs) else "", style = timeStyle)
        }
    }
}

@Composable
internal fun Chip(text: String, color: Color = Color.White.copy(alpha = 0.14f)) {
    Text(
        text, style = MovixType.Badge,
        modifier = Modifier.background(color, RoundedCornerShape(5.dp)).padding(horizontal = 7.dp, vertical = 3.dp),
    )
}

@Composable
internal fun CircleButton(icon: ImageVector, onClick: () -> Unit, modifier: Modifier = Modifier, size: Int = 40, badge: String? = null, description: String? = null, tint: Color? = null) {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val fg = if (focused) MovixColors.Ink else MovixColors.Text
    Box(
        modifier
            .size(size.dp)
            .clip(CircleShape)
            .background(if (focused) MovixColors.Text else Color.Transparent)
            .clickable(interactionSource = source, indication = null, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Image(rememberVectorPainter(icon), description, Modifier.size(20.dp), colorFilter = ColorFilter.tint(tint ?: fg))
        if (badge != null) {
            Text(badge, style = MovixType.Badge.copy(fontSize = 7.sp, fontWeight = FontWeight.Bold, color = fg), modifier = Modifier.padding(top = 1.dp))
        }
    }
}

@Composable
private fun OkHint(text: String, modifier: Modifier) {
    Row(
        modifier.background(MovixColors.Ink.copy(alpha = 0.85f), RoundedCornerShape(999.dp)).padding(start = 6.dp, end = 14.dp, top = 6.dp, bottom = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text("OK", style = MovixType.Badge.copy(color = MovixColors.Ink), modifier = Modifier.background(MovixColors.Text, RoundedCornerShape(999.dp)).padding(horizontal = 7.dp, vertical = 2.dp))
        Text(text, style = MovixType.Button)
    }
}

private fun skipLabel(kind: SegmentKind): Int = when (kind) {
    SegmentKind.INTRO -> R.string.player_skip_intro
    SegmentKind.RECAP -> R.string.player_skip_recap
    SegmentKind.OUTRO, SegmentKind.CREDITS -> R.string.player_skip_credits
    SegmentKind.PREVIEW -> R.string.player_skip_preview
}

/** Seconde avant de lancer l'épisode suivant depuis le générique. */
private const val NEXT_COUNTDOWN_S = 10

/** Largeur de la carte « Épisode suivant » et de l'aperçu du bouton. */
private val NEXT_CARD_WIDTH = 360.dp

/** Anti-spoil d'un épisode pas encore vu ; jamais en mode anime, où le nom est déjà un numéro. */
@Composable
private fun PlayerController.hidesSpoiler(season: Int, episode: Int, what: (AntiSpoiler) -> Boolean): Boolean {
    val values by LocalContext.current.container.store.values.collectAsState()
    val spoiler = AntiSpoiler.read(values)
    return !isAnimeMode && spoiler.hides(what(spoiler), Library.watchedEpisodes(values, target.request.tmdbId), season, episode)
}

/** Image, « Épisode suivant · S1 É2 » et titre de l'épisode suivant. */
@Composable
private fun NextEpisodeInfo(c: PlayerController, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val (s, e) = c.next ?: return
    val ep = c.nextEpisode
    val nameHidden = c.hidesSpoiler(s, e) { it.nextEpisodeInfo || it.episodeNames }
    val imageHidden = c.hidesSpoiler(s, e) { it.nextEpisodeInfo || it.episodeImages }
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        Box(Modifier.size(128.dp, 72.dp).clip(RoundedCornerShape(7.dp))) {
            if (imageHidden) MaskedImage(small = true)
            else TmdbImage(TmdbImage.still(ep?.stillPath) ?: TmdbImage.landscape(c.target.backdropPath), 128.dp, 72.dp, Modifier.fillMaxSize())
        }
        Column(Modifier.weight(1f)) {
            Text(
                if (c.isAnimeMode) listOfNotNull(context.getString(R.string.player_next_episode), c.seasonLabels[s]).joinToString(" · ")
                else context.getString(R.string.player_next_kicker, s, e),
                style = MovixType.Kicker, maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(3.dp))
            Text(
                if (nameHidden) context.getString(R.string.episode_n, e) else ep?.title?.takeIf { it.isNotBlank() } ?: context.getString(R.string.player_episode_short, s, e),
                style = MovixType.Panel.copy(fontSize = 15.sp, lineHeight = 19.sp),
                maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/**
 * Carte de fin d'épisode : l'épisode suivant (image, S/É, titre), compte à
 * rebours qui se remplit ([seconds], `null` quand l'enchaînement est coupé :
 * bouton plein, OK lance), et rappel des touches. [onOk] : commandes ouvertes,
 * la carte se choisit comme un bouton.
 */
@Composable
private fun NextEpisodeCard(c: PlayerController, seconds: Int?, modifier: Modifier, onOk: (() -> Unit)? = null) {
    val context = LocalContext.current
    if (c.next == null) return
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val fill by androidx.compose.animation.core.animateFloatAsState(
        targetValue = if (seconds == null) 1f else 1f - seconds / NEXT_COUNTDOWN_S.toFloat(),
        animationSpec = tween(1_000, easing = androidx.compose.animation.core.LinearEasing),
        label = "countdown",
    )
    Column(
        modifier.width(NEXT_CARD_WIDTH).background(MovixColors.Ink.copy(alpha = 0.88f), RoundedCornerShape(12.dp))
            .then(if (onOk == null) Modifier else Modifier.border(2.dp, if (focused) MovixColors.Text else Color.Transparent, RoundedCornerShape(12.dp)).clickable(source, indication = null, onClick = onOk))
            .padding(10.dp),
    ) {
        NextEpisodeInfo(c)
        Spacer(Modifier.height(10.dp))
        Box(
            Modifier.fillMaxWidth().height(40.dp).clip(RoundedCornerShape(8.dp)).background(Color.White.copy(alpha = 0.25f)),
        ) {
            Box(Modifier.fillMaxHeight().fillMaxWidth(fill).background(MovixColors.Text))
            Row(Modifier.align(Alignment.Center), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Image(rememberVectorPainter(MovixIcons.Next), null, Modifier.size(18.dp), colorFilter = ColorFilter.tint(MovixColors.Ink))
                Text(
                    if (seconds != null) context.getString(R.string.player_next_in, seconds) else context.getString(R.string.player_next_episode),
                    style = MovixType.Button.copy(color = MovixColors.Ink),
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        // Les touches annoncées ne valent que si la carte est la seule à répondre.
        if (onOk == null || focused) Text(context.getString(if (c.ended) R.string.player_next_keys_end else R.string.player_next_keys), style = MovixType.Meta.copy(fontSize = 12.sp), modifier = Modifier.align(Alignment.End))
    }
}

/**
 * « Tu regardes toujours ? » après plusieurs épisodes enchaînés sans
 * touche : la lecture est en pause ; Continuer lance l'épisode suivant,
 * Arrêter ou Retour quitte le lecteur.
 */
@Composable
private fun StillWatching(c: PlayerController, onContinue: () -> Unit, onStop: () -> Unit) {
    val requester = remember { FocusRequester() }
    var hasFocus by remember { mutableStateOf(false) }
    Box(Modifier.fillMaxSize().background(MovixColors.Ink.copy(alpha = 0.8f))) {
        Column(Modifier.padding(start = 140.dp, top = 150.dp).width(520.dp)) {
            Text(stringResource(R.string.player_still_title), style = MovixType.Title)
            Spacer(Modifier.height(12.dp))
            Text(stringResource(R.string.player_still_body), style = MovixType.Body)
            if (c.next != null) {
                Spacer(Modifier.height(20.dp))
                NextEpisodeInfo(c, Modifier.width(NEXT_CARD_WIDTH))
            }
            Spacer(Modifier.height(24.dp))
            Row(Modifier.onFocusChanged { hasFocus = it.hasFocus }, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(stringResource(R.string.player_still_continue), onContinue, Modifier.focusRequester(requester), icon = MovixIcons.Play)
                PillButton(stringResource(R.string.player_still_stop), onStop)
            }
        }
    }
    // Arrive pendant que le lecteur change d'état : focus redemandé tant qu'il n'est pas pris.
    LaunchedEffect(Unit) {
        repeat(20) {
            delay(50)
            if (hasFocus) return@LaunchedEffect
            runCatching { requester.requestFocus() }
        }
    }
}

/**
 * Réplique au style choisi (Réglages ou panneau du lecteur) : taille,
 * couleur, fond plus ou moins opaque (0 = sans fond), contour noir épais
 * dessiné sous le texte, sinon une ombre portée.
 */
@Composable
private fun SubtitleText(text: String, style: SubtitleStyle) {
    val scale = style.size.coerceIn(50, 300) / 100f
    val color = Color(SubtitleStyle.argb(style.color))
    val base = MovixType.Button.copy(fontFamily = subtitleFontFamily(style.font), fontSize = 21.sp * scale, lineHeight = 28.sp * scale)
    val bgAlpha = style.background.coerceIn(0, 100) / 100f
    val outlinePx = with(LocalDensity.current) { (3.5f * scale).dp.toPx() }
    Box(
        (if (bgAlpha > 0f) Modifier.background(Color.Black.copy(alpha = bgAlpha), RoundedCornerShape(4.dp)) else Modifier)
            .padding(horizontal = 10.dp, vertical = 2.dp),
        contentAlignment = Alignment.Center,
    ) {
        if (style.outline) {
            Text(text, textAlign = TextAlign.Center, style = base.copy(color = Color.Black, drawStyle = Stroke(width = outlinePx, join = StrokeJoin.Round)))
        }
        Text(
            text, textAlign = TextAlign.Center,
            style = base.copy(color = color, shadow = if (style.outline || bgAlpha > 0f) null else Shadow(Color.Black, Offset(0f, 2f), 6f)),
        )
    }
}

/** 83 000 → « 1:23 » ; 3 723 000 → « 1:02:03 ». */
internal fun formatTime(ms: Long): String {
    val total = (ms.coerceAtLeast(0) / 1000).toInt()
    val h = total / 3600
    val m = total % 3600 / 60
    val s = total % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}
