package com.movix.tv.ui.settings

import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.focus.onFocusChanged
import com.movix.tv.data.local.AntiSpoiler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.local.AccentColor
import com.movix.tv.data.local.FollowedSettings
import com.movix.tv.data.local.HomeRows
import com.movix.tv.data.local.PlaybackPrefs
import com.movix.tv.data.local.SubtitleStyle
import com.movix.tv.data.local.UiKeys
import com.movix.tv.data.local.UiPrefs
import com.movix.tv.data.movix.Lang
import com.movix.tv.data.movix.SourceSelector
import com.movix.tv.data.tmdb.RowRegistry
import com.movix.tv.player.DolbyMode
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.RailHideable
import com.movix.tv.ui.components.TmdbImage
import com.movix.tv.ui.components.railHiddenSections
import com.movix.tv.ui.components.railIcon
import com.movix.tv.ui.components.railLabel
import com.movix.tv.ui.library.ConfirmDialog
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import com.movix.tv.ui.theme.subtitleFontFamily
import com.movix.tv.ui.theme.appLanguage
import com.movix.tv.ui.theme.subtitleFontLabel
import kotlinx.coroutines.launch
import java.util.Locale
import com.movix.tv.data.tmdb.TmdbImage as TmdbUrls

/** Réglages de la télé : lus en direct, écrits tout de suite (appliqués par le reste de l'appli). */
@Composable
private fun rememberUiValues(): Pair<Map<String, String>, (String, String?) -> Unit> {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    val values by container.store.values.collectAsStateWithLifecycle()
    return values to { k, v -> scope.launch { container.store.set(k, v) } }
}

/** Change un réglage qui suit le compte. */
@Composable
private fun rememberFollow(): (FollowedSettings) -> Unit {
    val store = LocalContext.current.container.store
    val scope = rememberCoroutineScope()
    return { scope.launch { store.save(it) } }
}

/** Valeur choisie sur le site et absente de la liste : ajoutée au bout. */
private fun <T> List<Pair<T, String>>.withCurrent(value: T, name: String) = if (any { it.first == value }) this else this + (value to name)

private val PaneScroll = Modifier.fillMaxSize()

// ---------------------------------------------------------------- Apparence

private val AccentNames = mapOf(
    AccentColor.RED to R.string.accent_red,
    AccentColor.BLUE to R.string.accent_blue,
    AccentColor.GREEN to R.string.accent_green,
    AccentColor.PURPLE to R.string.accent_purple,
    AccentColor.ORANGE to R.string.accent_orange,
    AccentColor.PINK to R.string.accent_pink,
    AccentColor.YELLOW to R.string.accent_yellow,
)

@Composable
internal fun AppearancePane() {
    val (values, write) = rememberUiValues()
    val current = UiPrefs.accent(values)
    var focusedColor by remember { mutableStateOf<AccentColor?>(null) }
    Column(PaneScroll.verticalScroll(rememberScrollState())) {
        PaneHeader(stringResource(R.string.settings_section_appearance), stringResource(R.string.settings_accent_body))
        Row(Modifier.onFocusChanged { if (!it.hasFocus) focusedColor = null }, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AccentColor.entries.forEach { accent ->
                ColorSwatch(
                    color = Color(accent.argb),
                    selected = accent == current,
                    onClick = { write(UiKeys.ACCENT, if (accent == AccentColor.RED) null else accent.id) },
                    onFocused = { focusedColor = accent },
                )
            }
        }
        Spacer(Modifier.height(12.dp))
        // Nom de la pastille sous le focus, sinon celui de la couleur choisie.
        val shown = focusedColor ?: current
        Text(stringResource(AccentNames.getValue(shown)), style = MovixType.MetaStrong)
    }
}

// ---------------------------------------------------------------- Sous-titres

