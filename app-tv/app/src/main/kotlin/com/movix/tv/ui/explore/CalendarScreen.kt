package com.movix.tv.ui.explore

import androidx.compose.ui.graphics.vector.ImageVector
import android.content.Context
import android.text.format.DateFormat
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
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
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.explore.AnimeRelease
import com.movix.tv.data.explore.CalendarEvent
import com.movix.tv.data.explore.DueAlert
import com.movix.tv.data.explore.MovieRelease
import com.movix.tv.data.explore.ReleaseAlerts
import com.movix.tv.data.explore.readAlerts
import com.movix.tv.data.explore.Explore
import com.movix.tv.data.local.ContinueHidden
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.Loading
import com.movix.tv.ui.components.LocalTitleMenu
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PosterCard
import com.movix.tv.ui.components.TabPill
import com.movix.tv.ui.components.rememberAgeLimit
import com.movix.tv.ui.home.ContentStart
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

/** « mercredi 30 décembre », dans la langue de l'appli. */
private fun dayName(context: Context, day: String, weekday: Boolean): String {
    val locale = context.resources.configuration.locales[0]
    val pattern = DateFormat.getBestDateTimePattern(locale, if (weekday) "EEEEdMMMM" else "dMMMM")
    return LocalDate.parse(day).format(DateTimeFormatter.ofPattern(pattern, locale))
}

/** « sort aujourd’hui », « sort demain », « sort le 12 janvier ». */
fun outOn(context: Context, day: String): String = when (day) {
    Explore.day(Instant.now()) -> context.getString(R.string.alert_today)
    Explore.day(Instant.now() + Duration.ofDays(1)) -> context.getString(R.string.alert_tomorrow)
    else -> context.getString(R.string.alert_on, dayName(context, day, weekday = false))
}

private enum class Scope(val label: Int, val keep: (CalendarEvent) -> Boolean) {
    ALL(R.string.calendar_all, { true }),
    MINE(R.string.calendar_mine, { it.mine }),
    MOVIES(R.string.nav_movies, { it.type == MediaType.MOVIE }),
    SERIES(R.string.nav_series, { it.type == MediaType.TV }),
}

/** « 17:30 · Épisode 5 · VOSTFR · Reporté ». */
@Composable
private fun animeText(a: AnimeRelease): String = listOfNotNull(
    a.time, a.label, a.lang,
    if (a.delayed) stringResource(R.string.calendar_delayed) else null,
    if (a.estimated) stringResource(R.string.calendar_estimated) else null,
).filter { it.isNotEmpty() }.joinToString(" · ")

