package com.movix.tv.ui.library

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.age.TitleRef
import com.movix.tv.data.local.Shelf
import com.movix.tv.data.local.ShelfEntry
import com.movix.tv.data.local.Shelves
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.Loading
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.LocalTitleMenu
import com.movix.tv.ui.components.PosterCard
import com.movix.tv.ui.components.TabPill
import com.movix.tv.ui.components.rememberAgeAllowed
import com.movix.tv.ui.components.rememberAgeLimit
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
    val shelf = if (own != null) null else Shelf.entries.firstOrNull { it.name == chosen } ?: Shelf.WATCHLIST
    val all = remember(values, chosen) { (own?.items ?: Shelves.entries(values, shelf!!)).distinctBy { it.key } }
    val items = rememberAllowed(all)
    val filled = rememberFilled(items.orEmpty())
    var renaming by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var naming by remember { mutableStateOf(false) }
    val card = remember { FocusRequester() }
    val tab = remember { FocusRequester() }
    val tabs = rememberLazyListState()
    val menu = LocalTitleMenu.current

    // Le menu prend 60 dp : titre, texte des onglets et affiches partent de la marge commune, 84 dp.
    Column(modifier.padding(start = 12.dp, top = 40.dp)) {
        Text(own?.name ?: stringResource(shelf!!.title), style = MovixType.Title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = 12.dp, end = 48.dp, bottom = 14.dp).titleLine())
        LazyRow(Modifier.focusRestorer(tab), tabs, contentPadding = PaddingValues(end = 48.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            items(Shelf.entries, key = { it.name }) { s ->
                TabPill(stringResource(s.title), s == shelf, { chosen = s.name }, modifier = if (s == shelf) Modifier.focusRequester(tab) else Modifier)
            }
            items(lists, key = { it.id }) { l ->
                TabPill(l.name, l == own, { chosen = l.id }, modifier = if (l == own) Modifier.focusRequester(tab) else Modifier)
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
                stringResource(if (all.isNotEmpty()) R.string.age_watchlist_hidden else shelf?.empty ?: R.string.library_empty_list),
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
                        PosterCard(
                            imageUrl = TmdbImage.poster(e.poster),
                            onClick = {
                                openedKey = e.key
                                e.toMediaItem()?.let(onOpen) ?: onOpenSaga(e)
                            },
                            onFocused = {},
                            onHold = e.toMediaItem()?.let { { menu(it) } },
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
