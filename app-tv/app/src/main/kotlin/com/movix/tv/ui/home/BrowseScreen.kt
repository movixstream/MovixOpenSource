package com.movix.tv.ui.home

import com.movix.tv.ui.components.failureText
import android.provider.Settings
import com.movix.tv.ui.components.stars
import android.os.SystemClock
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.HoldMenu
import com.movix.tv.ui.components.HoldAction
import com.movix.tv.data.hideContinue
import com.movix.tv.data.local.Library
import com.movix.tv.data.local.ShelfEntry
import com.movix.tv.ui.components.LocalTitleMenu
import com.movix.tv.ui.components.shelfActions
import com.movix.tv.ui.library.ListPicker
import com.movix.tv.data.local.AntiSpoiler
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.graphicsLayer
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import com.movix.tv.data.local.UiKeys
import com.movix.tv.data.local.UiPrefs
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.local.ContinueEntry
import com.movix.tv.data.explore.DiscoverFilter
import com.movix.tv.data.tmdb.CatalogRow
import com.movix.tv.data.tmdb.Details
import com.movix.tv.data.tmdb.Genres
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.RowLayout
import com.movix.tv.data.tmdb.RowRegistry
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.Badge
import com.movix.tv.ui.components.LandscapeCard
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.PivotBringIntoViewSpec
import com.movix.tv.ui.components.PosterCard
import com.movix.tv.ui.components.TmdbImage
import com.movix.tv.ui.components.ageKey
import com.movix.tv.ui.components.genresText
import com.movix.tv.ui.components.lengthText
import com.movix.tv.ui.theme.appLanguage
import com.movix.tv.ui.components.rememberAgeLimit
import com.movix.tv.ui.explore.SagaCard
import com.movix.tv.ui.explore.Strip
import com.movix.tv.ui.explore.Tile
import com.movix.tv.ui.explore.restoreOrFirst
import com.movix.tv.ui.nav.Route
import com.movix.tv.ui.nav.Section
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import com.movix.tv.ui.update.UpdateBanner
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Ce que montre la bannière : le titre sélectionné, ou une carte « Reprendre ». */
@Immutable
data class HeroInfo(
    val id: Int,
    val title: String,
    val type: MediaType,
    val backdropPath: String?,
    val overview: String,
    val rating: Double?,
    val year: String?,
    val kicker: String?,
)

private fun MediaItem.hero() = HeroInfo(id, title, type, backdropPath, overview, rating, year, null)

internal val ContentStart = 84.dp
// Bord gauche des rangées : une affiche qui défile à gauche disparaît juste
// avant le crochet de la carte sélectionnée, au lieu de dépasser dessous ou
// de passer sous les icônes du rail (l'affiche précédente s'arrête 18 dp
// avant la carte, le bord est à 15 dp, le crochet à 11 dp).
internal val RailWidth = 69.dp
internal val RowInset = ContentStart - RailWidth
private const val HERO_DEBOUNCE_MS = 160L
private val HeroHeight = 390.dp
// Clés de focus (`lastKey`) d'une affiche de la grille de genre et d'une puce de genre.
private const val GRID_PREFIX = "grid|"
private const val GENRE_PREFIX = "genres|"

