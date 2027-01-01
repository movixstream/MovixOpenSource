package com.movix.tv.ui

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleIn
import androidx.compose.animation.togetherWith
import com.movix.tv.data.cinegraph.CineEntity
import com.movix.tv.data.cinegraph.CineKind
import androidx.compose.runtime.rememberCoroutineScope
import com.movix.tv.ui.player.releaseLabel
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.ui.explore.CineMapScreen
import com.movix.tv.ui.explore.CineWhyScreen
import com.movix.tv.ui.explore.SharedListScreen
import com.movix.tv.ui.theme.LocalLowRam
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.foundation.focusGroup
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.unit.dp
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.platform.LocalContext
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.withFrameNanos
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.movix.tv.container
import com.movix.tv.data.local.TvKeys
import com.movix.tv.data.local.UiKeys
import com.movix.tv.data.local.UiPrefs
import com.movix.tv.data.movix.PlayRequest
import com.movix.tv.ui.account.LinkScreen
import com.movix.tv.ui.components.AgeGate
import com.movix.tv.ui.components.Rail
import com.movix.tv.ui.components.ageKey
import com.movix.tv.ui.theme.appLanguage
import com.movix.tv.ui.components.firstVisibleSection
import com.movix.tv.ui.components.railHiddenSections
import com.movix.tv.ui.profiles.ProfilePickerScreen
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull
import com.movix.tv.ui.details.DetailsScreen
import com.movix.tv.ui.person.PersonScreen
import com.movix.tv.ui.home.BrowseScreen
import com.movix.tv.ui.home.CollectionScreen
import com.movix.tv.ui.library.LibraryScreen
import com.movix.tv.ui.live.LivePlayerScreen
import com.movix.tv.ui.live.LiveTvScreen
import com.movix.tv.ui.explore.AlertBanner
import com.movix.tv.ui.explore.CalendarScreen
import com.movix.tv.ui.explore.CineGraphScreen
import com.movix.tv.ui.explore.RequestScreen
import com.movix.tv.ui.explore.RequestsScreen
import com.movix.tv.ui.explore.SharedListsScreen
import com.movix.tv.ui.explore.YearScreen
import com.movix.tv.ui.explore.exploreShows
import com.movix.tv.ui.explore.DiscoverScreen
import com.movix.tv.ui.explore.ExploreScreen
import com.movix.tv.ui.explore.SagaScreen
import com.movix.tv.ui.explore.SagasScreen
import com.movix.tv.ui.explore.SurpriseScreen
import com.movix.tv.ui.explore.TopTenScreen
import com.movix.tv.ui.components.LocalTitleMenu
import com.movix.tv.ui.components.TitleMenu
import com.movix.tv.ui.library.ConfirmDialog
import com.movix.tv.ui.library.ListPicker
import com.movix.tv.ui.components.rememberParentalGate
import com.movix.tv.R
import androidx.compose.ui.res.stringResource
import com.movix.tv.ui.nav.ExplorePage
import com.movix.tv.data.local.ShelfEntry
import com.movix.tv.data.tmdb.MediaItem
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import com.movix.tv.ui.nav.Navigator
import com.movix.tv.ui.nav.Route
import com.movix.tv.ui.nav.Section
import com.movix.tv.ui.party.PartiesScreen
import com.movix.tv.ui.player.PlayTarget
import com.movix.tv.ui.player.PlayerScreen
import com.movix.tv.ui.search.SearchScreen
import com.movix.tv.ui.settings.SettingsScreen
import com.movix.tv.ui.theme.MovixColors

/**
 * Racine : rail à gauche pour les sections, écran plein pour la fiche et le lecteur.
 *
 * Retour : ferme la fiche ; sur une section, renvoie d'abord le focus au rail ;
 * depuis le rail, quitte l'appli. Le lecteur gère son propre Retour.
 */
