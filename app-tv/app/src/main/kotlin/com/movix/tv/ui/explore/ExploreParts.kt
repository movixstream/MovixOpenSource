package com.movix.tv.ui.explore

import com.movix.tv.ui.components.failureText
import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.gestures.LocalBringIntoViewSpec
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.tv.material3.Text
import com.movix.tv.AppContainer
import com.movix.tv.R
import com.movix.tv.container
import com.movix.tv.data.account.SessionRevokedException
import com.movix.tv.data.explore.ExploreRepository
import com.movix.tv.data.tmdb.TmdbImage
import com.movix.tv.ui.components.PillButton
import com.movix.tv.ui.components.PivotBringIntoViewSpec
import com.movix.tv.ui.components.TmdbImage
import com.movix.tv.ui.home.ContentStart
import com.movix.tv.ui.person.requestFocusSoon
import com.movix.tv.ui.profiles.NameField
import com.movix.tv.ui.theme.MovixColors
import com.movix.tv.ui.theme.MovixType
import com.movix.tv.ui.theme.titleLine
import java.text.NumberFormat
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

    /** « Réessayer » s'en va avec le message : la page rechargée choisit de nouveau sa première carte. */
    fun again(retry: () -> Unit): () -> Unit = { landed = false; retry() }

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

/** Chaque ligne occupe exactement `lineHeight`, comme sur LG : sinon Compose garde la hauteur naturelle de la police au bord du texte et décale la suite. */
internal fun TextStyle.exactLines() = copy(lineHeightStyle = MovixType.FullLine)

@Composable
internal fun PageTitle(text: String) =
    Text(text, style = MovixType.Title, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.padding(start = ContentStart, end = 48.dp, top = 40.dp, bottom = 6.dp).titleLine())

/**
 * Page à onglets : elle s'ouvre sur son onglet choisi. Si la première réponse est une panne, « Réessayer » prend
 * la sélection, sauf si on a déjà bougé ; une fois choisi, il la rend à l'onglet en partant. À poser sur « Réessayer ».
 */
@Composable
internal fun rememberRetryFocus(failed: Boolean, loaded: Boolean, focus: ReturnFocus, opening: String): Modifier {
    val retry = remember { FocusRequester() }
    var opened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(failed, loaded) {
        if (!failed && focus.restoreKey == RETRY) focus.first.requestFocusSoon { focus.restoreKey != RETRY }
        if (!failed && !loaded) return@LaunchedEffect
        if (failed && !opened && focus.restoreKey.let { it == null || it == opening }) retry.requestFocusSoon { focus.restoreKey == RETRY }
        opened = true
    }
    return Modifier.focusRequester(retry).then(focus.at(RETRY))
}

private const val RETRY = "retry"

/** Page sans onglets : la première carte prend la sélection du bouton [opening] quand elle arrive, si personne n'a encore bougé. À poser sur elle, avec sa clé. */
@Composable
internal fun rememberCardFocus(ready: Boolean, focus: ReturnFocus, opening: String): (String) -> Modifier {
    val card = remember { FocusRequester() }
    var landed by remember { mutableStateOf(false) }
    // Une seule fois : revenir ensuite au premier onglet ne fait pas sauter la sélection.
    var opened by rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(ready) {
        if (!ready) return@LaunchedEffect
        val key = focus.restoreKey
        if (!opened && (key == null || key == opening)) {
            landed = false
            card.requestFocusSoon { landed }
        }
        opened = true
    }
    return { key -> Modifier.focusRequester(card).onFocusChanged { if (it.hasFocus) landed = true }.then(focus.at(key)) }
}

/** Focus d'une rangée : sa dernière carte choisie, sinon [first], tant que cette carte est affichée. */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
internal fun Modifier.restoreOrFirst(state: LazyListState, first: FocusRequester): Modifier {
    val atStart by remember(state) { derivedStateOf { state.firstVisibleItemIndex == 0 } }
    return focusRestorer(if (atStart) first else FocusRequester.Default)
}

/** Rangée horizontale dont l'élément choisi vient au bord gauche du contenu ; [start] : ce qui reste caché sous le menu. */
@OptIn(ExperimentalComposeUiApi::class, androidx.compose.foundation.ExperimentalFoundationApi::class)
@Composable
internal fun Strip(gap: Dp, start: Dp = 0.dp, inset: Dp = ContentStart - start, modifier: Modifier = Modifier, vertical: Dp = 8.dp, first: FocusRequester = FocusRequester.Default, content: LazyListScope.() -> Unit) {
    val state = rememberLazyListState()
    val density = LocalDensity.current
    val pivot = remember(density, inset) { PivotBringIntoViewSpec(with(density) { inset.toPx() }) }
    CompositionLocalProvider(LocalBringIntoViewSpec provides pivot) {
        LazyRow(
            modifier.fillMaxWidth().padding(start = start).restoreOrFirst(state, first),
            state = state,
            contentPadding = PaddingValues(start = inset, end = 48.dp, top = vertical, bottom = vertical),
            horizontalArrangement = Arrangement.spacedBy(gap),
            content = content,
        )
    }
}

@Composable
internal fun Note(text: String) = Text(text, style = MovixType.Body, modifier = Modifier.padding(start = ContentStart, top = 24.dp))

/** [top] : complète l'écart déjà laissé par l'élément du dessus jusqu'à 44 px ; [movix] : voir [failureText]. */
@Composable
internal fun Failed(title: Int, onRetry: () -> Unit, modifier: Modifier = Modifier, start: Dp = ContentStart, top: Dp = 14.dp, movix: Boolean = false) {
    Column(Modifier.padding(start = start, top = top), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(stringResource(title), style = MovixType.Panel)
        Text(failureText(LocalContext.current, movix), style = MovixType.Body.exactLines())
        PillButton(stringResource(R.string.action_retry), onRetry, modifier)
    }
}

/** Image du titre en haut à droite, fondue dans le noir de la page. */
@Composable
internal fun BoxScope.CornerBackdrop(path: String?) = Box(Modifier.align(Alignment.TopEnd).size(640.dp, 400.dp)) {
    TmdbImage(TmdbImage.backdrop(path), 640.dp, 400.dp, Modifier.fillMaxSize())
    Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to MovixColors.Ink, 0.35f to MovixColors.Ink.copy(alpha = 0.6f), 0.7f to MovixColors.Ink.copy(alpha = 0f))))
    Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.5f to MovixColors.Ink.copy(alpha = 0f), 0.98f to MovixColors.Ink)))
}

/** Champ de recherche d'une page ; absent avant sa première réponse ([ready]), sinon il prendrait le focus de la première carte. */
@Composable
internal fun SearchField(value: String, onChange: (String) -> Unit, hint: Int, ready: Boolean, modifier: Modifier) {
    var shown by rememberSaveable { mutableStateOf(false) }
    if (ready) shown = true
    Box(modifier.size(400.dp, 46.dp).focusGroup()) {
        if (shown) NameField(value, onChange, stringResource(hint), KeyboardCapitalization.None)
    }
}

/** Nombre écrit dans la langue de l'appli. */
internal fun Context.count(n: Int): String = NumberFormat.getIntegerInstance(resources.configuration.locales[0]).format(n)

/** Demande faite au nom du compte ; une session coupée depuis le site délie la télé. */
internal suspend fun <T> AppContainer.asMember(load: suspend () -> T): T = try {
    load()
} catch (e: SessionRevokedException) {
    accounts.logout(remote = false)
    throw e
}
