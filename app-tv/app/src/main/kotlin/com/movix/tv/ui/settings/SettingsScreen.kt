package com.movix.tv.ui.settings

import androidx.compose.ui.text.input.KeyboardCapitalization
import com.movix.tv.BuildConfig
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.data.account.VipProfileRule
import com.movix.tv.container
import com.movix.tv.data.local.TvKeys
import com.movix.tv.data.local.UiKeys
import com.movix.tv.data.local.UiPrefs
import com.movix.tv.data.movix.VipSubmitResult
import com.movix.tv.ui.components.AgeBadge
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.rememberAgeLimit
import com.movix.tv.ui.components.rememberParentalGate
import com.movix.tv.ui.library.ConfirmDialog
import com.movix.tv.ui.profiles.NameField
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import com.movix.tv.ui.theme.appLanguage
import com.movix.tv.ui.update.UpdateSection
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import java.time.OffsetDateTime
import java.time.format.DateTimeFormatter
import java.time.format.FormatStyle
import java.util.Locale

/** Sections des réglages, dans l'ordre de la colonne de gauche. */
private enum class Pane(val label: Int) {
    ACCOUNT(R.string.settings_account_title),
    KIDS(R.string.kids_title),
    APPEARANCE(R.string.settings_section_appearance),
    SUBTITLES(R.string.settings_section_subtitles),
    HOME(R.string.settings_section_home),
    RAIL(R.string.settings_section_rail),
    PLAYBACK(R.string.settings_section_playback),
    VIP(R.string.settings_vip_title),
    TMDB(R.string.settings_tmdb_title),
    LANGUAGE(R.string.settings_language),
    UPDATE(R.string.update_title),
    ABOUT(R.string.settings_about),
}

/** Bouton des réglages qui a ouvert « Qui regarde ? » : il reprend le focus au retour. */
internal enum class ProfilesOpener { ACCOUNT_SWITCH, ACCOUNT_MANAGE, KIDS_SWITCH, KIDS_MANAGE }

/**
 * Retour de « Qui regarde ? » : le focus revient sur [target], le bouton qui
 * l'a ouvert (l'écran des réglages a été recomposé entre-temps). Passe après
 * MovixRoot, qui rend le focus à la page deux images après le retour.
 */
@Composable
internal fun ReturnFocus(target: FocusRequester?, onDone: () -> Unit) {
    if (target == null) return
    LaunchedEffect(target) {
        repeat(4) { withFrameNanos { } }
        runCatching { target.requestFocus(FocusDirection.Enter) }
        onDone()
    }
}

