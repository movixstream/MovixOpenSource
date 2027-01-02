package com.movix.tv.ui.party

import com.movix.tv.ui.components.Spinner
import com.movix.tv.data.party.PartyMedia
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.runtime.produceState
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import androidx.tv.material3.Text
import com.movix.tv.AppContainer
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.local.FollowedSettings
import com.movix.tv.data.local.UiPrefs
import com.movix.tv.data.movix.MovixHttpException
import com.movix.tv.data.party.PartySeat
import com.movix.tv.data.party.PartySync
import com.movix.tv.data.party.PublicParty
import com.movix.tv.ui.components.Loading
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.focusBrackets
import com.movix.tv.ui.components.focusProgress
import com.movix.tv.ui.components.focusScale
import com.movix.tv.ui.components.UnknownAgeLimit
import com.movix.tv.ui.components.rememberAgeLimit
import com.movix.tv.ui.explore.Failed
import com.movix.tv.ui.home.Message
import com.movix.tv.ui.player.PlayTarget
import com.movix.tv.ui.profiles.NameField
import com.movix.tv.ui.profiles.tryFocus
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import com.movix.tv.ui.theme.titleLine
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Nom proposé dans un salon : le dernier choisi, sinon celui du profil. */
internal suspend fun AppContainer.partyName(): String = UiPrefs.partyName(store.snapshot())
    ?: accounts.current?.let { a -> accounts.cachedProfiles().firstOrNull { it.id == a.profileId }?.name }.orEmpty()

/** Pourquoi le salon ne s'ouvre pas. [joining] : en entrant, 400 veut dire « complet » ; à la création, jamais. */
internal fun partyProblem(e: Throwable, joining: Boolean = false): Int = when ((e as? MovixHttpException)?.code) {
    400 -> if (joining) R.string.party_error_400 else R.string.party_error
    404 -> R.string.party_error_404
    429 -> R.string.party_error_429
    503 -> R.string.party_error_503
    else -> R.string.party_error
}

/** « WatchParty » : entrer dans un salon par son code, ou dans un salon public. Masquée pour un profil limité. */
@Composable
fun PartiesScreen(onJoin: (PlayTarget, PartySeat) -> Unit, onHome: () -> Unit, modifier: Modifier = Modifier) {
    val limit = rememberAgeLimit()
    if (limit == 0) return Rooms(onJoin, modifier)
    if (limit == null) return UnknownAgeLimit()
    Box(modifier) {
        Message(stringResource(R.string.live_blocked_title), stringResource(R.string.party_blocked), stringResource(R.string.age_blocked_back), start = 80.dp, onAction = onHome)
    }
}