/** Trente prochains jours : titres suivis, sorties, épisodes des séries du moment et animés. */
@Composable
fun CalendarScreen(openedAt: Long, onOpen: (MediaItem) -> Unit, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    val container = context.container
    var scope by rememberSaveable { mutableStateOf(Scope.ALL) }
    val load = rememberLoad("calendar", openedAt, rememberAgeLimit()) {
        container.store.values.value.let { releases(it, ContinueHidden.read(it, container.accounts.current?.profileId)) }
    }
    val days = remember(load.value, scope) { load.value?.let { r -> Explore.calendar(r.lists.map { it.filter(scope.keep) }, r.from, r.to) } }
    val menu = LocalTitleMenu.current
    val focus = rememberReturnFocus()
    val retry = rememberRetryFocus(load.failed, load.value != null, focus, "$scope")
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = 60.dp)) {
        item(key = "title") { PageTitle(stringResource(R.string.calendar_title)) }
        item(key = "filters") {
            Strip(6.dp, inset = ContentStart - 12.dp) {
                items(Scope.entries, key = { it }) { s -> TabPill(stringResource(s.label), s == scope, { scope = s }, modifier = focus.at("$s", default = s == scope)) }
            }
        }
        val r = load.value
        if (r?.partial == true) item(key = "partial") { Note(stringResource(R.string.calendar_partial)) }
        when {
            load.failed -> item(key = "failed") { Failed(R.string.calendar_error, load.retry, retry) }
            r == null || days == null -> item(key = "loading") { Loading() }
            days.isEmpty() -> item(key = "empty") { Note(stringResource(if (scope == Scope.ALL) R.string.calendar_empty else R.string.calendar_empty_filter)) }
            else -> items(days, key = { it.first }) { (day, events) ->
                Text(
                    if (day == r.from) stringResource(R.string.calendar_today) else dayName(context, day, weekday = true).replaceFirstChar { it.uppercase() },
                    style = MovixType.Row.copy(color = if (day == r.from) MovixColors.Red else MovixColors.Text),
                    modifier = Modifier.padding(start = ContentStart, top = 14.dp, bottom = 10.dp),
                )
                Strip(18.dp) {
                    items(events, key = { it.key }) { e ->
                        val item = r.titles.getValue("${e.type.path}:${e.id}")
                        Column(Modifier.width(92.dp)) {
                            PosterCard(
                                TmdbImage.poster(item.posterPath), { onOpen(item) }, {}, focus.at("$day ${e.key}"), onHold = { menu(item) },
                                corner = if (!e.mine) null else ({
                                    Image(rememberVectorPainter(MovixIcons.MarkFull), null, Modifier.align(Alignment.TopEnd).padding(5.dp).size(16.dp), colorFilter = ColorFilter.tint(MovixColors.Red))
                                }),
                            )
                            Text(item.title, style = MovixType.CardTitle, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 9.dp))
                            Text(
                                when (e.kind) {
                                    CalendarEvent.Kind.EPISODE -> stringResource(R.string.player_episode_short, e.season!!, e.episode!!) + (e.last?.let { "–" + stringResource(R.string.episode_short, it) } ?: "")
                                    CalendarEvent.Kind.CINEMA -> stringResource(R.string.calendar_cinema)
                                    CalendarEvent.Kind.DIGITAL -> stringResource(R.string.calendar_digital)
                                    CalendarEvent.Kind.SERIES -> stringResource(R.string.calendar_series)
                                    CalendarEvent.Kind.ANIME -> animeText(e.anime!!)
                                },
                                style = MovixType.CardSub, maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
    }
}

internal const val BANNER_MS = 8_000L

/** Alertes à montrer aujourd’hui, affichées quelques secondes ; [active] : ni lecture, ni choix du profil à l'écran. */
@Composable
fun AlertBanner(active: Boolean, modifier: Modifier = Modifier) {
    val container = LocalContext.current.container
    val values by container.store.values.collectAsStateWithLifecycle()
    // Relu quand la synchro apporte les alertes posées ailleurs.
    val raw = ReleaseAlerts.KEYS.associateWith { values[it] }
    var shown by remember { mutableStateOf(emptyList<DueAlert>()) }
    // Télé laissée allumée : relu aussi au changement de jour.
    val today by produceState(LocalDate.now()) { while (true) { delay(60_000); value = LocalDate.now() } }
    LaunchedEffect(active, raw, today) {
        if (!active || raw.values.all { it == null } || shown.isNotEmpty()) return@LaunchedEffect
        // Les écritures se font hors de cet effet : elles changent `raw`, qui le relance.
        val fresh = container.appScope.async { container.alertDates.refresh() }.await()
        val now = container.store.snapshot()
        val episodes = readAlerts(now[Explore.ALERTS]).keys
        val found = raw.keys.mapNotNull { key -> now[key]?.let { key to Explore.dueAlerts(it, fresh = fresh, episodes = episodes) } }
        shown = found.flatMap { it.second.first }.sortedWith(compareBy({ it.airDate }, { it.id }))
        val writes = found.filter { (key, result) -> runCatching { Json.parseToJsonElement(now.getValue(key)) }.getOrNull() != Json.parseToJsonElement(result.second) }
        if (writes.isNotEmpty()) container.appScope.launch { writes.forEach { (key, result) -> container.store.set(key, result.second) } }
    }
    LaunchedEffect(shown) {
        if (shown.isEmpty()) return@LaunchedEffect
        delay(BANNER_MS)
        shown = emptyList()
    }
    val a = shown.firstOrNull() ?: return
    if (!active) return
    val more = shown.size - 1
    // Le site permet d’être prévenu jusqu’à sept jours avant.
    val out = outOn(LocalContext.current, a.airDate)
    val text = when (a.release) {
        null -> stringResource(R.string.alert_due, a.title, a.season ?: 1, a.episode ?: 1, out)
        MovieRelease.HOME -> stringResource(R.string.alert_due_home, a.title, out)
        MovieRelease.CINEMA -> stringResource(R.string.alert_due_cinema, a.title, out)
    } + when (more) {
        0 -> ""
        1 -> stringResource(R.string.alert_due_and_one)
        else -> stringResource(R.string.alert_due_and_more, more)
    }
    Banner(text, modifier, MovixIcons.Bell)
}

/** Message bref, en haut de l'écran. */
@Composable
internal fun Banner(text: String, modifier: Modifier = Modifier, icon: ImageVector? = null) = Row(
    modifier.padding(top = 24.dp).height(40.dp).background(MovixColors.Panel, CircleShape).padding(horizontal = 18.dp),
    verticalAlignment = Alignment.CenterVertically,
    horizontalArrangement = Arrangement.spacedBy(9.dp),
) {
    if (icon != null) Image(rememberVectorPainter(icon), null, Modifier.size(16.dp), colorFilter = ColorFilter.tint(MovixColors.Red))
    Text(text, style = MovixType.Button, maxLines = 1, overflow = TextOverflow.Ellipsis)
}
