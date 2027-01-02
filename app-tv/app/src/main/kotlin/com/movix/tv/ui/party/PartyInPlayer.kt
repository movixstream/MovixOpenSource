package com.movix.tv.ui.party

import android.content.Context
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.data.party.PartyApi
import com.movix.tv.data.party.PartyStatus
import com.movix.tv.data.party.PartySync
import com.movix.tv.data.party.SyncMode
import com.movix.tv.data.party.WatchParty
import com.movix.tv.ui.account.Qr
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.player.Option
import com.movix.tv.ui.player.SubPanel
import com.movix.tv.ui.profiles.NameField
import com.movix.tv.ui.profiles.tryFocus
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import kotlin.math.abs
import kotlinx.coroutines.delay

/** Pages de « Regarder ensemble » ; Retour ramène à [parent], ou ferme. */
enum class PartyPage(val title: Int, val parent: PartyPage?) {
    MAIN(R.string.party_together, null), REACT(R.string.party_react, MAIN), WRITE(R.string.party_write, MAIN),
    PEOPLE(R.string.party_people, MAIN), REMOVE(R.string.party_remove_ask, PEOPLE), SETTINGS(R.string.party_settings, MAIN)
}

private val SyncMode.label get() = when (this) {
    SyncMode.FLUID -> R.string.party_mode_pro
    SyncMode.SYNCHRO -> R.string.party_mode_lossless
    SyncMode.CLASSIC -> R.string.party_mode_classic
}
private val SyncMode.hint get() = when (this) {
    SyncMode.FLUID -> R.string.party_mode_pro_hint
    SyncMode.SYNCHRO -> R.string.party_mode_lossless_hint
    SyncMode.CLASSIC -> R.string.party_mode_classic_hint
}

private fun Context.names(list: List<String>) =
    if (list.size < 2) list.joinToString("") else getString(R.string.party_and, list.dropLast(1).joinToString(", "), list.last())

