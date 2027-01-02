package com.movix.tv.ui.live

import android.view.SurfaceView
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.live.LiveChannel
import com.movix.tv.data.live.LiveRules
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.Spinner
import com.movix.tv.ui.home.PlaybackActivity
import com.movix.tv.ui.player.Chip
import com.movix.tv.ui.player.CircleButton
import com.movix.tv.ui.profiles.tryFocus
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val HIDE_AFTER_MS = 5_000L

private enum class LivePanel { CHANNELS, SERVERS }

/**
 * Chaîne plein écran ; [channels] : la liste d'où elle vient, pour zapper.
 * Commandes cachées, la première touche les montre ; CH+ et CH− changent de chaîne.
 */
@Composable
fun LivePlayerScreen(channels: List<LiveChannel>, first: LiveChannel, onExit: () -> Unit) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    val c = remember { LiveController(container, scope, channels, first) }
    DisposableEffect(Unit) { PlaybackActivity.begin(); onDispose { PlaybackActivity.end(); c.release() } }
    val values by container.store.values.collectAsStateWithLifecycle()
    val liked = remember(values[LiveRules.KEY]) { LiveRules.favoriteIds(values[LiveRules.KEY]) }
    val isLiked = { ch: LiveChannel -> ch.id in liked || ch.servers.any { it.id in liked } }

    var controls by remember { mutableStateOf(true) }
    var panel by remember { mutableStateOf<LivePanel?>(null) }
    var lastKey by remember { mutableLongStateOf(0L) }
    val root = remember { FocusRequester() }
    val main = remember { FocusRequester() }

    LifecycleEventEffect(Lifecycle.Event.ON_START) { c.resume() }
    LifecycleEventEffect(Lifecycle.Event.ON_STOP) { c.suspend() }
    // Veille sans onStop ni onStart (appli restée au premier plan) : même chose.
    LaunchedEffect(c) { container.sleeps.collect { c.suspend() } }
    LaunchedEffect(c) { container.wakeups.collect { if (container.inForeground) c.resume() } }

    val playing = c.phase == LivePhase.PLAYING
    // En pause, les commandes restent visibles.
    val visible = controls || (playing && c.paused)
    LaunchedEffect(controls, lastKey, playing, c.paused, panel) {
        if (controls && playing && !c.paused && panel == null) { delay(HIDE_AFTER_MS); controls = false }
    }
    LaunchedEffect(visible, panel, c.phase) {
        delay(16)
        if (panel == null && !((playing && visible || c.phase == LivePhase.FAILED) && main.tryFocus())) root.tryFocus()
    }

    // Bouton « Revenir au direct » parti : le focus qu'il avait peut-être revient à la lecture.
    LaunchedEffect(c.behind) {
        if (!c.behind && playing && visible && panel == null) { delay(16); main.tryFocus() }
    }

    fun back() {
        when {
            panel != null -> panel = null
            playing && controls && !c.paused -> controls = false
            else -> onExit()
        }
    }
    // Sans focus dans l'écran ; sinon Retour passe par onPreviewKeyEvent (voir PlayerScreen).
    BackHandler { back() }

    Box(
        Modifier.fillMaxSize().background(Color.Black).focusRequester(root)
            .onPreviewKeyEvent { e ->
                if (e.key == Key.Back || e.key == Key.Escape) {
                    if (e.type == KeyEventType.KeyUp) back()
                    return@onPreviewKeyEvent true
                }
                if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                lastKey = System.nanoTime()
                when (e.key) {
                    Key.ChannelUp -> c.zap(1)
                    Key.ChannelDown -> c.zap(-1)
                    Key.MediaPlayPause -> c.toggle()
                    Key.MediaPlay -> if (c.paused) c.toggle()
                    Key.MediaPause -> if (!c.paused) c.toggle()
                    Key.MediaStop -> onExit()
                    else -> {
                        if (panel != null || !playing || visible) return@onPreviewKeyEvent false
                    }
                }
                controls = true
                true
            }
            .focusable(),
    ) {
        BoxWithConstraints(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            AndroidView(
                factory = { ctx -> SurfaceView(ctx).apply { c.player.setVideoSurfaceView(this) } },
                onRelease = { c.player.clearVideoSurfaceView(it) },
                update = { it.keepScreenOn = c.isPlaying || c.phase == LivePhase.LOADING },
                modifier = Modifier.aspectRatio(c.aspect, matchHeightConstraintsFirst = maxWidth / maxHeight > c.aspect),
            )
        }
        if (!playing) Waiting(c, main, onChannels = { panel = LivePanel.CHANNELS }, onExit)
        if (playing && c.buffering && !c.paused) Spinner(Modifier.align(Alignment.Center))
        if (playing && visible) {
            Controls(
                c, main, isLiked(c.channel),
                onStar = { container.appScope.launch { container.store.update(LiveRules.KEY) { LiveRules.toggleFavorite(it, c.channel) } } },
                onPanel = { panel = it },
            )
        }
        when (panel) {
            LivePanel.CHANNELS -> SidePanel(
                stringResource(R.string.live_channels), channels, { it.id }, channels.indexOfFirst { it.id == c.channel.id },
                onPick = { panel = null; controls = true; if (it.id != c.channel.id) c.open(it) },
            ) { _, ch, current, fg ->
                RowText(ch.name, fg)
                if (isLiked(ch)) Image(rememberVectorPainter(MovixIcons.StarFull), null, Modifier.size(15.dp), colorFilter = ColorFilter.tint(MovixColors.Star))
                if (current) Text(
                    stringResource(R.string.live_on_screen), style = MovixType.Badge.copy(fontSize = 10.sp, color = Color.White),
                    modifier = Modifier.background(MovixColors.Red, RoundedCornerShape(4.dp)).padding(horizontal = 6.dp, vertical = 1.dp),
                )
            }
            LivePanel.SERVERS -> SidePanel(
                stringResource(R.string.live_servers), c.servers, { it.id }, c.servers.indexOf(c.server),
                onPick = { panel = null; controls = true; c.choose(it) },
            ) { i, s, current, fg ->
                RowText(serverName(LocalContext.current, s, i), fg)
                if (current) Image(rememberVectorPainter(MovixIcons.Check), null, Modifier.size(16.dp), colorFilter = ColorFilter.tint(MovixColors.Red))
            }
            null -> Unit
        }
    }
}

