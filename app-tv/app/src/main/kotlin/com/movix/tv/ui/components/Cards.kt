package com.movix.tv.ui.components

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.draw.rotate
import android.net.ConnectivityManager
import android.content.Context
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.zIndex
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.Image
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import com.movix.tv.R
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.ui.theme.Bricolage
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType

private val CardShape = RoundedCornerShape(7.dp)

/**
 * Image TMDB décodée à la taille exacte de la carte : sur 1 Go de RAM, une
 * affiche décodée en pleine taille coûte dix fois plus que nécessaire.
 */
@Composable
fun TmdbImage(url: String?, width: Dp, height: Dp, modifier: Modifier = Modifier, contentScale: ContentScale = ContentScale.Crop) {
    val context = LocalContext.current
    val density = LocalDensity.current
    val request = remember(url, width, height) {
        val w = with(density) { width.roundToPx() }
        val h = with(density) { height.roundToPx() }
        ImageRequest.Builder(context).data(url).size(w, h).build()
    }
    AsyncImage(
        model = request,
        contentDescription = null,
        contentScale = contentScale,
        modifier = modifier.background(MovixColors.Panel),
    )
}

@Composable
fun ProgressLine(ratio: Float, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(3.dp).background(MovixColors.Track)) {
        Box(Modifier.fillMaxHeight().fillMaxWidth(ratio.coerceIn(0f, 1f)).background(MovixColors.Red))
    }
}

/** Carte focusable : signale son focus (pour la bannière) et se clique à OK. */
@Composable
private fun rememberFocusable(onFocused: () -> Unit): Pair<MutableInteractionSource, Boolean> {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    LaunchedEffect(focused) { if (focused) onFocused() }
    return source to focused
}

@Composable
fun PosterCard(
    imageUrl: String?,
    onClick: () -> Unit,
    onFocused: () -> Unit,
    modifier: Modifier = Modifier,
    rank: Int? = null,
    /** Écart entre le rang et l'affiche. */
    rankGap: Dp = 2.dp,
    onHold: (() -> Unit)? = null,
    /** Titre écrit dans la carte quand l'affiche manque. */
    title: String? = null,
    /** Marque posée en haut à droite de l'affiche. */
    corner: (@Composable BoxScope.() -> Unit)? = null,
) {
    val (source, focused) = rememberFocusable(onFocused)
    val progress = focusProgress(focused)
    val press = pressProgress(source)
    // Au premier plan quand elle a le focus : sinon la carte suivante, dessinée
    // après elle, recouvre son crochet de droite.
    Row(modifier.zIndex(if (focused) 1f else 0f), verticalAlignment = Alignment.Bottom) {
        if (rank != null) {
            Text(
                rank.toString(),
                style = MovixType.Hero.copy(fontFamily = Bricolage, fontSize = 64.sp, color = MovixColors.Line),
                maxLines = 1,
                modifier = Modifier.padding(end = rankGap),
            )
        }
        Box(
            Modifier
                .pressScale(press)
                .focusScale(progress)
                .focusBrackets { progress.value }
                .combinedClickable(interactionSource = source, indication = null, onLongClick = onHold, onClick = onClick)
                .size(92.dp, 138.dp)
                .clip(RoundedCornerShape(7.dp)),
        ) {
            TmdbImage(imageUrl, 92.dp, 138.dp, Modifier.fillMaxSize())
            if (imageUrl == null && title != null) {
                Text(
                    title,
                    style = MovixType.CardTitle.copy(textAlign = TextAlign.Center),
                    maxLines = 5,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.align(Alignment.Center).padding(7.dp),
                )
            }
            corner?.invoke(this)
        }
    }
}