@OptIn(ExperimentalFoundationApi::class, ExperimentalComposeUiApi::class)
@Composable
fun BrowseScreen(
    section: Section,
    onOpen: (MediaItem) -> Unit,
    onOpenSettings: () -> Unit,
    onResume: (ContinueEntry) -> Unit,
    modifier: Modifier = Modifier,
    // « Voir tout » d'une rangée (identifiant du registre).
    onOpenCollection: (String) -> Unit = {},
    // Plateforme ou saga choisie sur l'accueil.
    onRoute: (Route) -> Unit = {},
) {
    val context = LocalContext.current
    val values by context.container.store.values.collectAsStateWithLifecycle()
    // Accueil : rangées choisies dans les réglages ; les autres pages gardent leur liste.
    val homeRows = if (section == Section.HOME) UiPrefs.homeRows(values) else null
    val specs = remember(section, homeRows) {
        when (section) {
            Section.MOVIES -> RowRegistry.movies
            Section.SERIES -> RowRegistry.series
            Section.ANIME -> RowRegistry.anime
            else -> RowRegistry.inSeason(RowRegistry.homeRows(homeRows?.order.orEmpty(), homeRows?.hidden.orEmpty()))
        }
    }
    // Autre langue : rangées rechargées dans cette langue.
    val language = appLanguage()
    val vm: BrowseViewModel = viewModel(key = "browse:${section.name}:$language") {
        BrowseViewModel(context.container, specs, withContinue = section == Section.HOME)
    }
    LaunchedEffect(specs) { vm.setSpecs(specs) }
    // Restriction d'âge du profil : rangées et « Reprendre » d'une autre restriction
    // ne s'affichent jamais, même le temps que le ViewModel recharge.
    val ageLimit = rememberAgeLimit()
    val loaded by vm.state.collectAsStateWithLifecycle()
    val state = if (loaded.limit == ageLimit) loaded else BrowseState(limit = ageLimit)
    val continueState by vm.visibleContinueRow.collectAsStateWithLifecycle()
    val continueRow = if (continueState.limit == ageLimit) continueState.entries else emptyList()

    // Barre de genres (Films, Séries, Animés) : « Tout » montre les rangées, un
    // genre sa grille paginée. Genre sauvegardé : gardé au retour d'une fiche.
    val genrePage = section.genrePage()
    var genre by rememberSaveable { mutableIntStateOf(GENRE_ALL) }
    val genreVm: TitlePagerViewModel? = if (genrePage == null) null else {
        viewModel(key = "genre:${section.name}") { TitlePagerViewModel(context.container.catalog) }
    }
    // Ouverte avant la première lecture de l'état : jamais une image de la grille
    // d'un autre genre, ni d'un autre profil (la restriction fait partie de la session).
    val genreSession = "${section.name}:$genre|${ageKey(ageLimit)}|$language"
    remember(genreSession) {
        if (genrePage != null && genre != GENRE_ALL) genreVm?.open(genreSession, Genres.spec(genrePage, genre))
    }
    val genreTitles = genreVm?.state?.collectAsStateWithLifecycle()?.value?.titlesFor(genreSession) ?: PagedTitles()
    val showGrid = genrePage != null && genre != GENRE_ALL
    val columns = rememberGridColumns()

    // La bannière suit le focus, mais avec un léger délai : parcourir une rangée
    // vite ne doit pas lancer le chargement d'une image de fond par carte.
    var focusedHero by remember { mutableStateOf<HeroInfo?>(null) }
    var hero by remember { mutableStateOf<HeroInfo?>(null) }
    // À part de [hero] : l'arrivée de la fiche ne doit pas refaire le fondu de l'image.
    var heroDetails by remember { mutableStateOf<Details?>(null) }
    LaunchedEffect(focusedHero) {
        if (hero == null) hero = focusedHero else { delay(HERO_DEBOUNCE_MS); hero = focusedHero }
    }
    // Titre affiché, choisi ou non : sa fiche donne la durée et les genres. Un titre du
    // catalogue anime n'a ni image de fond ni résumé : elle les donne aussi.
    LaunchedEffect(hero) {
        val h = hero ?: return@LaunchedEffect
        delay(250)
        val d = runCatching { context.container.catalog.info(h.type, h.id) }.getOrNull() ?: return@LaunchedEffect
        heroDetails = d
        if (h.backdropPath != null || h.kicker != null) return@LaunchedEffect
        hero = h.copy(
            title = d.item.title.ifBlank { h.title },
            backdropPath = d.item.backdropPath,
            overview = d.item.overview,
            rating = d.item.rating,
            year = d.item.year ?: h.year,
        )
    }

    // Carte arrêtée 2 s : sa bande-annonce, muette, remplace l'image du bandeau.
    // Arrêt dès que le focus bouge, quitte la page, ou que l'appli passe en fond.
    val trailer = rememberBannerTrailer()
    // Télé réglée sans animations : pas de bande-annonce non plus.
    val bannerVideo = UiPrefs.flag(values, UiKeys.BANNER_VIDEO) &&
        Settings.Global.getFloat(context.contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) != 0f
    val lifeState by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val resumed = lifeState.isAtLeast(Lifecycle.State.RESUMED)
    // « Reprendre » relu sur le serveur au retour au premier plan (appli, lecteur, fiche).
    DisposableEffect(vm, resumed) {
        vm.setVisible(resumed)
        onDispose { vm.setVisible(false) }
    }
    var contentFocused by remember { mutableStateOf(false) }
    // Focus sur une puce de genre ou sur « Voir tout » : le bandeau garde le
    // dernier titre, mais sa bande-annonce ne part pas (le focus a quitté la carte).
    var heroPaused by remember { mutableStateOf(false) }
    LaunchedEffect(focusedHero, bannerVideo, resumed, contentFocused, heroPaused) {
        trailer.stop()
        val h = focusedHero ?: return@LaunchedEffect
        if (!bannerVideo || !resumed || !contentFocused || heroPaused) return@LaunchedEffect
        delay(BANNER_TRAILER_DELAY_MS)
        trailer.play(h)
    }
    LaunchedEffect(state.rows) {
        if (hero == null) hero = state.rows.firstTitle()?.hero()
    }

    val firstCard = remember { FocusRequester() }
    // Sauvegardés : au retour d'une fiche, le focus revient sur la carte ouverte.
    var focusedOnce by rememberSaveable { mutableStateOf(false) }
    var lastKey by rememberSaveable { mutableStateOf<String?>(null) }
    // Titre et image d'une entrée « Reprendre » arrivés après le focus (fiche demandée à TMDB) : le bandeau suit.
    LaunchedEffect(continueRow) {
        val k = lastKey ?: return@LaunchedEffect
        continueRow.firstOrNull { it.card == k }?.let { e ->
            val fresh = continueHero(e, context)
            if (fresh != focusedHero) focusedHero = fresh
        }
    }
    // Carte « Reprendre » disparue (film fini, titre retiré) : la première de la rangée, sinon la première affiche.
    val gone = lastKey?.startsWith(CONTINUE_PREFIX) == true && continueRow.none { it.card == lastKey }
    val restoreKey = if (!gone) lastKey else continueRow.firstOrNull()?.card
        ?: state.rows.firstOrNull { it.items.isNotEmpty() }?.let { r -> "${r.spec.id}|${r.items.first().key}" }
    val restore = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        if (focusedOnce && lastKey != null) { delay(48); runCatching { restore.requestFocus() } }
    }
    // Elle disparaît sous la sélection : sans cela, le focus tombe sur le menu. Déjà ailleurs : il n'est pas repris.
    var focusLostAt by remember { mutableLongStateOf(0L) }
    LaunchedEffect(gone) {
        if (gone && (contentFocused || SystemClock.uptimeMillis() - focusLostAt < 500)) { delay(48); runCatching { restore.requestFocus() } }
    }

    // Position des rangées (ou de la grille) gardée au retour d'une fiche.
    val listState = rememberLazyListState()
    // « Reprendre », les plateformes ou les recommandations arrivent parfois après les autres rangées : la liste garde
    // sa place, elles naîtraient au-dessus de l'écran. Rien touché depuis l'ouverture : la page s'ouvre quand même sur
    // la plus haute, comme sur LG. Compté depuis l'arrivée des rangées : « Réessayer » est aussi une touche.
    val openedAt = remember(state.status) { if (focusedOnce) null else SystemClock.uptimeMillis() }
    val topRow = if (continueRow.isNotEmpty()) "continue" else state.rows.firstOrNull()?.spec?.id
    LaunchedEffect(topRow) {
        if (openedAt == null || topRow == null || showGrid || !Screensaver.untouched(openedAt)) return@LaunchedEffect
        focusedOnce = false
        listState.scrollToItem(0)
        delay(32)
        if (runCatching { firstCard.requestFocus() }.isSuccess) focusedOnce = true
    }
    val scope = rememberCoroutineScope()
    val chipRequester = remember { FocusRequester() }
    // Genre choisi : le bandeau prend son premier titre dès qu'il arrive.
    var genreHeroPending by remember { mutableStateOf(false) }
    val selectGenre = { id: Int ->
        if (id != genre) {
            genre = id
            // Nouvelle liste sous la barre : elle repart du haut.
            scope.launch { runCatching { listState.scrollToItem(0) } }
            if (id == GENRE_ALL) {
                genreHeroPending = false
                state.rows.firstTitle()?.let { focusedHero = it.hero() }
            } else {
                genreHeroPending = true
            }
        }
    }
    val genreFirst = if (showGrid) genreTitles.items.firstOrNull() else null
    LaunchedEffect(genreFirst?.key) {
        if (genreHeroPending && genreFirst != null) {
            genreHeroPending = false
            focusedHero = genreFirst.hero()
        }
    }

    Box(modifier.onFocusChanged { if (contentFocused && !it.hasFocus) focusLostAt = SystemClock.uptimeMillis(); contentFocused = it.hasFocus }.background(MovixColors.Ink)) {
        when (state.status) {
            BrowseStatus.NoKey -> Message(
                title = stringResource(R.string.no_key_title),
                body = stringResource(R.string.no_key_body),
                action = stringResource(R.string.no_key_action),
                onAction = onOpenSettings,
            )
            BrowseStatus.Error -> Message(
                title = stringResource(R.string.error_title),
                body = failureText(LocalContext.current),
                action = stringResource(R.string.action_retry),
                onAction = vm::load,
            )
            BrowseStatus.UnknownLimit -> Message(
                title = stringResource(R.string.age_unknown_title),
                body = stringResource(R.string.age_unknown_body),
                action = stringResource(R.string.action_retry),
                onAction = vm::load,
            )
            // Profil enfant : tout ce que la page propose dépasse sa restriction d'âge.
            BrowseStatus.OnlyHidden -> Message(
                title = stringResource(R.string.age_page_empty_title),
                body = stringResource(R.string.age_page_empty_body, ageLimit ?: 0),
                action = stringResource(R.string.action_retry),
                onAction = vm::load,
            )
            else -> {
                Hero(hero, heroDetails, trailer)
                val density = LocalDensity.current
                // La carte sélectionnée se cale sous le titre de sa rangée (≈ 36 dp), jamais dessus.
                val columnSpec = remember(density) { PivotBringIntoViewSpec(with(density) { 36.dp.toPx() }) }
                val rowSpec = remember(density) { PivotBringIntoViewSpec(with(density) { RowInset.toPx() }) }
                CompositionLocalProvider(LocalBringIntoViewSpec provides columnSpec) {
                    LazyColumn(
                        Modifier.fillMaxSize().padding(top = 252.dp),
                        state = listState,
                        contentPadding = PaddingValues(bottom = 120.dp),
                        // 22 entre le bas des images et le titre suivant, avec les 8 de la rangée.
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        // Genre choisi : sa grille paginée remplace les rangées.
                        if (showGrid) posterGrid(
                            titles = genreTitles,
                            columns = columns,
                            firstRequester = if (!focusedOnce) firstCard else null,
                            restoreKey = lastKey?.takeIf { it.startsWith(GRID_PREFIX) }?.removePrefix(GRID_PREFIX),
                            restoreRequester = restore,
                            onFocus = { index, item ->
                                focusedHero = item.hero()
                                heroPaused = false
                                lastKey = GRID_PREFIX + item.key
                                genreVm?.onFocus(index)
                            },
                            onOpen = onOpen,
                            onRetry = {
                                // Le bouton disparaît pendant le chargement : le focus attend sur
                                // la dernière affiche (ou la puce), pas dans le vide.
                                if (runCatching { restore.requestFocus() }.isFailure) runCatching { chipRequester.requestFocus() }
                                genreVm?.retry()
                            },
                        )
                        if (continueRow.isNotEmpty() && !showGrid) {
                            item(key = "continue", contentType = "continue") {
                                CompositionLocalProvider(LocalBringIntoViewSpec provides rowSpec) {
                                    ContinueRow(
                                        entries = continueRow,
                                        firstRequester = if (!focusedOnce) firstCard else null,
                                        restoreKey = restoreKey,
                                        restoreRequester = restore,
                                        onFocus = { e, h -> focusedHero = h; heroPaused = false; lastKey = e.card },
                                        // « Reprendre » relance directement la lecture.
                                        onOpen = onResume,
                                        onDetails = onOpen,
                                    )
                                }
                            }
                        }
                        if (!showGrid) itemsIndexed(state.rows, key = { _, r -> r.spec.id }, contentType = { _, r -> r.spec.kind?.takeIf { r.items.isEmpty() } ?: r.spec.layout }) { index, row ->
                            CompositionLocalProvider(LocalBringIntoViewSpec provides rowSpec) {
                                val first = if (index == 0 && continueRow.isEmpty() && !focusedOnce) firstCard else null
                                val restored = restoreKey?.takeIf { it.startsWith("${row.spec.id}|") }?.removePrefix("${row.spec.id}|")
                                if (row.sagas.isNotEmpty() || row.providers.isNotEmpty()) LinksRow(
                                    title = row.spec.titleIn(language),
                                    row = row,
                                    values = values,
                                    firstRequester = first,
                                    restoreKey = restored,
                                    restoreRequester = restore,
                                    onFocus = { heroPaused = true; lastKey = "${row.spec.id}|$it" },
                                    onRoute = onRoute,
                                ) else MediaRow(
                                    title = row.spec.titleIn(language),
                                    items = row.items,
                                    layout = row.spec.layout,
                                    firstRequester = first,
                                    restoreKey = restored,
                                    restoreRequester = restore,
                                    onFocus = { focusedHero = it.hero(); heroPaused = false; lastKey = "${row.spec.id}|${it.key}" },
                                    onOpen = onOpen,
                                    // Liste complète, paginée ; un Top 10 ou une recommandation n'a pas de suite.
                                    onSeeAll = if (row.spec.layout != RowLayout.RANK && row.spec.kind == null) ({ onOpenCollection(row.spec.id) }) else null,
                                    onSeeAllFocus = { heroPaused = true; lastKey = "${row.spec.id}|$SEE_ALL_KEY" },
                                )
                            }
                        }
                    }
                }
                // Premier affichage : focus sur la première carte, une seule fois.
                val contentReady = if (showGrid) genreTitles.items.isNotEmpty() else state.rows.isNotEmpty() || continueRow.isNotEmpty()
                LaunchedEffect(contentReady) {
                    if (!focusedOnce && contentReady) {
                        delay(32)
                        if (runCatching { firstCard.requestFocus() }.isSuccess) focusedOnce = true
                    }
                }
                if (genrePage != null) {
                    GenreBar(
                        page = genrePage,
                        selected = genre,
                        onSelect = selectGenre,
                        onFocus = { id -> heroPaused = true; lastKey = GENRE_PREFIX + id },
                        selectedRequester = chipRequester,
                        restoreKey = lastKey?.takeIf { it.startsWith(GENRE_PREFIX) }?.removePrefix(GENRE_PREFIX),
                        restoreRequester = restore,
                    )
                }
            }
        }
        // Mise à jour disponible : petite carte en haut à droite, sur la bannière,
        // jamais focalisée d'office (Haut depuis la première rangée).
        if (section == Section.HOME) {
            UpdateBanner(Modifier.align(Alignment.TopEnd).padding(top = 16.dp, end = 32.dp))
        }
    }
}

