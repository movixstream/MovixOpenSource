package com.movix.tv.ui.library

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.age.TitleRef
import com.movix.tv.data.inProgress
import com.movix.tv.data.local.ContinueEntry
import com.movix.tv.data.local.ContinueHidden
import com.movix.tv.data.local.Library
import com.movix.tv.data.local.Shelf
import com.movix.tv.data.local.ShelfEntry
import com.movix.tv.data.local.Shelves
import com.movix.tv.data.local.WatchMeta
import com.movix.tv.data.tidyWatchlist
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.Loading
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.NewSeasonMark
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.LocalTitleMenu
import com.movix.tv.ui.components.PosterCard
import com.movix.tv.ui.components.ProgressLine
import com.movix.tv.ui.components.TabPill
import com.movix.tv.ui.components.rememberAgeAllowed
import com.movix.tv.ui.components.rememberAgeLimit
import com.movix.tv.ui.details.HoldHint
import com.movix.tv.ui.home.ContinueMenu
import com.movix.tv.ui.home.PosterCells
import com.movix.tv.ui.profiles.ProfileIcons
import com.movix.tv.ui.profiles.tryFocus
import com.movix.tv.ui.theme.MovixType
import com.movix.tv.ui.theme.titleLine
import java.time.Instant
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch

private val Shelf.title: Int
    get() = when (this) {
        Shelf.WATCHLIST -> R.string.nav_watchlist
        Shelf.FAVORITES -> R.string.library_favorites
        Shelf.WATCHED -> R.string.library_watched
    }
private val Shelf.empty: Int
    get() = when (this) {
        Shelf.WATCHLIST -> R.string.empty_watchlist
        Shelf.FAVORITES -> R.string.library_empty_favorites
        Shelf.WATCHED -> R.string.library_empty_watched
    }
private val ShelfEntry.mediaType: MediaType? get() = MediaType.entries.firstOrNull { it.path == type }
internal fun ShelfEntry.toMediaItem() = mediaType?.let { MediaItem(id, it, title, poster, null, "", null, null) }

/** Les trois états d'un titre, puis les favoris. « En cours » n'est pas une étagère : le serveur le calcule. */
private const val IN_PROGRESS = "IN_PROGRESS"
private val TABS = Shelf.entries.map { it.name }.let { it.take(1) + IN_PROGRESS + it.drop(1) }
private fun tabTitle(tab: String) = if (tab == IN_PROGRESS) R.string.library_in_progress else Shelf.valueOf(tab).title

