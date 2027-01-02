package com.movix.tv.ui.explore

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.explore.DiscoverFilter
import com.movix.tv.data.explore.Explore
import com.movix.tv.data.local.Shelf
import com.movix.tv.data.local.Shelves
import com.movix.tv.data.local.WatchMarks
import com.movix.tv.data.local.toShelfEntry
import com.movix.tv.data.explore.DiscoverOrigin
import com.movix.tv.data.explore.TopKind
import com.movix.tv.data.explore.TopPeriod
import com.movix.tv.data.tmdb.CatalogRepository
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.Badge
import com.movix.tv.ui.components.Loading
import com.movix.tv.ui.components.LocalTitleMenu
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.PosterCard
import com.movix.tv.ui.components.Spinner
import com.movix.tv.ui.components.TabPill
import com.movix.tv.ui.components.TmdbImage
import com.movix.tv.ui.components.focusBrackets
import com.movix.tv.ui.components.focusProgress
import com.movix.tv.ui.components.focusScale
import com.movix.tv.ui.components.pressProgress
import com.movix.tv.ui.components.pressScale
import com.movix.tv.ui.components.rememberAgeLimit
import com.movix.tv.ui.components.stars
import com.movix.tv.ui.home.ContentStart
import com.movix.tv.ui.home.RailWidth
import com.movix.tv.ui.nav.ExplorePage
import com.movix.tv.ui.nav.Route
import com.movix.tv.ui.theme.LocalLowRam
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Carte qui n'est pas une affiche : mêmes crochets et même zoom au focus. */
@Composable
internal fun Tile(width: Dp, height: Dp, radius: Dp, onClick: () -> Unit, modifier: Modifier, content: @Composable BoxScope.() -> Unit) {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val progress = focusProgress(focused)
    val press = pressProgress(source)
    Box(
        modifier
            .zIndex(if (focused) 1f else 0f)
            .pressScale(press)
            .focusScale(progress)
            .focusBrackets { progress.value }
            .clickable(interactionSource = source, indication = null, onClick = onClick)
            .size(width, height)
            .clip(RoundedCornerShape(radius))
            .background(MovixColors.Panel),
        content = content,
    )
}

private val PAGES: List<Triple<ExplorePage?, ImageVector, Int>> = listOf(
    Triple(ExplorePage.TOPTEN, MovixIcons.Trophy, R.string.topten_title),
    Triple(ExplorePage.SAGAS, MovixIcons.Layers, R.string.sagas_title),
    Triple(ExplorePage.CALENDAR, MovixIcons.Calendar, R.string.calendar_title),
    Triple(ExplorePage.SURPRISE, MovixIcons.Dice, R.string.surprise_title),
    Triple(null, MovixIcons.Sliders, R.string.discover_title),
    Triple(ExplorePage.CINEGRAPH, MovixIcons.Graph, R.string.cinegraph_title),
    Triple(ExplorePage.SHARED, MovixIcons.People, R.string.shared_title),
    Triple(ExplorePage.YEAR, MovixIcons.Chart, R.string.year_title),
    Triple(ExplorePage.REQUESTS, MovixIcons.ListPlus, R.string.requests_title),
)

/** Page ouverte à ce profil : ces pages n'ont pas de restriction d'âge côté serveur. */
internal fun exploreShows(page: ExplorePage?, ageLimit: Int?): Boolean = when (page) {
    ExplorePage.CINEGRAPH, ExplorePage.SHARED, ExplorePage.YEAR, ExplorePage.REQUESTS -> ageLimit == 0
    else -> true
}