@Composable
internal fun SubtitlesPane() {
    val (values, _) = rememberUiValues()
    val style = UiPrefs.subtitleStyle(values)
    val follow = rememberFollow()
    fun save(next: SubtitleStyle) = follow(FollowedSettings(subtitles = next))

    Column(Modifier.fillMaxSize()) {
        PaneHeader(stringResource(R.string.settings_section_subtitles))
        // L'aperçu reste en place pendant qu'on descend dans les réglages.
        SubtitlePreview(style)
        Spacer(Modifier.height(12.dp))
        Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
            ChoiceRow(
                stringResource(R.string.subs_size),
                listOf(75, 100, 125, 150, 200).map { it to stringResource(R.string.subs_percent, it) }
                    .withCurrent(style.size, stringResource(R.string.subs_percent, style.size)),
                style.size,
                { save(style.copy(size = it)) },
            )
            ChoiceRow(
                stringResource(R.string.subs_color),
                listOf(
                    "white" to stringResource(R.string.subs_color_white),
                    "yellow" to stringResource(R.string.subs_color_yellow),
                    "cyan" to stringResource(R.string.subs_color_cyan),
                    "green" to stringResource(R.string.subs_color_green),
                ).withCurrent(style.color, stringResource(R.string.subs_color_other)),
                style.color,
                { save(style.copy(color = it)) },
            )
            ChoiceRow(
                stringResource(R.string.subs_font),
                SubtitleStyle.FONTS.map { it to stringResource(subtitleFontLabel(it)) },
                style.font,
                { save(style.copy(font = it)) },
            )
            ChoiceRow(
                stringResource(R.string.subs_background),
                listOf(0, 25, 40, 75).map { it to if (it == 0) stringResource(R.string.subs_bg_none) else stringResource(R.string.subs_percent, it) }
                    .withCurrent(style.background, stringResource(R.string.subs_percent, style.background)),
                style.background,
                { save(style.copy(background = it)) },
            )
            ChoiceRow(
                stringResource(R.string.subs_position),
                listOf("bottom" to stringResource(R.string.subs_pos_bottom), "raised" to stringResource(R.string.subs_pos_raised)),
                style.position,
                { save(style.copy(position = it)) },
            )
            ChoiceRow(
                stringResource(R.string.subs_outline),
                listOf(true to stringResource(R.string.subs_yes), false to stringResource(R.string.subs_no)),
                style.outline,
                { save(style.copy(outline = it)) },
            )
            Spacer(Modifier.height(12.dp))
            PillButton(stringResource(R.string.subs_reset), { save(SubtitleStyle()) })
            Spacer(Modifier.height(24.dp))
        }
    }
}

/** Une image du catalogue (tendances) avec une réplique d'exemple dans le style choisi. */
@Composable
private fun SubtitlePreview(style: SubtitleStyle) {
    val container = LocalContext.current.container
    // Image filtrée pour le profil (restriction d'âge) : relue s'il change.
    val ageLimit = com.movix.tv.ui.components.rememberAgeLimit()
    val backdrop by produceState<String?>(null, ageLimit) {
        value = null
        value = runCatching {
            container.catalog.page(RowRegistry.home.first { it.kind == null && it.month == null }, 1).items.firstNotNullOfOrNull { TmdbUrls.backdrop(it.backdropPath) }
        }.getOrNull()
    }
    Box(
        Modifier
            .fillMaxWidth()
            .height(150.dp)
            .clip(RoundedCornerShape(10.dp))
            .background(Brush.verticalGradient(listOf(Color(0xFF3A4A5C), Color(0xFF1C232B), Color(0xFF2B2118)))),
    ) {
        if (backdrop != null) TmdbImage(backdrop, 520.dp, 150.dp, Modifier.fillMaxSize())
        val color = Color(SubtitleStyle.argb(style.color))
        // 100 % ≈ la taille du lecteur ramenée à la largeur de l'aperçu.
        val size = (13f * style.size.coerceIn(50, 250) / 100f).sp
        val base = TextStyle(fontFamily = subtitleFontFamily(style.font), fontWeight = FontWeight.SemiBold, fontSize = size, lineHeight = size * 1.25f, textAlign = TextAlign.Center)
        val line = stringResource(R.string.subs_preview_line)
        Box(
            Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = if (style.position == "raised") 40.dp else 12.dp, start = 16.dp, end = 16.dp)
                .background(Color.Black.copy(alpha = style.background.coerceIn(0, 100) / 100f), RoundedCornerShape(4.dp))
                .padding(horizontal = 8.dp, vertical = 3.dp),
        ) {
            if (style.outline) Text(line, style = base.copy(color = Color.Black, drawStyle = Stroke(width = 4f)))
            // Comme dans le lecteur : une ombre quand ni fond ni contour ne détache le texte.
            Text(line, style = base.copy(color = color, shadow = if (style.outline || style.background > 0) null else Shadow(Color.Black, Offset(0f, 2f), 6f)))
        }
    }
}

// ---------------------------------------------------------------- Langue