@Composable
private fun androidx.compose.foundation.layout.RowScope.RowText(text: String, color: Color) =
    Text(text, style = MovixType.Button.copy(color = color), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))

/** Nom de la chaîne pendant l'ouverture ; sans serveur qui réponde, de quoi en choisir une autre. */
@Composable
private fun Waiting(c: LiveController, main: FocusRequester, onChannels: () -> Unit, onExit: () -> Unit) {
    val failed = c.phase == LivePhase.FAILED
    // Opaque : la dernière image de la chaîne quittée ne reste pas dessous.
    Box(Modifier.fillMaxSize().background(MovixColors.Ink)) {
        Column(Modifier.padding(start = 140.dp, top = 150.dp).width(560.dp)) {
            Text(c.channel.name, style = MovixType.Title, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Text(stringResource(if (failed && c.opened) R.string.live_unreadable else if (failed) R.string.live_failed else R.string.live_loading), style = MovixType.Body, modifier = Modifier.padding(top = 14.dp, bottom = 18.dp))
            if (failed) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(stringResource(R.string.action_retry), { c.open(c.channel) }, Modifier.focusRequester(main))
                PillButton(stringResource(R.string.live_channels), onChannels, icon = MovixIcons.Menu)
                PillButton(stringResource(R.string.live_back), onExit)
            } else Spinner()
        }
    }
}