@Composable
private fun Rooms(onJoin: (PlayTarget, PartySeat) -> Unit, modifier: Modifier) {
    val container = LocalContext.current.container
    val scope = rememberCoroutineScope()
    var code by rememberSaveable { mutableStateOf("") }
    var name by rememberSaveable { mutableStateOf("") }
    var joining by remember { mutableStateOf<String?>(null) }
    var wrong by remember { mutableStateOf<Int?>(null) }
    var rooms by remember { mutableStateOf<List<PublicParty>?>(null) }
    var failed by remember { mutableStateOf(false) }
    var tries by remember { mutableIntStateOf(0) }
    val field = remember { FocusRequester() }
    val typed = PartySync.codeIn(code)
    /** Ce que passe le salon dont le code est tapé. */
    val found by produceState<PartyMedia?>(null, typed) {
        value = null
        if (typed != null) value = try { container.party.info(typed) } catch (e: CancellationException) { throw e } catch (_: Exception) { null }
    }

    LaunchedEffect(Unit) {
        if (name.isEmpty()) name = container.partyName()
        delay(32)
        field.tryFocus()
    }
    LaunchedEffect(tries) {
        failed = false
        while (true) {
            try {
                rooms = container.party.publicRooms()
                failed = false
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                // Liste déjà là : elle reste jusqu'à la prochaine lecture.
                failed = rooms == null
            }
            delay(LIST_REFRESH_MS)
        }
    }

    fun enter(wanted: String?) {
        if (joining != null) return
        val nickname = name.trim()
        wrong = when {
            wanted == null -> R.string.party_bad_code
            nickname.isEmpty() -> R.string.party_no_name
            else -> null
        }
        if (wanted == null || wrong != null) return
        joining = wanted
        scope.launch {
            try {
                val ticket = container.party.join(wanted, nickname)
                val room = container.party.room(ticket)
                val request = room.media.request
                if (request == null) wrong = R.string.party_error_title
                else {
                    // Un nom tapé est gardé ; celui du profil suit le profil.
                    if (nickname != container.partyName()) container.store.save(FollowedSettings(partyName = nickname))
                    onJoin(PlayTarget(request, room.media.title, null), PartySeat(ticket, room))
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                wrong = partyProblem(e, joining = true)
            } finally {
                joining = null
            }
        }
    }

    fun LazyGridScope.line(key: String, content: @Composable () -> Unit) = item(key = key, span = { GridItemSpan(maxLineSpan) }, contentType = key) { content() }
    LazyVerticalGrid(
        GridCells.Fixed(3), modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 24.dp, end = 48.dp, top = 40.dp, bottom = 60.dp),
        horizontalArrangement = Arrangement.spacedBy(22.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        line("title") {
            Column {
                Text(stringResource(R.string.nav_party), style = MovixType.Title, modifier = Modifier.titleLine())
                Text(stringResource(R.string.party_intro), style = MovixType.Body, modifier = Modifier.padding(top = 14.dp).width(620.dp))
            }
        }
        line("entry") {
            Column(Modifier.padding(top = 8.dp)) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.width(240.dp).focusRequester(field).focusGroup()) { NameField(code, { code = it.uppercase() }, stringResource(R.string.party_code), KeyboardCapitalization.Characters) }
                    Box(Modifier.width(240.dp)) { NameField(name, { name = it.take(MAX_NAME) }, stringResource(R.string.party_name)) }
                    PillButton(stringResource(R.string.party_join), { enter(typed) }, busy = joining != null && joining == typed)
                }
                found?.let {
                    Text(
                        buildAnnotatedString {
                            append(stringResource(if (it.mediaType == "tv") R.string.badge_tv else R.string.badge_movie) + " · ")
                            withStyle(SpanStyle(color = MovixColors.Text, fontWeight = FontWeight.SemiBold)) { append(it.title) }
                        },
                        style = MovixType.Body, modifier = Modifier.padding(top = 10.dp),
                    )
                }
                wrong?.let { Text(stringResource(it), style = MovixType.Body.copy(color = MovixColors.Error), modifier = Modifier.padding(top = 10.dp)) }
            }
        }
        line("public") { Text(stringResource(R.string.party_public), style = MovixType.Panel, modifier = Modifier.padding(top = 14.dp)) }
        val list = rooms
        when {
            failed -> line("failed") { Failed(R.string.party_unreachable, { tries++ }, start = 0.dp, top = 0.dp, movix = true) }
            list == null -> line("loading") { Loading() }
            list.isEmpty() -> line("empty") { Text(stringResource(R.string.party_none), style = MovixType.Body) }
            else -> items(list, key = { it.code }, contentType = { "room" }) { r -> RoomCard(r, joining == r.code) { enter(r.code) } }
        }
    }
}

/** Liste des salons publics relue pendant que l'écran est ouvert, comme sur le site. */
private const val LIST_REFRESH_MS = 30_000L
/** Longueur acceptée par le serveur. */
private const val MAX_NAME = 32

@Composable
private fun RoomCard(room: PublicParty, joining: Boolean, onClick: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val progress = focusProgress(focused)
    Box(Modifier.zIndex(if (focused) 1f else 0f), contentAlignment = Alignment.Center) {
        Column(
            Modifier.alpha(if (joining) 0.45f else 1f)
                .focusScale(progress).focusBrackets { progress.value }
                .clickable(interactionSource = source, indication = null, onClick = onClick)
                .size(250.dp, 85.dp).clip(RoundedCornerShape(7.dp)).background(MovixColors.Panel)
                .padding(horizontal = 14.dp, vertical = 13.dp),
        ) {
            Text(room.title, style = MovixType.Button.copy(lineHeight = 17.sp), minLines = 2, maxLines = 2, overflow = TextOverflow.Ellipsis)
            Row(Modifier.padding(top = 9.dp).height(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Image(rememberVectorPainter(MovixIcons.People), null, Modifier.padding(end = 7.dp).size(14.dp), colorFilter = ColorFilter.tint(MovixColors.Red))
                Text(if (room.isFull) stringResource(R.string.party_full) else stringResource(R.string.party_seats, room.participantCount, room.maxParticipants), style = MovixType.Meta)
                if (room.seasonNumber != null && room.episodeNumber != null) {
                    Text(stringResource(R.string.party_episode, room.seasonNumber, room.episodeNumber), style = MovixType.Meta, modifier = Modifier.padding(start = 12.dp))
                }
            }
        }
        if (joining) Spinner()
    }
}