/** Langue de l'appli et des titres, au même endroit que sur LG (« À propos »). */
@Composable
internal fun LanguageRow() {
    val (values, write) = rememberUiValues()
    val follow = rememberFollow()
    ChoiceRow(
        "",
        listOf(null to stringResource(R.string.lang_auto), "fr" to "Français", "en" to "English"),
        UiPrefs.language(values),
        // « Langue de la télé » reste sur la télé : le compte garde la sienne.
        { if (it == null) write(UiKeys.LANGUAGE, UiKeys.FOLLOW_TV) else follow(FollowedSettings(language = it)) },
    )
}

// ---------------------------------------------------------------- Accueil

/** Avec les 8 dp entre deux lignes de la section : 12 dp sous le titre. */
private val HeaderGap = 4.dp

@Composable
internal fun HomePane() {
    val (values, write) = rememberUiValues()
    val follow = rememberFollow()
    val language = appLanguage()
    val choices = remember(language) { RowRegistry.homeChoices().map { it.id to it.titleIn(language) } }
    val titles = remember(choices) { choices.toMap() }
    val rows = UiPrefs.homeRows(values)
    // Ordre complet affiché : celui du réglage, puis les autres dans l'ordre par défaut.
    val order = remember(rows) {
        val known = rows.order.distinct().filter { it in titles }
        known + choices.map { it.first }.filter { it !in known }
    }
    // Ce que l'accueil affiche vraiment (même règle que l'écran d'accueil).
    val visible = remember(rows) { RowRegistry.homeRows(rows.order, rows.hidden).map { it.id }.toSet() }

    fun save(nextOrder: List<String>, nextVisible: Set<String>) {
        // Ordre complet + toutes les rangées non affichées en `hidden` : lu
        // tel quel par RowRegistry.homeRows (mode personnalisé).
        write(UiKeys.HOME_ROWS, UiPrefs.encode(HomeRows(order = nextOrder, hidden = nextOrder.filter { it !in nextVisible }.toSet())))
    }

    Column(PaneScroll.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PaneHeader(stringResource(R.string.settings_section_home), bottom = HeaderGap)
        ToggleRow(
            stringResource(R.string.home_banner_video),
            UiPrefs.flag(values, UiKeys.BANNER_VIDEO),
            { write(UiKeys.BANNER_VIDEO, if (UiPrefs.flag(values, UiKeys.BANNER_VIDEO)) "0" else null) },
            body = stringResource(R.string.home_banner_video_body),
        )
        val seconds = UiPrefs.screensaverSeconds(values)
        Column(Modifier.fillMaxWidth().background(MovixColors.Panel, RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 8.dp)) {
            Text(stringResource(R.string.home_screensaver), style = MovixType.Button)
            Text(stringResource(R.string.home_screensaver_body), style = MovixType.Meta)
            ChoiceRow(
                "",
                listOf(0, 2, 5, 10, 30).map { it * 60 to if (it == 0) stringResource(R.string.home_screensaver_off) else stringResource(R.string.home_screensaver_min, it) }
                    .withCurrent(seconds, if (seconds % 60 == 0) stringResource(R.string.home_screensaver_min, seconds / 60) else stringResource(R.string.home_screensaver_sec, seconds)),
                seconds,
                { follow(FollowedSettings(saver = it)) },
            )
        }
        Spacer(Modifier.height(10.dp))
        PaneHeader(stringResource(R.string.home_rows_title), stringResource(R.string.home_rows_body), bottom = HeaderGap)
        order.forEachIndexed { index, id ->
            // key : la ligne déplacée garde son focus (on peut appuyer plusieurs fois sur ▲).
            key(id) {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                    val shown = id in visible
                    ToggleRow(
                        titles[id].orEmpty(),
                        shown,
                        {
                            val next = if (shown) visible - id else visible + id
                            // Un accueil vide n'existe pas : la dernière rangée reste.
                            if (next.isNotEmpty()) save(order, next)
                        },
                        modifier = Modifier.weight(1f),
                    )
                    ArrowButton(up = true, enabled = index > 0) {
                        save(order.toMutableList().apply { add(index - 1, removeAt(index)) }, visible)
                    }
                    ArrowButton(up = false, enabled = index < order.lastIndex) {
                        save(order.toMutableList().apply { add(index + 1, removeAt(index)) }, visible)
                    }
                }
            }
        }
        Spacer(Modifier.height(6.dp))
        PillButton(stringResource(R.string.home_rows_reset), { write(UiKeys.HOME_ROWS, null) })
        Spacer(Modifier.height(24.dp))
    }
}