/** Messages par-dessus la vidéo : celui du lecteur ([text]), puis ceux du salon : invitation, réactions, derniers messages. Rien n'y prend le focus. [low] : sous le titre du lecteur. */
@Composable
fun PlayerNotices(text: String?, party: WatchParty?, low: Boolean, invited: Boolean, site: String?) {
    val context = LocalContext.current
    val down by animateDpAsState(if (low) 60.dp else 0.dp, tween(200), label = "notices")
    Box(Modifier.fillMaxSize()) {
        Column(Modifier.offset { IntOffset(0, down.roundToPx()) }.padding(start = 48.dp, top = 28.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            text?.let { Notice(AnnotatedString(it)) }
            if (party == null) return@Column
            if (party.status == PartyStatus.RECONNECTING) Notice(AnnotatedString(stringResource(R.string.party_lost)))
            if (party.awaiting) Notice(AnnotatedString(stringResource(R.string.party_awaiting)))
            party.gap?.let { Notice(AnnotatedString(stringResource(if (it > 0) R.string.party_behind else R.string.party_ahead, PartySync.gapText(it.toDouble())))) }
            party.vote?.takeIf { party.voteLeft > 0 }?.let { Notice(AnnotatedString(stringResource(R.string.party_vote, it.nickname, PartySync.gapText(it.seconds.toDouble()), party.voteLeft))) }
            if (party.pauseLeft > 0) Notice(AnnotatedString(stringResource(R.string.party_pause_left, PartySync.gapText(party.pauseLeft.toDouble()))))
            if (party.resumeIn > 0) Notice(AnnotatedString(stringResource(R.string.party_resume_in, party.resumeIn)))
            if (party.waitedFor) Notice(AnnotatedString(stringResource(R.string.party_waiting_you)))
            else if (party.waitingFor.isNotEmpty()) Notice(AnnotatedString(stringResource(R.string.party_waiting, context.names(party.waitingFor.map { it.nickname }))))
            if (party.excluded) Notice(AnnotatedString(stringResource(R.string.party_excluded)))
            party.reactions.forEach { r ->
                Notice(buildAnnotatedString { withStyle(SpanStyle(fontSize = 18.sp)) { append(r.emoji) }; append("  ${r.nickname}") })
            }
            if (party.isHost) party.requests.firstOrNull()?.let { Notice(AnnotatedString(stringResource(R.string.party_wants, it.nickname))) }
            party.recent.forEach { m ->
                if (m.isSystem) Notice(AnnotatedString(m.textIn(context.resources.configuration.locales[0].language)), MovixColors.Muted)
                else Notice(buildAnnotatedString {
                    withStyle(SpanStyle(color = MovixColors.Red, fontWeight = FontWeight.SemiBold)) { append(m.senderNickname) }
                    append("  ${PartySync.plain(m.text)}")
                })
            }
        }
        if (party != null && invited) Column(
            Modifier.align(Alignment.TopEnd).padding(end = 48.dp, top = 28.dp).width(220.dp)
                .background(MovixColors.Ink.copy(alpha = 0.88f), RoundedCornerShape(18.dp)).padding(18.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(stringResource(R.string.party_together), style = MovixType.Panel)
            Box(Modifier.padding(vertical = 12.dp).size(150.dp).background(MovixColors.Text, RoundedCornerShape(12.dp)).padding(12.dp)) {
                Qr("https://${site ?: PartyApi.SITE}/watchparty/join/${party.ticket.roomCode}", Modifier.fillMaxSize())
            }
            Text(party.ticket.roomCode, style = MovixType.Title.copy(fontSize = 30.sp, lineHeight = 34.sp, letterSpacing = 0.08.em))
            Text(stringResource(R.string.party_scan), style = MovixType.Meta.copy(lineHeight = 16.sp, textAlign = TextAlign.Center), modifier = Modifier.padding(top = 7.dp))
        }
    }
}


@Composable
private fun Notice(text: AnnotatedString, color: Color = MovixColors.Text) = Text(
    text, maxLines = 3, overflow = TextOverflow.Ellipsis,
    style = MovixType.Button.copy(fontWeight = FontWeight.Medium, lineHeight = 18.sp, color = color),
    modifier = Modifier.widthIn(max = 430.dp).background(MovixColors.Ink.copy(alpha = 0.85f), RoundedCornerShape(14.dp)).padding(horizontal = 14.dp, vertical = 7.dp),
)

/**
 * « Regarder ensemble », dans le panneau des réglages de lecture : ouvrir un
 * salon, puis inviter, réagir, écrire, et pour l'hôte le régler.
 */
@Composable
fun PartyPanel(
    party: WatchParty?,
    page: PartyPage,
    onPage: (PartyPage?) -> Unit,
    invited: Boolean,
    onInvite: () -> Unit,
    onCreate: (SyncMode) -> Unit,
    onLeave: () -> Unit,
) {
    val context = LocalContext.current
    var draft by remember { mutableStateOf("") }
    /** Personne à retirer, après confirmation. */
    var removing by remember { mutableStateOf<String?>(null) }
    val leaving = party?.others?.firstOrNull { it.id == removing }
    // L'hôte peut fermer le chat, ou le salon disparaître, pendant que son détail est ouvert.
    val sub = page.takeIf {
        party != null && when (it) {
            PartyPage.MAIN -> false
            PartyPage.REACT, PartyPage.PEOPLE, PartyPage.SETTINGS -> true
            PartyPage.WRITE -> party.canChat
            PartyPage.REMOVE -> party.isHost && leaving != null
        }
    }
    var last by remember { mutableStateOf<PartyPage?>(null) }
    if (sub != null) last = if (sub == PartyPage.REMOVE) PartyPage.PEOPLE else sub
    LaunchedEffect(sub) { if (sub == null && page != PartyPage.MAIN) onPage(PartyPage.MAIN) }
    val opened = remember { FocusRequester() }
    var inside by remember { mutableStateOf(true) }
    Box(Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f))) {
        Row(Modifier.align(Alignment.CenterEnd).fillMaxHeight().onFocusChanged { inside = it.hasFocus }) {
            if (party != null && sub != null) {
                val side = Modifier.width(320.dp).background(MovixColors.Panel.copy(alpha = 0.97f)).onPreviewKeyEvent { e ->
                    if (e.type != KeyEventType.KeyDown) return@onPreviewKeyEvent false
                    when (e.key) {
                        Key.DirectionLeft -> { onPage(sub.parent); true }
                        Key.DirectionRight -> { opened.tryFocus(); true }
                        else -> false
                    }
                }
                if (sub == PartyPage.WRITE) Write(party, draft, { draft = it }, side) {
                    if (draft.isNotBlank()) {
                        party.say(draft)
                        draft = ""
                        onPage(PartyPage.MAIN)
                    }
                } else SubPanel(
                    when (sub) {
                        PartyPage.REMOVE -> stringResource(sub.title, leaving!!.nickname)
                        PartyPage.PEOPLE -> stringResource(R.string.party_people_count, party.members.size, party.room.maxParticipants)
                        else -> stringResource(sub.title)
                    },
                    when (sub) {
                        PartyPage.REACT -> reactions(party)
                        PartyPage.PEOPLE -> people(party, context) { removing = it; onPage(PartyPage.REMOVE) }
                        PartyPage.REMOVE -> listOf(
                            Option(context.getString(R.string.party_cancel), onClick = { onPage(PartyPage.PEOPLE) }),
                            Option(context.getString(R.string.party_remove), danger = true, onClick = { party.remove(leaving!!.id); onPage(PartyPage.PEOPLE) }),
                        )
                        else -> settings(party, context)
                    },
                    side,
                    // « Reprendre les commandes » disparaît sous le focus.
                    keepFocus = !inside,
                )
            }
            SubPanel(
                stringResource(R.string.party_together),
                if (party == null) openings(context, onCreate) else actions(party, context, sub, invited, onInvite, onLeave, onPage),
                Modifier.width(300.dp).background(MovixColors.Panel.copy(alpha = 0.97f)).onPreviewKeyEvent { e ->
                    if (e.type == KeyEventType.KeyDown && e.key == Key.DirectionLeft && sub == null) { onPage(null); true } else false
                },
                requester = opened, startKey = last?.name, keepFocus = sub == null,
            )
        }
    }
}

