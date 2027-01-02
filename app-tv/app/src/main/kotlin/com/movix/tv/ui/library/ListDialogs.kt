package com.movix.tv.ui.library

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsFocusedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.local.ShelfEntry
import com.movix.tv.data.local.Shelves
import com.movix.tv.ui.components.MovixIcons
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.profiles.NameField
import com.movix.tv.ui.profiles.tryFocus
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import kotlinx.coroutines.launch

/** Comme sur Apple TV et LG. */
private const val NAME_MAX = 100

/** Fenêtre plein écran : elle garde le focus, et le rend à l'écran du dessous en se fermant. */
@Composable
private fun ListDialog(onClose: () -> Unit, alpha: Float, content: @Composable () -> Unit) {
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Box(Modifier.fillMaxSize().background(MovixColors.Ink.copy(alpha = alpha)), contentAlignment = Alignment.Center) { content() }
    }
}

@Composable
private fun FocusOnOpen(requester: FocusRequester) = LaunchedEffect(Unit) {
    var tries = 0
    while (!requester.tryFocus() && tries++ < 10) withFrameNanos { }
}

/** « Ajouter à une liste » : les listes perso avec une coche, et « Nouvelle liste ». */
@Composable
fun ListPicker(entry: ShelfEntry, onClose: () -> Unit) {
    val container = LocalContext.current.container
    val values by container.store.values.collectAsStateWithLifecycle()
    val lists = remember(values[Shelves.LISTS]) { Shelves.lists(values[Shelves.LISTS]) }
    val first = remember { FocusRequester() }
    var naming by remember { mutableStateOf(false) }
    ListDialog(onClose, alpha = 1f) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Text(stringResource(R.string.list_add_title), style = MovixType.Title)
            Text(entry.title, style = MovixType.Body, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.Center, modifier = Modifier.padding(top = 6.dp).width(520.dp))
            LazyColumn(Modifier.padding(top = 20.dp, bottom = 10.dp).width(400.dp).heightIn(max = 280.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                items(lists, key = { it.id }) { list ->
                    val on = entry in list
                    PickerRow(
                        list.name, list.items.size.toString(),
                        onClick = { container.appScope.launch { container.store.update(Shelves.LISTS) { Shelves.toggleInList(it, list.id, entry) } } },
                        modifier = if (list === lists.first()) Modifier.focusRequester(first) else Modifier,
                    ) { fg ->
                        Box(
                            Modifier.size(20.dp).then(if (on) Modifier.background(MovixColors.Red, CircleShape) else Modifier.border(1.5.dp, fg, CircleShape)),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (on) Image(rememberVectorPainter(MovixIcons.Check), null, Modifier.size(12.dp), colorFilter = ColorFilter.tint(Color.White))
                        }
                    }
                }
                item(key = "new") {
                    PickerRow(stringResource(R.string.list_new), null, { naming = true }, if (lists.isEmpty()) Modifier.focusRequester(first) else Modifier) { fg ->
                        Image(rememberVectorPainter(MovixIcons.Plus), null, Modifier.size(20.dp), colorFilter = ColorFilter.tint(fg))
                    }
                }
            }
            PillButton(stringResource(R.string.list_done), onClose)
        }
        FocusOnOpen(first)
        if (naming) {
            ListNameDialog("", onClose = { naming = false }) { name ->
                container.appScope.launch { container.store.update(Shelves.LISTS) { Shelves.createList(it, name, listOf(entry)) } }
            }
        }
    }
}

@Composable
private fun PickerRow(name: String, count: String?, onClick: () -> Unit, modifier: Modifier, icon: @Composable (Color) -> Unit) {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val fg = if (focused) MovixColors.Ink else MovixColors.Text
    Row(
        modifier.fillMaxWidth().heightIn(min = 40.dp).background(if (focused) MovixColors.Text else MovixColors.Panel, RoundedCornerShape(12.dp))
            .clickable(interactionSource = source, indication = null, onClick = onClick).padding(horizontal = 14.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        icon(fg)
        Text(name, style = MovixType.Button.copy(color = fg), maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.weight(1f))
        if (count != null) Text(count, style = MovixType.Meta.copy(color = if (focused) MovixColors.Dim else MovixColors.Muted))
    }
}

/** Nom d'une liste, nouvelle ([name] vide) ou à renommer. */
@Composable
internal fun ListNameDialog(name: String, onClose: () -> Unit, onSave: (String) -> Unit) {
    var value by remember { mutableStateOf(name) }
    val field = remember { FocusRequester() }
    val save = remember { FocusRequester() }
    ListPanel(stringResource(if (name.isEmpty()) R.string.list_new else R.string.list_rename_title), onClose) {
        Box(Modifier.focusRequester(field)) { NameField(value, { value = it.take(NAME_MAX) }, stringResource(R.string.list_name)) }
        Spacer(Modifier.height(18.dp))
        // Bas depuis le champ : « Enregistrer », et non le bouton le plus au centre.
        Row(Modifier.focusRestorer(save).focusGroup(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PillButton(stringResource(R.string.list_cancel), onClose)
            PillButton(stringResource(R.string.list_save), { onSave(value); onClose() }, Modifier.focusRequester(save), enabled = value.isNotBlank())
        }
    }
    FocusOnOpen(field)
}

@Composable
internal fun ListDeleteDialog(name: String, onClose: () -> Unit, onDelete: () -> Unit) =
    ConfirmDialog(stringResource(R.string.list_delete_title), stringResource(R.string.list_delete_body, name), stringResource(R.string.list_delete), onClose, onConfirm = onDelete)

/** Le focus arrive sur « Annuler » : un double appui ne confirme rien. */
@Composable
internal fun ConfirmDialog(title: String, body: String, action: String, onClose: () -> Unit, cancelLabel: String = stringResource(R.string.list_cancel), onConfirm: () -> Unit) {
    val cancel = remember { FocusRequester() }
    ListPanel(title, onClose) {
        Text(body, style = MovixType.Body)
        Spacer(Modifier.height(18.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            PillButton(cancelLabel, onClose, Modifier.focusRequester(cancel))
            PillButton(action, { onConfirm(); onClose() })
        }
    }
    FocusOnOpen(cancel)
}

@Composable
private fun ListPanel(title: String, onClose: () -> Unit, content: @Composable () -> Unit) = ListDialog(onClose, alpha = 0.8f) {
    Column(Modifier.width(520.dp).background(MovixColors.Panel, RoundedCornerShape(14.dp)).padding(28.dp)) {
        Text(title, style = MovixType.Panel.copy(fontSize = 22.sp))
        Spacer(Modifier.height(16.dp))
        content()
    }
}