@Composable
private fun Hero(info: HeroInfo?, details: Details?, trailer: BannerTrailer) {
    val context = LocalContext.current
    // Mode léger : changement sec, jamais deux fonds plein écran en mémoire à la fois.
    val lowRam = com.movix.tv.ui.theme.LocalLowRam.current
    Crossfade(targetState = info, animationSpec = tween(if (lowRam) 0 else 220), label = "hero") { h ->
        if (h == null) return@Crossfade
        val imageAlpha by animateFloatAsState(
            targetValue = if (trailer.shownFor == h.trailerKey) 0f else 1f,
            animationSpec = tween(BANNER_FADE_MS),
            label = "heroVideo",
        )
        Box(Modifier.fillMaxWidth().height(HeroHeight)) {
            // Bande-annonce sous l'image, dans le cadre du bandeau : 16:9 sur toute
            // la largeur, centrée et rognée comme l'image. L'image s'efface pour la montrer.
            if (trailer.surfaceNeeded) {
                Box(Modifier.fillMaxSize().clipToBounds()) {
                    BannerTrailerSurface(
                        trailer,
                        // Hauteur libérée d'abord, sinon le 16:9 est écrasé à la hauteur du bandeau.
                        Modifier.align(Alignment.Center).fillMaxWidth().wrapContentHeight(unbounded = true).aspectRatio(16f / 9f),
                    )
                }
            }
            TmdbImage(TmdbImage.backdrop(h.backdropPath), 960.dp, HeroHeight, Modifier.fillMaxSize().graphicsLayer { alpha = imageAlpha })
            Box(
                Modifier.fillMaxSize().background(
                    Brush.horizontalGradient(
                        0.04f to MovixColors.Ink,
                        0.30f to MovixColors.Ink.copy(alpha = 0.85f),
                        0.66f to MovixColors.Ink.copy(alpha = 0.10f),
                    ),
                ),
            )
            Box(
                Modifier.fillMaxSize().background(
                    Brush.verticalGradient(0.55f to MovixColors.Ink.copy(alpha = 0f), 1f to MovixColors.Ink),
                ),
            )
            Column(Modifier.padding(start = ContentStart, top = 56.dp).width(560.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Badge(stringResource(if (h.type == MediaType.TV) R.string.badge_tv else R.string.badge_movie))
                    if (h.kicker != null) Text(h.kicker, style = MovixType.Kicker)
                }
                Spacer(Modifier.height(12.dp))
                Text(h.title, style = MovixType.Hero, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(10.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    h.rating?.let { Text(stars(context, it), style = MovixType.MetaStrong, modifier = Modifier.alignByBaseline()) }
                    h.year?.let { Text(it, style = MovixType.Meta, modifier = Modifier.alignByBaseline()) }
                    details?.takeIf { it.item.type == h.type && it.item.id == h.id }?.let { d ->
                        lengthText(context, h.type, (d.seasonNumbers - d.upcomingSeasons).size, d.runtime)?.let { Text(it, style = MovixType.Meta, modifier = Modifier.alignByBaseline()) }
                        if (d.genres.isNotEmpty()) Text(genresText(h.type, genreNames(d.genres)), style = MovixType.Meta, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.alignByBaseline())
                    }
                }
                Spacer(Modifier.height(10.dp))
                Text(h.overview, style = MovixType.Body, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.width(380.dp))
            }
        }
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun MediaRow(
    title: String,
    items: List<MediaItem>,
    layout: RowLayout,
    firstRequester: FocusRequester?,
    restoreKey: String?,
    restoreRequester: FocusRequester,
    onFocus: (MediaItem) -> Unit,
    onOpen: (MediaItem) -> Unit,
    onSeeAll: (() -> Unit)? = null,
    onSeeAllFocus: () -> Unit = {},
) {
    val menu = LocalTitleMenu.current
    val state = rememberLazyListState()
    val first = remember { FocusRequester() }
    Column {
        Text(title, style = MovixType.Row, modifier = Modifier.padding(start = ContentStart, bottom = 10.dp))
        LazyRow(
            Modifier.fillMaxWidth().padding(start = RailWidth).restoreOrFirst(state, first),
            state = state,
            contentPadding = PaddingValues(start = RowInset, end = 48.dp, top = 8.dp, bottom = 8.dp),
            // 18 dp : place pour les crochets (barre de 5 dp à 6 dp de la carte)
            // sans mordre sur les affiches voisines.
            horizontalArrangement = Arrangement.spacedBy(if (layout == RowLayout.RANK) 6.dp else 18.dp),
        ) {
            itemsIndexed(items, key = { _, it -> it.key }, contentType = { _, _ -> layout }) { index, item ->
                PosterCard(
                    imageUrl = TmdbImage.poster(item.posterPath),
                    onClick = { onOpen(item) },
                    onFocused = { onFocus(item) },
                    onHold = { menu(item) },
                    title = item.title,
                    rank = if (layout == RowLayout.RANK) index + 1 else null,
                    modifier = Modifier
                        .then(if (index == 0) Modifier.focusRequester(first) else Modifier)
                        .then(if (index == 0 && firstRequester != null) Modifier.focusRequester(firstRequester) else Modifier)
                        .then(if (item.key == restoreKey) Modifier.focusRequester(restoreRequester) else Modifier),
                )
            }
            // « Voir tout » en dernière carte : au retour de la liste complète, le focus y revient.
            if (onSeeAll != null) {
                item(key = SEE_ALL_KEY, contentType = SEE_ALL_KEY) {
                    SeeAllCard(
                        onClick = onSeeAll,
                        onFocused = onSeeAllFocus,
                        modifier = if (restoreKey == SEE_ALL_KEY) Modifier.focusRequester(restoreRequester) else Modifier,
                    )
                }
            }
        }
    }
}

private fun List<CatalogRow>.firstTitle(): MediaItem? = firstNotNullOfOrNull { it.items.firstOrNull() }

/** Rangée qui mène à une page : plateformes ou sagas, avec les cartes d'Explorer. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun LinksRow(
    title: String,
    row: CatalogRow,
    values: Map<String, String>,
    firstRequester: FocusRequester?,
    restoreKey: String?,
    restoreRequester: FocusRequester,
    onFocus: (String) -> Unit,
    onRoute: (Route) -> Unit,
) {
    val first = remember { FocusRequester() }
    fun card(index: Int, id: Int) = Modifier
        .then(if (index == 0) Modifier.focusRequester(first) else Modifier)
        .then(if (index == 0 && firstRequester != null) Modifier.focusRequester(firstRequester) else Modifier)
        .then(if ("$id" == restoreKey) Modifier.focusRequester(restoreRequester) else Modifier)
        .onFocusChanged { if (it.isFocused) onFocus("$id") }
    Column {
        Text(title, style = MovixType.Row, modifier = Modifier.padding(start = ContentStart, bottom = 10.dp))
        Strip(18.dp, RailWidth, first = first) {
            itemsIndexed(row.providers, key = { _, p -> p.id }) { i, p ->
                Tile(70.dp, 70.dp, 7.dp, { onRoute(Route.Discover(DiscoverFilter(provider = p.id))) }, card(i, p.id)) {
                    TmdbImage(p.logo?.let { "https://image.tmdb.org/t/p/w185$it" }, 70.dp, 70.dp, Modifier.fillMaxSize())
                }
            }
            itemsIndexed(row.sagas, key = { _, s -> s.id }) { i, s -> SagaCard(s, values, { onRoute(Route.Saga(s.id)) }, card(i, s.id)) }
        }
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
private fun ContinueRow(
    entries: List<ContinueEntry>,
    firstRequester: FocusRequester?,
    restoreKey: String?,
    restoreRequester: FocusRequester,
    onFocus: (ContinueEntry, HeroInfo) -> Unit,
    onOpen: (ContinueEntry) -> Unit,
    onDetails: (MediaItem) -> Unit,
) {
    val context = LocalContext.current
    // Carte dont le menu d'appui long est ouvert.
    var held by remember { mutableStateOf<ContinueEntry?>(null) }
    var listing by remember { mutableStateOf<ShelfEntry?>(null) }
    held?.let { e -> ContinueMenu(e, onDetails, { listing = it }) { held = null } }
    listing?.let { ListPicker(it) { listing = null } }
    Column {
        Text(stringResource(R.string.row_continue), style = MovixType.Row, modifier = Modifier.padding(start = ContentStart, bottom = 10.dp))
        LazyRow(
            Modifier.fillMaxWidth().padding(start = RailWidth).focusRestorer(),
            contentPadding = PaddingValues(start = RowInset + 12.dp, end = 48.dp, top = 10.dp, bottom = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            items(entries, key = { it.card }, contentType = { "continue" }) { e ->
                val title = e.meta?.title ?: ""
                val named = !hides(e, context) { it.episodeNames }
                val left = context.getString(R.string.time_left, lengthText(context, MediaType.MOVIE, 0, (e.remainingSeconds / 60).coerceAtLeast(1)))
                // Progression inconnue (titre ouvert sur le site sans position enregistrée) : pas de temps restant.
                val known = e.progress.duration > 0
                val sub = when {
                    e.season != null && known -> "${context.getString(R.string.player_episode_short, e.season, e.episode)}, $left"
                    e.season != null -> listOfNotNull(context.getString(R.string.player_episode_short, e.season, e.episode), e.meta?.episodeName?.takeUnless { !named || PLACEHOLDER_EPISODE.matches(it.trim()) }).joinToString(" · ")
                    known -> left.replaceFirstChar { it.uppercase() }
                    else -> ""
                }
                LandscapeCard(
                    imageUrl = TmdbImage.landscape(e.meta?.backdropPath),
                    title = title,
                    subtitle = sub,
                    ratio = e.ratio,
                    onClick = { onOpen(e) },
                    onFocused = { onFocus(e, continueHero(e, context)) },
                    onHold = { held = e },
                    modifier = Modifier
                        .then(if (e == entries.first() && firstRequester != null) Modifier.focusRequester(firstRequester) else Modifier)
                        .then(if (e.card == restoreKey) Modifier.focusRequester(restoreRequester) else Modifier),
                )
            }
        }
    }
}

private const val CONTINUE_PREFIX = "continue|"

/** Une carte par titre : elle reste la même quand l'épisode avance. */
private val ContinueEntry.card: String get() = "$CONTINUE_PREFIX${type.path}|$id"

/** Titres d'épisode génériques que TMDB met quand il n'en a pas de vrai (« Épisode 3 », « Episode 3 »). */
private val PLACEHOLDER_EPISODE = Regex("""^[ÉéEe]pisode\s*\d+$""")

/** Anti-spoil de l'épisode à reprendre, pas encore vu. */
private fun hides(e: ContinueEntry, context: android.content.Context, what: (AntiSpoiler) -> Boolean): Boolean {
    if (e.season == null || e.episode == null) return false
    val values = context.container.store.values.value
    val spoiler = AntiSpoiler.read(values)
    return spoiler.hides(what(spoiler), Library.watchedEpisodes(values, e.id), e.season, e.episode)
}

/** Appui long sur une carte « Reprendre », ou sur un titre « En cours » ([remove] : mot du bouton). */
@Composable
internal fun ContinueMenu(e: ContinueEntry, onDetails: (MediaItem) -> Unit, onLists: (ShelfEntry) -> Unit, remove: Int = R.string.action_continue_remove, onClose: () -> Unit) {
    val container = LocalContext.current.container
    val item = MediaItem(e.id, e.type, e.meta?.title.orEmpty(), e.posterPath, e.meta?.backdropPath, "", e.meta?.rating, e.meta?.year)
    HoldMenu(
        title = item.title,
        subtitle = listOfNotNull(
            if (e.season != null) stringResource(R.string.player_episode_short, e.season, e.episode ?: 1) else stringResource(R.string.badge_movie),
            if (e.newSeason) stringResource(R.string.library_new_season) else null,
        ).joinToString(" · "),
        imageUrl = TmdbImage.landscape(e.meta?.backdropPath).orEmpty(),
        actions = listOf(HoldAction(MovixIcons.Info, stringResource(R.string.action_open)) { onDetails(item) }) +
            shelfActions(item, onLists, started = true) +
            HoldAction(MovixIcons.Minus, stringResource(remove)) { container.hideContinue(e.type, e.id) },
        onClose = onClose,
    )
}

/** Bandeau d'une entrée « Reprendre » : titre, image et nom de l'épisode en cours. */
private fun continueHero(e: ContinueEntry, context: android.content.Context) = HeroInfo(
    id = e.id,
    title = e.meta?.title.orEmpty(),
    type = e.type,
    backdropPath = e.meta?.backdropPath,
    // « Bête Noire. » puis le résumé de l'épisode (ou du film), comme les autres bandeaux.
    // Un titre bouche-trou de TMDB (« Épisode 1 ») n'apprend rien : seul le résumé reste.
    overview = listOfNotNull(
        e.meta?.episodeName?.takeIf { it.isNotBlank() && !PLACEHOLDER_EPISODE.matches(it.trim()) && !hides(e, context) { s -> s.episodeNames } },
        e.meta?.overview?.takeIf { it.isNotBlank() }?.let { if (hides(e, context) { s -> s.episodeOverviews }) context.getString(R.string.spoiler_overview) else it },
    )
        .joinToString(" · "),
    rating = e.meta?.rating,
    year = e.meta?.year,
    kicker = if (e.season != null) context.getString(R.string.resume_kicker, e.season, e.episode) else null,
)

/** Message plein écran, à 280 et 300 px ; [start] tient compte du menu déjà mis à gauche. */
@Composable
internal fun Message(title: String, body: String, action: String? = null, start: Dp = 140.dp, onAction: () -> Unit = {}) {
    val requester = remember { FocusRequester() }
    Column(Modifier.fillMaxSize().padding(start = start, top = 150.dp).width(520.dp)) {
        Text(title, style = MovixType.Title.copy(fontSize = MovixType.Title.fontSize * 0.8f))
        Spacer(Modifier.height(14.dp))
        Text(body, style = MovixType.Body)
        if (action != null) {
            Spacer(Modifier.height(22.dp))
            PillButton(action, onAction, Modifier.focusRequester(requester))
            LaunchedEffect(Unit) { delay(32); runCatching { requester.requestFocus() } }
        }
    }
}
