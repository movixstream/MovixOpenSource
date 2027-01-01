package com.movix.tv.ui.explore

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.explore.SharedList
import com.movix.tv.data.local.ShelfEntry
import com.movix.tv.data.local.Shelves
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.Loading
import com.movix.tv.ui.components.LocalTitleMenu
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.PosterCard
import com.movix.tv.ui.components.TmdbImage
import com.movix.tv.ui.home.ContentStart
import com.movix.tv.ui.library.toMediaItem
import com.movix.tv.ui.profiles.AvatarFace
import com.movix.tv.ui.profiles.avatarUrl
import com.movix.tv.ui.profiles.rememberSiteHost
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import com.movix.tv.ui.theme.titleLine
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.launch

private enum class Finding { NONE, OPENING, UNKNOWN }

/** Listes publiées par les membres ; le code d'une liste reçue ouvre directement la sienne. */
@Composable
fun SharedListsScreen(openedAt: Long, onOpen: (SharedList) -> Unit, modifier: Modifier = Modifier) {
    val shared = LocalContext.current.container.sharedLists
    val load = rememberLoad("shared", openedAt) { shared.all() }
    val all = load.value
    val focus = rememberReturnFocus(ready = all != null || load.failed)
    val host = rememberSiteHost()
    val tasks = rememberCoroutineScope()
    var query by rememberSaveable { mutableStateOf("") }
    var finding by remember(query) { mutableStateOf(Finding.NONE) }
    val shown = remember(all, query) { SharedList.matching(all.orEmpty(), query) }
    // Un code reçu s'ouvre même quand le catalogue est en panne.
    val code = if ((all != null || load.failed) && shown.isEmpty()) SharedList.codeIn(query) else null
    fun find(code: String) {
        if (finding == Finding.OPENING) return
        finding = Finding.OPENING
        tasks.launch {
            try {
                val list = shared.one(code)
                query = ""
                onOpen(list)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                android.util.Log.w("MovixExplore", "liste partagée : $e")
                finding = Finding.UNKNOWN
            }
        }
    }
    LazyVerticalGrid(
        GridCells.FixedSize(258.dp),
        modifier,
        contentPadding = PaddingValues(start = ContentStart, end = 48.dp, bottom = 48.dp),
        horizontalArrangement = Arrangement.spacedBy(27.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        item(key = "top", span = { GridItemSpan(maxLineSpan) }) {
            Column(Modifier.padding(top = 40.dp)) {
                Text(stringResource(R.string.shared_title), style = MovixType.Title, modifier = Modifier.padding(bottom = 14.dp).titleLine())
                Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                    SearchField(query, { query = it }, R.string.shared_search, ready = all != null || load.failed, focus.at("field", default = all?.isEmpty() == true))
                    if (code != null) PillButton(stringResource(R.string.shared_open), { find(code) }, focus.at("open"))
                }
                when {
                    finding == Finding.UNKNOWN -> Text(stringResource(R.string.shared_unknown), style = MovixType.Body.copy(color = MovixColors.Error), modifier = Modifier.padding(top = 24.dp))
                    load.failed -> Unit
                    all == null -> Loading()
                    shown.isEmpty() -> Text(stringResource(R.string.shared_empty), style = MovixType.Body, modifier = Modifier.padding(top = 24.dp))
                }
                if (load.failed) Failed(R.string.shared_error, focus.again(load.retry), focus.at("retry", default = true), start = 0.dp, top = 22.dp, movix = true)
            }
        }
        items(shown, key = { it.code }) { l ->
            Column {
                Tile(258.dp, 94.dp, 7.dp, { onOpen(l) }, focus.at("list:${l.code}", default = l == all?.firstOrNull())) {
                    Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                        repeat(4) { n -> TmdbImage(l.items.getOrNull(n)?.poster?.let { "https://image.tmdb.org/t/p/w185$it" }, 63.dp, 94.dp, Modifier.size(63.dp, 94.dp)) }
                    }
                }
                Text(l.name, style = MovixType.CardTitle.copy(fontSize = 14.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 10.dp))
                Row(Modifier.padding(top = 5.dp), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    val style = MovixType.CardSub.copy(fontSize = 12.sp)
                    AvatarFace(avatarUrl(l.avatar, host), l.author, l.author, 18.dp)
                    Text(l.author, style = style, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    Text(say(l.items.size, R.string.shared_count_one, R.string.shared_count), style = style, maxLines = 1)
                    if (l.likes > 0) Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Image(rememberVectorPainter(MovixIcons.Thumb), null, Modifier.size(12.dp), colorFilter = ColorFilter.tint(MovixColors.Muted))
                        Text("${l.likes}", style = style, maxLines = 1)
                    }
                }
            }
        }
    }
}

