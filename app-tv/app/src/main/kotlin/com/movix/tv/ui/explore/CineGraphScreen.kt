package com.movix.tv.ui.explore

import com.movix.tv.ui.components.failureText
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredSize
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshots.Snapshot
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.cinegraph.CineEntity
import com.movix.tv.data.cinegraph.CineKind
import com.movix.tv.data.cinegraph.CineMap
import com.movix.tv.data.cinegraph.CineReason
import com.movix.tv.data.cinegraph.CineText
import com.movix.tv.data.cinegraph.CineZone
import com.movix.tv.data.cinegraph.CineZoneKind
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.Badge
import com.movix.tv.ui.components.HeaderBringIntoViewSpec
import com.movix.tv.ui.components.Loading
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.PivotBringIntoViewSpec
import com.movix.tv.ui.components.PosterCard
import com.movix.tv.ui.components.TmdbImage
import com.movix.tv.ui.components.focusBrackets
import com.movix.tv.ui.components.focusProgress
import com.movix.tv.ui.components.focusScale
import com.movix.tv.ui.components.pressProgress
import com.movix.tv.ui.components.pressScale
import com.movix.tv.ui.components.stars
import com.movix.tv.ui.home.ContentStart
import com.movix.tv.ui.home.Message
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import com.movix.tv.ui.theme.titleLine
import kotlinx.coroutines.delay

/** Hauteur où se cale la vignette choisie : le titre et la raison de sa rangée restent visibles au-dessus. */
private val RowPivot = 180.dp

/** Hauteur de la première rangée du départ : la page reste en haut tant qu'on y est. */
private val StartPivot = 240.dp

private val Top = 48.dp

/** Une couleur par raison, celles du site (`zones.ts`). */
private val CineZoneKind.color: Color
    get() = when (this) {
        CineZoneKind.TEAM, CineZoneKind.CREW -> Color(0xFFF59E0B)
        CineZoneKind.SAGA, CineZoneKind.DIRECTORS -> Color(0xFFA78BFA)
        CineZoneKind.DIRECTOR, CineZoneKind.ROLES -> Color(0xFFF43F5E)
        CineZoneKind.CAST, CineZoneKind.PARTNERS -> Color(0xFF38BDF8)
        CineZoneKind.MOOD -> Color(0xFF2DD4BF)
    }

private val CineZoneKind.icon: ImageVector
    get() = when (this) {
        CineZoneKind.TEAM, CineZoneKind.PARTNERS -> MovixIcons.People
        CineZoneKind.SAGA -> MovixIcons.Layers
        CineZoneKind.DIRECTOR, CineZoneKind.CREW -> MovixIcons.Clapper
        CineZoneKind.CAST, CineZoneKind.ROLES -> MovixIcons.Masks
        CineZoneKind.MOOD -> MovixIcons.Spark
        CineZoneKind.DIRECTORS -> MovixIcons.Camera
    }

private fun openLabel(e: CineEntity) = if (e.kind == CineKind.PERSON) R.string.cinegraph_open_person else R.string.cinegraph_open_title

@Composable
private fun rememberCineText(map: CineMap): CineText {
    val resources = LocalContext.current.resources
    return remember(map, resources) { CineText(map) { id, values -> resources.getString(id, *values) } }
}

/** Portrait rond, ou ses initiales. */
@Composable
private fun Portrait(e: CineEntity, size: Dp, modifier: Modifier = Modifier) =
    Box(modifier.requiredSize(size).clip(CircleShape).background(MovixColors.Chip), contentAlignment = Alignment.Center) {
        if (e.image != null) TmdbImage("https://image.tmdb.org/t/p/w185${e.image}", size, size, Modifier.fillMaxSize())
        else Text(e.title.split(' ').mapNotNull { it.firstOrNull()?.uppercase() }.take(2).joinToString(""), style = MovixType.Button)
    }

/** Portrait de [portrait] de large, ou affiche de [poster] de large. */
@Composable
private fun Picture(e: CineEntity, portrait: Dp, poster: Dp, modifier: Modifier = Modifier) =
    if (e.kind == CineKind.PERSON) Portrait(e, portrait, modifier)
    else TmdbImage(TmdbImage.poster(e.image), poster, poster * 1.5f, modifier.size(poster, poster * 1.5f).clip(RoundedCornerShape(7.dp)))

