package com.movix.tv.ui.explore

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.explore.Saga
import com.movix.tv.data.local.Shelf
import com.movix.tv.data.local.Shelves
import com.movix.tv.data.movix.PlayRequest
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.data.tmdb.TmdbNamed
import com.movix.tv.ui.components.Badge
import com.movix.tv.ui.components.IconPill
import com.movix.tv.ui.components.LocalTitleMenu
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.PosterCard
import com.movix.tv.ui.components.ProgressLine
import com.movix.tv.ui.components.SeenMark
import com.movix.tv.ui.components.TmdbImage
import com.movix.tv.ui.components.rememberAgeLimit
import com.movix.tv.ui.home.ContentStart
import com.movix.tv.ui.library.ListPicker
import com.movix.tv.ui.player.PlayTarget
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import kotlinx.coroutines.launch

@Composable
fun SagasScreen(onOpen: (Int) -> Unit, modifier: Modifier = Modifier) {
    val values by LocalContext.current.container.store.values.collectAsStateWithLifecycle()
    val load = rememberLoad("sagas", rememberAgeLimit()) { sagas() }
    val focus = rememberReturnFocus(ready = load.value != null || load.failed)
    LazyVerticalGrid(
        GridCells.FixedSize(92.dp),
        modifier,
        contentPadding = PaddingValues(start = ContentStart, end = 48.dp, bottom = 60.dp),
        horizontalArrangement = Arrangement.spacedBy(18.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        item(key = "title", span = { GridItemSpan(maxLineSpan) }) {
            Text(stringResource(R.string.sagas_title), style = MovixType.Title, modifier = Modifier.padding(top = 40.dp, bottom = 10.dp))
        }
        val sagas = load.value
        when {
            load.failed -> item(key = "failed", span = { GridItemSpan(maxLineSpan) }) { Failed(R.string.sagas_error, load.retry, focus.at("retry", default = true), start = 0.dp) }
            sagas == null -> item(key = "loading", span = { GridItemSpan(maxLineSpan) }) { Text(stringResource(R.string.grid_loading), style = MovixType.Meta) }
            else -> items(sagas, key = { it.id }) { s ->
                Column {
                    PosterCard(TmdbImage.poster(s.poster), { onOpen(s.id) }, {}, focus.at("${s.id}", default = s == sagas.first()))
                    Text(s.name, style = MovixType.CardTitle.copy(lineHeight = MovixType.CardSub.lineHeight), minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 9.dp))
                    WatchedCount(s, values)
                }
            }
        }
    }
}

@Composable
private fun WatchedCount(s: Saga, values: Map<String, String>) =
    Text(stringResource(R.string.saga_watched, s.progress(values).watched.size, s.films.size), style = MovixType.CardSub, maxLines = 1)

/** Films d'une saga dans l'ordre de sortie, cochés s'ils sont vus. */
@Composable
private fun SagaFilms(films: List<MediaItem>, watched: List<Int>, onOpen: (MediaItem) -> Unit, at: (MediaItem) -> Modifier = { Modifier }) {
    val menu = LocalTitleMenu.current
    Strip(18.dp) {
        items(films, key = { it.key }) { f ->
            Column {
                PosterCard(TmdbImage.poster(f.posterPath), { onOpen(f) }, {}, at(f), onHold = { menu(f) }, corner = if (f.id in watched) ({ SeenMark() }) else null)
                Text(f.year ?: "—", style = MovixType.CardSub, modifier = Modifier.padding(top = 7.dp))
            }
        }
    }
}

