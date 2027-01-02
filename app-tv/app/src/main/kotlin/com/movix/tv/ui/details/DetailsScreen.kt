package com.movix.tv.ui.details

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.offset
import com.movix.tv.data.explore.Vote
import com.movix.tv.data.explore.Votes
import com.movix.tv.ui.components.WholeBringIntoViewSpec
import com.movix.tv.ui.explore.BANNER_MS
import com.movix.tv.ui.explore.Banner
import com.movix.tv.ui.explore.asMember
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.withContext
import androidx.compose.ui.zIndex
import com.movix.tv.ui.components.failureText
import com.movix.tv.data.local.TitleHistory
import com.movix.tv.data.account.SessionRevokedException
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.foundation.Image
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import com.movix.tv.ui.components.focusBrackets
import com.movix.tv.ui.components.focusProgress
import com.movix.tv.ui.components.focusScale
import com.movix.tv.ui.components.showStatus
import com.movix.tv.ui.components.episodesText
import com.movix.tv.ui.components.stars
import com.movix.tv.ui.components.IconPill
import com.movix.tv.ui.components.HoldMenu
import com.movix.tv.ui.components.HoldAction
import com.movix.tv.data.setMarked
import com.movix.tv.data.setEpisodes
import com.movix.tv.data.settleSeries
import com.movix.tv.data.local.AntiSpoiler
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.sp
import com.movix.tv.data.age.AgeRules
import com.movix.tv.data.tmdb.CastMember
import com.movix.tv.data.tmdb.VideoClip
import com.movix.tv.data.youtube.YouTubeClient
import com.movix.tv.ui.components.LocalTitleMenu
import com.movix.tv.ui.components.PosterCard
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.anime.AnimeMode
import com.movix.tv.data.anime.AnimeWork
import com.movix.tv.data.explore.Explore
import com.movix.tv.data.explore.MovieRelease
import com.movix.tv.data.explore.ReleaseAlerts
import com.movix.tv.data.local.Library
import com.movix.tv.ui.components.rememberAgeLimit
import com.movix.tv.ui.explore.SagaRow
import com.movix.tv.ui.explore.outOn
import java.time.Instant
import java.time.LocalDate
import com.movix.tv.data.local.Shelf
import com.movix.tv.data.local.Shelves
import com.movix.tv.data.local.WatchMarks
import com.movix.tv.data.local.toShelfEntry
import com.movix.tv.data.movix.PlayRequest
import com.movix.tv.data.tmdb.Details
import com.movix.tv.data.tmdb.Episode
import com.movix.tv.data.tmdb.EpisodeDates
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.Badge
import com.movix.tv.ui.components.HeaderBringIntoViewSpec
import com.movix.tv.ui.components.LandscapeCard
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.library.ListPicker
import com.movix.tv.ui.components.PivotBringIntoViewSpec
import com.movix.tv.ui.components.TabPill
import com.movix.tv.ui.components.TmdbImage
import com.movix.tv.ui.components.genresText
import com.movix.tv.ui.components.lengthText
import com.movix.tv.ui.components.pressProgress
import com.movix.tv.ui.components.pressScale
import com.movix.tv.ui.home.Message
import com.movix.tv.ui.home.genreNames
import com.movix.tv.ui.person.requestFocusSoon
import com.movix.tv.ui.player.PlayTarget
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

private val Start = 84.dp

/** Marge au-dessus de la fiche. */
private val Top = 52.dp

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun DetailsScreen(
    type: MediaType,
    id: Int,
    preview: MediaItem?,
    onPlay: (PlayTarget) -> Unit,
    modifier: Modifier = Modifier,
    /** Titre similaire choisi en bas de la fiche. */
    onOpen: (MediaItem) -> Unit = {},
    /** Acteur choisi dans la distribution : ouvre sa filmographie. */
    onPerson: (CastMember) -> Unit = {},
    /** « Voir la saga ». */
    onSaga: (Int) -> Unit = {},
    /** Bouton « CinéGraph », avec le titre de la fiche. */
    onCineGraph: (String) -> Unit = {},
) {
    val context = LocalContext.current
    val container = context.container
    var reload by remember { mutableStateOf(0) }
    val details by produceState<Result<Details>?>(null, type, id, reload) {
        value = runCatching { container.catalog.details(type, id) }
    }
    // Pendant le chargement : titre, image et résumé déjà connus, sans écran noir.
    // Un seul appel à DetailsContent : la fiche complète remplace l'aperçu sans
    // recréer l'écran ni perdre le focus.
    val loaded = details?.getOrNull()
    val shown = loaded ?: preview?.let { Details(it, emptyList(), null, emptyList(), null, null, null) }
    Box(modifier.background(MovixColors.Ink)) {
        if (details?.isFailure == true) {
            Message(
                stringResource(R.string.error_title),
                failureText(context),
                stringResource(R.string.action_retry),
            ) { reload++ }
        } else if (shown != null) {
            DetailsContent(shown, onPlay, onOpen, onPerson, onSaga, onCineGraph)
        }
    }
}