@Composable
private fun Write(party: WatchParty, draft: String, onChange: (String) -> Unit, modifier: Modifier, onSend: () -> Unit) {
    val field = remember { FocusRequester() }
    Column(modifier.fillMaxHeight().padding(horizontal = 22.dp, vertical = 28.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(R.string.party_write), style = MovixType.Panel)
        Box(Modifier.fillMaxWidth().focusRequester(field).focusGroup()) { NameField(draft, { onChange(it.take(WatchParty.MAX_MESSAGE)) }, stringResource(R.string.party_message), KeyboardCapitalization.Sentences) }
        PillButton(stringResource(R.string.party_send), onSend)
        // Le plus récent en haut, contre le champ : à l'écran, un message s'efface après 8 s.
        val last = party.messages.filter { !it.isSystem }.takeLast(4).asReversed()
        if (last.isNotEmpty()) Text(stringResource(R.string.party_last), style = MovixType.Kicker.copy(fontSize = 11.5.sp, color = MovixColors.Dim), modifier = Modifier.padding(start = 12.dp, top = 14.dp))
        last.forEach { m ->
            val mine = party.isMine(m)
            Text(
                buildAnnotatedString {
                    withStyle(SpanStyle(color = if (mine) MovixColors.Dim else MovixColors.Red, fontWeight = FontWeight.SemiBold)) { append(if (mine) stringResource(R.string.party_you) else m.senderNickname) }
                    append("  ${PartySync.plain(m.text)}")
                },
                maxLines = 3, overflow = TextOverflow.Ellipsis,
                style = MovixType.Button.copy(fontWeight = FontWeight.Medium, lineHeight = 19.sp, color = MovixColors.Text), modifier = Modifier.padding(horizontal = 12.dp),
            )
        }
    }
    LaunchedEffect(Unit) { delay(48); field.tryFocus() }
}

private fun openings(context: Context, onCreate: (SyncMode) -> Unit) = listOf(SyncMode.FLUID, SyncMode.SYNCHRO).map { m ->
    Option(context.getString(R.string.party_open_mode, context.getString(m.label)), context.getString(m.hint), onClick = { onCreate(m) })
}

private fun reactions(party: WatchParty) = WatchParty.EMOJIS.map { e -> Option(e, large = true, onClick = { party.react(e) }) }

