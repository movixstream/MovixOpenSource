package com.movix.tv.ui.explore

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.explore.RequestPage
import com.movix.tv.data.explore.TitleRequest
import com.movix.tv.data.explore.TitleRequest.Sort
import com.movix.tv.data.explore.TitleRequest.Status
import com.movix.tv.data.explore.card
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.PosterCard
import com.movix.tv.ui.components.TabPill
import com.movix.tv.ui.home.ContentStart
import com.movix.tv.ui.home.rememberGridColumns
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.launch

/** Libellé, icône et couleurs (texte, fond, bord) de l'état, ceux du site. */
private class Look(val label: Int, val icon: ImageVector, val text: Color, val back: Color, val line: Color)

private val Status.look: Look
    get() = when (this) {
        Status.PENDING -> Look(R.string.request_pending, MovixIcons.Clock, Color(0xFFFDE68A), Color(0xFF451A03), Color(0xFFF59E0B))
        Status.SEARCHING -> Look(R.string.request_searching, MovixIcons.Search, Color(0xFFBFDBFE), Color(0xFF172554), Color(0xFF3B82F6))
        Status.ADDED -> Look(R.string.request_added, MovixIcons.Check, Color(0xFFBBF7D0), Color(0xFF052E16), Color(0xFF22C55E))
        Status.REJECTED -> Look(R.string.request_rejected, MovixIcons.Close, Color(0xFFFECACA), Color(0xFF450A0A), Color(0xFFEF4444))
        Status.NOT_FOUND -> Look(R.string.request_not_found, MovixIcons.Question, Color(0xFFFED7AA), Color(0xFF431407), Color(0xFFF97316))
        Status.TOO_RECENT -> Look(R.string.request_not_found_recent, MovixIcons.Hourglass, Color(0xFFFED7AA), Color(0xFF431407), Color(0xFFF97316))
    }