/** Affiche ou portrait (un peu plus large que l'affiche), nom, et la raison dans la couleur de sa zone. */
@Composable
private fun CineCard(e: CineEntity, sub: String, onClick: () -> Unit, modifier: Modifier = Modifier, color: Color = MovixColors.Muted, onFocused: () -> Unit = {}) =
    Column(Modifier.width(92.dp), horizontalAlignment = Alignment.CenterHorizontally) {
        if (e.kind == CineKind.PERSON) {
            val source = remember { MutableInteractionSource() }
            val focused by source.collectIsFocusedAsState()
            val progress = focusProgress(focused)
            LaunchedEffect(focused) { if (focused) onFocused() }
            Portrait(
                e, 96.dp,
                Modifier.padding(vertical = 21.dp).then(modifier).pressScale(pressProgress(source))
                    .focusScale(progress).focusBrackets { progress.value }
                    .clickable(interactionSource = source, indication = null, onClick = onClick),
            )
        } else {
            PosterCard(TmdbImage.poster(e.image), onClick, onFocused, modifier)
        }
        val center = MovixType.CardSub.copy(textAlign = TextAlign.Center)
        Text(e.title, style = MovixType.CardTitle.copy(textAlign = TextAlign.Center, lineHeight = center.lineHeight), maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = if (e.kind == CineKind.PERSON) 0.dp else 9.dp))
        Text(sub, style = center.copy(color = color, fontWeight = FontWeight.Medium), maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
    }

/** Choix du point de départ. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun CineGraphScreen(openedAt: Long, onOpen: (CineEntity) -> Unit, modifier: Modifier = Modifier) {
    val cinema = LocalContext.current.container.cineGraph
    var query by rememberSaveable { mutableStateOf("") }
    var typed by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(query) {
        val text = query.trim().takeIf { it.length >= 2 }.orEmpty()
        if (text.isNotEmpty() && text != typed) delay(350)
        typed = text
    }
    val load = rememberLoad("cinegraph", openedAt, typed) { if (typed.isEmpty()) cinema.trending() else cinema.search(typed) }
    val hits = load.value
    val focus = rememberReturnFocus(ready = hits != null || load.failed)
    val density = LocalDensity.current
    val pivot = remember(density) { PivotBringIntoViewSpec(with(density) { StartPivot.toPx() }) }
    CompositionLocalProvider(LocalBringIntoViewSpec provides pivot) {
        LazyVerticalGrid(
            GridCells.FixedSize(92.dp),
            modifier,
            contentPadding = PaddingValues(start = ContentStart, end = 48.dp, bottom = 60.dp),
            horizontalArrangement = Arrangement.spacedBy(22.dp),
        ) {
            item(key = "top", span = { GridItemSpan(maxLineSpan) }) {
                Column(Modifier.padding(top = 40.dp, bottom = if (typed.isEmpty()) 18.dp else 22.dp)) {
                    Text(stringResource(R.string.cinegraph_title), style = MovixType.Title, modifier = Modifier.titleLine())
                    Text(stringResource(R.string.cinegraph_hint), style = MovixType.Body.exactLines(), modifier = Modifier.padding(top = 14.dp, bottom = 14.dp))
                    SearchField(query, { query = it }, R.string.cinegraph_search, ready = hits != null || load.failed, focus.at("field", default = hits?.isEmpty() == true))
                    if (typed.isEmpty()) Text(stringResource(R.string.cinegraph_trending), style = MovixType.Row, modifier = Modifier.padding(top = 20.dp))
                }
            }
            when {
                load.failed -> item(key = "failed", span = { GridItemSpan(maxLineSpan) }) { Failed(R.string.catalog_error, focus.again(load.retry), focus.at("retry", default = true), start = 0.dp, top = 0.dp) }
                hits == null -> item(key = "loading", span = { GridItemSpan(maxLineSpan) }) { Loading() }
                hits.isEmpty() -> item(key = "none", span = { GridItemSpan(maxLineSpan) }) { Text(stringResource(R.string.cinegraph_none), style = MovixType.Body) }
                else -> items(hits, key = { it.key }) { e ->
                    Box(Modifier.padding(bottom = 22.dp)) { CineCard(e, hitText(e), { onOpen(e) }, focus.at(e.key, default = e == hits.first())) }
                }
            }
        }
    }
}

/** « Série · 2022 · ★ 8,5 » : un film et une série du même nom ne se confondent pas ; un artiste montre ses titres connus. */
@Composable
private fun hitText(e: CineEntity): String =
    if (e.kind == CineKind.PERSON) e.knownFor.orEmpty()
    else listOfNotNull(stringResource(if (e.kind == CineKind.TV) R.string.badge_tv else R.string.badge_movie), e.year, e.rating?.let { stars(LocalContext.current, it) }).joinToString(" · ")

