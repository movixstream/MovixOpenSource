package com.movix.tv.ui.explore

import android.content.Context
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.explore.DiscoverFilter
import com.movix.tv.data.explore.DiscoverOrigin
import com.movix.tv.data.explore.DiscoverSort
import com.movix.tv.data.tmdb.GenrePage
import com.movix.tv.data.tmdb.Genres
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.TabPill
import com.movix.tv.ui.home.ContentStart
import com.movix.tv.ui.home.TitlePagerViewModel
import com.movix.tv.ui.home.genreLabel
import com.movix.tv.ui.home.posterGrid
import com.movix.tv.ui.home.rememberGridColumns
import com.movix.tv.ui.theme.MovixColors
import java.text.Collator
import java.time.Year

private val MediaType.label: Int get() = if (this == MediaType.MOVIE) R.string.nav_movies else R.string.nav_series

/** Genres (identifiant, nom) par ordre alphabétique, dans la langue de l'appli. */
internal fun Context.sortedGenres(type: MediaType): List<Pair<Int, String>> {
    val order = Collator.getInstance(resources.configuration.locales[0])
    return Genres.of(if (type == MediaType.MOVIE) GenrePage.MOVIES else GenrePage.SERIES)
        .mapNotNull { id -> genreLabel(id)?.let { id to getString(it) } }
        .sortedWith { a, b -> order.compare(a.second, b.second) }
}

internal val DiscoverOrigin.label: Int
    get() = when (this) {
        DiscoverOrigin.FRENCH -> R.string.origin_french
        DiscoverOrigin.AMERICAN -> R.string.origin_american
        DiscoverOrigin.BRITISH -> R.string.origin_british
        DiscoverOrigin.KOREAN -> R.string.origin_korean
        DiscoverOrigin.JAPANESE -> R.string.origin_japanese
        DiscoverOrigin.CHINESE -> R.string.origin_chinese
        DiscoverOrigin.THAI -> R.string.origin_thai
        DiscoverOrigin.TURKISH -> R.string.origin_turkish
        DiscoverOrigin.INDIAN -> R.string.origin_indian
        DiscoverOrigin.SPANISH -> R.string.origin_spanish
        DiscoverOrigin.NORDIC -> R.string.origin_nordic
    }
private val DiscoverSort.label: Int
    get() = when (this) {
        DiscoverSort.POPULAR -> R.string.sort_popular
        DiscoverSort.RATING -> R.string.sort_rating
        DiscoverSort.NEWEST -> R.string.sort_newest
        DiscoverSort.OLDEST -> R.string.sort_oldest
        DiscoverSort.VOTES -> R.string.sort_votes
    }

private enum class Part(val label: Int) {
    GENRES(R.string.filter_genres), SORT(R.string.filter_sort), YEARS(R.string.filter_years),
    RATING(R.string.filter_rating), PROVIDER(R.string.filter_provider), ORIGIN(R.string.filter_origin),
}

private class Choice(val label: String, val on: Boolean, val next: DiscoverFilter)

/** Les cinq dernières années, puis les décennies jusqu'à 1950. */
private fun yearChoices(now: Int): List<Pair<Int, Int>> =
    (now downTo now - 4).map { it to it } + (now / 10 * 10 downTo 1950 step 10).map { it to it + 9 }

