package com.movix.tv.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.account.ParentalLock
import com.movix.tv.data.account.ParentalRules
import com.movix.tv.ui.search.IconKey
import com.movix.tv.ui.search.TextKey
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** Demande le code parental avant une action. */
@Stable
class ParentalGate {
    internal class Request(val create: Boolean, val action: () -> Unit)

    internal var request by mutableStateOf<Request?>(null)

    /** Exécute [action], après le code si [guarded] ; Retour l'annule. */
    fun ask(guarded: Boolean, action: () -> Unit) {
        if (guarded) request = Request(create = false, action) else action()
    }

    /** Choix d'un code, saisi deux fois. */
    fun create() {
        request = Request(create = true) {}
    }
}

@Composable
fun rememberParentalGate(): ParentalGate {
    val gate = remember { ParentalGate() }
    gate.request?.let { request ->
        // Fenêtre à part : l'écran dessous garde son état et son focus.
        Dialog(
            onDismissRequest = { gate.request = null },
            properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
        ) {
            key(request) {
                CodePad(request.create) {
                    gate.request = null
                    request.action()
                }
            }
        }
    }
    return gate
}

/** Pavé de chiffres : le code part tout seul au quatrième. */
@Composable
private fun CodePad(create: Boolean, onApproved: () -> Unit) {
    val lock = LocalContext.current.container.accounts.parental
    val scope = rememberCoroutineScope()
    var typed by remember { mutableStateOf("") }
    var first by remember { mutableStateOf<String?>(null) }
    var problem by remember { mutableStateOf<Int?>(null) }
    val firstKey = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        withFrameNanos { }
        runCatching { firstKey.requestFocus() }
    }

    suspend fun submit(code: String) {
        if (!create) {
            when (lock.check(code)) {
                ParentalLock.Outcome.OK -> onApproved()
                ParentalLock.Outcome.WRONG -> problem = R.string.parental_wrong
                ParentalLock.Outcome.WAIT -> problem = R.string.parental_wait
            }
        } else if (first == null) {
            first = code
        } else if (first != code) {
            first = null
            problem = R.string.parental_differ
        } else {
            lock.set(code)
            onApproved()
        }
    }

    fun type(digit: Char) {
        if (typed.length >= ParentalRules.LENGTH) return
        problem = null
        typed += digit
        if (typed.length < ParentalRules.LENGTH) return
        val code = typed
        scope.launch {
            // Le dernier point se voit avant la réponse.
            delay(150)
            typed = ""
            submit(code)
        }
    }

    Box(Modifier.fillMaxSize().background(MovixColors.Ink), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            val title = when {
                !create -> R.string.parental_title
                first == null -> R.string.parental_choose
                else -> R.string.parental_confirm
            }
            Text(stringResource(title), style = MovixType.Hero, textAlign = TextAlign.Center)
            Spacer(Modifier.height(28.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                repeat(ParentalRules.LENGTH) { i ->
                    Box(Modifier.size(16.dp).background(if (i < typed.length) MovixColors.Text else MovixColors.Chip, CircleShape))
                }
            }
            Spacer(Modifier.height(14.dp))
            // Place gardée : le pavé ne bouge pas quand un message arrive.
            Text(problem?.let { stringResource(it) } ?: " ", style = MovixType.Body.copy(color = MovixColors.Red))
            Spacer(Modifier.height(14.dp))
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                val size = Modifier.size(width = 74.dp, height = 44.dp)
                listOf("123", "456", "789").forEach { line ->
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        line.forEach { d -> TextKey("$d", if (d == '1') size.focusRequester(firstKey) else size, large = true) { type(d) } }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Spacer(Modifier.width(74.dp))
                    TextKey("0", size, large = true) { type('0') }
                    IconKey(MovixIcons.Delete, stringResource(R.string.search_delete), size) {
                        if (typed.length < ParentalRules.LENGTH) typed = typed.dropLast(1)
                    }
                }
            }
        }
    }
}
