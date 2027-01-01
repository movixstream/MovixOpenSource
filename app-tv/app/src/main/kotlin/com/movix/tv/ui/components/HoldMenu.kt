package com.movix.tv.ui.components

import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType

class HoldAction(val icon: ImageVector, val label: String, val onClick: () -> Unit)

/** Menu de l'appui long sur une carte ; [imageUrl] `null` : image cachée par l'anti-spoil. Retour le ferme. */
@Composable
fun HoldMenu(title: String, subtitle: String, imageUrl: String?, actions: List<HoldAction>, onClose: () -> Unit) {
    Dialog(onClose, DialogProperties(usePlatformDefaultWidth = false)) {
        val first = remember { FocusRequester() }
        // OK encore appuyé à l'ouverture : ses répétitions et son relâchement ne choisissent rien.
        var ready by remember { mutableStateOf(false) }
        Box(
            Modifier.fillMaxSize().background(MovixColors.Ink.copy(alpha = 0.8f)).onPreviewKeyEvent { e ->
                if (e.type == KeyEventType.KeyDown && e.nativeKeyEvent.repeatCount == 0) ready = true
                !ready
            },
            contentAlignment = Alignment.Center,
        ) {
            Column(Modifier.width(400.dp).background(MovixColors.Panel, RoundedCornerShape(16.dp)).padding(18.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    Box(Modifier.size(107.dp, 60.dp).clip(RoundedCornerShape(7.dp))) {
                        if (imageUrl == null) MaskedImage(small = true) else TmdbImage(imageUrl, 107.dp, 60.dp, Modifier.fillMaxSize())
                    }
                    Column(Modifier.weight(1f)) {
                        Text(title, style = MovixType.Panel.copy(fontSize = 18.sp), maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(subtitle, style = MovixType.Meta, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                Spacer(Modifier.height(12.dp))
                actions.forEachIndexed { i, a ->
                    ActionRow(a, if (i == 0) Modifier.focusRequester(first) else Modifier) { onClose(); a.onClick() }
                }
            }
        }
        LaunchedEffect(Unit) { kotlinx.coroutines.delay(32); runCatching { first.requestFocus() } }
    }
}

@Composable
private fun ActionRow(action: HoldAction, modifier: Modifier, onClick: () -> Unit) {
    val source = remember { MutableInteractionSource() }
    val focused by source.collectIsFocusedAsState()
    val fg = if (focused) MovixColors.Ink else MovixColors.Text
    Row(
        modifier.fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(if (focused) MovixColors.Text else MovixColors.Panel)
            .clickable(interactionSource = source, indication = null, onClick = onClick)
            .height(40.dp).padding(horizontal = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        Image(rememberVectorPainter(action.icon), null, Modifier.size(16.dp), colorFilter = ColorFilter.tint(fg))
        Text(action.label, style = MovixType.Button.copy(color = fg), maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

/** À la place d'une image cachée par l'anti-spoil. */
@Composable
fun MaskedImage(small: Boolean = false) {
    Column(
        Modifier.fillMaxSize().background(MovixColors.Panel),
        verticalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Image(rememberVectorPainter(MovixIcons.EyeOff), null, Modifier.size(22.dp), colorFilter = ColorFilter.tint(MovixColors.Muted))
        Text(stringResource(R.string.spoiler_image), style = MovixType.Meta.copy(fontSize = if (small) 9.sp else 11.sp), maxLines = 1)
    }
}