/** Coche d'un titre vu, en haut à droite de son image. */
@Composable
fun BoxScope.SeenMark() {
    Box(
        Modifier.align(Alignment.TopEnd).padding(7.dp).size(18.dp).background(Color(0xB30A0A0A), CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Image(rememberVectorPainter(MovixIcons.Check), null, Modifier.size(11.dp), colorFilter = ColorFilter.tint(MovixColors.Text))
    }
}

/** « Nouvelle saison », en haut de l'affiche. */
@Composable
fun BoxScope.NewSeasonMark() = Text(
    stringResource(R.string.library_new_season),
    style = MovixType.Badge.copy(fontSize = 9.5.sp, lineHeight = 14.sp, textAlign = TextAlign.Center),
    maxLines = 1,
    modifier = Modifier.align(Alignment.TopCenter).padding(4.dp).fillMaxWidth().background(Color(0xB30A0A0A), RoundedCornerShape(4.dp)).padding(vertical = 1.dp),
)

/** « À suivre » ou « Actuel » : le prochain film d'une saga, ou celui dont la fiche est ouverte. */
@Composable
fun BoxScope.SagaMark(label: Int) = Text(
    stringResource(label),
    style = MovixType.CardSub.copy(fontSize = 10.sp, lineHeight = 14.sp, fontWeight = FontWeight.Bold, color = MovixColors.Text),
    maxLines = 1,
    modifier = Modifier.align(Alignment.TopEnd).padding(6.dp).background(MovixColors.Red, CircleShape).padding(horizontal = 7.dp, vertical = 2.dp),
)

@Composable
fun LandscapeCard(
    imageUrl: String?,
    title: String,
    subtitle: String,
    ratio: Float?,
    onClick: () -> Unit,
    onFocused: () -> Unit,
    modifier: Modifier = Modifier,
    width: Dp = 178.dp,
    height: Dp = 100.dp,
    badge: String? = null,
    watched: Boolean = false,
    /** Image cachée par l'anti-spoil. */
    masked: Boolean = false,
    onHold: (() -> Unit)? = null,
) {
    val (source, focused) = rememberFocusable(onFocused)
    val progress = focusProgress(focused)
    val press = pressProgress(source)
    Column(modifier.zIndex(if (focused) 1f else 0f).width(width)) {
        Box(
            Modifier
                .pressScale(press)
                .focusScale(progress)
                .focusBrackets { progress.value }
                .combinedClickable(interactionSource = source, indication = null, onLongClick = onHold, onClick = onClick)
                .size(width, height)
                .clip(CardShape),
        ) {
            if (masked) MaskedImage() else TmdbImage(imageUrl, width, height, Modifier.fillMaxSize())
            if (badge != null) {
                Text(
                    badge,
                    style = MovixType.Badge,
                    modifier = Modifier.padding(7.dp).background(Color(0xB30A0A0A), RoundedCornerShape(4.dp)).padding(horizontal = 6.dp, vertical = 2.dp),
                )
            }
            if (watched) SeenMark()
            if (ratio != null) ProgressLine(ratio, Modifier.align(Alignment.BottomStart))
        }
        Spacer(Modifier.height(8.dp))
        Text(title, style = MovixType.CardTitle, maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (subtitle.isNotEmpty()) {
            Text(subtitle, style = MovixType.CardSub, maxLines = 2, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(top = 2.dp))
        }
    }
}

/** Bouton pilule : blanc plein au focus, texte noir. */
@Composable
fun PillButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    selected: Boolean = false,
    trailing: ImageVector? = null,
    /** Fond hors focus. */
    idle: Color = MovixColors.Chip,
    /** Faux : grisé et sans effet, mais la télécommande passe toujours dessus. */
    enabled: Boolean = true,
    /** L'action est en route. */
    busy: Boolean = false,
) {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val bg = when {
        focused -> MovixColors.Text
        else -> idle
    }
    val fg = if (!enabled) MovixColors.Dim else if (focused) MovixColors.Ink else MovixColors.Text
    val press = pressProgress(source)
    Row(
        modifier
            .pressScale(press)
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .clickable(interactionSource = source, indication = null, onClick = { if (enabled) onClick() })
            .height(36.dp)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        if (busy) Spinner(diameter = 16.dp, color = fg)
        else if (icon != null) {
            Image(rememberVectorPainter(icon), null, Modifier.size(16.dp), colorFilter = ColorFilter.tint(fg))
        }
        Text(text, style = MovixType.Button.copy(color = fg), maxLines = 1, overflow = TextOverflow.Ellipsis)
        if (trailing != null) Image(rememberVectorPainter(trailing), null, Modifier.size(12.dp), colorFilter = ColorFilter.tint(fg))
    }
}

/**
 * Bouton rond : son nom apparaît au focus, pour garder la place des autres.
 * [count] : nombre toujours affiché ; [flipped] : icône retournée.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun IconPill(icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier, count: Int? = null, flipped: Boolean = false) {
    val whole = remember { BringIntoViewRequester() }
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val press = pressProgress(source)
    val fg = if (focused) MovixColors.Ink else MovixColors.Text
    // Le nom élargit le bouton après coup : la rangée glisse pour le montrer entier.
    LaunchedEffect(focused) { if (focused) { withFrameNanos { }; whole.bringIntoView() } }
    Row(
        modifier
            .bringIntoViewRequester(whole)
            .pressScale(press)
            .clip(RoundedCornerShape(999.dp))
            .background(if (focused) MovixColors.Text else MovixColors.Chip)
            .clickable(interactionSource = source, indication = null, onClick = onClick)
            .height(36.dp)
            .padding(start = if (focused || count != null) 12.dp else 10.dp, end = if (count != null) 12.dp else if (focused) 16.dp else 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(if (focused) 8.dp else 6.dp),
    ) {
        Image(rememberVectorPainter(icon), label, Modifier.size(16.dp).rotate(if (flipped) 180f else 0f), colorFilter = ColorFilter.tint(fg))
        if (focused) Text(label, style = MovixType.Button.copy(color = fg), maxLines = 1)
        if (count != null) Text("$count", style = MovixType.Button.copy(color = if (focused) fg.copy(alpha = 0.65f) else fg), maxLines = 1)
    }
}

/** Pastille de saison : fond léger si choisie, blanche au focus. */
@Composable
fun TabPill(text: String, selected: Boolean, onClick: () -> Unit, onFocused: () -> Unit = {}, modifier: Modifier = Modifier, icon: ImageVector? = null) {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    LaunchedEffect(focused) { if (focused) onFocused() }
    val bg = when {
        focused -> MovixColors.Text
        selected -> MovixColors.Chip
        else -> Color.Transparent
    }
    val fg = when {
        focused -> MovixColors.Ink
        selected -> MovixColors.Text
        else -> MovixColors.Muted
    }
    val press = pressProgress(source)
    Row(
        modifier
            .pressScale(press)
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .clickable(interactionSource = source, indication = null, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (icon != null) Image(rememberVectorPainter(icon), null, Modifier.size(14.dp), colorFilter = ColorFilter.tint(fg))
        Text(text, style = MovixType.Button.copy(fontSize = 13.sp, color = fg), maxLines = 1)
    }
}

@Composable
fun Badge(text: String) {
    Text(
        text,
        style = MovixType.Kicker.copy(color = MovixColors.Text),
        modifier = Modifier.background(MovixColors.Chip, RoundedCornerShape(5.dp)).padding(horizontal = 7.dp, vertical = 3.dp),
    )
}

/** « 3 saisons » d'une série, « 2 h 45 » d'un film ; null si la fiche ne le dit pas. */
fun lengthText(context: Context, type: MediaType, seasons: Int, minutes: Int?): String? = when {
    type == MediaType.TV -> when (seasons) {
        0 -> null
        1 -> context.getString(R.string.season_one)
        else -> context.getString(R.string.seasons_count, seasons)
    }
    minutes == null || minutes <= 0 -> null
    minutes < 60 -> context.getString(R.string.duration_min, minutes)
    minutes % 60 == 0 -> context.getString(R.string.duration_h, minutes / 60)
    else -> context.getString(R.string.duration_hm, minutes / 60, minutes % 60)
}

/** « ★ 8,3 » ; un point en anglais. */
fun stars(context: Context, rating: Double): String = "★ " + String.format(context.resources.configuration.locales[0], "%.1f", rating)

/** « 19 épisodes » ; null si aucun n'est sorti. */
fun episodesText(context: Context, count: Int): String? = when (count) {
    0 -> null
    1 -> context.getString(R.string.episode_one)
    else -> context.getString(R.string.episodes_count, count)
}

/** Statut TMDB d'une série, avec les mots du site ; un statut inconnu reste tel quel. */
fun showStatus(context: Context, status: String): String = when (status) {
    "Returning Series" -> R.string.show_ongoing
    "Ended" -> R.string.show_ended
    "Canceled" -> R.string.show_canceled
    "In Production" -> R.string.show_in_production
    "Planned" -> R.string.show_planned
    "Pilot" -> R.string.show_pilot
    else -> null
}?.let(context::getString) ?: status

/** Trois genres au plus d'un film, deux d'une série, comme le site : « Drame, Policier ». */
fun genresText(type: MediaType, names: List<String>): String = names.take(if (type == MediaType.TV) 2 else 3).joinToString(", ")

/** Pourquoi une page ne se charge pas ; [movix] : elle vient du serveur de Movix, pas de TMDB. */
fun failureText(context: Context, movix: Boolean = false): String = context.getString(
    when {
        context.getSystemService(ConnectivityManager::class.java)?.activeNetwork == null -> R.string.error_offline
        movix -> R.string.error_server
        else -> R.string.error_body
    },
)