@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun MovixRoot(onExit: () -> Unit) {
    val nav = remember { Navigator() }
    val railRequester = remember { FocusRequester() }
    val contentRequester = remember { FocusRequester() }
    var railFocused by remember { mutableStateOf(false) }
    val saveable = rememberSaveableStateHolder()
    val container = LocalContext.current.container
    val values by container.store.values.collectAsStateWithLifecycle()
    // Entrées du menu de gauche cachées dans les réglages (lues en direct).
    val railChosen = railHiddenSections(values)
    // Restriction d'âge du profil : les écrans de titres en dépendent. Une autre
    // restriction (autre profil, réglage changé sur le site) leur donne un état
    // neuf : aucune carte, grille ni recherche de l'ancien profil ne reste. Une
    // autre langue aussi : les titres viennent de TMDB dans celle de l'appli.
    val ageLimit by container.catalog.ageLimit.collectAsStateWithLifecycle()
    val age = "${ageKey(ageLimit)}|${appLanguage()}"
    // La TV en direct n'a pas d'âge et un salon réunit des inconnus : masqués pour un profil limité.
    val railHidden = if (ageLimit == 0) railChosen else railChosen + Section.LIVE + Section.PARTY

    // « Qui regarde ? » : au lancement (compte à plusieurs profils) ou depuis
    // Réglages › Compte. Rien n'est affiché avant de savoir s'il faut le montrer.
    var started by remember { mutableStateOf(false) }
    var picker by remember { mutableStateOf<ProfilePickerFrom?>(null) }
    // « Gérer les profils » (Réglages) : « Qui regarde ? » s'ouvre en mode gestion.
    var pickerManage by remember { mutableStateOf(false) }
    var pickerCode by remember { mutableStateOf<String?>(null) }
    var refocusContent by remember { mutableIntStateOf(0) }
    val closePicker = {
        if (picker == ProfilePickerFrom.SETTINGS) refocusContent++
        picker = null
        pickerManage = false
        pickerCode = null
    }

    BackHandler {
        when {
            nav.pop() -> Unit
            !railFocused -> runCatching { railRequester.requestFocus() }
            else -> onExit()
        }
    }

    // Passage d'un écran à l'autre : fondu court, l'écran qui arrive monte d'un
    // léger zoom. Toutes les sections partagent une clé : changer de section ne
    // recrée pas le rail (il perdrait le focus). Mode léger : fondu seul.
    val lowRam = LocalLowRam.current
    // Appui long sur une affiche, de n'importe quel écran.
    var held by remember { mutableStateOf<MediaItem?>(null) }
    var listing by remember { mutableStateOf<ShelfEntry?>(null) }
    // Pas encore sorti : on demande d'abord, d'où que parte la lecture.
    var soon by remember { mutableStateOf<Pair<PlayTarget, String>?>(null) }
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val play: (PlayTarget) -> Unit = { target ->
        val from = nav.current
        scope.launch {
            val said = container.releaseLabel(context, target)
            // Écran quitté, ou deuxième appui sur OK.
            if (nav.current != from) return@launch
            if (said == null) nav.push(Route.Player(target)) else soon = target to said
        }
    }
    soon?.let { (target, said) ->
        val movie = target.request.type == MediaType.MOVIE
        ConfirmDialog(
            stringResource(if (movie) R.string.upcoming_movie_title else R.string.upcoming_title), stringResource(R.string.upcoming_body, said),
            stringResource(R.string.upcoming_continue), onClose = { soon = null },
        ) { nav.push(Route.Player(target)) }
    }
    held?.let { m -> TitleMenu(m, onPlay = play, onLists = { listing = it }, onClose = { held = null }) }
    listing?.let { ListPicker(it) { listing = null } }
    // Movix annonce une adresse que l'appli ne connaît pas : le compte n'y va qu'avec l'accord de la personne.
    val newDomain by container.apiHost.proposed.collectAsStateWithLifecycle()
    // Profil supprimé depuis le site : en choisir un autre, une fois le film fini. Demandé une fois.
    val profileGone by container.accounts.profileGone.collectAsStateWithLifecycle()
    var goneAsked by remember { mutableStateOf(false) }
    val busy = when (nav.current) { is Route.Player, is Route.Channel, Route.Link -> true; else -> false }
    LaunchedEffect(profileGone, busy, started) {
        if (!profileGone) goneAsked = false
        else if (started && !busy && !goneAsked) {
            goneAsked = true
            if (picker == null) picker = ProfilePickerFrom.SETTINGS
        }
    }
    val gate = rememberParentalGate()
    newDomain?.takeIf { started && nav.current !is Route.Player && nav.current !is Route.Channel }?.let { domain ->
        ConfirmDialog(
            stringResource(R.string.address_title), stringResource(R.string.address_body, domain), stringResource(R.string.address_use, domain),
            onClose = { container.apiHost.refuse(domain) },
            onConfirm = { gate.ask(container.accounts.parental.locks(ageLimit)) { container.acceptDomain(domain) } },
            cancelLabel = stringResource(R.string.address_later),
        )
    }
    CompositionLocalProvider(LocalTitleMenu provides { held = it }) {
    if (!started) {
        Box(Modifier.fillMaxSize().background(MovixColors.Ink))
    } else if (picker != null) {
        // Autre profil : retour à l'accueil, la page ouverte peut lui être interdite.
        ProfilePickerScreen(onDone = { nav.select(firstVisibleSection(railChosen)); closePicker() }, onBack = closePicker, startManaging = pickerManage, startCode = pickerCode)
    } else AnimatedContent(
        targetState = nav.current,
        contentKey = { r ->
            when (r) {
                is Route.Main -> "main"
                is Route.Details -> "details:${r.type}:${r.id}"
                is Route.Person -> "person:${r.id}"
                is Route.Collection -> "collection:${r.rowId}:${r.openedAt}"
                is Route.Player -> "player"
                is Route.Channel -> "channel"
                is Route.Explore -> "explore:${r.openedAt}"
                is Route.Saga -> "saga:${r.id}"
                is Route.CineMap -> "cinemap:${r.openedAt}"
                is Route.CineWhy -> "cinewhy:${r.openedAt}"
                is Route.Shared -> "shared:${r.list.code}"
                is Route.Request -> "request:${r.request.id}"
                is Route.Discover -> "discover:${r.openedAt}"
                Route.Link -> "link"
            }
        },
        transitionSpec = {
            val enter = fadeIn(tween(if (lowRam) 160 else 220, delayMillis = 40)) +
                (if (lowRam) EnterTransition.None else scaleIn(tween(260, easing = FastOutSlowInEasing), initialScale = 0.965f))
            enter togetherWith fadeOut(tween(if (lowRam) 100 else 140))
        },
        modifier = Modifier.fillMaxSize().background(MovixColors.Ink),
        label = "screen",
    ) { route ->
        Box(Modifier.fillMaxSize().background(MovixColors.Ink)) {
        when (route) {
            is Route.Main -> {
                // Groupe de la page : requestFocus y rend la carte quittée, sinon la première.
                val contentModifier = Modifier.fillMaxSize().focusRequester(contentRequester).focusRestorer().focusGroup()
                val enterContent = { runCatching { contentRequester.requestFocus() }; Unit }
                // Réglages : sans titre, leur état ne dépend pas du profil.
                saveable.SaveableStateProvider(if (route.section == Section.SETTINGS) route.section.name else "${route.section.name}|$age") {
                    when (route.section) {
                        Section.SEARCH -> SearchScreen(
                            onOpen = { nav.push(Route.Details(it.type, it.id, it)) },
                            onSaga = { if (nav.current == route) nav.push(Route.Saga(it)) },
                            onPerson = { if (nav.current == route) nav.push(Route.Person(it.id, it.name, it.profilePath)) },
                            modifier = contentModifier.padding(start = 60.dp),
                        )
                        Section.SETTINGS -> SettingsScreen(
                            onLinkAccount = { nav.push(Route.Link) },
                            modifier = contentModifier.padding(start = 60.dp),
                            onSwitchProfile = { picker = ProfilePickerFrom.SETTINGS },
                            onManageProfiles = { pickerManage = true; pickerCode = it; picker = ProfilePickerFrom.SETTINGS },
                        )
                        Section.WATCHLIST -> LibraryScreen(
                            onOpen = { nav.push(Route.Details(it.type, it.id, it)) },
                            onOpenSaga = { nav.push(Route.Saga(it.id)) },
                            modifier = contentModifier.padding(start = 60.dp),
                        )
                        // Ignoré si un écran est déjà par-dessus (double appui sur OK pendant le fondu).
                        Section.EXPLORE -> ExploreScreen(onOpen = { if (nav.current == route) nav.push(it) }, modifier = contentModifier)
                        Section.LIVE -> LiveTvScreen(onOpen = { list, channel -> nav.push(Route.Channel(list, channel)) }, onHome = { nav.select(firstVisibleSection(railHidden)) }, modifier = contentModifier.padding(start = 60.dp))
                        Section.PARTY -> PartiesScreen(
                            onJoin = { target, seat -> if (nav.current == route) nav.push(Route.Player(target, seat)) },
                            onHome = { nav.select(firstVisibleSection(railHidden)) },
                            modifier = contentModifier.padding(start = 60.dp),
                        )
                        else -> BrowseScreen(
                            section = route.section,
                            onOpen = { nav.push(Route.Details(it.type, it.id, it)) },
                            onOpenSettings = { nav.select(Section.SETTINGS) },
                            onResume = { e ->
                                play(PlayTarget(PlayRequest(e.type, e.id, e.season, e.episode, anime = e.anime), e.meta?.title.orEmpty(), e.meta?.backdropPath))
                            },
                            modifier = contentModifier,
                            // Ignoré si un écran est déjà par-dessus (double appui sur OK pendant le fondu).
                            onOpenCollection = { if (nav.current is Route.Main) nav.push(Route.Collection(it)) },
                            onRoute = { if (nav.current is Route.Main) nav.push(it) },
                        )
                    }
                }
                Rail(
                    current = route.section,
                    // Section déjà ouverte : OK descend dans la page au lieu de ne rien faire.
                    onSelect = { if (it == route.section) enterContent() else nav.select(it) },
                    focusRequester = railRequester,
                    onFocusChanged = { railFocused = it },
                    onEnterContent = enterContent,
                    hidden = railHidden,
                )
            }
            // Fiche et lecteur : ouverts depuis « Reprendre », la recherche, Ma liste ou
            // une ancienne entrée, ils vérifient eux-mêmes que le profil peut voir le titre.
            is Route.Details -> saveable.SaveableStateProvider("details:${route.type}:${route.id}|$age") {
                AgeGate(route.type, route.id, onBack = { if (nav.current == route) nav.pop() }) {
                    DetailsScreen(
                        type = route.type, id = route.id, preview = route.preview,
                        onPlay = play,
                        modifier = Modifier.fillMaxSize(),
                        onOpen = { nav.push(Route.Details(it.type, it.id, it)) },
                        onPerson = { if (nav.current == route) nav.push(Route.Person(it.id, it.name, it.profilePath)) },
                        onSaga = { if (nav.current == route) nav.push(Route.Saga(it)) },
                        onCineGraph = { title ->
                            if (nav.current == route) nav.push(Route.CineMap(if (route.type == MediaType.TV) CineKind.TV else CineKind.MOVIE, route.id, title))
                        },
                    )
                }
            }
            is Route.Person -> saveable.SaveableStateProvider("person:${route.id}|$age") {
                PersonScreen(
                    id = route.id, name = route.name, profilePath = route.profilePath,
                    onOpen = { m ->
                        // Le titre d'où l'on vient : on y retourne au lieu d'empiler une
                        // seconde fiche identique (elles partageraient leur état sauvegardé).
                        // Rien si l'écran s'efface déjà (double appui sur OK pendant le fondu).
                        val from = nav.previous
                        if (nav.current != route) Unit
                        else if (from is Route.Details && from.type == m.type && from.id == m.id) nav.pop()
                        else nav.push(Route.Details(m.type, m.id, m))
                    },
                    onBack = { if (nav.current == route) nav.pop() },
                    onCineGraph = { name -> if (nav.current == route) nav.push(Route.CineMap(CineKind.PERSON, route.id, name)) },
                    modifier = Modifier.fillMaxSize(),
                )
            }
            is Route.Collection -> saveable.SaveableStateProvider("collection:${route.rowId}:${route.openedAt}|$age") {
                CollectionScreen(
                    rowId = route.rowId,
                    // La restriction fait partie de la session : un autre profil repart de la page 1.
                    session = "${route.rowId}:${route.openedAt}|$age",
                    onOpen = { nav.push(Route.Details(it.type, it.id, it)) },
                    modifier = Modifier.fillMaxSize(),
                )
            }
            // Limite d'âge arrivée pendant que la page est ouverte (réglage changé sur le site) : elle se ferme.
            is Route.Explore if !exploreShows(route.page, ageLimit) -> LaunchedEffect(route) { if (nav.current == route) nav.pop() }
            is Route.Request if ageLimit != 0 -> LaunchedEffect(route) { if (nav.current == route) nav.pop() }
            is Route.Explore -> saveable.SaveableStateProvider("explore:${route.openedAt}|$age") {
                val open = { m: MediaItem -> if (nav.current == route) nav.push(Route.Details(m.type, m.id, m)) }
                when (route.page) {
                    ExplorePage.TOPTEN -> TopTenScreen(route.openedAt, open, Modifier.fillMaxSize())
                    ExplorePage.SAGAS -> SagasScreen({ if (nav.current == route) nav.push(Route.Saga(it)) }, Modifier.fillMaxSize())
                    ExplorePage.CALENDAR -> CalendarScreen(route.openedAt, open, Modifier.fillMaxSize())
                    ExplorePage.SURPRISE -> SurpriseScreen("${route.openedAt}|$age", open, Modifier.fillMaxSize())
                    ExplorePage.CINEGRAPH -> CineGraphScreen(route.openedAt, { if (nav.current == route) nav.push(Route.CineMap(it.kind, it.id, it.title)) }, Modifier.fillMaxSize())
                    ExplorePage.SHARED -> SharedListsScreen(route.openedAt, { if (nav.current == route) nav.push(Route.Shared(it)) }, Modifier.fillMaxSize())
                    ExplorePage.YEAR -> YearScreen(route.openedAt, open, Modifier.fillMaxSize())
                    ExplorePage.REQUESTS -> RequestsScreen(route.openedAt, { if (nav.current == route) nav.push(Route.Request(it)) }, Modifier.fillMaxSize())
                }
            }
            is Route.Saga -> saveable.SaveableStateProvider("saga:${route.id}|$age") {
                SagaScreen(route.id, onOpen = { if (nav.current == route) nav.push(Route.Details(it.type, it.id, it)) }, onPlay = play, modifier = Modifier.fillMaxSize())
            }
            is Route.CineMap if ageLimit != 0 -> LaunchedEffect(route) { if (nav.current == route) nav.pop() }
            is Route.CineWhy if ageLimit != 0 -> LaunchedEffect(route) { if (nav.current == route) nav.pop() }
            is Route.Shared if ageLimit != 0 -> LaunchedEffect(route) { if (nav.current == route) nav.pop() }
            is Route.CineMap -> saveable.SaveableStateProvider("cinemap:${route.openedAt}|$age") {
                CineMapScreen(
                    route.kind, route.id, remember { nav.cineTrail() },
                    onOpen = { if (nav.current == route) nav.push(it.page) },
                    onWhy = { map, start -> if (nav.current == route) nav.push(Route.CineWhy(map, start)) },
                    modifier = Modifier.fillMaxSize(),
                )
            }
            is Route.CineWhy -> saveable.SaveableStateProvider("cinewhy:${route.openedAt}|$age") {
                // La page choisie prend la place du panneau : Retour ramène à la carte.
                val go = { next: Route -> if (nav.current == route) { nav.pop(); nav.push(next) } }
                CineWhyScreen(
                    route.map, route.start,
                    onExplore = { go(Route.CineMap(it.kind, it.id, it.title)) },
                    onOpen = { go(it.page) },
                    modifier = Modifier.fillMaxSize(),
                )
            }
            is Route.Shared -> saveable.SaveableStateProvider("shared:${route.list.code}|$age") {
                SharedListScreen(route.list, onOpen = { if (nav.current == route) nav.push(Route.Details(it.type, it.id, it)) }, onOpenSaga = { if (nav.current == route) nav.push(Route.Saga(it)) }, modifier = Modifier.fillMaxSize())
            }
            is Route.Request -> saveable.SaveableStateProvider("request:${route.request.id}|$age") {
                RequestScreen(route.request, onOpen = { if (nav.current == route) nav.push(Route.Details(it.type, it.id, it)) }, modifier = Modifier.fillMaxSize())
            }
            is Route.Discover -> saveable.SaveableStateProvider("discover:${route.openedAt}|$age") {
                DiscoverScreen(route.filter, "${route.openedAt}|$age", onOpen = { if (nav.current == route) nav.push(Route.Details(it.type, it.id, it)) }, modifier = Modifier.fillMaxSize())
            }
            // Limite d'âge arrivée pendant la lecture (réglage changé sur le site) : la chaîne se ferme.
            is Route.Channel -> if (ageLimit == 0) {
                LivePlayerScreen(route.channels, route.channel, onExit = { if (nav.current == route) nav.pop() })
            } else {
                LaunchedEffect(route) { if (nav.current == route) nav.pop() }
            }
            // L'épisode suivant reste dans la même série : la vérification vaut pour lui aussi.
            is Route.Player -> AgeGate(route.target.request.type, route.target.request.tmdbId, onBack = { if (nav.current == route) nav.pop() }) {
                PlayerScreen(
                    target = route.target,
                    seat = route.seat,
                    onExit = { nav.pop() },
                )
            }
            Route.Link -> LinkScreen(
                onLinked = { nav.pop() },
                onUseVipKey = { nav.select(Section.SETTINGS) },
                onLater = { nav.pop() },
            )
        }
        }
    }
    }
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) { AlertBanner(active = started && picker == null && !busy) }

    // Premier lancement sans compte : l'écran de connexion est proposé une fois.
    LaunchedEffect(Unit) {
        container.accounts.restore()
        // Compte relié par une version qui ne gardait pas la restriction d'âge du
        // profil : demandée avant d'afficher le catalogue. Hors ligne, le
        // catalogue attend (rien n'est montré plutôt que tout).
        if (container.accounts.current != null && container.accounts.limit.value == null) {
            withTimeoutOrNull(RESTRICTION_WAIT_MS) { container.accounts.resolve() }
        }
        val saved = container.store.snapshot()
        // Accueil caché dans les réglages : on ouvre la première entrée visible.
        val first = firstVisibleSection(railHiddenSections(saved))
        if (first != Section.HOME) nav.select(first)
        if (container.accounts.current == null && saved[TvKeys.LINK_PROMPTED] == null) {
            container.store.writeAll(mapOf(TvKeys.LINK_PROMPTED to "1"))
            nav.push(Route.Link)
        }
        if (container.accounts.current != null && UiPrefs.flag(saved, UiKeys.PROFILE_PROMPT)) {
            // Profils gardés sur la télé : l'écran s'ouvre sans attendre le réseau.
            // Sans liste encore (première fois), elle est seulement rapatriée :
            // l'écran viendra au prochain lancement plutôt qu'en pleine navigation.
            if (container.accounts.cachedProfiles().size > 1) {
                picker = ProfilePickerFrom.LAUNCH
            } else {
                launch { runCatching { container.accounts.profiles() } }
            }
        }
        started = true
    }

    // Retour de « Qui regarde ? » ouvert depuis les réglages : le focus revient dans la page.
    LaunchedEffect(refocusContent) {
        if (refocusContent == 0) return@LaunchedEffect
        repeat(2) { withFrameNanos { } }
        runCatching { contentRequester.requestFocus() }
    }
}

/** D'où vient « Qui regarde ? ». */
private enum class ProfilePickerFrom { LAUNCH, SETTINGS }

/** Attente de la restriction d'âge au lancement (compte relié par une ancienne version), au plus. */
private const val RESTRICTION_WAIT_MS = 8_000L

/** Fiche du titre, ou page de l'artiste. */
private val CineEntity.page: Route
    get() = item?.let { Route.Details(it.type, it.id, it) } ?: Route.Person(id, title, image)