@Composable
private fun Meta(e: CineEntity, genres: List<String> = emptyList(), modifier: Modifier = Modifier) =
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        Badge(stringResource(when (e.kind) { CineKind.PERSON -> R.string.cinegraph_artist; CineKind.TV -> R.string.badge_tv; CineKind.MOVIE -> R.string.badge_movie }))
        e.year?.let { Text(it, style = MovixType.Meta) }
        e.rating?.let { Text(stars(LocalContext.current, it), style = MovixType.MetaStrong) }
        if (genres.isNotEmpty()) Text(genres.take(2).joinToString(", "), style = MovixType.Meta, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }

/** Page qui reste en haut tant que le focus est dans [header], puis cale la vignette choisie toujours à la même hauteur. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun PivotColumn(header: @Composable ColumnScope.() -> Unit, rows: @Composable ColumnScope.() -> Unit) {
    val density = LocalDensity.current
    val inner = LocalBringIntoViewSpec.current
    val scroll = rememberScrollState()
    var headerHeight by remember { mutableIntStateOf(0) }
    val spec = remember(density, scroll) {
        with(density) {
            val top = Top.roundToPx()
            HeaderBringIntoViewSpec(
                rows = PivotBringIntoViewSpec(RowPivot.toPx()),
                scroll = { Snapshot.withoutReadObservation { scroll.value } },
                headerBottom = { Snapshot.withoutReadObservation { top + headerHeight } },
            )
        }
    }
    CompositionLocalProvider(LocalBringIntoViewSpec provides spec) {
        Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(top = Top, bottom = 48.dp)) {
            CompositionLocalProvider(LocalBringIntoViewSpec provides inner) {
                Column(Modifier.onSizeChanged { headerHeight = it.height }, content = header)
                rows()
            }
        }
    }
}

/** Un titre ou un artiste au centre, et ce qui lui est lié : une rangée par raison. [trail] : étapes qui y ont mené. */
@Composable
fun CineMapScreen(kind: CineKind, id: Int, trail: List<String>, onOpen: (CineEntity) -> Unit, onWhy: (CineMap, String) -> Unit, modifier: Modifier = Modifier) {
    val cinema = LocalContext.current.container.cineGraph
    val load = rememberLoad("cinemap", kind, id) { cinema.map(kind, id) }
    val focus = rememberReturnFocus(ready = load.value != null || load.failed)
    Box(modifier) {
        val map = load.value
        if (load.failed) Message(stringResource(R.string.cinegraph_error), failureText(LocalContext.current), stringResource(R.string.action_retry), onAction = focus.again(load.retry))
        else if (map == null) {
            Loading()
            Text(stringResource(R.string.cinegraph_loading), style = MovixType.Meta, modifier = Modifier.align(Alignment.Center).offset(y = 45.dp))
        }
        if (map == null) return@Box
        val text = rememberCineText(map)
        if (map.root.backdrop != null) CornerBackdrop(map.root.backdrop)
        PivotColumn(header = {
            Row(Modifier.padding(start = ContentStart, end = 48.dp), verticalAlignment = Alignment.CenterVertically) {
                Picture(map.root, 120.dp, 100.dp)
                Column(Modifier.padding(start = 24.dp).width(580.dp)) {
                    Text(
                        if (trail.size > 1) trail.joinToString("  ›  ") else stringResource(R.string.cinegraph_title),
                        style = MovixType.Kicker.copy(color = MovixColors.Red), maxLines = 1, overflow = TextOverflow.StartEllipsis,
                    )
                    Text(map.root.title, style = MovixType.Title, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 7.dp, bottom = 8.dp).titleLine())
                    Meta(map.root, text.genres)
                    PillButton(stringResource(openLabel(map.root)), { onOpen(map.root) }, focus.at("open", default = true).padding(top = 14.dp))
                }
            }
        }) {
            if (map.zones.isEmpty()) Note(stringResource(R.string.cinegraph_emptyMap, map.root.title))
            map.zones.forEach { zone -> key(zone.kind) { Zone(zone, map, text, focus) { onWhy(map, it) } } }
        }
    }
}