// ---------------------------------------------------------------- Menu de gauche

@Composable
internal fun RailPane() {
    val (values, write) = rememberUiValues()
    val hidden = railHiddenSections(values)
    var refused by remember { mutableStateOf(false) }
    Column(PaneScroll.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PaneHeader(stringResource(R.string.settings_section_rail), stringResource(R.string.rail_body), bottom = HeaderGap)
        RailHideable.forEach { section ->
            val shown = section !in hidden
            ToggleRow(
                stringResource(railLabel(section)),
                shown,
                {
                    val next = if (shown) hidden + section else hidden - section
                    // Au moins une entrée en plus de Réglages.
                    if (next.size >= RailHideable.size) {
                        refused = true
                    } else {
                        refused = false
                        write(UiKeys.RAIL_HIDDEN, next.takeIf { it.isNotEmpty() }?.joinToString(",") { it.name })
                    }
                },
                icon = railIcon(section),
            )
        }
        if (refused) Text(stringResource(R.string.rail_last), style = MovixType.Body.copy(color = MovixColors.Error))
        Spacer(Modifier.height(24.dp))
    }
}

// ---------------------------------------------------------------- Lecture

@Composable
internal fun PlaybackPane() {
    val (values, write) = rememberUiValues()
    val container = LocalContext.current.container
    // Préférences propres au profil relié (la langue et les sous-titres sont
    // personnels), celles de la télé sans compte : voir UiPrefs.playback.
    val account by container.accounts.state.collectAsStateWithLifecycle()
    val scope = UiPrefs.playbackScope(account?.userId, account?.profileId)
    val prefs = UiPrefs.playback(values, scope)
    val follow = rememberFollow()
    val coroutine = rememberCoroutineScope()
    fun save(next: PlaybackPrefs) {
        coroutine.launch { container.store.savePlayback(scope, next) }
    }

    Column(PaneScroll.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        PaneHeader(stringResource(R.string.settings_section_playback), bottom = HeaderGap)
        val autoplay = UiPrefs.autoplayNext(values)
        ToggleRow(
            stringResource(R.string.playback_autoplay),
            autoplay,
            { follow(FollowedSettings(autoplay = !autoplay)) },
            body = stringResource(R.string.playback_autoplay_body),
        )
        val spoiler = AntiSpoiler.read(values)
        fun saveSpoiler(next: AntiSpoiler) = write(AntiSpoiler.KEY, next.encoded())
        ToggleRow(stringResource(R.string.spoiler_title), spoiler.enabled, { saveSpoiler(spoiler.toggled()) }, body = stringResource(R.string.spoiler_body))
        if (spoiler.enabled) PrefBlock(stringResource(R.string.spoiler_what), null) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(
                    Triple(R.string.spoiler_episodeNames, spoiler.episodeNames, spoiler.copy(episodeNames = !spoiler.episodeNames)),
                    Triple(R.string.spoiler_episodeImages, spoiler.episodeImages, spoiler.copy(episodeImages = !spoiler.episodeImages)),
                    Triple(R.string.spoiler_episodeOverviews, spoiler.episodeOverviews, spoiler.copy(episodeOverviews = !spoiler.episodeOverviews)),
                    Triple(R.string.spoiler_nextEpisodeInfo, spoiler.nextEpisodeInfo, spoiler.copy(nextEpisodeInfo = !spoiler.nextEpisodeInfo)),
                ).forEach { (label, on, next) -> ToggleRow(stringResource(label), on, { saveSpoiler(next) }) }
            }
        }
        PrefBlock(stringResource(R.string.playback_dolby), stringResource(R.string.playback_dolby_body)) {
            ChoiceRow(
                "",
                listOf(
                    DolbyMode.AUTO to R.string.playback_dolby_auto,
                    DolbyMode.ALWAYS to R.string.playback_dolby_always,
                    DolbyMode.NEVER to R.string.playback_dolby_never,
                ).map { (mode, label) -> mode to stringResource(label) },
                DolbyMode.of(values[UiKeys.DOLBY_51]),
                { write(UiKeys.DOLBY_51, it.id) },
            )
        }
        Spacer(Modifier.height(10.dp))
        PaneHeader(
            stringResource(R.string.playback_prefs_title),
            account?.let { stringResource(R.string.playback_prefs_profile, it.profileName) } ?: stringResource(R.string.playback_prefs_device),
            bottom = HeaderGap,
        )
        PrefBlock(stringResource(R.string.playback_audio), stringResource(R.string.playback_audio_body)) {
            ChoiceRow("", languageChoices(prefs.audio), prefs.audio, { save(prefs.copy(audio = it)) })
        }
        PrefBlock(stringResource(R.string.playback_version), stringResource(R.string.playback_version_body)) {
            ChoiceRow(
                "",
                listOf(Lang.VF, Lang.VOSTFR, Lang.VO).map { it.name to it.label.orEmpty() },
                SourceSelector.versionOf(prefs.version).name,
                { save(prefs.copy(version = it)) },
            )
        }
        PrefBlock(stringResource(R.string.playback_quality), stringResource(R.string.playback_quality_body)) {
            ChoiceRow(
                "",
                PlaybackPrefs.QUALITIES.zip(listOf(R.string.playback_quality_manual, R.string.playback_quality_best, R.string.playback_quality_lowest))
                    .map { (mode, label) -> mode to stringResource(label) },
                prefs.quality.takeIf { it in PlaybackPrefs.QUALITIES } ?: "manual",
                { save(prefs.copy(quality = it)) },
            )
        }
        PrefBlock(stringResource(R.string.playback_max), stringResource(R.string.playback_max_body)) {
            ChoiceRow(
                "",
                UiPrefs.MAX_QUALITIES.map { it to if (it == 0) stringResource(R.string.playback_max_none) else "${it}p" },
                UiPrefs.maxQuality(values),
                { write(UiKeys.MAX_QUALITY, if (it == 0) null else it.toString()) },
            )
        }
        PrefBlock(stringResource(R.string.playback_subs), stringResource(R.string.playback_subs_body)) {
            // Une préférence par version : couper les sous-titres d'une VF ne les coupe pas en VOSTFR.
            listOf(
                Lang.VO to R.string.playback_subs_vo,
                Lang.VOSTFR to R.string.playback_subs_vostfr,
                Lang.VF to R.string.playback_subs_vf,
            ).forEach { (version, label) ->
                val current = prefs.subtitlesFor(version.name)
                ChoiceRow(stringResource(label), subtitleChoices(current), current, { save(prefs.withSubtitles(version.name, it)) })
            }
        }
        ToggleRow(
            stringResource(R.string.playback_remember),
            prefs.remember,
            { save(prefs.copy(remember = !prefs.remember)) },
            body = stringResource(R.string.playback_remember_body),
        )
        Spacer(Modifier.height(4.dp))
        var asking by remember { mutableStateOf(false) }
        PillButton(stringResource(R.string.playback_prefs_reset), { asking = true })
        if (asking) {
            ConfirmDialog(
                stringResource(R.string.playback_prefs_reset_title),
                stringResource(R.string.playback_prefs_reset_body),
                stringResource(R.string.playback_prefs_reset_do),
                onClose = { asking = false },
            ) { save(PlaybackPrefs()) }
        }
        Spacer(Modifier.height(24.dp))
    }
}

