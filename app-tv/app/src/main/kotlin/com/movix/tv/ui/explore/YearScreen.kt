package com.movix.tv.ui.explore

import java.util.Date
import java.time.Year
import java.text.DateFormat
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.explore.YearReview
import com.movix.tv.data.local.TvKeys
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.Loading
import com.movix.tv.ui.components.PosterCard
import com.movix.tv.ui.components.ProgressLine
import com.movix.tv.ui.components.TabPill
import com.movix.tv.ui.components.lengthText
import com.movix.tv.ui.home.ContentStart
import com.movix.tv.ui.home.genreLabel
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import java.time.Month
import java.time.format.TextStyle

private fun Context.time(minutes: Int): String = YearReview.amount(minutes).joinToString(" ") { (n, unit) -> "${count(n)} $unit" }

/** Dans l'ordre de `YearAnswer.needs`. */
private val NEEDS = listOf(R.string.year_need_minutes, R.string.year_need_titles, R.string.year_need_sessions, R.string.year_need_days)

private fun personaLabel(id: String): Int = when (id) {
    "horror" -> R.string.year_persona_horror
    "thriller" -> R.string.year_persona_thriller
    "romance" -> R.string.year_persona_romance
    "comedy" -> R.string.year_persona_comedy
    "scifi" -> R.string.year_persona_scifi
    "documentary" -> R.string.year_persona_documentary
    "action" -> R.string.year_persona_action
    "drama" -> R.string.year_persona_drama
    "animation" -> R.string.year_persona_animation
    "legend" -> R.string.year_persona_legend
    "marathon" -> R.string.year_persona_marathon
    "elite-1pct" -> R.string.year_persona_elite_1pct
    "night-owl" -> R.string.year_persona_night_owl
    "early-bird" -> R.string.year_persona_early_bird
    "weeb-supreme" -> R.string.year_persona_weeb_supreme
    "otaku" -> R.string.year_persona_otaku
    "critic" -> R.string.year_persona_critic
    "cinephile" -> R.string.year_persona_cinephile
    "binger" -> R.string.year_persona_binger
    "series-addict" -> R.string.year_persona_series_addict
    "explorer-elite" -> R.string.year_persona_explorer_elite
    "explorer" -> R.string.year_persona_explorer
    "snacker" -> R.string.year_persona_snacker
    "streak-machine" -> R.string.year_persona_streak_machine
    "superfan" -> R.string.year_persona_superfan
    "comfort-watcher" -> R.string.year_persona_comfort_watcher
    "omnivore" -> R.string.year_persona_omnivore
    "anime-fan" -> R.string.year_persona_anime_fan
    "movie-lover" -> R.string.year_persona_movie_lover
    "tv-enthusiast" -> R.string.year_persona_tv_enthusiast
    "live-watcher" -> R.string.year_persona_live_watcher
    else -> R.string.year_persona_default
}