@OptIn(ExperimentalComposeUiApi::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun DetailsContent(d: Details, onPlay: (PlayTarget) -> Unit, onOpen: (MediaItem) -> Unit, onPerson: (CastMember) -> Unit, onSaga: (Int) -> Unit, onCineGraph: (String) -> Unit) {
    val context = LocalContext.current
    // Bande-annonce ou bonus lu par-dessus la fiche, dans l'appli.
    var video by remember { mutableStateOf<VideoClip?>(null) }
    val container = context.container
    val scope = rememberCoroutineScope()
    val values by container.store.values.collectAsStateWithLifecycle()
    val item = d.item
    val seen = Library.isWatched(values, item.type, item.id)
    // Marque d'avant ses épisodes, ou épisode sorti depuis.
    LaunchedEffect(item.id) { if (seen && item.type == MediaType.TV) container.settleSeries(item) }
    val spoiler = remember(values[AntiSpoiler.KEY]) { AntiSpoiler.read(values) }
    // Épisode dont le menu est ouvert.
    var held by remember { mutableStateOf<Episode?>(null) }
    // Ce que le compte sait du titre, lecteurs web du site compris ; sans réponse, la télé seule.
    val account by container.accounts.state.collectAsStateWithLifecycle()
    val profileId = account?.profileId
    val known by produceState<TitleHistory?>(null, item.key, profileId) {
        value = null
        val who = container.accounts.current
        if (who != null) value = try {
            container.history.title(who.token, who.profileId, item.type, item.id, container.tmdb.language())
        } catch (e: SessionRevokedException) {
            container.accounts.logout(remote = false)
            null
        } catch (e: java.io.IOException) {
            null
        }
    }
    val history = known.takeIf { item.type == MediaType.TV }
    // `null` : nombres pas reçus, les pouces restent seuls.
    var votes by remember(item.key, profileId) { mutableStateOf<Votes?>(null) }
    var voting by remember(item.key, profileId) { mutableStateOf(false) }
    var notice by remember { mutableStateOf<Int?>(null) }
    LaunchedEffect(item.key, profileId) {
        val found = runCatching { container.members.votes(item.type, item.id, container.accounts.current) }.getOrNull()
        if (!voting && votes == null) votes = found
    }
    LaunchedEffect(notice) { if (notice != null) { delay(BANNER_MS); notice = null } }
    fun vote(vote: Vote) {
        val who = container.accounts.current ?: run { notice = R.string.vote_account; return }
        if (voting) return
        voting = true
        notice = null
        val before = votes
        // Mené au bout même si la fiche se ferme.
        scope.launch {
            withContext(NonCancellable) {
                try {
                    // Renvoyer le vote déjà compté le retirerait : il faut d'abord le connaître.
                    val next = (before ?: container.members.votes(item.type, item.id, who)).tap(vote)
                    votes = next
                    votes = container.asMember { container.members.vote(who, item.type, item.id, next.mine) }
                } catch (e: Exception) {
                    votes = before
                    notice = R.string.vote_failed
                } finally {
                    voting = false
                }
            }
        }
    }
    val movix = votes?.rating
    val entry = item.toShelfEntry()
    val inList = Shelves.has(values, Shelf.WATCHLIST, entry)
    val liked = Shelves.has(values, Shelf.FAVORITES, entry)
    val inCustomList = remember(values[Shelves.LISTS], entry) { Shelves.lists(values[Shelves.LISTS]).any { entry in it } }
    var pickingList by remember { mutableStateOf(false) }
    val listable = WatchMarks.canWatchlist(values, entry, known)
    val awaited = remember(d.releases) { if (d.releases.isEmpty()) emptyList() else ReleaseAlerts.awaited(d.releases, Explore.day(Instant.now())) }
    val filmAlert = item.type == MediaType.MOVIE && ReleaseAlerts.has(values[ReleaseAlerts.MOVIES], item.id)
    val showAlert = item.type == MediaType.TV && ReleaseAlerts.hasShow(values[ReleaseAlerts.SHOWS], item.id)
    // Alerte en cours de réglage : la sortie d'un film (`null` s'il faut la choisir), puis le délai.
    var asking by remember { mutableStateOf(false) }
    var release by remember { mutableStateOf<MovieRelease?>(null) }
    fun toggle(shelf: Shelf) {
        scope.launch { container.store.update(shelf.key(entry.type)!!) { Shelves.toggle(it, entry) } }
    }
    // Mode anime, comme le site : une série d'animation qu'anime-sama connaît
    // montre ses saisons et ses épisodes à la place de ceux de TMDB.
    val animeAllowed = item.type == MediaType.TV && d.animation && AnimeMode.allowed(item.id)
    // `null` tant que l'œuvre est demandée ; succès vide si anime-sama ne l'a pas.
    val animeLoad by produceState<Result<AnimeWork?>?>(null, item.id, animeAllowed) {
        value = if (animeAllowed) Result.success(runCatching { container.animeWorks.series(item.id) }.getOrNull()) else null
    }
    val animeWork = animeLoad?.getOrNull()
    // Choix fait avec le bouton « Mode anime » ; `null` : celui du site par défaut.
    var animeChoice by rememberSaveable(item.id) { mutableStateOf<Boolean?>(null) }
    // La reprise d'un épisode qu'anime-sama n'a pas ouvre les saisons de TMDB : sinon elle se perdrait.
    val animeDefault = remember(animeWork) {
        val at = Library.resumeEpisode(values, item.id)
        animeWork != null && AnimeMode.onByDefault(item.id) && (at == null || AnimeMode.resume(animeWork, at.first, at.second) != null)
    }
    val animeMode = animeWork != null && (animeChoice ?: animeDefault)
    // Œuvre encore demandée : ni saisons TMDB ni saisons anime, pour ne pas les voir basculer.
    val animePending = animeAllowed && animeLoad == null
    val seasonNumbers = when {
        animePending -> emptyList()
        animeMode -> animeWork.seasons.indices.map { it + 1 }
        else -> d.seasonNumbers
    }
    val resume = when {
        item.type != MediaType.TV -> null
        animeMode -> Library.resumeEpisode(values, item.id, server = history)?.let { (s, e) -> AnimeMode.resume(animeWork, s, e) }
        else -> Library.resumeEpisode(values, item.id, d.episodeCounts, d.lastAired, history)
    }
    // L'aperçu (carte de l'accueil) n'a pas de saisons : la saison et les
    // épisodes se recalculent quand la fiche complète arrive, sinon la liste
    // restait vide.
    val hasSeasons = seasonNumbers.isNotEmpty()
    var season by rememberSaveable(item.id, hasSeasons, animeMode) { mutableStateOf(resume?.first ?: seasonNumbers.firstOrNull() ?: 1) }
    // Réponse du compte arrivée après la fiche : sa saison s'ouvre, si personne n'a encore choisi.
    var inSeasons by remember { mutableStateOf(false) }
    LaunchedEffect(history) { if (history != null && !inSeasons) resume?.first?.takeIf { it in seasonNumbers }?.let { season = it } }
    val episodes by produceState<List<Episode>>(emptyList(), item.id, season, hasSeasons, animeMode, animeWork) {
        value = when {
            item.type != MediaType.TV || !hasSeasons -> emptyList()
            animeMode -> animeWork.let { w -> AnimeMode.season(w, season)?.let(AnimeMode::episodes) }.orEmpty()
            else -> runCatching { container.catalog.episodes(item.id, season) }
                .onFailure { android.util.Log.w("MovixDetails", "épisodes S$season de ${item.id} illisibles", it) }
                .getOrDefault(emptyList())
        }
    }
    fun seasonLabel(n: Int): String =
        animeWork?.takeIf { animeMode }?.let { AnimeMode.season(it, n)?.name?.takeIf(String::isNotBlank) }
            ?: context.getString(R.string.season_n, n).let { if (!animeMode && n in d.upcomingSeasons) context.getString(R.string.season_upcoming, it) else it }
    val playRequester = remember { FocusRequester() }
    val cast = d.cast
    val currentCast by rememberUpdatedState(cast)
    val castState = rememberLazyListState()
    val castRequester = remember { FocusRequester() }
    var castFocused by remember { mutableStateOf(false) }
    // Acteur ouvert depuis la distribution : sauvegardé avec la fiche, il dit au
    // retour que le focus doit revenir sur sa carte plutôt que sur « Lecture ».
    var openedCast by rememberSaveable(item.id) { mutableStateOf<String?>(null) }
    val restoreCast = remember(item.id) { openedCast }
    val shownSeason = season
    fun play(season: Int?, episode: Int?) {
        // Lecture lancée : au retour du lecteur, le focus revient sur « Lecture ».
        openedCast = null
        val anime = if (item.type == MediaType.TV) animeMode else null
        val day = if (item.type == MediaType.MOVIE) item.date else episodes.takeIf { season == shownSeason }?.firstOrNull { it.number == episode }?.airDate
        onPlay(PlayTarget(PlayRequest(item.type, item.id, season, episode, d.imdbId, anime = anime), item.title, item.backdropPath, day))
    }
    val playMain = {
        when {
            item.type != MediaType.TV -> play(null, null)
            resume != null -> play(resume.first, resume.second)
            animeMode -> play(1, AnimeMode.season(animeWork, 1)?.episodes?.firstOrNull()?.index ?: 1)
            else -> play(d.seasonNumbers.firstOrNull() ?: 1, 1)
        }
    }

    val scroll = rememberScrollState()
    val pageDensity = LocalDensity.current
    var headerHeight by remember { mutableIntStateOf(0) }
    var sagaRow by remember { mutableStateOf(IntRange.EMPTY) }
    val defaultSpec = LocalBringIntoViewSpec.current
    val pageSpec = remember(defaultSpec, scroll, pageDensity) {
        val top = with(pageDensity) { Top.roundToPx() }
        HeaderBringIntoViewSpec(
            rows = defaultSpec,
            scroll = { Snapshot.withoutReadObservation { scroll.value } },
            headerBottom = { Snapshot.withoutReadObservation { top + headerHeight } },
            block = { Snapshot.withoutReadObservation { sagaRow } },
            blockTop = with(pageDensity) { 108.dp.toPx() },
        )
    }

    if (pickingList) ListPicker(entry, onClose = { pickingList = false })
    Box(Modifier.fillMaxSize()) {
        notice?.let { Banner(stringResource(it), Modifier.align(Alignment.TopCenter).zIndex(1f)) }
        // L'image monte avec la page : fixe, elle restait derrière les rangées du bas.
        Box(Modifier.align(Alignment.TopEnd).width(640.dp).height(400.dp).graphicsLayer { translationY = -scroll.value.toFloat() }) {
            TmdbImage(TmdbImage.backdrop(item.backdropPath), 640.dp, 400.dp, Modifier.fillMaxSize())
            Box(
                Modifier.fillMaxSize().background(
                    Brush.horizontalGradient(0f to MovixColors.Ink, 0.35f to MovixColors.Ink.copy(alpha = 0.6f), 0.7f to MovixColors.Ink.copy(alpha = 0f)),
                ),
            )
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.5f to MovixColors.Ink.copy(alpha = 0f), 0.98f to MovixColors.Ink)))
        }

        // La fiche défile : les rangées du bas (vidéos, similaires, distribution) dépassent l'écran.
        CompositionLocalProvider(LocalBringIntoViewSpec provides pageSpec) {
        Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(top = Top, bottom = 48.dp)) {
        // Les rangées horizontales gardent leur propre réglage.
        CompositionLocalProvider(LocalBringIntoViewSpec provides defaultSpec) {
        Column(Modifier.onSizeChanged { headerHeight = it.height }.padding(start = Start).width(460.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Badge(stringResource(if (item.type == MediaType.TV) R.string.badge_tv else R.string.badge_movie))
                d.studio?.let { Text(it, style = MovixType.Kicker) }
            }
            Spacer(Modifier.height(12.dp))
            Text(item.title, style = MovixType.Title, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Spacer(Modifier.height(12.dp))
            // Mêmes infos et même ordre que la fiche du site ; plus large que le résumé, comme sur LG.
            Row(Modifier.wrapContentWidth(Alignment.Start, unbounded = true).widthIn(max = 560.dp), horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                val line = Modifier.alignByBaseline()
                if (seen) Row(line, horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
                    Image(rememberVectorPainter(MovixIcons.Check), null, Modifier.size(11.dp), colorFilter = ColorFilter.tint(MovixColors.Text))
                    Text(stringResource(R.string.watched), style = MovixType.MetaStrong)
                }
                item.year?.let { Text(it, style = MovixType.Meta, modifier = line) }
                d.certification?.let {
                    // « U » ou « TP » ne parlent à personne : on écrit « Tous publics ».
                    val label = when {
                        AgeRules.certificationAge(it) == 0 -> stringResource(R.string.rating_all_ages)
                        it.all(Char::isDigit) -> "$it+"
                        else -> it
                    }
                    Text(label, style = MovixType.Meta, maxLines = 1, modifier = line)
                }
                item.rating?.let { Text(stars(context, it), style = MovixType.MetaStrong, modifier = line) }
                movix?.let { Text("${stars(context, it)} Movix", style = MovixType.MetaStrong, maxLines = 1, modifier = line) }
                val counted = if (animeMode) seasonNumbers.size else (seasonNumbers - d.upcomingSeasons).size
                lengthText(context, item.type, counted, d.runtime)?.let { Text(it, style = MovixType.Meta, modifier = line) }
                val aired = if (animeMode) animeWork.seasons.sumOf { it.episodes.size } else d.airedEpisodes
                episodesText(context, aired)?.let { Text(it, style = MovixType.Meta, modifier = line) }
                if (d.genres.isNotEmpty()) Text(genresText(item.type, genreNames(d.genres)), style = MovixType.Meta, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = line.weight(1f, fill = false))
                if (item.type == MediaType.MOVIE && d.makers.isNotEmpty()) Text(d.makers.take(2).joinToString(", "), style = MovixType.Meta, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = line)
                if (item.type == MediaType.MOVIE) EpisodeDates.unreleased(context, item.date)?.let { Text(it, style = MovixType.Meta, maxLines = 1, modifier = line) }
                d.status?.let { Text(showStatus(context, it), style = MovixType.Meta, maxLines = 1, modifier = line) }
            }
            if (item.overview.isNotBlank()) {
                Spacer(Modifier.height(10.dp))
                // Comme le site : le résumé d'une série peut raconter ce qui n'est pas encore vu.
                val secret = item.type == MediaType.TV && spoiler.enabled && spoiler.episodeOverviews
                Text(if (secret) stringResource(R.string.spoiler_overview) else item.overview, style = MovixType.Body, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.height(16.dp))
            // Plus large que le texte : toute la largeur de l'écran, et la rangée glisse si elle dépasse.
            val buttons = with(LocalDensity.current) { remember(this) { WholeBringIntoViewSpec(Start.toPx(), 48.dp.toPx()) } }
            CompositionLocalProvider(LocalBringIntoViewSpec provides buttons) {
            Row(
                Modifier.wrapContentWidth(Alignment.Start, unbounded = true).offset(x = -Start).width(960.dp).horizontalScroll(rememberScrollState()).padding(start = Start, end = 48.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                val playLabel = when {
                    resume != null -> stringResource(R.string.resume_episode, resume.first, resume.second)
                    item.type == MediaType.MOVIE && Library.progress(values, Library.movieProgressKey(item.id))?.let { !Library.isFinished(it) } == true -> stringResource(R.string.action_resume)
                    else -> stringResource(R.string.action_play)
                }
                PillButton(playLabel, playMain, Modifier.focusRequester(playRequester), icon = MovixIcons.Play)
                d.trailerKey?.let { key ->
                    PillButton(stringResource(R.string.action_trailer), onClick = {
                        video = d.videos.firstOrNull { it.key == key } ?: VideoClip(key, item.title, "Trailer")
                    }, icon = MovixIcons.Film)
                }
                PillButton(
                    stringResource(if (inList) R.string.action_watchlist_remove else R.string.action_watchlist_add),
                    onClick = { toggle(Shelf.WATCHLIST) },
                    icon = if (inList) MovixIcons.Check else MovixIcons.Plus,
                    enabled = listable,
                )
                if (filmAlert || awaited.isNotEmpty()) PillButton(
                    stringResource(if (filmAlert) R.string.alert_active else R.string.alert_add),
                    onClick = {
                        if (filmAlert) container.appScope.launch { container.store.update(ReleaseAlerts.MOVIES) { ReleaseAlerts.remove(it, item.id) } }
                        else { release = awaited.singleOrNull(); asking = true }
                    },
                    icon = MovixIcons.Bell,
                )
                if (showAlert || (item.type == MediaType.TV && d.status != null && !d.ended)) PillButton(
                    stringResource(if (showAlert) R.string.alert_active else R.string.alert_add),
                    onClick = {
                        if (showAlert) container.appScope.launch { container.store.update(ReleaseAlerts.SHOWS) { ReleaseAlerts.removeShow(it, item.id) } }
                        else asking = true
                    },
                    icon = MovixIcons.Bell,
                )
                IconPill(
                    if (liked) MovixIcons.HeartFull else MovixIcons.Heart,
                    stringResource(if (liked) R.string.action_favorite_remove else R.string.action_favorite_add),
                    { toggle(Shelf.FAVORITES) },
                )
                IconPill(
                    if (seen) MovixIcons.EyeFull else MovixIcons.Eye,
                    stringResource(if (seen) R.string.action_watched_remove else R.string.action_watched_add),
                    { container.setMarked(item, !seen) },
                )
                IconPill(if (inCustomList) MovixIcons.MarkFull else MovixIcons.Mark, stringResource(R.string.action_lists), { pickingList = true })
                if (rememberAgeLimit() == 0) IconPill(MovixIcons.Graph, stringResource(R.string.cinegraph_title), { onCineGraph(item.title) })
                IconPill(if (votes?.mine == Vote.LIKE) MovixIcons.ThumbFull else MovixIcons.Thumb, stringResource(R.string.vote_like), { vote(Vote.LIKE) }, count = votes?.likes)
                IconPill(if (votes?.mine == Vote.DISLIKE) MovixIcons.ThumbFull else MovixIcons.Thumb, stringResource(R.string.vote_dislike), { vote(Vote.DISLIKE) }, count = votes?.dislikes, flipped = true)
                // Comme le site : revenir aux saisons TMDB si des épisodes manquent.
                if (animeWork != null) {
                    PillButton(
                        stringResource(R.string.action_anime_mode),
                        onClick = { animeChoice = !animeMode },
                        icon = if (animeMode) MovixIcons.Check else MovixIcons.Spark,
                        selected = animeMode,
                    )
                }
            }
            }
        }

        // Saisons et épisodes suivent le bloc d'infos : un titre sur deux lignes ne les chevauche pas.
        if (item.type == MediaType.TV && seasonNumbers.isNotEmpty()) {
            val density = LocalDensity.current
            val rowSpec = remember(density) { PivotBringIntoViewSpec(with(density) { Start.toPx() }) }
            val watched = Library.watchedEpisodes(values, item.id)
            val online = history.takeIf { !animeMode }
            Column(Modifier.padding(top = 18.dp).onFocusChanged { inSeasons = it.hasFocus }) {
                Box(Modifier.fillMaxWidth()) {
                LazyRow(
                    Modifier.focusRestorer(),
                    contentPadding = PaddingValues(start = Start, end = 48.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    items(seasonNumbers, key = { it }) { n ->
                        TabPill(seasonLabel(n), selected = n == season, onClick = { season = n }, onFocused = { season = n })
                    }
                }
                if (!animeMode) HoldHint(Modifier.align(Alignment.CenterEnd).padding(end = 48.dp))
                }
                Spacer(Modifier.height(12.dp))
                CompositionLocalProvider(LocalBringIntoViewSpec provides rowSpec) {
                    LazyRow(
                        Modifier.fillMaxWidth().focusRestorer(),
                        contentPadding = PaddingValues(start = Start, end = 48.dp, top = 8.dp, bottom = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(18.dp),
                    ) {
                        items(episodes, key = { "$animeMode:$season:${it.number}" }, contentType = { "episode" }) { ep ->
                            val p = Library.progress(values, Library.episodeProgressKey(item.id, season, ep.number))
                            val ratio = p?.takeIf { !Library.isFinished(it) }?.let { (it.position / it.duration).toFloat() }
                                // Commencé dans un lecteur web du site : seul le compte le sait.
                                ?: if (p == null) online?.of(season, ep.number)?.ratio?.takeIf { it < Library.FINISHED_RATIO } else null
                            // Mode anime : le nom d'anime-sama est déjà un numéro.
                            fun hide(what: Boolean) = !animeMode && spoiler.hides(what, watched, season, ep.number)
                            val overview = ep.overview.takeIf { it.isNotBlank() }?.let { if (hide(spoiler.episodeOverviews)) context.getString(R.string.spoiler_overview) else it }
                            val sub = listOfNotNull(EpisodeDates.label(context, ep.airDate), ep.runtime?.let { context.getString(R.string.duration_min, it) }, overview)
                                .joinToString(". ")
                            LandscapeCard(
                                imageUrl = TmdbImage.still(ep.stillPath) ?: TmdbImage.landscape(item.backdropPath),
                                title = if (hide(spoiler.episodeNames) || ep.title.isBlank()) context.getString(R.string.episode_n, ep.number) else ep.title,
                                subtitle = sub,
                                ratio = ratio,
                                onClick = { play(season, ep.number) },
                                onFocused = {},
                                width = 196.dp,
                                height = 110.dp,
                                // Le nom d'anime-sama (« Episode 62 ») suffit : pas de rang en plus.
                                badge = if (animeMode) null else context.getString(R.string.episode_short, ep.number),
                                watched = "S${season}E${ep.number}" in watched,
                                masked = hide(spoiler.episodeImages),
                                onHold = if (animeMode) null else ({ held = ep }),
                            )
                        }
                    }
                }
            }
        } else Spacer(Modifier.height(8.dp))
        DetailsExtras(
            d,
            onOpen = { openedCast = null; onOpen(it) },
            onVideo = { video = it },
            onSaga = onSaga,
            saga = Modifier.onGloballyPositioned {
                val y = it.positionInRoot().y.toInt() + scroll.value
                sagaRow = y until y + it.size.height
            },
            cast = cast,
            castState = castState,
            castRequester = castRequester,
            restoreCast = restoreCast,
            onCastFocus = { castFocused = it },
            onCast = { c ->
                if (c.id > 0) {
                    openedCast = c.rowKey
                    onPerson(c)
                }
            },
        )
        }
        }
        }

        held?.let { ep ->
            val watched = Library.watchedEpisodes(values, item.id)
            val done = "S${season}E${ep.number}" in watched
            val before = episodes.filter { it.number < ep.number }
            // Pas encore sorti : on peut demander à être prévenu, pas le marquer vu.
            val airs = ep.airDate?.takeIf { it > Explore.day(Instant.now()) }
            // Sans date dans une série en cours : pas sorti non plus, et aucun jour où prévenir.
            val undated = ep.airDate.isNullOrBlank() && !d.ended
            val alerted = Explore.hasAlert(values[Explore.ALERTS], item.id, season, ep.number)
            fun mark(label: Int, icon: ImageVector, on: Boolean, list: List<Episode>) =
                HoldAction(icon, context.getString(label)) { container.setEpisodes(item, season, list, on) }
            HoldMenu(
                title = ep.title.takeIf { it.isNotBlank() && !spoiler.hides(spoiler.episodeNames, watched, season, ep.number) } ?: stringResource(R.string.episode_n, ep.number),
                subtitle = listOfNotNull(item.title, stringResource(R.string.player_episode_short, season, ep.number), airs?.let { outOn(context, it) }).joinToString(" · "),
                imageUrl = if (spoiler.hides(spoiler.episodeImages, watched, season, ep.number)) null else TmdbImage.still(ep.stillPath) ?: TmdbImage.landscape(item.backdropPath).orEmpty(),
                actions = listOfNotNull(
                    if (airs != null) HoldAction(MovixIcons.Bell, context.getString(if (alerted) R.string.alert_active else R.string.alert_add)) {
                        container.appScope.launch { container.store.update(Explore.ALERTS) { Explore.toggleAlert(it, item.id, item.title, season, ep.number, ep.title, airs) } }
                    }
                    else if (undated) null
                    else if (done) mark(R.string.action_watched_remove, MovixIcons.EyeOff, false, listOf(ep)) else mark(R.string.action_watched_add, MovixIcons.Eye, true, listOf(ep)),
                    // Marqué par erreur avant sa sortie : la marque se retire.
                    if (done && (airs != null || undated)) mark(R.string.action_watched_remove, MovixIcons.EyeOff, false, listOf(ep)) else null,
                    if (before.isEmpty() || airs != null || undated) null else mark(R.string.action_watched_upto, MovixIcons.Check, true, before + ep),
                    mark(R.string.action_season_watched, MovixIcons.Check, true, episodes),
                    mark(R.string.action_season_unwatched, MovixIcons.EyeOff, false, episodes),
                ),
                onClose = { held = null },
            )
        }
        if (asking) key(release) {
            fun named(r: MovieRelease) = context.getString(if (r == MovieRelease.HOME) R.string.alert_home else R.string.alert_cinema) + " · " +
                (d.releases[r]?.let { EpisodeDates.format(LocalDate.parse(it), EpisodeDates.locale(context)) } ?: context.getString(R.string.alert_date_unknown))
            val picked = release
            val show = item.type == MediaType.TV
            HoldMenu(
                title = item.title,
                subtitle = if (show) stringResource(R.string.alert_show_all) else picked?.let(::named) ?: stringResource(R.string.alert_which),
                imageUrl = TmdbImage.landscape(item.backdropPath) ?: TmdbImage.poster(item.posterPath).orEmpty(),
                actions = if (!show && picked == null) awaited.map { r -> HoldAction(if (r == MovieRelease.HOME) MovixIcons.Home else MovixIcons.Film, named(r)) { release = r; asking = true } }
                else listOf(0 to R.string.alert_same_day, 1 to R.string.alert_day_before, 7 to R.string.alert_week_before).map { (days, label) ->
                    HoldAction(MovixIcons.Bell, stringResource(label)) {
                        container.appScope.launch {
                            if (picked == null) container.store.update(ReleaseAlerts.SHOWS) { ReleaseAlerts.addShow(it, item.id, item.title, d.next, days) }
                            else container.store.update(ReleaseAlerts.MOVIES) { ReleaseAlerts.add(it, item.id, item.title, picked, d.releases[picked], days) }
                        }
                    }
                },
                onClose = { asking = false },
            )
        }
        video?.let { clip -> TrailerOverlay(clip, onClose = { video = null }) }
    }
    LaunchedEffect(item.id) {
        delay(32)
        // Retour d'un acteur : sa carte reprend le focus dès que la distribution
        // est là (la fiche complète remplace l'aperçu juste après). Sinon, ou si
        // elle n'arrive pas à temps, « Lecture » comme d'habitude.
        val back = restoreCast?.let { key ->
            withTimeoutOrNull(2_000) { snapshotFlow { currentCast.indexOfFirst { it.rowKey == key } }.first { it >= 0 } }
        }
        if (back != null) {
            castState.scrollToItem(back)
            castRequester.requestFocusSoon { castFocused }
            if (castFocused) return@LaunchedEffect
        }
        runCatching { playRequester.requestFocus() }
    }
}

/**
 * Bas de la fiche, comme Netflix : bandes-annonces et bonus (lus dans
 * l'appli), titres similaires, distribution. Une rangée vide n'est pas montrée.
 */
@OptIn(ExperimentalComposeUiApi::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
private fun DetailsExtras(
    d: Details,
    onOpen: (MediaItem) -> Unit,
    onVideo: (VideoClip) -> Unit,
    onSaga: (Int) -> Unit,
    /** Posé sur la rangée de la saga. */
    saga: Modifier,
    cast: List<CastMember>,
    castState: LazyListState,
    castRequester: FocusRequester,
    /** Clé de l'acteur dont on revient : sa carte porte [castRequester]. */
    restoreCast: String?,
    onCastFocus: (Boolean) -> Unit,
    onCast: (CastMember) -> Unit,
) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val rowSpec = remember(density) { PivotBringIntoViewSpec(with(density) { Start.toPx() }) }
    // 26 au-dessus d'un titre, avec les 8 de la rangée précédente.
    @Composable
    fun Title(res: Int) = Text(stringResource(res), style = MovixType.Row, modifier = Modifier.padding(start = Start, top = 18.dp, bottom = 10.dp))

    val menu = LocalTitleMenu.current
    CompositionLocalProvider(LocalBringIntoViewSpec provides rowSpec) {
        d.saga?.let { Column(saga) { SagaRow(it, d.item.id, onOpen, onSaga) } }
        if (cast.isNotEmpty()) {
            Title(R.string.details_cast)
            LazyRow(
                Modifier.fillMaxWidth().onFocusChanged { onCastFocus(it.hasFocus) }.focusRestorer(),
                state = castState,
                contentPadding = PaddingValues(start = Start, end = 48.dp, top = 8.dp, bottom = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(22.dp),
            ) {
                items(cast, key = { it.rowKey }, contentType = { "cast" }) { c ->
                    CastCard(
                        c,
                        onClick = { onCast(c) },
                        modifier = if (c.rowKey == restoreCast) Modifier.focusRequester(castRequester) else Modifier,
                    )
                }
            }
        }
        if (d.videos.isNotEmpty()) {
            Title(R.string.details_videos)
            LazyRow(
                Modifier.fillMaxWidth().focusRestorer(),
                contentPadding = PaddingValues(start = Start, end = 48.dp, top = 8.dp, bottom = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(26.dp),
            ) {
                items(d.videos, key = { it.key }) { v ->
                    LandscapeCard(
                        imageUrl = YouTubeClient.thumbnail(v.key),
                        title = v.name,
                        subtitle = context.getString(videoTypeLabel(v.type)),
                        ratio = null,
                        onClick = { onVideo(v) },
                        onFocused = {},
                        width = 220.dp,
                        height = 124.dp,
                    )
                }
            }
        }
        if (d.similar.isNotEmpty()) {
            Title(R.string.details_similar)
            LazyRow(
                Modifier.fillMaxWidth().focusRestorer(),
                contentPadding = PaddingValues(start = Start, end = 48.dp, top = 8.dp, bottom = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(18.dp),
            ) {
                items(d.similar, key = { it.key }) { m ->
                    PosterCard(imageUrl = TmdbImage.poster(m.posterPath), onClick = { onOpen(m) }, onFocused = {}, onHold = { menu(m) }, title = m.title)
                }
            }
        }
    }
}

/** Clé d'un acteur dans la rangée (un même acteur peut tenir deux rôles). */
private val CastMember.rowKey: String get() = "$id"

/** Acteur : photo ronde, nom, rôle. OK ouvre sa filmographie. */
@Composable
internal fun CastCard(c: CastMember, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val press = pressProgress(source)
    val progress = focusProgress(focused)
    Column(
        modifier.zIndex(if (focused) 1f else 0f).width(112.dp).pressScale(press).clickable(interactionSource = source, indication = null, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.focusScale(progress).focusBrackets { progress.value }.size(96.dp).clip(CircleShape).background(MovixColors.Chip),
            contentAlignment = Alignment.Center,
        ) {
            if (c.profilePath != null) {
                TmdbImage("https://image.tmdb.org/t/p/w185${c.profilePath}", 96.dp, 96.dp, Modifier.fillMaxSize())
            } else {
                Text(c.name.split(' ').mapNotNull { it.firstOrNull()?.uppercase() }.take(2).joinToString(""), style = MovixType.Button)
            }
        }
        Spacer(Modifier.height(8.dp))
        Text(c.name, style = MovixType.Button.copy(fontSize = 13.sp, color = if (focused) MovixColors.Text else MovixColors.Muted), maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center)
        listOfNotNull(c.job?.let { stringResource(it) }, c.character).joinToString(" · ").ifEmpty { null }?.let { Text(it, style = MovixType.Meta.copy(fontSize = 11.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center) }
    }
}

/** « Maintenir OK pour les options ». */
@Composable
internal fun HoldHint(modifier: Modifier) {
    val (start, end) = stringResource(R.string.hold_hint).split("OK").map { it.trim() }
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(start, style = MovixType.Meta.copy(fontSize = 11.sp))
        Text("OK", style = MovixType.Button.copy(fontSize = 10.sp), modifier = Modifier.background(MovixColors.Chip, CircleShape).padding(horizontal = 7.dp, vertical = 2.dp))
        Text(end, style = MovixType.Meta.copy(fontSize = 11.sp))
    }
}

private fun videoTypeLabel(type: String): Int = when (type) {
    "Trailer" -> R.string.video_trailer
    "Teaser" -> R.string.video_teaser
    "Clip" -> R.string.video_clip
    "Featurette" -> R.string.video_featurette
    "Behind the Scenes", "Bloopers" -> R.string.video_behind
    else -> R.string.video_other
}
