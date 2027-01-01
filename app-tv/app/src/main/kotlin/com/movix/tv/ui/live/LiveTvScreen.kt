package com.movix.tv.ui.live

import com.movix.tv.ui.components.failureText
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.live.LiveCatalog
import com.movix.tv.data.live.LiveChannel
import com.movix.tv.data.live.LiveEvent
import com.movix.tv.data.live.LiveRules
import com.movix.tv.data.local.TvKeys
import com.movix.tv.ui.components.Loading
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.PivotBringIntoViewSpec
import com.movix.tv.ui.components.TabPill
import com.movix.tv.ui.components.focusBrackets
import com.movix.tv.ui.components.focusProgress
import com.movix.tv.ui.components.focusScale
import com.movix.tv.ui.components.pressProgress
import com.movix.tv.ui.components.pressScale
import com.movix.tv.ui.components.UnknownAgeLimit
import com.movix.tv.ui.components.rememberAgeLimit
import com.movix.tv.ui.home.Message
import com.movix.tv.ui.profiles.NameField
import com.movix.tv.ui.profiles.tryFocus
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import com.movix.tv.ui.theme.titleLine
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Cinq cartes de front sur une télé, comme sur LG. */
private const val COLUMNS = 5
/** Le texte du premier onglet part de la marge, comme le titre. */
private val TabStart = (-12).dp
private val CardWidth = 148.dp
private val CardHeight = 83.dp