private fun people(party: WatchParty, context: Context, onRemove: (String) -> Unit) = party.members.flatMap { m ->
    val inControl = party.inControl(m.id)
    val role = (if (m.id == party.room.hostId) R.string.party_host else if (inControl) R.string.party_cohost else null)?.let(context::getString)
    val name = listOfNotNull(m.nickname, role).joinToString(" · ")
    if (!party.isHost || party.isMe(m)) listOf(Option(m.nickname, role, key = m.id)) else listOfNotNull(
        if (inControl) Option(context.getString(R.string.party_take_back), key = "back:${m.id}", group = name, onClick = { party.takeBack(m.id) }) else null,
        Option(context.getString(R.string.party_remove), key = "out:${m.id}", danger = true, group = name.takeUnless { inControl }, onClick = { onRemove(m.id) }),
    )
}

private fun settings(party: WatchParty, context: Context): List<Option> {
    val shared = party.room.controlMode == "democratic"
    fun switch(title: Int, on: Boolean, group: String? = null, set: (Boolean) -> Unit) =
        Option(context.getString(title), switch = on, group = group, onClick = { set(!on) })
    // Classique n'est plus proposé : il reste le secours, montré quand le salon y est.
    val now = party.room.mode
    val modes = if (!party.isHost) listOf(now) else listOf(SyncMode.FLUID, SyncMode.SYNCHRO) + listOf(SyncMode.CLASSIC).filter { it == now }
    val seats = party.room.maxParticipants
    return modes.mapIndexed { i, m ->
        Option(
            context.getString(m.label), context.getString(m.hint), selected = m == now,
            group = if (i == 0) context.getString(R.string.party_mode) else null, onClick = { if (party.isHost && m != now) party.setMode(m) },
        )
    } + if (!party.isHost) emptyList() else listOf(-5, -1, 1, 5).mapIndexed { i, n ->
        Option("${if (n > 0) "+" else "−"}${abs(n)}", group = if (i == 0) context.getString(R.string.party_max, seats) else null, key = "seats:$n", onClick = { party.setSeats(seats + n) })
    } + listOf(
        switch(R.string.party_shared, shared, "", party::shareControl),
        switch(R.string.party_visible, party.room.isPublic, set = party::setPublic),
        switch(R.string.party_chat, party.room.chatEnabled, set = party::setChat),
    )
}

private fun actions(
    party: WatchParty, context: Context, sub: PartyPage?, invited: Boolean,
    onInvite: () -> Unit, onLeave: () -> Unit, onPage: (PartyPage?) -> Unit,
): List<Option> = buildList {
    fun more(page: PartyPage, icon: ImageVector, group: String? = null) =
        add(Option(context.getString(page.title), key = page.name, icon = icon, group = group, opened = page == sub || page == sub?.parent, more = true, onClick = { onPage(page) }))
    add(Option(context.getString(R.string.party_invite), context.getString(R.string.party_room, party.ticket.roomCode), selected = invited, key = "invite", icon = MovixIcons.Qr, onClick = onInvite))
    val requests = if (party.isHost) party.requests else emptyList()
    requests.forEach { r ->
        add(Option(context.getString(R.string.party_accept), key = "yes:${r.participantId}", group = context.getString(R.string.party_wants, r.nickname), onClick = { party.answer(r.participantId, true) }))
        add(Option(context.getString(R.string.party_decline), key = "no:${r.participantId}", onClick = { party.answer(r.participantId, false) }))
    }
    more(PartyPage.REACT, MovixIcons.Smile, "".takeIf { requests.isNotEmpty() })
    if (party.canChat) more(PartyPage.WRITE, MovixIcons.Bubble)
    else add(Option(context.getString(R.string.party_chat_off), enabled = false, key = "chat", icon = MovixIcons.Bubble))
    more(PartyPage.PEOPLE, MovixIcons.People)
    more(PartyPage.SETTINGS, MovixIcons.Sliders)
    if (!party.canControl) {
        add(Option(context.getString(if (party.asked) R.string.party_asked else R.string.party_ask), key = "ask", icon = MovixIcons.Hand, onClick = { if (!party.asked) party.askControl() }))
    }
    add(Option(context.getString(R.string.party_leave), key = "leave", icon = MovixIcons.Exit, danger = true, group = context.names(party.members.map { it.nickname }), onClick = onLeave))
}