/** Pastille d'état du site ; [large] : en tête d'une demande. */
@Composable
private fun StatusPill(status: Status, modifier: Modifier = Modifier, large: Boolean = false) {
    val look = status.look
    Row(
        modifier.background(look.back.copy(alpha = 0.8f), CircleShape).border(1.dp, look.line.copy(alpha = 0.3f), CircleShape)
            .padding(horizontal = if (large) 11.dp else 7.dp, vertical = if (large) 4.dp else 3.dp),
        horizontalArrangement = Arrangement.spacedBy(if (large) 5.dp else 3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Image(rememberVectorPainter(look.icon), null, Modifier.size(if (large) 13.dp else 10.dp), colorFilter = ColorFilter.tint(look.text))
        val size = if (large) 13 else 10
        Text(stringResource(look.label), style = MovixType.Button.copy(fontSize = size.sp, lineHeight = (size * 1.3f).sp, color = look.text), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun Votes(r: TitleRequest, style: TextStyle) = Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
    Image(rememberVectorPainter(if (r.voted) MovixIcons.ThumbFull else MovixIcons.Thumb), null, Modifier.size(12.dp), colorFilter = ColorFilter.tint(MovixColors.Muted))
    Text(LocalContext.current.count(r.votes), style = style, maxLines = 1)
}

/** Le serveur ne rend que l'identifiant : l'affiche et le titre viennent de TMDB. */
@Composable
private fun rememberTitle(r: TitleRequest): MediaItem {
    val catalog = LocalContext.current.container.catalog
    return produceState(card(r.tmdbId, r.type), r.type, r.tmdbId) {
        try {
            value = catalog.info(r.type, r.tmdbId).item
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("MovixExplore", "titre ${r.type.path} ${r.tmdbId} : $e")
        }
    }.value
}

/** Demandes déjà reçues ; la suite arrive quand le focus approche de la fin. */
private class RequestFeed(first: RequestPage, private val load: suspend (Int) -> RequestPage) {
    var items by mutableStateOf(first.items)
        private set
    private var more = first.more
    private var page = 1
    private var busy = false

    suspend fun next() {
        if (busy || !more) return
        busy = true
        try {
            val got = load(page + 1)
            page++
            more = got.more
            // Un vote entre deux pages décale la suivante.
            items = (items + got.items).distinctBy { it.id }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("MovixExplore", "suite des demandes : $e")
        } finally {
            busy = false
        }
    }
}

private enum class RequestScope(val label: Int) { ALL(R.string.requests_all), MADE(R.string.requests_made), VOTED(R.string.requests_voted) }

private val Sort.label get() = when (this) { Sort.VOTES -> R.string.requests_votes_desc; Sort.RECENT -> R.string.requests_date_desc }

/** Titres demandés par les membres, et l'état de ses propres demandes. */
@Composable
fun RequestsScreen(openedAt: Long, onOpen: (TitleRequest) -> Unit, modifier: Modifier = Modifier) {
    val container = LocalContext.current.container
    val account by container.accounts.state.collectAsStateWithLifecycle()
    var chosen by rememberSaveable { mutableStateOf(RequestScope.ALL) }
    var sort by rememberSaveable { mutableStateOf(Sort.VOTES) }
    var status by rememberSaveable { mutableStateOf<Status?>(null) }
    val member = account
    // Compte délié pendant que la page est ouverte : il ne reste que la liste commune.
    val scope = if (member == null) RequestScope.ALL else chosen
    val load = rememberLoad("requests", openedAt, scope, sort, status, member?.profileId) {
        val page: suspend (Int) -> RequestPage = { n ->
            if (member == null || scope == RequestScope.ALL) container.members.requests(sort, status, member?.profileId, n)
            else container.asMember { container.members.ownRequests(member, voted = scope == RequestScope.VOTED) }
        }
        RequestFeed(page(1), page)
    }
    val focus = rememberReturnFocus()
    val columns = rememberGridColumns()
    val tasks = rememberCoroutineScope()
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = 48.dp)) {
        item(key = "title") { PageTitle(stringResource(R.string.requests_title)) }
        item(key = "scope") {
            Strip(6.dp, inset = ContentStart - 12.dp, vertical = 0.dp) {
                if (member != null) {
                    items(RequestScope.entries, key = { it }) { s -> TabPill(stringResource(s.label), s == scope, { chosen = s }, modifier = focus.at("$s", default = s == RequestScope.ALL)) }
                    item(key = "gap") { Spacer(Modifier.width(12.dp)) }
                }
                if (scope == RequestScope.ALL) {
                    items(Sort.entries, key = { it }) { s -> TabPill(stringResource(s.label), s == sort, { sort = s }, modifier = focus.at("$s", default = member == null && s == Sort.VOTES)) }
                }
            }
        }
        if (scope == RequestScope.ALL) item(key = "status") {
            Strip(6.dp, inset = ContentStart - 12.dp, modifier = Modifier.padding(top = 10.dp), vertical = 0.dp) {
                items(listOf(null) + Status.entries, key = { it?.key ?: "any" }) { s ->
                    TabPill(stringResource(s?.look?.label ?: R.string.requests_any), s == status, { status = s }, modifier = focus.at("status:$s"))
                }
            }
        }
        val feed = load.value
        when {
            load.failed -> item(key = "failed") { Failed(R.string.requests_error, load.retry) }
            feed == null -> item(key = "loading") { Note(stringResource(R.string.grid_loading)) }
            feed.items.isEmpty() -> item(key = "empty") { Note(stringResource(R.string.requests_empty)) }
            else -> {
                val all = feed.items
                items(all.chunked(columns), key = { "row:${it.first().id}" }, contentType = { "row" }) { row ->
                    Row(Modifier.padding(start = ContentStart, top = 22.dp), horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                        row.forEach { r ->
                            key(r.id) {
                                RequestCard(r, focus.at("request:${r.id}"), { onOpen(r) }) {
                                    if (all.indexOf(r) >= all.size - 2 * columns) tasks.launch { feed.next() }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun RequestCard(r: TitleRequest, modifier: Modifier, onClick: () -> Unit, onFocused: () -> Unit) {
    val item = rememberTitle(r)
    Column(Modifier.width(92.dp)) {
        PosterCard(TmdbImage.poster(item.posterPath), onClick, onFocused, modifier)
        StatusPill(r.status, Modifier.padding(top = 9.dp))
        Row(Modifier.padding(top = 5.dp), horizontalArrangement = Arrangement.spacedBy(7.dp)) {
            Votes(r, MovixType.CardSub)
            r.season?.let { Text(stringResource(R.string.season_n, it), style = MovixType.CardSub, maxLines = 1, overflow = TextOverflow.Ellipsis) }
        }
    }
}

/** Une demande : son état, ce qu'en dit l'équipe, son historique. */
@Composable
fun RequestScreen(r: TitleRequest, onOpen: (MediaItem) -> Unit, modifier: Modifier = Modifier) {
    val item = rememberTitle(r)
    val focus = rememberReturnFocus()
    val locale = LocalContext.current.resources.configuration.locales[0]
    fun date(at: String) = runCatching { DateTimeFormatter.ofLocalizedDate(FormatStyle.LONG).withLocale(locale).withZone(ZoneId.systemDefault()).format(Instant.parse(at)) }.getOrNull()
    Box(modifier) {
        CornerBackdrop(item.backdropPath)
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(start = ContentStart, top = 52.dp, bottom = 48.dp).width(600.dp)) {
            StatusPill(r.status, large = true)
            Text(item.title, style = MovixType.Title, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 12.dp))
            Row(Modifier.padding(top = 12.dp, bottom = 16.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(r.season?.let { stringResource(R.string.season_n, it) } ?: stringResource(if (r.type == MediaType.MOVIE) R.string.badge_movie else R.string.request_show), style = MovixType.Meta)
                Votes(r, MovixType.Meta)
            }
            PillButton(stringResource(R.string.action_open), { onOpen(item) }, focus.at("open", default = true), icon = MovixIcons.Info)
            if (r.notes.isNotEmpty()) Text(stringResource(R.string.request_note), style = MovixType.Row, modifier = Modifier.padding(top = 22.dp))
            r.notes.take(3).forEach { Text(it, style = MovixType.Body, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 6.dp)) }
            if (r.history.isNotEmpty()) Text(stringResource(R.string.request_history), style = MovixType.Row, modifier = Modifier.padding(top = 22.dp))
            r.history.takeLast(5).reversed().forEach { h ->
                Row(Modifier.padding(top = 7.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    StatusPill(h.status)
                    h.date?.let(::date)?.let { Text(it, style = MovixType.Meta, maxLines = 1) }
                    h.reason?.let { Text(it, style = MovixType.Meta.copy(color = MovixColors.Text), maxLines = 1, overflow = TextOverflow.Ellipsis) }
                }
            }
        }
    }
}