/** « Explorer » : pages du site qui ne sont pas des rangées, plateformes, genres et origines. */
@Composable
fun ExploreScreen(onOpen: (Route) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    // Sans clé ou sans réseau, les pages du haut restent ouvertes.
    val providers = rememberLoad("providers", MediaType.MOVIE) { providers() }.value.orEmpty()
    val ageLimit = rememberAgeLimit()
    val pages = PAGES.filter { exploreShows(it.first, ageLimit) }
    val focus = rememberReturnFocus()
    val genres = remember(context) { MediaType.entries.associateWith { context.sortedGenres(it) } }
    fun open(filter: DiscoverFilter) = onOpen(Route.Discover(filter))
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = 60.dp)) {
        item(key = "title") { PageTitle(stringResource(R.string.nav_explore)) }
        item(key = "pages") {
            Strip(18.dp, RailWidth) {
                items(pages, key = { it.third }) { (page, icon, label) ->
                    Tile(150.dp, 95.dp, 7.dp, { if (page == null) open(DiscoverFilter()) else onOpen(Route.Explore(page)) }, focus.at("page:$page", default = page == ExplorePage.TOPTEN)) {
                        Column(Modifier.fillMaxSize().padding(14.dp), verticalArrangement = Arrangement.SpaceBetween) {
                            Image(rememberVectorPainter(icon), null, Modifier.size(24.dp), colorFilter = ColorFilter.tint(MovixColors.Red))
                            Text(stringResource(label), style = MovixType.Button.copy(fontSize = 14.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
        if (providers.isNotEmpty()) {
            item(key = "providers") {
                Section(R.string.explore_providers)
                Strip(18.dp, RailWidth) {
                    items(providers, key = { it.id }) { p ->
                        Tile(70.dp, 70.dp, 7.dp, { open(DiscoverFilter(provider = p.id)) }, focus.at("provider:${p.id}")) {
                            TmdbImage(p.logo?.let { "https://image.tmdb.org/t/p/w185$it" }, 70.dp, 70.dp, Modifier.fillMaxSize())
                        }
                    }
                }
            }
        }
        items(MediaType.entries, key = { "genres:${it.path}" }) { type ->
            Section(if (type == MediaType.MOVIE) R.string.explore_movie_genres else R.string.explore_tv_genres)
            Strip(8.dp, RailWidth) {
                items(genres.getValue(type), key = { it.first }) { (id, name) ->
                    PillButton(name, { open(DiscoverFilter(type, setOf(id))) }, focus.at("${type.path}:$id"))
                }
            }
        }
        item(key = "origins") {
            Section(R.string.explore_origins)
            Strip(8.dp, RailWidth) {
                items(DiscoverOrigin.entries, key = { it }) { origin ->
                    PillButton(stringResource(origin.label), { open(DiscoverFilter(MediaType.TV, origin = origin)) }, focus.at("origin:$origin"))
                }
            }
        }
    }
}

@Composable
private fun Section(title: Int) = Text(stringResource(title), style = MovixType.Row, modifier = Modifier.padding(start = ContentStart, top = 14.dp, bottom = 10.dp))

private val TopKind.label: Int
    get() = when (this) { TopKind.MOVIES -> R.string.nav_movies; TopKind.TV -> R.string.nav_series; TopKind.ANIME -> R.string.nav_anime }
private val TopPeriod.label: Int
    get() = when (this) {
        TopPeriod.DAY -> R.string.period_day
        TopPeriod.WEEK -> R.string.period_week
        TopPeriod.MONTH -> R.string.period_month
        TopPeriod.YEAR -> R.string.period_year
        TopPeriod.ALL -> R.string.period_all
    }

@Composable
fun TopTenScreen(openedAt: Long, onOpen: (MediaItem) -> Unit, modifier: Modifier = Modifier) {
    var kind by rememberSaveable { mutableStateOf(TopKind.MOVIES) }
    var period by rememberSaveable { mutableStateOf(TopPeriod.WEEK) }
    val limit = rememberAgeLimit()
    val limited = limit != null && limit > 0
    val top = rememberLoad("topten", openedAt, kind, period, limit) { topTen(kind, period) }
    val menu = LocalTitleMenu.current
    // Prêt avec la première réponse : au retour d'une fiche, elle est déjà là.
    val focus = rememberReturnFocus()
    val retry = rememberRetryFocus(top.failed, top.value != null, focus, "$kind")
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = 60.dp)) {
        item(key = "title") { PageTitle(stringResource(R.string.topten_title)) }
        item(key = "filters") {
            Strip(6.dp, inset = ContentStart - 12.dp) {
                items(TopKind.entries, key = { it }) { k -> TabPill(stringResource(k.label), k == kind, { kind = k }, modifier = focus.at("$k", default = k == kind)) }
                item(key = "gap") { Spacer(Modifier.width(14.dp)) }
                items(TopPeriod.entries, key = { "p$it" }) { p -> TabPill(stringResource(p.label), p == period, { period = p }, modifier = focus.at("p$p")) }
            }
        }
        val titles = top.value
        when {
            top.failed -> item(key = "failed") { Failed(R.string.topten_error, top.retry, retry, movix = true) }
            titles == null -> item(key = "loading") { Loading() }
            titles.isEmpty() -> item(key = "empty") { Note(stringResource(if (limited) R.string.age_grid_empty else R.string.topten_empty)) }
            else -> items(titles.withIndex().chunked(5), key = { row -> row.first().index }) { row ->
                Row(Modifier.padding(start = ContentStart - 12.dp, top = 14.dp, bottom = 14.dp)) {
                    row.forEach { (n, item) ->
                        Box(Modifier.width(170.dp), contentAlignment = Alignment.BottomEnd) {
                            PosterCard(TmdbImage.poster(item.posterPath), { onOpen(item) }, {}, focus.at(item.key), rank = n + 1, rankGap = 13.dp, onHold = { menu(item) })
                        }
                    }
                }
            }
        }
    }
}

private enum class Lucky(val label: Int, vararg val filters: DiscoverFilter) {
    MOVIE(R.string.badge_movie, DiscoverFilter(minRating = 6)),
    TV(R.string.badge_tv, DiscoverFilter(MediaType.TV, minRating = 6)),
    ANIME(R.string.surprise_anime, anime(MediaType.MOVIE), anime(MediaType.TV)),
}

/** Un animé, comme sur le site : film ou série d'animation avec le mot-clé « anime ». */
private fun anime(type: MediaType) = DiscoverFilter(type, setOf(16), minRating = 6, keyword = DiscoverFilter.ANIME_KEYWORD)

/** Tirage d'« Au hasard » : gardé pendant qu'une fiche est ouverte par-dessus. */
private class SurpriseViewModel(private val catalog: CatalogRepository) : ViewModel() {
    var kind by mutableStateOf(Lucky.MOVIE)
        private set
    var pick by mutableStateOf<MediaItem?>(null)
        private set
    var failed by mutableStateOf<Explore.LuckyError?>(null)
        private set
    private val pools = HashMap<Lucky, List<MediaItem>>()
    private var session: String? = null
    private var job: Job? = null

    fun open(session: String) {
        if (session == this.session) return
        this.session = session
        pools.clear()
        select(Lucky.MOVIE)
    }

    fun select(kind: Lucky) {
        this.kind = kind
        pick = null
        draw()
    }

    fun draw() {
        job?.cancel()
        failed = null
        job = viewModelScope.launch {
            val (pool, error) = pools[kind]?.takeIf { it.isNotEmpty() }?.let { it to null } ?: fill(kind.filters)
            pools[kind] = pool.drop(1)
            if (pool.isEmpty()) failed = error else pick = pool.first()
        }
    }

    /** Pages au hasard parmi les vingt premières ; un profil limité en a moins, d'où la première en secours. */
    private suspend fun fill(filters: Array<out DiscoverFilter>): Pair<List<MediaItem>, Explore.LuckyError?> {
        val found = ArrayList<List<MediaItem>?>()
        for (page in (2..20).shuffled().take(2) + 1) {
            for (filter in filters) try {
                found.add(catalog.page(filter.spec(), page).items)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                android.util.Log.w("MovixExplore", "tirage, page $page : $e")
                found.add(null)
            }
            if (Explore.lucky(found).first.size >= 30) break
        }
        return Explore.lucky(found).let { (pool, error) -> pool.shuffled() to error }
    }
}

/** Un titre tiré parmi les populaires, à ouvrir ou à relancer. */
@Composable
fun SurpriseScreen(session: String, onOpen: (MediaItem) -> Unit, modifier: Modifier = Modifier) {
    val container = LocalContext.current.container
    val catalog = container.catalog
    val values by container.store.values.collectAsStateWithLifecycle()
    val vm: SurpriseViewModel = viewModel(key = "surprise") { SurpriseViewModel(catalog) }
    remember(session) { vm.open(session) }
    val focus = rememberReturnFocus()
    val pick = vm.pick
    Box(modifier) {
        Crossfade(pick, animationSpec = tween(if (LocalLowRam.current) 0 else 220), label = "surprise") { m ->
            if (m != null) Box(Modifier.fillMaxSize()) {
                if (m.backdropPath != null) TmdbImage(TmdbImage.backdrop(m.backdropPath), 960.dp, 540.dp, Modifier.fillMaxSize())
                Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0.04f to MovixColors.Ink, 0.30f to MovixColors.Ink.copy(alpha = 0.85f), 0.66f to MovixColors.Ink.copy(alpha = 0.10f))))
                Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.55f to MovixColors.Ink.copy(alpha = 0f), 1f to MovixColors.Ink)))
                if (m.backdropPath == null) TmdbImage(TmdbImage.poster(m.posterPath), 240.dp, 360.dp, Modifier.align(Alignment.TopEnd).padding(top = 84.dp, end = 84.dp).size(240.dp, 360.dp).clip(RoundedCornerShape(7.dp)))
            }
        }
        if (pick == null && vm.failed == null) Spinner(Modifier.align(Alignment.Center))
        Column(Modifier.align(Alignment.BottomStart).padding(start = ContentStart, bottom = 68.dp)) {
            if (pick != null) {
                Badge(stringResource(if (pick.type == MediaType.TV) R.string.badge_tv else R.string.badge_movie))
                Text(pick.title, style = MovixType.Hero, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 12.dp, bottom = 10.dp).width(560.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    pick.rating?.let { Text(stars(LocalContext.current, it), style = MovixType.MetaStrong) }
                    pick.year?.let { Text(it, style = MovixType.Meta) }
                }
                Text(pick.overview, style = MovixType.Body, minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 10.dp).width(380.dp))
            }
            vm.failed?.let { Text(stringResource(if (it == Explore.LuckyError.DOWN) R.string.surprise_error else R.string.age_grid_empty), style = MovixType.Body, modifier = Modifier.padding(top = 10.dp)) }
            Spacer(Modifier.height(26.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                PillButton(stringResource(R.string.surprise_again), vm::draw, focus.at("again", default = true), icon = MovixIcons.Dice)
                Spacer(Modifier.width(10.dp))
                if (pick != null) PillButton(stringResource(R.string.action_open), { onOpen(pick) }, focus.at("open"), icon = MovixIcons.Info)
                if (pick != null && WatchMarks.canWatchlist(values, pick.toShelfEntry())) {
                    val entry = pick.toShelfEntry()
                    val listed = Shelves.has(values, Shelf.WATCHLIST, entry)
                    Spacer(Modifier.width(10.dp))
                    PillButton(
                        stringResource(if (listed) R.string.action_watchlist_remove else R.string.action_watchlist_add),
                        { container.appScope.launch { container.store.update(Shelf.WATCHLIST.key(entry.type)!!) { Shelves.toggle(it, entry) } } },
                        focus.at("list"),
                        icon = if (listed) MovixIcons.Check else MovixIcons.Plus,
                    )
                }
                Spacer(Modifier.width(28.dp))
                Lucky.entries.forEach { k ->
                    TabPill(stringResource(k.label), k == vm.kind, { vm.select(k) }, modifier = focus.at("$k"))
                    Spacer(Modifier.width(6.dp))
                }
            }
        }
    }
}