/** « Mon année » : le bilan du site, sans son récit animé. */
@Composable
fun YearScreen(openedAt: Long, onOpen: (MediaItem) -> Unit, modifier: Modifier = Modifier) {
    val container = LocalContext.current.container
    val account by container.accounts.state.collectAsStateWithLifecycle()
    var year by rememberSaveable { mutableIntStateOf(YearReview.defaultYear()) }
    val values by container.store.values.collectAsStateWithLifecycle()
    val focus = rememberReturnFocus()
    val load = account?.let { a -> rememberLoad("year", openedAt, year, a.profileId) { container.asMember { container.members.year(a, year) } } }
    LazyColumn(modifier, contentPadding = PaddingValues(bottom = 48.dp)) {
        item(key = "title") { PageTitle(stringResource(R.string.year_title)) }
        item(key = "years") {
            Strip(6.dp, inset = ContentStart - 12.dp, modifier = Modifier.padding(top = 8.dp), vertical = 0.dp) {
                items(YearReview.years(), key = { it }) { y -> TabPill("$y", y == year, { year = y }, modifier = focus.at("$y", default = y == year)) }
            }
        }
        val answer = load?.value
        when {
            load == null -> item(key = "none") { Note(stringResource(R.string.year_none)) }
            load.failed -> item(key = "failed") { Failed(R.string.year_error, load.retry, movix = true) }
            answer == null -> item(key = "loading") { Loading() }
            answer.review != null -> review(answer.review, year, focus, onOpen)
            values[TvKeys.DATA_COLLECTION] == "false" -> item(key = "off") {
                Column(Modifier.padding(start = ContentStart, top = 30.dp)) {
                    Text(stringResource(R.string.year_off), style = MovixType.Panel.copy(fontSize = 19.sp))
                    Text(stringResource(R.string.year_off_body), style = MovixType.Body, modifier = Modifier.padding(top = 8.dp))
                }
            }
            else -> item(key = "empty") {
                Column(Modifier.padding(start = ContentStart, top = 30.dp)) {
                    Text(stringResource(R.string.year_empty), style = MovixType.Panel.copy(fontSize = 19.sp))
                    Text(stringResource(R.string.year_empty_body), style = MovixType.Body, modifier = Modifier.padding(top = 8.dp, bottom = 14.dp))
                    ProgressLine(answer.percent / 100f, Modifier.width(300.dp).padding(bottom = 14.dp))
                    val context = LocalContext.current
                    answer.needs.forEachIndexed { i, n ->
                        val say: (Int) -> String = { v -> if (i > 0) context.count(v) else lengthText(context, MediaType.MOVIE, 0, v) ?: context.getString(R.string.duration_min, 0) }
                        Row(Modifier.width(300.dp).padding(top = 7.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text(stringResource(NEEDS[i]), style = MovixType.Meta.copy(fontSize = 13.sp, color = MovixColors.Text))
                            Text("${say(n.have)} / ${say(n.want)}", style = MovixType.Meta.copy(fontSize = 13.sp))
                        }
                    }
                }
            }
        }
    }
}

private fun LazyListScope.review(r: YearReview, year: Int, focus: ReturnFocus, onOpen: (MediaItem) -> Unit) {
    item(key = "facts") {
        val context = LocalContext.current
        // Un très long total passe les cartes à la ligne, au lieu de les sortir de l'écran.
        FlowRow(Modifier.padding(start = ContentStart, end = 48.dp, top = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            Column(Modifier.padding(end = 20.dp).align(Alignment.CenterVertically)) {
                Text(context.time(r.minutes), style = MovixType.Title.copy(fontSize = 36.sp, lineHeight = 40.sp, color = MovixColors.Red), maxLines = 1)
                Text(stringResource(R.string.year_watched, year), style = MovixType.Meta, maxLines = 1)
                if (year == Year.now().value) Text(stringResource(R.string.year_current, DateFormat.getDateInstance(DateFormat.LONG, context.resources.configuration.locales[0]).format(Date())), style = MovixType.Meta, maxLines = 1)
            }
            Fact(context.count(r.titles), R.string.year_titles)
            r.days?.let { Fact(context.count(it), R.string.year_days) }
            r.streak?.let { Fact(context.count(it), R.string.year_streak) }
            YearReview.topPercent(r.rank)?.let { Fact(stringResource(R.string.year_top_percent, it), R.string.year_rank) }
        }
    }
    r.persona?.let { p ->
        item(key = "persona") {
            Row(Modifier.padding(start = ContentStart, top = 20.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(p.emoji, fontSize = 30.sp, lineHeight = 36.sp)
                Column {
                    Text(stringResource(personaLabel(p.id)), style = MovixType.Panel.copy(fontSize = 19.sp))
                    // Le serveur n'écrit cette phrase qu'en français.
                    if (LocalContext.current.resources.configuration.locales[0].language == "fr") Text(p.subtitle, style = MovixType.Meta)
                }
            }
        }
    }
    if (r.top.isNotEmpty()) {
        item(key = "top") {
            val context = LocalContext.current
            Text(stringResource(R.string.year_top), style = MovixType.Row, modifier = Modifier.padding(start = ContentStart, top = 24.dp, bottom = 2.dp))
            Strip(18.dp) {
                items(r.top, key = { it.item.key }) { t ->
                    Column(Modifier.width(92.dp)) {
                        PosterCard(TmdbImage.poster(t.item.posterPath), { onOpen(t.item) }, {}, focus.at(t.item.key))
                        Text(t.item.title, style = MovixType.CardTitle, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 9.dp))
                        Text(context.time(t.minutes), style = MovixType.CardSub, maxLines = 1)
                    }
                }
            }
        }
    }
    val months = r.months.any { it > 0 }
    if (months || r.genres.isNotEmpty()) item(key = "end") { MonthsAndGenres(r, months, focus.at("end")) }
}

@Composable
private fun Fact(value: String, label: Int) = Column(Modifier.widthIn(min = 129.dp).height(94.dp).background(MovixColors.Panel, RoundedCornerShape(7.dp)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
    Text(value, style = MovixType.Panel.copy(fontSize = 26.sp, lineHeight = 30.sp), maxLines = 1)
    Text(stringResource(label), style = MovixType.Meta.copy(fontSize = 12.sp, lineHeight = 15.sp), maxLines = 2)
}

/** Se choisit à la télécommande, pour que la page défile jusqu'ici. */
@Composable
private fun MonthsAndGenres(r: YearReview, months: Boolean, modifier: Modifier) {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    Row(
        Modifier.padding(start = ContentStart, end = 48.dp, top = 22.dp)
            .fillMaxWidth()
            .then(modifier)
            .background(MovixColors.Panel, RoundedCornerShape(7.dp))
            // Comme un champ : le panneau reste, son bord dit qu'il est choisi.
            .border(2.dp, if (focused) MovixColors.Text else Color.Transparent, RoundedCornerShape(7.dp))
            .focusable(interactionSource = source)
            .padding(horizontal = 20.dp, vertical = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(40.dp),
    ) {
        if (months) Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(stringResource(R.string.year_months), style = MovixType.Row)
            Months(r.months)
        }
        if (r.genres.isNotEmpty()) Column(Modifier.width(240.dp)) {
            Text(stringResource(R.string.year_genres), style = MovixType.Row, modifier = Modifier.padding(bottom = 12.dp))
            r.genres.forEach { g ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(genreLabel(g.id)?.takeIf { g.id != 0 }?.let { stringResource(it) } ?: g.name, style = MovixType.Meta.copy(fontSize = 13.sp, color = MovixColors.Text), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f, fill = false))
                    Text(stringResource(R.string.subs_percent, g.percent), style = MovixType.Meta.copy(fontSize = 13.sp))
                }
                ProgressLine(g.percent / 100f, Modifier.padding(top = 4.dp, bottom = 10.dp))
            }
        }
    }
}

private val PlotHeight = 140.dp

@Composable
private fun Months(months: List<Int>) {
    val context = LocalContext.current
    val locale = context.resources.configuration.locales[0]
    val ticks = YearReview.axis(months)
    val small = MovixType.CardSub.copy(fontSize = 10.sp, lineHeight = 12.sp)
    fun at(minutes: Int) = PlotHeight * (minutes / (ticks.last() * 60f))
    // Sous le graphique, les mois (20) ; au-dessus, la ligne du haut et son heure (1 + 2 + 12) : plus court, le trait disparaît.
    Box(Modifier.size(508.dp, PlotHeight + 35.dp)) {
        ticks.forEach { h ->
            Column(Modifier.align(Alignment.BottomStart).padding(bottom = 20.dp + at(h * 60))) {
                Text("${context.count(h)} h", style = small, modifier = Modifier.padding(bottom = 2.dp))
                Box(Modifier.fillMaxWidth().height(1.dp).background(MovixColors.Line))
            }
        }
        Row(Modifier.fillMaxSize().padding(start = 40.dp), verticalAlignment = Alignment.Bottom) {
            months.forEachIndexed { n, minutes ->
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(Modifier.size(25.dp, at(minutes)).background(MovixColors.Red, RoundedCornerShape(topStart = 3.dp, topEnd = 3.dp)))
                    Text(Month.of(n + 1).getDisplayName(TextStyle.SHORT, locale), style = small, textAlign = TextAlign.Center, maxLines = 1, modifier = Modifier.height(20.dp).padding(top = 8.dp))
                }
            }
        }
    }
}
