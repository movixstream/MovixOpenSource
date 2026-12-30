package com.movix.tv.ui.explore

import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.Text
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.explore.ExploreRepository
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.PivotBringIntoViewSpec
import com.movix.tv.ui.home.ContentStart
import com.movix.tv.ui.person.requestFocusSoon
import com.movix.tv.ui.theme.MovixType
import kotlin.coroutines.cancellation.CancellationException

/** Dernières réponses, gardées pendant qu'une fiche est ouverte par-dessus la page. */
internal class Answers : ViewModel() {
    val last = object : LinkedHashMap<Any, Any>(16, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<Any, Any>?) = size > 12
    }
}

/** [value] : `null` tant que rien n'est arrivé ; [failed] : la page propose [retry]. */
internal class Load<T>(val value: T?, val failed: Boolean, val retry: () -> Unit)

/** [key] : tout ce dont la réponse dépend, limite d'âge comprise. */
@Composable
internal fun <T : Any> rememberLoad(vararg key: Any?, load: suspend ExploreRepository.() -> T): Load<T> {
    val explore = LocalContext.current.container.explore
    val answers: Answers = viewModel(key = "explore") { Answers() }
    val id = key.toList()
    var attempt by remember { mutableIntStateOf(0) }
    @Suppress("UNCHECKED_CAST")
    var result by remember(id, attempt) { mutableStateOf((answers.last[id] as T?)?.let { Result.success(it) }) }
    LaunchedEffect(id, attempt) {
        if (result != null) return@LaunchedEffect
        result = try {
            Result.success(explore.load().also { answers.last[id] = it })
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            android.util.Log.w("MovixExplore", "$id : $e")
            Result.failure(e)
        }
    }
    return Load(result?.getOrNull(), result?.isFailure == true) { attempt++ }
}

/** Focus d'une page : sur l'élément par défaut à l'arrivée, sur la carte quittée au retour d'une fiche. */
internal class ReturnFocus(private val last: MutableState<String?>) {
    private val target = last.value
    private val back = FocusRequester()
    val first = FocusRequester()
    val restoreKey get() = last.value
    var landed = false
        private set

    /** À poser sur chaque élément qui peut reprendre le focus ; [default] : celui de l'arrivée. */
    fun at(key: String, default: Boolean = false): Modifier = Modifier
        .then(if (key == target) Modifier.focusRequester(back) else Modifier)
        .then(if (default) Modifier.focusRequester(first) else Modifier)
        .onFocusChanged { if (it.hasFocus) { landed = true; last.value = key } }

    suspend fun arrive() {
        if (target != null) back.requestFocusSoon { landed }
        if (!landed) first.requestFocusSoon { landed }
    }
}

/** [ready] : la page a de quoi recevoir le focus. */
@Composable
internal fun rememberReturnFocus(ready: Boolean = true): ReturnFocus {
    val last = rememberSaveable { mutableStateOf<String?>(null) }
    val focus = remember { ReturnFocus(last) }
    LaunchedEffect(ready) { if (ready && !focus.landed) focus.arrive() }
    return focus
}

@Composable
internal fun PageTitle(text: String) =
    Text(text, style = MovixType.Title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = ContentStart, end = 48.dp, top = 40.dp, bottom = 14.dp))

/** Rangée horizontale dont l'élément choisi vient au bord gauche du contenu ; [start] : ce qui reste caché sous le menu. */
@OptIn(ExperimentalComposeUiApi::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
internal fun Strip(gap: Dp, start: Dp = 0.dp, inset: Dp = ContentStart - start, modifier: Modifier = Modifier, content: LazyListScope.() -> Unit) {
    val density = LocalDensity.current
    val pivot = remember(density, inset) { PivotBringIntoViewSpec(with(density) { inset.toPx() }) }
    CompositionLocalProvider(LocalBringIntoViewSpec provides pivot) {
        LazyRow(
            modifier.fillMaxWidth().padding(start = start).focusRestorer(),
            contentPadding = PaddingValues(start = inset, end = 48.dp, top = 8.dp, bottom = 8.dp),
            horizontalArrangement = Arrangement.spacedBy(gap),
            content = content,
        )
    }
}

@Composable
internal fun Note(text: String) = Text(text, style = MovixType.Body, modifier = Modifier.padding(start = ContentStart, top = 24.dp))

@Composable
internal fun Failed(title: Int, onRetry: () -> Unit, modifier: Modifier = Modifier, start: Dp = ContentStart) {
    Column(Modifier.padding(start = start, top = 24.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(title), style = MovixType.Panel)
        Text(stringResource(R.string.error_body), style = MovixType.Body)
        PillButton(stringResource(R.string.action_retry), onRetry, modifier)
    }
}