/**
 * Réglages : sections à gauche (la section suit le focus, Droite ou OK entre
 * dedans), contenu à droite (Gauche revient sur la section ouverte).
 * [onSwitchProfile] et [onManageProfiles] ouvrent « Qui regarde ? », en mode
 * normal ou en mode gestion des profils.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun SettingsScreen(
    onLinkAccount: () -> Unit,
    modifier: Modifier = Modifier,
    onSwitchProfile: () -> Unit = {},
    onManageProfiles: (String?) -> Unit = {},
) {
    var pane by rememberSaveable { mutableStateOf(Pane.ACCOUNT) }
    val selectedTab = remember { FocusRequester() }
    val paneRequester = remember { FocusRequester() }
    val enterPane = { runCatching { paneRequester.requestFocus() }; Unit }
    // Gardé pendant « Qui regarde ? » (l'écran est recomposé au retour).
    var opener by rememberSaveable { mutableStateOf<ProfilesOpener?>(null) }
    fun open(from: ProfilesOpener, manage: Boolean, code: String? = null) {
        opener = from
        if (manage) onManageProfiles(code) else onSwitchProfile()
    }
    val returned = { opener = null }

    Column(modifier.padding(start = 24.dp, top = 40.dp)) {
        Text(stringResource(R.string.nav_settings), style = MovixType.Title)
        Spacer(Modifier.height(22.dp))
        Row(Modifier.fillMaxSize()) {
            Column(
                Modifier
                    .width(180.dp)
                    // Droite : toujours le haut de la section, pas l'élément le plus proche.
                    .onPreviewKeyEvent {
                        if (it.type == KeyEventType.KeyDown && it.key == Key.DirectionRight) { enterPane(); true } else false
                    }
                    // En revenant du contenu, le focus retrouve la section ouverte.
                    .focusRestorer(selectedTab)
                    .focusGroup()
                    // Le dernier onglet ne touche pas le bord de l'écran.
                    .padding(bottom = 24.dp)
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Pane.entries.forEach { p ->
                    SettingsTab(
                        stringResource(p.label),
                        selected = p == pane,
                        onFocused = { pane = p },
                        onClick = enterPane,
                        modifier = if (p == pane) Modifier.focusRequester(selectedTab) else Modifier,
                    )
                }
            }
            Spacer(Modifier.width(36.dp))
            // Une composition par section : défilement et focus repartent du haut.
            key(pane) {
                Box(Modifier.width(500.dp).fillMaxHeight().focusRequester(paneRequester).focusRestorer().focusGroup()) {
                    when (pane) {
                        Pane.ACCOUNT -> AccountPane(
                            onLinkAccount = onLinkAccount,
                            onSwitchProfile = { open(ProfilesOpener.ACCOUNT_SWITCH, manage = false) },
                            onManageProfiles = { open(ProfilesOpener.ACCOUNT_MANAGE, manage = true, code = it) },
                            returnTo = opener,
                            onReturned = returned,
                        )
                        Pane.KIDS -> KidsPane(
                            onSwitchProfile = { open(ProfilesOpener.KIDS_SWITCH, manage = false) },
                            onManageProfiles = { open(ProfilesOpener.KIDS_MANAGE, manage = true, code = it) },
                            returnTo = opener,
                            onReturned = returned,
                        )
                        Pane.APPEARANCE -> AppearancePane()
                        Pane.SUBTITLES -> SubtitlesPane()
                        Pane.HOME -> HomePane()
                        Pane.RAIL -> RailPane()
                        Pane.PLAYBACK -> PlaybackPane()
                        Pane.VIP -> VipPane()
                        Pane.TMDB -> TmdbPane()
                        Pane.LANGUAGE -> Column {
                            PaneHeader(stringResource(R.string.settings_language), stringResource(R.string.settings_language_body))
                            LanguageRow()
                        }
                        Pane.UPDATE -> Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) { UpdateSection() }
                        Pane.ABOUT -> Column {
                            PaneHeader(stringResource(R.string.settings_about), stringResource(R.string.settings_version, BuildConfig.VERSION_NAME))
                            Text(stringResource(R.string.settings_about_tmdb), style = MovixType.Body)
                            Text(stringResource(R.string.settings_about_license), style = MovixType.Body, modifier = Modifier.padding(top = 8.dp))
                        }
                    }
                }
            }
        }
    }
}

/** Compte relié par le code à 5 caractères, profil, « Qui regarde ? » et « Gérer les profils ». */
@Composable
private fun AccountPane(
    onLinkAccount: () -> Unit,
    onSwitchProfile: () -> Unit,
    onManageProfiles: (String?) -> Unit,
    returnTo: ProfilesOpener?,
    onReturned: () -> Unit,
) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    val account by container.accounts.state.collectAsStateWithLifecycle()
    val values by container.store.values.collectAsStateWithLifecycle()
    val switchRequester = remember { FocusRequester() }
    val manageRequester = remember { FocusRequester() }
    val gate = rememberParentalGate()
    val ageLimit = rememberAgeLimit()
    fun ifUnlocked(action: (String?) -> Unit) = gate.ask(container.accounts.parental.locks(ageLimit), action = action)
    ReturnFocus(
        when (returnTo) {
            ProfilesOpener.ACCOUNT_SWITCH -> switchRequester
            ProfilesOpener.ACCOUNT_MANAGE -> manageRequester
            else -> null
        },
        onReturned,
    )
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Text(stringResource(R.string.settings_account_title), style = MovixType.Panel)
        Spacer(Modifier.height(4.dp))
        val linked = account
        if (linked == null) {
            Text(stringResource(R.string.settings_account_none), style = MovixType.Body)
            Spacer(Modifier.height(12.dp))
            PillButton(stringResource(R.string.settings_account_link), { ifUnlocked { onLinkAccount() } })
        } else {
            Text(stringResource(R.string.settings_account_profile, linked.profileName), style = MovixType.Body.copy(color = MovixColors.Text))
            // Profil enfant : la restriction appliquée au catalogue de la télé.
            when {
                ageLimit == null -> Text(stringResource(R.string.settings_account_age_unknown), style = MovixType.Body)
                ageLimit > 0 -> Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    AgeBadge(ageLimit)
                    Text(stringResource(R.string.settings_account_age, ageLimit), style = MovixType.Body)
                }
            }
            Text(stringResource(R.string.settings_account_synced), style = MovixType.Body)
            Spacer(Modifier.height(12.dp))
            var leaving by remember { mutableStateOf(false) }
            if (leaving) {
                ConfirmDialog(
                    stringResource(R.string.settings_logout_title), stringResource(R.string.settings_logout_body), stringResource(R.string.settings_account_logout),
                    onClose = { leaving = false },
                ) { scope.launch { withTimeoutOrNull(15_000) { container.sync.flush() }; container.accounts.logout(remote = true) } }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                PillButton(stringResource(R.string.settings_account_switch), onSwitchProfile, Modifier.focusRequester(switchRequester))
                // Avatar, nom, limite d'âge et suppression des profils, sans passer par le site.
                PillButton(stringResource(R.string.profiles_manage), { ifUnlocked(onManageProfiles) }, Modifier.focusRequester(manageRequester))
                PillButton(stringResource(R.string.settings_account_logout), { ifUnlocked { leaving = true } })
            }
            Spacer(Modifier.height(16.dp))
            val prompt = UiPrefs.flag(values, UiKeys.PROFILE_PROMPT)
            ToggleRow(
                stringResource(R.string.settings_account_prompt),
                prompt,
                { scope.launch { container.store.set(UiKeys.PROFILE_PROMPT, if (prompt) "0" else null) } },
                body = stringResource(R.string.settings_account_prompt_body),
            )
        }
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun VipPane() {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    val vip by container.vip.state.collectAsStateWithLifecycle()

    var vipInput by remember { mutableStateOf(vip.key.orEmpty()) }
    var vipMessage by remember { mutableStateOf<Int?>(null) }
    var removingVip by remember { mutableStateOf(false) }
    if (removingVip) {
        ConfirmDialog(
            stringResource(R.string.settings_vip_remove_title), stringResource(R.string.settings_vip_remove_body), stringResource(R.string.settings_vip_remove),
            onClose = { removingVip = false },
        ) { container.appScope.launch { container.accounts.removeVip() }; vipInput = ""; vipMessage = null }
    }
    var vipBusy by remember { mutableStateOf(false) }

    fun saveVip() {
        if (vipBusy || vipInput.isEmpty()) return
        vipBusy = true
        scope.launch {
            vipMessage = when (container.accounts.submitVip(vipInput)) {
                // Le serveur a pu corriger la clé tapée.
                VipSubmitResult.OK -> { vipInput = container.vip.state.value.key.orEmpty(); null }
                VipSubmitResult.UNKNOWN -> R.string.settings_vip_unknown
                VipSubmitResult.EXPIRED -> R.string.settings_vip_expired
                VipSubmitResult.INACTIVE -> R.string.settings_vip_inactive
                VipSubmitResult.UNAVAILABLE -> R.string.settings_vip_unavailable
                VipSubmitResult.NETWORK -> R.string.settings_vip_network
            }
            vipBusy = false
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Text(stringResource(R.string.settings_vip_title), style = MovixType.Panel)
        Spacer(Modifier.height(4.dp))
        Text(stringResource(R.string.settings_vip_body), style = MovixType.Body)
        Spacer(Modifier.height(12.dp))
        // Clé VIP : lettres, chiffres et tirets (`VIP-…`).
        NameField(vipInput, { vipInput = it.filter { c -> c.code < 128 && c.isLetterOrDigit() || c == '-' || c == '_' } }, "", KeyboardCapitalization.None, hidden = true, onDone = ::saveVip)
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PillButton(stringResource(R.string.settings_vip_save), ::saveVip, enabled = vipInput.isNotEmpty())
            if (vip.key != null) {
                PillButton(stringResource(R.string.settings_vip_remove), { removingVip = true })
            }
        }
        Spacer(Modifier.height(10.dp))
        val vipStatus = when {
            vipMessage != null -> stringResource(vipMessage!!)
            vip.vip && vip.expiresAt != null -> stringResource(R.string.settings_vip_until, formatDate(vip.expiresAt!!, Locale.forLanguageTag(appLanguage())))
            vip.vip -> stringResource(R.string.settings_vip_lifetime)
            vip.refused -> stringResource(R.string.settings_vip_bad)
            else -> stringResource(R.string.settings_vip_none)
        }
        Text(vipStatus, style = MovixType.Body.copy(color = if (vipMessage != null || vip.refused) MovixColors.Error else MovixColors.Text))
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun TmdbPane() {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    var key by remember { mutableStateOf(container.store.get(TvKeys.TMDB_KEY).orEmpty()) }
    var saved by remember { mutableStateOf(key.isNotEmpty()) }
    var message by remember { mutableStateOf<Int?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun save() {
        if (busy) return
        busy = true
        scope.launch {
            val k = key.trim()
            message = when (runCatching { container.tmdb.validateKey(k) }.getOrNull()) {
                true -> { container.store.set(TvKeys.TMDB_KEY, k); saved = true; R.string.settings_tmdb_ok }
                false -> R.string.settings_tmdb_bad
                null -> R.string.settings_tmdb_network
            }
            busy = false
        }
    }

    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        Text(stringResource(R.string.settings_tmdb_title), style = MovixType.Panel)
        Spacer(Modifier.height(4.dp))
        Text(stringResource(R.string.settings_tmdb_body), style = MovixType.Body)
        Spacer(Modifier.height(12.dp))
        NameField(key, { key = it.filter { c -> c.isLetterOrDigit() } }, "", KeyboardCapitalization.None, hidden = true, onDone = ::save)
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PillButton(stringResource(R.string.settings_tmdb_save), ::save)
            if (saved) {
                PillButton(stringResource(R.string.settings_tmdb_reset), {
                    scope.launch { container.store.set(TvKeys.TMDB_KEY, null); saved = false; key = ""; message = R.string.settings_tmdb_default }
                })
            }
        }
        message?.let {
            Spacer(Modifier.height(10.dp))
            Text(stringResource(it), style = MovixType.Body.copy(color = if (it == R.string.settings_tmdb_ok || it == R.string.settings_tmdb_default) MovixColors.Text else MovixColors.Error))
        }
        Spacer(Modifier.height(24.dp))
    }
}

/**
 * Date du serveur → « 1 janv. 2027 » : ISO, ou millisecondes (`access_keys.expires_at`
 * est un BIGINT) ; la chaîne brute si elle ne se lit pas.
 */
private fun formatDate(iso: String, locale: Locale): String = runCatching {
    val date = OffsetDateTime.parse(VipProfileRule.isoExpiry(iso)).atZoneSameInstant(java.time.ZoneId.systemDefault())
    date.format(DateTimeFormatter.ofLocalizedDate(FormatStyle.MEDIUM).withLocale(locale))
}.getOrDefault(iso.take(10))