/** Bloc de réglage : titre, explication, puis ses pastilles (comme l'écran de veille). */
@Composable
private fun PrefBlock(title: String, body: String?, content: @Composable () -> Unit) {
    Column(Modifier.fillMaxWidth().background(MovixColors.Panel, RoundedCornerShape(12.dp)).padding(horizontal = 14.dp, vertical = 8.dp)) {
        Text(title, style = MovixType.Button)
        if (body != null) Text(body, style = MovixType.Meta)
        content()
    }
}

/** Français, anglais, et la langue retenue si c'en est une autre (choisie dans le lecteur). */
@Composable
private fun languageChoices(current: String?): List<Pair<String, String>> {
    val ui = LocalContext.current.resources.configuration.locales[0]
    return (listOf("fr", "en") + listOfNotNull(current?.takeIf { it != PlaybackPrefs.OFF })).distinct().map { code ->
        code to Locale(code).getDisplayLanguage(ui).replaceFirstChar { it.titlecase(ui) }
    }
}

/** Auto (règle d'origine), désactivés, puis les langues. */
@Composable
private fun subtitleChoices(current: String?): List<Pair<String?, String>> =
    listOf<Pair<String?, String>>(null to stringResource(R.string.playback_subs_auto), PlaybackPrefs.OFF to stringResource(R.string.playback_subs_off)) +
        languageChoices(current)