/** Grille de titres choisis par filtres. [session] : une ouverture de la page, limite d'âge comprise. */
@Composable
fun DiscoverScreen(start: DiscoverFilter, session: String, onOpen: (MediaItem) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var f by rememberSaveable { mutableStateOf(start) }
    var part by rememberSaveable { mutableStateOf<Part?>(null) }
    val providers = rememberLoad("providers", f.type) { providers(f.type) }.value.orEmpty()
    val genres = remember(f.type, context) { context.sortedGenres(f.type) }
    val vm: TitlePagerViewModel = viewModel(key = "discover") { TitlePagerViewModel(context.container.catalog) }
    val grid = "$session|$f"
    remember(grid) { vm.open(grid, f.spec()) }
    val state by vm.state.collectAsStateWithLifecycle()
    val focus = rememberReturnFocus()
    val titles = state.titlesFor(grid)
    val card = rememberCardFocus(titles.items.isNotEmpty(), focus, "type")
    val restore = remember { FocusRequester() }
    val columns = rememberGridColumns()
    // La ligne des choix prend toute la largeur : Bas, depuis un bouton excentré,
    // lui préfère l'affiche juste dessous. La cible est donc donnée.
    val choicesRow = remember { FocusRequester() }
    fun button(key: String, default: Boolean = false) =
        focus.at(key, default).focusProperties { if (part != null) down = choicesRow }

    fun years(y: Pair<Int, Int>) = if (y.first == y.second) "${y.first}" else context.getString(R.string.filter_decade, y.first)
    val names = genres.filter { it.first in f.genres }.map { it.second }
    val provider = providers.firstOrNull { it.id == f.provider }?.name

    /** Valeur choisie, écrite sur le bouton ; `null` quand elle ne filtre rien. */
    fun value(p: Part): String? = when (p) {
        Part.GENRES -> if (names.size > 2) "${names[0]} +${names.size - 1}" else names.joinToString(", ").ifEmpty { null }
        Part.SORT -> f.sort.takeIf { it != DiscoverSort.POPULAR }?.let { context.getString(it.label) }
        Part.YEARS -> f.years?.let(::years)
        Part.RATING -> f.minRating.takeIf { it > 0 }?.let { "★ $it+" }
        // Absente de la liste de l'autre type : elle filtre toujours, « Effacer » doit rester.
        Part.PROVIDER -> f.provider?.let { provider ?: context.getString(p.label) }
        Part.ORIGIN -> f.origin?.let { context.getString(it.label) }
    }
    fun any(on: Boolean, next: DiscoverFilter) = listOf(Choice(context.getString(R.string.filter_any), on, next))
    fun choices(p: Part): List<Choice> = when (p) {
        Part.GENRES -> genres.map { (id, name) -> Choice(name, id in f.genres, f.copy(genres = if (id in f.genres) f.genres - id else f.genres + id)) }
        Part.SORT -> DiscoverSort.entries.map { Choice(context.getString(it.label), it == f.sort, f.copy(sort = it)) }
        Part.YEARS -> any(f.years == null, f.copy(years = null)) + yearChoices(Year.now().value).map { Choice(years(it), it == f.years, f.copy(years = it)) }
        Part.RATING -> any(f.minRating == 0, f.copy(minRating = 0)) + listOf(5, 6, 7, 8).map { Choice("★ $it+", it == f.minRating, f.copy(minRating = it)) }
        Part.PROVIDER -> any(f.provider == null, f.copy(provider = null)) + providers.map { Choice(it.name, it.id == f.provider, f.copy(provider = it.id)) }
        Part.ORIGIN -> any(f.origin == null, f.copy(origin = null)) + DiscoverOrigin.entries.map { Choice(context.getString(it.label), it == f.origin, f.copy(origin = it)) }
    }

    LazyColumn(modifier, contentPadding = PaddingValues(bottom = 80.dp)) {
        item(key = "title") { PageTitle(provider ?: names.firstOrNull() ?: stringResource(f.type.label)) }
        item(key = "filters") {
            Strip(8.dp) {
                item(key = "type") {
                    PillButton(stringResource(f.type.label), { f = f.with(if (f.type == MediaType.MOVIE) MediaType.TV else MediaType.MOVIE) }, button("type", default = true), icon = MovixIcons.Swap)
                }
                items(Part.entries, key = { it }) { p ->
                    val value = value(p)
                    PillButton(
                        value ?: stringResource(p.label), { part = if (part == p) null else p }, button("$p"),
                        trailing = if (part == p) MovixIcons.Up else MovixIcons.Down,
                        idle = if (value == null) MovixColors.Chip else MovixColors.Text.copy(alpha = 0.28f),
                    )
                }
                if (Part.entries.any { value(it) != null }) {
                    item(key = "clear") {
                        // Le bouton disparaît : le focus passe d'abord au premier.
                        PillButton(stringResource(R.string.filter_clear), { runCatching { focus.first.requestFocus() }; f = DiscoverFilter(f.type) }, button("clear"), icon = MovixIcons.Close)
                    }
                }
            }
        }
        part?.let { p ->
            item(key = "choices $p") {
                Strip(6.dp, inset = ContentStart - 12.dp, modifier = Modifier.focusRequester(choicesRow)) {
                    items(choices(p), key = { it.label }) { c -> TabPill(c.label, c.on, { f = c.next }, modifier = focus.at("$p ${c.label}")) }
                }
            }
        }
        posterGrid(
            titles = titles,
            columns = columns,
            firstRequester = null,
            restoreKey = null,
            restoreRequester = restore,
            onFocus = { index, _ -> vm.onFocus(index) },
            onOpen = onOpen,
            onRetry = {
                runCatching { focus.first.requestFocus() }
                vm.retry()
            },
            at = { if (it.key == titles.items.firstOrNull()?.key) card(it.key) else focus.at(it.key) },
        )
    }
}