/** TV en direct ; masquée pour un profil limité, les chaînes n'ont pas d'âge. */
@Composable
fun LiveTvScreen(onOpen: (List<LiveChannel>, LiveChannel) -> Unit, onHome: () -> Unit, modifier: Modifier = Modifier) {
    val limit = rememberAgeLimit()
    if (limit == 0) return Channels(onOpen, modifier)
    if (limit == null) return UnknownAgeLimit()
    Box(modifier) {
        Message(stringResource(R.string.live_blocked_title), stringResource(R.string.live_blocked_body), stringResource(R.string.age_blocked_back), start = 80.dp, onAction = onHome)
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun Channels(onOpen: (List<LiveChannel>, LiveChannel) -> Unit, modifier: Modifier) {
    val context = LocalContext.current
    val container = context.container
    val values by container.store.values.collectAsStateWithLifecycle()
    val vip by container.vip.state.collectAsStateWithLifecycle()
    val vm: LiveTvViewModel = viewModel(key = "live") { LiveTvViewModel(container.live) }
    var genre by rememberSaveable { mutableStateOf<String?>(null) }
    var query by rememberSaveable { mutableStateOf("") }
    var openedKey by rememberSaveable { mutableStateOf<String?>(null) }
    val grid = rememberLazyGridState()
    val card = remember { FocusRequester() }
    val tab = remember { FocusRequester() }

    LaunchedEffect(vip.vip) { vm.loadCatalogs(vip.vip) }
    val favorites = values[LiveRules.KEY]
    val liked = remember(favorites) { LiveRules.favoriteIds(favorites) }
    val isLiked = { c: LiveChannel -> liked.isNotEmpty() && (c.id in liked || c.servers.any { it.id in liked }) }
    val chosen = values[TvKeys.LIVE_CATALOG]
    val found = vm.catalogs.orEmpty()
    val tabs = if (found.isNotEmpty() && liked.isNotEmpty()) listOf(LiveCatalog(LiveRules.FAVORITES, "")) + found else found
    val home = if (container.uiLanguage() == "en") "vavoo_united-kingdom" else "vavoo_france"
    val at = (tabs.firstOrNull { it.id == chosen } ?: tabs.firstOrNull { it.id == home } ?: tabs.firstOrNull())?.id
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(at) {
        val list = at ?: return@LaunchedEffect
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            vm.open(list, favorites)
            // Rencontres : « En direct » et le score suivent l'heure tant que la page reste ouverte.
            while (LiveRules.isEvents(list)) {
                delay(LiveTvViewModel.FRESH_MS)
                vm.open(list, favorites, again = true)
            }
        }
    }

    // Retirée des favoris, une chaîne quitte leur liste aussitôt.
    val all = remember(vm.channels, at, liked) { vm.channels.orEmpty().filter { at != LiveRules.FAVORITES || isLiked(it) } }
    val genres = remember(all) { LiveRules.genres(all) }
    val shown = remember(all, genre, query) { LiveRules.search(if (genre == null) all else all.filter { it.genre == genre }, query) }
    // Favoris à part, tant que rien ne filtre la liste.
    val first = remember(shown, liked) { if (genre == null && query.isEmpty() && at != LiveRules.FAVORITES) shown.filter(isLiked) else emptyList() }
    val others = remember(shown, first) { if (first.isEmpty()) shown else shown - first.toSet() }
    val target = openedKey?.takeIf { k -> first.any { FAVORITE + it.id == k } || shown.any { it.id == k } }
        ?: first.firstOrNull()?.let { FAVORITE + it.id } ?: shown.firstOrNull()?.id

    fun LazyGridScope.line(key: String, content: @Composable () -> Unit) = item(key = key, span = { GridItemSpan(maxLineSpan) }, contentType = key) { content() }
    fun LazyGridScope.cards(channels: List<LiveChannel>, prefix: String) = items(channels, key = { prefix + it.id }, contentType = { "channel" }) { c ->
        ChannelCard(
            c, isLiked(c),
            onClick = { openedKey = prefix + c.id; onOpen(shown.filter { it.playable }, c) },
            onHold = { container.appScope.launch { container.store.update(LiveRules.KEY) { LiveRules.toggleFavorite(it, c) } } },
            modifier = if (prefix + c.id == target) Modifier.focusRequester(card) else Modifier,
        )
    }

    // Sous le titre et les onglets : sur la première rangée de chaînes, ils restent entiers.
    val density = LocalDensity.current
    val pivot = remember(density) { PivotBringIntoViewSpec(with(density) { 200.dp.toPx() }) }
    CompositionLocalProvider(LocalBringIntoViewSpec provides pivot) {
        LazyVerticalGrid(
            GridCells.Fixed(COLUMNS), modifier.fillMaxSize(), grid,
            contentPadding = PaddingValues(start = 24.dp, end = 48.dp, top = 38.dp, bottom = 60.dp),
            horizontalArrangement = Arrangement.spacedBy(22.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            line("title") {
                // Hauteur du champ, présent ou non : le titre reste à 40 dp du haut.
                Row(Modifier.heightIn(min = 46.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(stringResource(R.string.nav_live), style = MovixType.Title, modifier = Modifier.weight(1f).titleLine())
                    if (all.isNotEmpty()) Box(Modifier.width(260.dp)) { NameField(query, { query = it }, stringResource(R.string.live_search)) }
                }
            }
            // 14 dp entre deux lignes ; 22 sous les onglets et entre les rangées, 18 sous le titre d'une rangée.
            line("catalogs") {
                LazyRow(Modifier.offset(x = TabStart).padding(bottom = if (genres.size > 1) 0.dp else 8.dp).focusRestorer(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(tabs, key = { it.id }) { c ->
                        TabPill(catalogName(context, c.id, c.name), c.id == at, onClick = {
                            if (c.id != at) {
                                genre = null
                                query = ""
                                // Clé propre à la télé : la synchro n'a pas à la voir.
                                container.appScope.launch { container.store.writeAll(mapOf(TvKeys.LIVE_CATALOG to c.id)) }
                            }
                        }, modifier = if (c.id == at) Modifier.focusRequester(tab) else Modifier)
                    }
                }
            }
            if (genres.size > 1) line("genres") {
                LazyRow(Modifier.offset(x = TabStart).padding(bottom = 8.dp).focusRestorer(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    items(listOf<String?>(null) + genres, key = { it.orEmpty() }) { g ->
                        TabPill(if (g == null) stringResource(R.string.live_genre_all) else genreName(context, g), g == genre, { genre = g })
                    }
                }
            }
            when {
                vm.failed -> line("failed") { Failed { vm.retry(favorites) } }
                vm.channels == null -> line("loading") { Loading() }
                shown.isEmpty() -> line("empty") {
                    Text(
                        stringResource(
                            when {
                                at != null && LiveRules.isEvents(at) -> R.string.live_empty_events
                                else -> R.string.live_empty
                            },
                        ),
                        style = MovixType.Body,
                    )
                }
            }
            if (all.isNotEmpty() && liked.isEmpty() && at != null && !LiveRules.isEvents(at)) line("hint") {
                Row(Modifier.padding(bottom = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Image(rememberVectorPainter(MovixIcons.Star), null, Modifier.size(13.dp), colorFilter = ColorFilter.tint(MovixColors.Muted))
                    Text(stringResource(R.string.live_hint), style = MovixType.Meta)
                }
            }
            if (first.isNotEmpty()) {
                line("favorites") { Heading(R.string.live_favorites, first.size) }
                cards(first, FAVORITE)
                if (others.isNotEmpty()) line("others") { Heading(R.string.live_others, others.size) }
            }
            cards(others, "")
        }
    }

    // Dernier favori retiré depuis leur liste : elle disparaît, la liste de départ s'ouvre.
    LaunchedEffect(liked.isEmpty()) { if (liked.isEmpty() && chosen == LiveRules.FAVORITES && found.isNotEmpty()) { delay(32); tab.tryFocus() } }
    // À l'arrivée, l'onglet choisi ; au retour d'une chaîne, sa carte.
    val ready = if (openedKey == null) tabs.isNotEmpty() else shown.isNotEmpty()
    var focused by remember { mutableStateOf(false) }
    LaunchedEffect(ready) {
        if (!ready || focused) return@LaunchedEffect
        focused = true
        delay(32)
        if (openedKey == null || !card.tryFocus()) tab.tryFocus()
    }
}

/** Titre d'une rangée et nombre de ses chaînes. */
@Composable
private fun Heading(title: Int, count: Int) = Row(Modifier.padding(bottom = 4.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
    Text(stringResource(title), style = MovixType.Row, modifier = Modifier.alignByBaseline())
    Text("$count", style = MovixType.Meta, modifier = Modifier.alignByBaseline())
}

/** Clé d'une carte de la rangée « Favoris ». */
private const val FAVORITE = "favori:"

@Composable
private fun Failed(onRetry: () -> Unit) {
    val retry = remember { FocusRequester() }
    Column(Modifier.width(520.dp)) {
        Text(stringResource(R.string.live_error_title), style = MovixType.Panel)
        Text(failureText(LocalContext.current, movix = true), style = MovixType.Body, modifier = Modifier.padding(top = 6.dp, bottom = 14.dp))
        PillButton(stringResource(R.string.action_retry), onRetry, Modifier.focusRequester(retry))
    }
    LaunchedEffect(Unit) { delay(32); retry.tryFocus() }
}

/** Logo de la chaîne ; sans logo, ou s'il est introuvable, son nom. Appui long : favori. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ChannelCard(c: LiveChannel, liked: Boolean, onClick: () -> Unit, onHold: () -> Unit, modifier: Modifier) {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val progress = focusProgress(focused)
    val press = pressProgress(source)
    var missing by remember(c.logo) { mutableStateOf(c.logo == null) }
    Column(modifier.zIndex(if (focused) 1f else 0f).padding(bottom = 8.dp).width(CardWidth).alpha(if (c.playable) 1f else 0.45f)) {
        Box(
            Modifier.pressScale(press).focusScale(progress).focusBrackets { progress.value }
                .combinedClickable(
                    interactionSource = source, indication = null,
                    onLongClick = onHold.takeIf { c.event == null }, onClick = { if (c.playable) onClick() },
                )
                .size(CardWidth, CardHeight).clip(RoundedCornerShape(7.dp)).background(MovixColors.Panel),
            contentAlignment = Alignment.Center,
        ) {
            if (missing) {
                // Rencontre : l'icône du sport au-dessus du nom, comme sur le site.
                if (c.event != null) Column(Modifier.padding(10.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(c.event.emoji, style = MovixType.Panel.copy(fontSize = 20.sp, lineHeight = 24.sp), modifier = Modifier.alpha(0.6f).padding(bottom = 4.dp))
                    Text(c.name, style = MovixType.Panel.copy(fontSize = 14.sp, lineHeight = 17.sp, textAlign = TextAlign.Center), maxLines = 2, overflow = TextOverflow.Ellipsis)
                } else Text(c.name, style = MovixType.Panel.copy(fontSize = 18.sp, lineHeight = 20.sp, textAlign = TextAlign.Center), maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(10.dp))
            } else {
                AsyncImage(c.logo, null, Modifier.fillMaxSize().padding(10.dp), contentScale = ContentScale.Fit, onError = { missing = true })
            }
            if (liked) Image(rememberVectorPainter(MovixIcons.StarFull), null, Modifier.align(Alignment.TopEnd).padding(6.dp).size(13.dp), colorFilter = ColorFilter.tint(MovixColors.Star))
        }
        Spacer(Modifier.height(8.dp))
        Text(c.name, style = MovixType.CardTitle.copy(color = if (focused) MovixColors.Text else MovixColors.Muted), maxLines = if (c.event != null) 2 else 1, overflow = TextOverflow.Ellipsis)
        c.event?.let { e ->
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                if (e.live) Text(listOfNotNull(stringResource(R.string.live_now), e.score).joinToString(" "), style = MovixType.CardSub.copy(color = MovixColors.Red))
                else kickoff(e)?.let { Text(it, style = MovixType.CardSub) }
                Text(e.competition, style = MovixType.CardSub, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

/** « 21:00 », ou « 3 janv. 21:00 » un autre jour. */
@Composable
private fun kickoff(e: LiveEvent): String? {
    val locale = LocalContext.current.resources.configuration.locales[0]
    val at = Instant.ofEpochMilli(e.start ?: return null).atZone(ZoneId.systemDefault())
    return at.format(DateTimeFormatter.ofPattern(if (at.toLocalDate() == LocalDate.now()) "HH:mm" else "d MMM HH:mm", locale))
}