@Composable
fun SagaScreen(id: Int, onOpen: (MediaItem) -> Unit, onPlay: (PlayTarget) -> Unit, modifier: Modifier = Modifier) {
    val container = LocalContext.current.container
    val values by container.store.values.collectAsStateWithLifecycle()
    val load = rememberLoad("saga", id, rememberAgeLimit()) { saga(id) }
    val focus = rememberReturnFocus(ready = load.value != null || load.failed)
    var listing by remember { mutableStateOf(false) }
    Box(modifier) {
        val s = load.value
        if (load.failed) Column(Modifier.padding(top = 150.dp)) { Failed(R.string.saga_error, load.retry, focus.at("retry", default = true)) }
        if (s == null) return@Box
        val (watched, next) = s.progress(values)
        val film = s.films.firstOrNull { it.id == next }
        val listed = Shelves.has(values, Shelf.WATCHLIST, s.entry)
        val liked = Shelves.has(values, Shelf.FAVORITES, s.entry)
        val inList = Shelves.lists(values[Shelves.LISTS]).any { s.entry in it }
        fun toggle(shelf: Shelf) = container.appScope.launch { container.store.update(shelf.key(s.entry.type)!!) { Shelves.toggle(it, s.entry) } }
        if (listing) ListPicker(s.entry) { listing = false }
        Box(Modifier.align(Alignment.TopEnd).width(640.dp).height(400.dp)) {
            TmdbImage(TmdbImage.backdrop(s.backdrop), 640.dp, 400.dp, Modifier.fillMaxSize())
            Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to MovixColors.Ink, 0.35f to MovixColors.Ink.copy(alpha = 0.6f), 0.7f to MovixColors.Ink.copy(alpha = 0f))))
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.5f to MovixColors.Ink.copy(alpha = 0f), 0.98f to MovixColors.Ink)))
        }
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(top = 52.dp, bottom = 40.dp)) {
            Column(Modifier.padding(start = ContentStart).width(560.dp)) {
                Badge(stringResource(R.string.saga_badge))
                Text(s.name, style = MovixType.Title, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 12.dp))
                if (s.films.isNotEmpty()) {
                    Text(stringResource(R.string.saga_watched, watched.size, s.films.size), style = MovixType.Meta, modifier = Modifier.padding(top = 12.dp, bottom = 9.dp))
                    ProgressLine(watched.size.toFloat() / s.films.size, Modifier.width(210.dp).clip(RoundedCornerShape(2.dp)))
                }
                if (s.overview.isNotBlank()) Text(s.overview, style = MovixType.Body, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 10.dp).width(460.dp))
            }
            Spacer(Modifier.height(16.dp))
            Row(Modifier.padding(start = ContentStart, end = 48.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (film != null) {
                    PillButton(
                        stringResource(R.string.saga_play, film.title),
                        { onPlay(PlayTarget(PlayRequest(MediaType.MOVIE, film.id), film.title, film.backdropPath)) },
                        focus.at("play", default = true).weight(1f, fill = false),
                        icon = MovixIcons.Play,
                    )
                }
                PillButton(
                    stringResource(if (listed) R.string.action_watchlist_remove else R.string.action_watchlist_add),
                    { toggle(Shelf.WATCHLIST) },
                    focus.at("list", default = film == null),
                    icon = if (listed) MovixIcons.Check else MovixIcons.Plus,
                )
                IconPill(if (liked) MovixIcons.HeartFull else MovixIcons.Heart, stringResource(if (liked) R.string.action_favorite_remove else R.string.action_favorite_add), { toggle(Shelf.FAVORITES) }, focus.at("like"))
                IconPill(if (inList) MovixIcons.MarkFull else MovixIcons.Mark, stringResource(R.string.action_lists), { listing = true }, focus.at("lists"))
            }
            Spacer(Modifier.height(20.dp))
            SagaFilms(s.films, watched, onOpen) { focus.at(it.key) }
        }
    }
}

/** Rangée de la saga sur la fiche d'un film. */
@Composable
fun SagaRow(saga: TmdbNamed, onOpen: (MediaItem) -> Unit, onSaga: (Int) -> Unit) {
    val values by LocalContext.current.container.store.values.collectAsStateWithLifecycle()
    val s = rememberLoad("saga", saga.id, rememberAgeLimit()) { saga(saga.id) }.value
    val watched = s?.progress(values)?.watched.orEmpty()
    Row(Modifier.padding(start = ContentStart, end = 48.dp, top = 26.dp, bottom = 2.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        Text(s?.name ?: saga.name, style = MovixType.Row, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
        if (s != null) Text(stringResource(R.string.saga_watched, watched.size, s.films.size), style = MovixType.Meta)
    }
    if (s != null && s.films.size > 1) SagaFilms(s.films, watched, onOpen)
    PillButton(stringResource(R.string.saga_open), { onSaga(saga.id) }, Modifier.padding(start = ContentStart, top = 6.dp), icon = MovixIcons.Layers)
}