@Composable
private fun Controls(c: LiveController, main: FocusRequester, liked: Boolean, onStar: () -> Unit, onPanel: (LivePanel) -> Unit) {
    val context = LocalContext.current
    Box(Modifier.fillMaxSize()) {
        Box(Modifier.fillMaxWidth().height(120.dp).background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.75f), Color.Transparent))))
        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(130.dp).background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.88f)))))
        Column(Modifier.padding(start = 48.dp, top = 24.dp)) {
            Text(origin(context, c.channel), style = MovixType.Kicker)
            Spacer(Modifier.height(4.dp))
            Text(c.channel.name, style = MovixType.Panel.copy(fontSize = 20.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(start = 48.dp, end = 48.dp, bottom = 16.dp).height(48.dp)) {
            Row(Modifier.align(Alignment.CenterStart), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                Chip(stringResource(R.string.live_now), MovixColors.Red)
                c.quality?.let { Chip(it) }
                if (c.behind) PillButton(stringResource(R.string.live_back_to_live), c::live, Modifier.padding(start = 4.dp))
            }
            Row(Modifier.align(Alignment.Center), horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                CircleButton(MovixIcons.Down, { c.zap(-1) }, description = stringResource(R.string.live_previous))
                CircleButton(if (c.paused) MovixIcons.Play else MovixIcons.Pause, c::toggle, Modifier.focusRequester(main), size = 48)
                CircleButton(MovixIcons.Up, { c.zap(1) }, description = stringResource(R.string.live_next))
            }
            Row(Modifier.align(Alignment.CenterEnd), horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (c.channel.event == null) CircleButton(if (liked) MovixIcons.StarFull else MovixIcons.Star, onStar, description = stringResource(R.string.live_favorites), tint = MovixColors.Star.takeIf { liked })
                CircleButton(MovixIcons.Menu, { onPanel(LivePanel.CHANNELS) }, description = stringResource(R.string.live_channels))
                if (c.servers.size > 1) CircleButton(MovixIcons.Gear, { onPanel(LivePanel.SERVERS) }, description = stringResource(R.string.live_servers))
            }
        }
    }
}

/** Panneau de droite ; il s'ouvre sur la ligne en cours, et garde le focus. */
@Composable
private fun <T> SidePanel(
    title: String,
    items: List<T>,
    key: (T) -> String,
    current: Int,
    onPick: (T) -> Unit,
    row: @Composable androidx.compose.foundation.layout.RowScope.(index: Int, item: T, current: Boolean, color: Color) -> Unit,
) {
    val requester = remember { FocusRequester() }
    val start = current.coerceAtLeast(0)
    val state = rememberLazyListState((start - 3).coerceAtLeast(0))
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f))) {
        Column(Modifier.align(Alignment.CenterEnd).fillMaxHeight().width(300.dp).background(MovixColors.Panel.copy(alpha = 0.97f)).padding(top = 28.dp)) {
            Text(title, style = MovixType.Panel, modifier = Modifier.padding(start = 22.dp, bottom = 10.dp))
            LazyColumn(state = state, contentPadding = PaddingValues(start = 22.dp, end = 22.dp, bottom = 28.dp)) {
                itemsIndexed(items, key = { _, it -> key(it) }) { i, item ->
                    val source = remember { MutableInteractionSource() }
                    val focused by source.collectIsFocusedAsState()
                    Row(
                        (if (i == start) Modifier.focusRequester(requester) else Modifier)
                            // Au bout de la liste et sur les côtés, le focus ne file pas vers les boutons cachés dessous.
                            .onPreviewKeyEvent { e ->
                                e.type == KeyEventType.KeyDown && (e.key == Key.DirectionLeft || e.key == Key.DirectionRight ||
                                    (i == 0 && e.key == Key.DirectionUp) || (i == items.lastIndex && e.key == Key.DirectionDown))
                            }
                            .fillMaxWidth().padding(bottom = 4.dp).height(35.dp)
                            .background(if (focused) MovixColors.Text else if (i == current) Color.White.copy(alpha = 0.08f) else Color.Transparent, RoundedCornerShape(10.dp))
                            .clickable(interactionSource = source, indication = null) { onPick(item) }
                            .padding(horizontal = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) { row(i, item, i == current, if (focused) MovixColors.Ink else MovixColors.Text) }
                }
            }
        }
    }
    LaunchedEffect(Unit) { delay(48); requester.tryFocus() }
}