@Composable
private fun say(n: Int, one: Int, many: Int): String = if (n > 1) stringResource(many, n) else stringResource(one)

/** « 6 titres · 4 films · 1 série · 1 saga » : un type absent n'est pas écrit. */
@Composable
private fun counts(all: List<ShelfEntry>): String {
    val parts = arrayListOf(say(all.size, R.string.shared_count_one, R.string.shared_count))
    val types = all.groupingBy { it.type }.eachCount()
    types["movie"]?.let { parts += say(it, R.string.saga_film_one, R.string.saga_films) }
    types["tv"]?.let { parts += say(it, R.string.shared_tv_one, R.string.shared_tv) }
    types["collection"]?.let { parts += say(it, R.string.shared_saga_one, R.string.shared_saga) }
    return parts.joinToString(" · ")
}

@Composable
fun SharedListScreen(list: SharedList, onOpen: (MediaItem) -> Unit, onOpenSaga: (Int) -> Unit, modifier: Modifier = Modifier) {
    val container = LocalContext.current.container
    val titles = remember(list) { list.titles }
    val focus = rememberReturnFocus()
    val menu = LocalTitleMenu.current
    /** `null` : pas encore demandée. */
    var copied by rememberSaveable { mutableStateOf<Boolean?>(null) }
    LazyVerticalGrid(
        GridCells.FixedSize(92.dp),
        modifier,
        contentPadding = PaddingValues(start = ContentStart, end = 48.dp, bottom = 60.dp),
        horizontalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        item(key = "top", span = { GridItemSpan(maxLineSpan) }) {
            Column(Modifier.padding(top = 40.dp, bottom = 22.dp)) {
                Text(list.name, style = MovixType.Title, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(bottom = 14.dp).titleLine())
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    AvatarFace(avatarUrl(list.avatar, rememberSiteHost()), list.author, list.author, 28.dp)
                    Text(stringResource(R.string.shared_by, list.author), style = MovixType.Meta.copy(fontSize = 14.sp), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.widthIn(max = 400.dp).padding(end = 6.dp))
                    if (titles.isNotEmpty()) Text(counts(titles), style = MovixType.Meta.copy(fontSize = 14.sp), maxLines = 1, modifier = Modifier.padding(end = 6.dp))
                    PillButton(
                        stringResource(if (copied == true) R.string.shared_copied else R.string.shared_copy),
                        {
                            if (list.name.isBlank()) copied = false
                            else if (copied != true) {
                                copied = true
                                // Portée de l'appli : la copie finit même si la page se ferme.
                                container.appScope.launch {
                                    try {
                                        container.store.update(Shelves.LISTS) { Shelves.createList(it, list.name, list.items) }
                                    } catch (e: CancellationException) {
                                        throw e
                                    } catch (e: Exception) {
                                        android.util.Log.w("MovixExplore", "copie d'une liste : $e")
                                        copied = false
                                    }
                                }
                            }
                        },
                        focus.at("copy", default = titles.isEmpty()),
                        icon = if (copied == true) MovixIcons.Check else MovixIcons.Plus,
                    )
                }
                if (copied == false) Text(stringResource(R.string.shared_copy_failed), style = MovixType.Body.copy(color = MovixColors.Error), modifier = Modifier.padding(top = 16.dp))
                if (titles.isEmpty()) Text(stringResource(R.string.shared_no_titles), style = MovixType.Body, modifier = Modifier.padding(top = 24.dp))
            }
        }
        items(titles, key = { it.key }) { e ->
            // Une saga n'a pas de menu : ses films ont le leur.
            val m = e.toMediaItem()
            Box(Modifier.padding(bottom = 28.dp)) {
                PosterCard(TmdbImage.poster(e.poster), { if (m == null) onOpenSaga(e.id) else onOpen(m) }, {}, focus.at(e.key, default = e == titles.first()), onHold = m?.let { { menu(it) } }, title = e.title)
            }
        }
    }
}