/** « Ma liste » : étagères et listes perso, un onglet chacune ; seulement ce que le profil peut voir. */
@Composable
fun LibraryScreen(onOpen: (MediaItem) -> Unit, onOpenSaga: (ShelfEntry) -> Unit, modifier: Modifier = Modifier) {
    val container = LocalContext.current.container
    val values by container.store.values.collectAsStateWithLifecycle()
    var chosen by rememberSaveable { mutableStateOf(Shelf.WATCHLIST.name) }
    var openedKey by rememberSaveable { mutableStateOf<String?>(null) }
    val lists = remember(values[Shelves.LISTS]) { Shelves.lists(values[Shelves.LISTS]) }
    val own = lists.firstOrNull { it.id == chosen }
    // Liste supprimée sur le site pendant qu'elle est ouverte : Ma liste.
    val shown = if (own != null) null else TABS.firstOrNull { it == chosen } ?: Shelf.WATCHLIST.name
    val profileId = container.accounts.state.collectAsStateWithLifecycle().value?.profileId
    LaunchedEffect(Unit) { container.tidyWatchlist() }
    // « En cours » et ce que la télé savait alors : marqué « Vu » ou retiré depuis, un titre en sort tout de suite.
    val loaded by produceState<Pair<List<ContinueEntry>, Map<String, String>>?>(null, shown == IN_PROGRESS, profileId) {
        value = null
        if (shown == IN_PROGRESS) value = container.inProgress() to container.store.snapshot()
    }
    val started = remember(loaded, values) {
        val hidden = ContinueHidden.read(values, profileId)
        loaded?.let { (list, before) ->
            list.filter { e ->
                (!Library.isWatched(values, e.type, e.id) || Library.isWatched(before, e.type, e.id)) && !ContinueHidden.isHidden(hidden, e.type, e.id, e.progress.timestamp)
            }
        }
    }
    val entries = remember(started) { started.orEmpty().associateBy { "${it.type.path}:${it.id}" } }
    val all = remember(values, chosen, started) {
        when (shown) {
            null -> own!!.items
            IN_PROGRESS -> started.orEmpty().map { ShelfEntry(it.id, it.type.path, it.meta?.title.orEmpty(), it.posterPath) }
            else -> Shelves.entries(values, Shelf.valueOf(shown))
        }.distinctBy { it.key }
    }
    val allowed = rememberAllowed(all)
    val items = allowed.takeUnless { shown == IN_PROGRESS && started == null }
    val filled = rememberFilled(items.orEmpty())
    var renaming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var naming by remember { mutableStateOf(false) }
    val card = remember { FocusRequester() }
    val tab = remember { FocusRequester() }
    val tabs = rememberLazyListState()
    val menu = LocalTitleMenu.current
    // Titre « En cours » dont le menu est ouvert.
    var held by remember { mutableStateOf<ContinueEntry?>(null) }
    var listing by remember { mutableStateOf<ShelfEntry?>(null) }
    held?.let { e -> ContinueMenu(e, onOpen, { listing = it }, R.string.action_retire) { held = null } }
    listing?.let { ListPicker(it) { listing = null } }
    // Un autre onglet : la carte ouverte avant n'y reprend pas le focus.
    // Titre dont le menu a été ouvert, et son voisin.
    var leaving by remember { mutableStateOf<Pair<String, String?>?>(null) }
    fun choose(tab: String) { openedKey = null; leaving = null; chosen = tab }

    // Le menu prend 60 dp : titre, texte des onglets et affiches partent de la marge commune, 84 dp.
    Column(modifier.padding(start = 12.dp, top = 40.dp)) {
        Box(Modifier.fillMaxWidth()) {
            Text(own?.name ?: stringResource(tabTitle(shown!!)), style = MovixType.Title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 12.dp, end = 48.dp, bottom = 14.dp).titleLine())
            if (shown == IN_PROGRESS && !items.isNullOrEmpty()) HoldHint(Modifier.align(Alignment.CenterEnd).padding(end = 48.dp, bottom = 14.dp))
        }
        LazyRow(Modifier.focusRestorer(tab), tabs, contentPadding = PaddingValues(end = 48.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            items(TABS, key = { it }) { s ->
                TabPill(stringResource(tabTitle(s)), s == shown, { choose(s) }, modifier = if (s == shown) Modifier.focusRequester(tab) else Modifier)
            }
            items(lists, key = { it.id }) { l ->
                TabPill(l.name, l == own, { choose(l.id) }, modifier = if (l == own) Modifier.focusRequester(tab) else Modifier)
            }
            item(key = "new") { TabPill(stringResource(R.string.list_new), false, { naming = true }, icon = MovixIcons.Plus) }
        }
        if (own != null) {
            Row(Modifier.padding(start = 12.dp, top = 14.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(stringResource(R.string.list_rename), { renaming = true }, icon = ProfileIcons.Pencil)
                PillButton(stringResource(R.string.list_delete), { deleting = true }, icon = ProfileIcons.Trash)
            }
        }
        when {
            items == null -> Loading()
            items.isEmpty() -> Text(
                stringResource(if (all.isNotEmpty()) R.string.age_watchlist_hidden else if (shown == IN_PROGRESS) R.string.library_empty_in_progress else shown?.let { Shelf.valueOf(it).empty } ?: R.string.library_empty_list),
                style = MovixType.Body, modifier = Modifier.padding(start = 12.dp, top = 22.dp),
            )
            // Chaque onglet a sa position de défilement.
            else -> key(chosen) {
                val target = items.firstOrNull { it.key == openedKey } ?: items.first()
                LazyVerticalGrid(
                    columns = PosterCells,
                    state = rememberLazyGridState(),
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(top = 22.dp, bottom = 60.dp, start = 12.dp, end = 48.dp),
                    horizontalArrangement = Arrangement.spacedBy(22.dp),
                    verticalArrangement = Arrangement.spacedBy(28.dp),
                ) {
                    items(items, key = { it.key }) { raw ->
                        val e = filled[raw.key] ?: raw
                        val now = entries[raw.key]
                        val hold: (() -> Unit)? = if (now != null) ({ held = now.copy(posterPath = e.poster, meta = now.meta ?: WatchMeta(e.title)) }) else e.toMediaItem()?.let { { menu(it) } }
                        PosterCard(
                            imageUrl = TmdbImage.poster(e.poster),
                            onClick = {
                                openedKey = e.key
                                e.toMediaItem()?.let(onOpen) ?: onOpenSaga(e)
                            },
                            onFocused = {},
                            // « Retirer » est dans ce menu.
                            onHold = hold?.let {
                                {
                                    val at = items.indexOf(raw)
                                    leaving = raw.key to (items.getOrNull(at + 1) ?: items.getOrNull(at - 1))?.key
                                    it()
                                }
                            },
                            corner = now?.let {
                                {
                                    if (it.newSeason) NewSeasonMark()
                                    if (it.ratio > 0) ProgressLine(it.ratio, Modifier.align(Alignment.BottomStart))
                                }
                            },
                            title = e.title,
                            modifier = if (raw == target) Modifier.focusRequester(card) else Modifier,
                        )
                    }
                }
            }
        }
    }

    // Arrivée sur la page : l'onglet choisi, ou la carte ouverte avant.
    val ready = items != null
    LaunchedEffect(ready) {
        if (!ready) return@LaunchedEffect
        delay(32)
        if (openedKey == null || !card.tryFocus()) tab.tryFocus()
    }

    // Retiré depuis son menu : la sélection va à l'affiche voisine, pas dans le menu de gauche.
    val window = LocalWindowInfo.current
    LaunchedEffect(items?.map { it.key }) {
        val (gone, next) = leaving ?: return@LaunchedEffect
        if (items == null || items.any { it.key == gone }) return@LaunchedEffect
        leaving = null
        openedKey = next
        snapshotFlow { window.isWindowFocused }.first { it }
        delay(32)
        if (next == null || !card.tryFocus()) tab.tryFocus()
    }

    if (naming) {
        ListNameDialog("", onClose = { naming = false }) { name ->
            val now = Instant.now()
            chosen = Shelves.newListId(now)
            container.appScope.launch { container.store.update(Shelves.LISTS) { Shelves.createList(it, name, emptyList(), now) } }
        }
    }
    if (own != null && renaming) {
        ListNameDialog(own.name, onClose = { renaming = false }) { name ->
            container.appScope.launch { container.store.update(Shelves.LISTS) { Shelves.renameList(it, own.id, name) } }
        }
    }
    var deleted by remember { mutableStateOf(false) }
    if (own != null && deleting) {
        ListDeleteDialog(own.name, onClose = { deleting = false }) {
            chosen = Shelf.WATCHLIST.name
            deleted = true
            container.appScope.launch { container.store.update(Shelves.LISTS) { Shelves.deleteList(it, own.id) } }
        }
    }
    // Le bouton « Supprimer » disparaît avec sa liste : le focus passe à l'onglet.
    LaunchedEffect(deleted) {
        if (!deleted) return@LaunchedEffect
        deleting = false
        tabs.scrollToItem(0)
        delay(100)
        tab.tryFocus()
        // En dernier : changer la clé de l'effet l'arrête.
        deleted = false
    }
}

/** Profil limité : chaque titre est vérifié avant d'apparaître (`null` : en cours) ; une saga n'a pas d'âge, elle reste masquée. */
@Composable
private fun rememberAllowed(all: List<ShelfEntry>): List<ShelfEntry>? {
    val limited = rememberAgeLimit() != 0
    val titles = remember(all, limited) { if (limited) all.filter { it.mediaType != null } else all }
    return rememberAgeAllowed(titles) { TitleRef(it.mediaType ?: MediaType.MOVIE, it.id) }
}

/** Titres et affiches qui manquent (marques posées par le serveur), lus sur TMDB quelques fiches à la fois. */
@Composable
private fun rememberFilled(items: List<ShelfEntry>): Map<String, ShelfEntry> {
    val catalog = LocalContext.current.container.catalog
    val filled = remember { mutableStateMapOf<String, ShelfEntry>() }
    LaunchedEffect(items) {
        items.filter { (it.title.isEmpty() || it.poster == null) && it.mediaType != null && it.key !in filled }.chunked(6).forEach { some ->
            coroutineScope {
                some.map { e ->
                    async {
                        try {
                            val found = catalog.info(e.mediaType!!, e.id).item
                            filled[e.key] = e.copy(title = found.title, poster = found.posterPath)
                        } catch (x: CancellationException) {
                            throw x
                        } catch (_: Exception) {
                            // Sans réseau : la carte reste sans affiche.
                        }
                    }
                }.awaitAll()
            }
        }
    }
    return filled
}