/** Une raison, à sa couleur ; le lien précis de la vignette choisie remplace la description. */
@Composable
private fun Zone(zone: CineZone, map: CineMap, text: CineText, focus: ReturnFocus, onWhy: (String) -> Unit) {
    val color = zone.kind.color
    var inside by remember { mutableStateOf(false) }
    var on by remember { mutableStateOf<String?>(null) }
    Column(
        Modifier.padding(top = 32.dp).onFocusChanged { inside = it.hasFocus }.drawBehind {
            drawRoundRect(color, Offset(64.dp.toPx(), 2.dp.toPx()), Size(3.dp.toPx(), size.height - 2.dp.toPx()), CornerRadius(1.5.dp.toPx()), alpha = if (inside) 1f else 0.35f)
        },
    ) {
        Row(Modifier.padding(start = ContentStart), horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Image(rememberVectorPainter(zone.kind.icon), null, Modifier.size(17.dp), colorFilter = ColorFilter.tint(color))
            Text(text.title(zone), style = MovixType.Panel.copy(color = color), maxLines = 1)
        }
        val item = on?.takeIf { inside }?.let(map.items::get)
        Text(
            item?.let { text.why(it).firstOrNull() } ?: text.about(zone),
            style = MovixType.Meta.copy(color = if (inside) MovixColors.Text else MovixColors.Muted), maxLines = 1, overflow = TextOverflow.Ellipsis,
            modifier = Modifier.padding(start = ContentStart, end = 48.dp, top = 3.dp, bottom = 6.dp),
        )
        Strip(18.dp) {
            items(zone.items, key = { it }) { k ->
                val i = map.items.getValue(k)
                CineCard(i.entity, text.chip(i), { onWhy(k) }, focus.at(k), color) { on = k }
            }
        }
    }
}

/** « Pourquoi c'est là ? » : le lien en image, puis en phrases. */
@Composable
fun CineWhyScreen(map: CineMap, start: String, onExplore: (CineEntity) -> Unit, onOpen: (CineEntity) -> Unit, modifier: Modifier = Modifier) {
    var shown by rememberSaveable { mutableStateOf(start) }
    val text = rememberCineText(map)
    val item = map.items.getValue(shown)
    val e = item.entity
    val color = item.zone.color
    Box(modifier) {
        key(shown) {
            val focus = rememberReturnFocus()
            PivotColumn(header = {
                Column(Modifier.padding(start = ContentStart, end = 48.dp)) {
                    Text(stringResource(R.string.cinegraph_why_title), style = MovixType.Kicker.copy(color = color))
                    Text(e.title, style = MovixType.Title, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 7.dp, bottom = 8.dp).titleLine())
                    Meta(e)
                    Row(Modifier.padding(top = 24.dp, bottom = 22.dp), verticalAlignment = Alignment.CenterVertically) {
                        Picture(map.root, 75.dp, 75.dp)
                        Line(color)
                        Column(Modifier.widthIn(max = 210.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                            val between = when (val r = item.reasons.first()) {
                                is CineReason.SameDirector -> r.people
                                is CineReason.SharedCast -> r.people
                                is CineReason.Together -> r.works
                                else -> emptyList()
                            }.take(4)
                            if (between.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy((-11).dp)) { between.forEach { Picture(it, 55.dp, 42.dp) } }
                            val word = text.link(item)
                            if (word.isNotEmpty()) Text(
                                word, style = MovixType.Button.copy(color = color, fontSize = 13.sp, lineHeight = 17.sp, textAlign = TextAlign.Center),
                                maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = if (between.isEmpty()) 0.dp else 7.dp),
                            )
                        }
                        Line(color)
                        Picture(e, 75.dp, 75.dp)
                    }
                    text.why(item).forEach { why ->
                        Row(Modifier.padding(top = 6.dp)) {
                            Spacer(Modifier.padding(top = 7.dp, end = 10.dp).size(5.dp).background(color, CircleShape))
                            Text(why, style = MovixType.Body.copy(color = MovixColors.Text, fontSize = 14.5.sp))
                        }
                    }
                    if (e.overview.isNotBlank()) Text(e.overview, style = MovixType.Body, maxLines = 3, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 12.dp).width(580.dp))
                    Row(Modifier.padding(top = 22.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        PillButton(stringResource(R.string.cinegraph_explore), { onExplore(e) }, focus.at("explore", default = true))
                        PillButton(stringResource(openLabel(e)), { onOpen(e) }, focus.at("open"))
                    }
                }
            }) {
                if (item.related.isNotEmpty()) {
                    Text(stringResource(R.string.cinegraph_why_alsoInMap), style = MovixType.Row, modifier = Modifier.padding(start = ContentStart, top = 28.dp, bottom = 4.dp))
                    Strip(18.dp) {
                        items(item.related, key = { it }) { k ->
                            val i = map.items.getValue(k)
                            CineCard(i.entity, text.chip(i), { shown = k }, focus.at(k), i.zone.color)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun Line(color: Color) =
    Spacer(Modifier.padding(horizontal = 14.dp).width(55.dp).height(3.dp).background(color.copy(alpha = 0.6f), RoundedCornerShape(1.5.dp)))
