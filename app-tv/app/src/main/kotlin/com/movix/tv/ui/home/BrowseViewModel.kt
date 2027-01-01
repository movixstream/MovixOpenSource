package com.movix.tv.ui.home

import androidx.compose.runtime.Immutable
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.movix.tv.AppContainer
import com.movix.tv.data.account.SessionRevokedException
import com.movix.tv.data.account.toContinueEntry
import com.movix.tv.data.age.AgeLimitUnknownException
import com.movix.tv.data.age.TitleRef
import com.movix.tv.data.local.ContinueEntry
import com.movix.tv.data.local.ContinueHidden
import com.movix.tv.data.explore.TasteGroup
import com.movix.tv.data.local.Library
import com.movix.tv.data.tmdb.CatalogRepository
import com.movix.tv.data.tmdb.CatalogRow
import com.movix.tv.data.tmdb.MissingTmdbKeyException
import com.movix.tv.data.tmdb.RowKind
import com.movix.tv.data.tmdb.RowRegistry
import com.movix.tv.data.tmdb.RowSpec
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.mapLatest
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withTimeoutOrNull

@Immutable
sealed interface BrowseStatus {
    data object Loading : BrowseStatus
    data object NoKey : BrowseStatus
    data object Error : BrowseStatus
    data object Ready : BrowseStatus
    /** Tout a été chargé, mais la restriction d'âge du profil masque chaque rangée. */
    data object OnlyHidden : BrowseStatus
    /** Restriction d'âge du profil impossible à lire : rien n'est montré, et la page dit pourquoi. */
    data object UnknownLimit : BrowseStatus
}

/** Pourquoi une page n'a aucune rangée, d'après les réponses reçues. */
internal fun emptyStatus(results: Collection<Result<*>>, limit: Int?): BrowseStatus = when {
    results.any { it.exceptionOrNull() is AgeLimitUnknownException } -> BrowseStatus.UnknownLimit
    (limit ?: 0) > 0 && results.isNotEmpty() && results.none { it.isFailure } -> BrowseStatus.OnlyHidden
    else -> BrowseStatus.Error
}

/** [limit] : restriction d'âge avec laquelle ces rangées ont été filtrées (l'écran n'en montre pas d'autres). */
@Immutable
data class BrowseState(val status: BrowseStatus = BrowseStatus.Loading, val rows: List<CatalogRow> = emptyList(), val limit: Int? = null)

/** Rangée « Reprendre » filtrée pour la restriction [limit]. */
@Immutable
data class ContinueRowState(val limit: Int?, val entries: List<ContinueEntry>)

/**
 * Une page de rangées (accueil, films, séries, animés). Le premier écran d'abord,
 * la suite ensuite ([RowRegistry.waves]) ; l'assemblage (doublons, rangées trop
 * courtes) est refait à chaque étape dans l'ordre d'affichage.
 */
class BrowseViewModel(private val container: AppContainer, private var specs: List<RowSpec>, withContinue: Boolean) : ViewModel() {
    private val _state = MutableStateFlow(BrowseState())
    val state: StateFlow<BrowseState> = _state.asStateFlow()

    /** Rangée « Reprendre » lue sur le serveur pour un profil ; `null` : repli sur la rangée locale. */
    private data class ServerRow(val profileId: String, val knownAt: java.time.Instant, val entries: List<ContinueEntry>)

    /** Rangée affichée et son origine (celle du serveur n'a pas besoin de TMDB). */
    private data class ContinueSource(val entries: List<ContinueEntry>, val fromServer: Boolean)

    private val serverRow = MutableStateFlow<ServerRow?>(null)

    /** Épisodes devinés déjà vérifiés ; `null` : il n'y en a plus à proposer. Avant les rangées, qui s'en servent dès leur création. */
    private val checked = HashMap<String, Pair<Int, Int>?>()

    private val continueSource: StateFlow<ContinueSource> =
        if (!withContinue) MutableStateFlow(ContinueSource(emptyList(), false))
        else combine(container.store.values, serverRow, container.accounts.state) { values, server, account ->
            // Compte lié et réponse du serveur pour ce profil : la rangée du serveur,
            // avec ce que la télé a changé depuis.
            // Sinon (invité, routes absentes, jamais de réponse) : la rangée locale.
            // Titres retirés à la main : cachés tout de suite, sans attendre le serveur.
            val hidden = ContinueHidden.read(values, account?.profileId)
            if (account != null && server != null && server.profileId == account.profileId) ContinueSource(Library.overlayLocal(server.entries, values, server.knownAt, hidden), true)
            else ContinueSource(Library.continueWatching(values, hidden), false)
        }.stateIn(viewModelScope, SharingStarted.Eagerly, ContinueSource(emptyList(), false))

    private val continueRow: StateFlow<List<ContinueEntry>> =
        continueSource.map { it.entries }.stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())

    /**
     * « Reprendre » tel qu'il s'affiche : seulement les titres que le profil peut
     * voir (rangée du serveur ou locale). Sans restriction, la rangée telle quelle.
     */
    @OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
    val visibleContinueRow: StateFlow<ContinueRowState> =
        combine(continueSource, container.catalog.ageLimit) { source, limit -> source.entries to limit }
            .mapLatest { (all, limit) ->
                val entries = all.mapNotNull { existing(it) }
                ContinueRowState(limit, container.catalog.allowedOnly(entries, limit) { TitleRef(it.type, it.id) })
            }
            .stateIn(viewModelScope, SharingStarted.Eagerly, ContinueRowState(null, emptyList()))

    // Rafraîchissements de la rangée du serveur : délai demandé (ms), au plus un
    // appel toutes les 30 s ; les demandes reçues entre-temps n'en font qu'une.
    private val refreshRequests = Channel<Long>(Channel.CONFLATED)
    private var lastFetchAt = 0L
    // Page affichée (premier plan, pas sous le lecteur ou une fiche) ; une
    // écriture locale faite pendant qu'elle est cachée est relue à son retour.
    private var visible = false
    private var changedWhileHidden = false

    // Rangées déjà chargées : un changement de rangées (réglage de l'accueil)
    // ne charge que les nouvelles.
    private val fetched = HashMap<String, Result<List<com.movix.tv.data.tmdb.MediaItem>>>()
    // Rangées qui ne viennent pas d'une demande TMDB (plateformes, sagas, recommandations), par identifiant du registre.
    private val special = HashMap<String, List<CatalogRow>>()
    private var job: Job? = null

    // Titres demandés à TMDB pour « Reprendre » (une fois par entrée et par séance).
    private val enriching = HashSet<String>()
    private val metaLock = kotlinx.coroutines.sync.Mutex()
    // Rangée locale sans limite : 4 fiches demandées à TMDB à la fois au plus,
    // pas des centaines d'appels lancés d'un coup.
    private val enrichPermits = Semaphore(ENRICH_CONCURRENCY)

    init {
        load()
        // Autre restriction d'âge (profil changé, réglage changé sur le site) :
        // les rangées sont rechargées et filtrées pour elle.
        viewModelScope.launch {
            container.catalog.ageLimit.collect { if (it != _state.value.limit) load() }
        }
        // Autre profil, ou recommandations coupées ou remises sur le site : les rangées personnelles suivent.
        if (withContinue) viewModelScope.launch {
            combine(container.accounts.state, container.store.values) { account, values -> account?.profileId to Library.recommendationsEnabled(values) }
                .distinctUntilChanged().drop(1).collect { load() }
        }
        // Entrées venues du site (liste `continueWatching`, ids seuls) ou sans
        // fiche connue : titre, image et nom d'épisode demandés à TMDB, comme
        // le fait le site, puis gardés dans WATCH_META.
        // Rangée du serveur : déjà remplie, rien à demander à TMDB.
        if (withContinue) viewModelScope.launch {
            // Fiche absente, dans une autre langue ou incomplète (sans titre ni image : écrite autrefois par une reprise sans titre).
            continueSource.collect { source ->
                if (source.fromServer) return@collect
                source.entries.filter { (it.meta == null || it.meta.title.isBlank() || it.meta.lang != container.titleLanguage() || it.meta.backdropPath == null || it.meta.overview == null) && enriching.add(it.key) }.forEach { enrich(it) }
            }
        }
        if (withContinue) {
            viewModelScope.launch {
                for (delayMs in refreshRequests) {
                    val wait = maxOf(delayMs, lastFetchAt + REFRESH_MIN_MS - android.os.SystemClock.elapsedRealtime())
                    if (wait > 0) delay(wait)
                    lastFetchAt = android.os.SystemClock.elapsedRealtime()
                    fetchServerRow()
                }
            }
            // Compte lié, profil changé ou déconnexion : relecture tout de suite.
            viewModelScope.launch {
                container.accounts.state.map { it?.profileId }.distinctUntilChanged().collect {
                    // La rangée de l'ancien profil (ou du compte déconnecté) ne sert plus.
                    serverRow.value = null
                    lastFetchAt = 0L
                    refreshRequests.trySend(0L)
                }
            }
            // Écriture locale (position, titre ouvert, synchro) : relecture après
            // l'envoi de la synchro (5 s après la dernière écriture).
            viewModelScope.launch {
                container.store.values.drop(1).collect {
                    if (visible) refreshRequests.trySend(SYNC_SETTLE_MS) else changedWhileHidden = true
                }
            }
            // Télé réveillée sans quitter l'accueil : relecture tout de suite
            // (le délai laisse au Wi-Fi le temps de revenir).
            viewModelScope.launch {
                container.wakeups.collect { if (visible) refreshRequests.trySend(WAKE_SETTLE_MS) else changedWhileHidden = true }
            }
            // Accueil laissé affiché (titre vu sur le téléphone ou le site entre-temps) :
            // relecture régulière tant qu'il est visible.
            viewModelScope.launch {
                while (true) {
                    delay(PERIODIC_MS)
                    if (visible) refreshRequests.trySend(0L)
                }
            }
        }
    }

    /**
     * La page passe au premier plan ([shown] vrai) ou disparaît (lecteur,
     * fiche, appli en fond). Au retour, la rangée du serveur est relue.
     */
    fun setVisible(shown: Boolean) {
        if (shown == visible) return
        visible = shown
        if (!shown) return
        val delayMs = if (changedWhileHidden) SYNC_SETTLE_MS else 0L
        changedWhileHidden = false
        refreshRequests.trySend(delayMs)
    }

    private suspend fun fetchServerRow() {
        val account = container.accounts.current ?: run { serverRow.value = null; return }
        // Encore à envoyer : le serveur ne connaît la télé que jusqu'au dernier envoi complet.
        val before = container.store.snapshot()
        val knownAt = if (before[com.movix.tv.data.local.TvKeys.SYNC_OUTBOX] == null) java.time.Instant.now()
        else before[com.movix.tv.data.local.TvKeys.SENT_AT]?.let { runCatching { java.time.Instant.parse(it) }.getOrNull() } ?: java.time.Instant.EPOCH
        try {
            val items = container.history.continueWatching(account.token, account.profileId, container.tmdb.language())
            // Profil changé pendant l'appel : cette liste est celle de l'ancien.
            if (container.accounts.current?.profileId != account.profileId) return
            serverRow.value = ServerRow(account.profileId, knownAt, items.mapNotNull { it.toContinueEntry() })
            android.util.Log.i("MovixContinue", "rangée du serveur relue : ${items.size} titre(s)")
        } catch (e: SessionRevokedException) {
            serverRow.value = null
            container.accounts.logout(remote = false)
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (e: Exception) {
            // Serveur injoignable, routes pas encore déployées ou liste incomplète :
            // la dernière bonne rangée de ce profil reste, sinon la rangée locale.
            android.util.Log.w("MovixContinue", "rangée du serveur indisponible : ${e.message}")
        }
    }

    /** Épisode suivant deviné ici (le serveur, lui, connaît la série) : celui qui existe et qui est sorti, ou rien. */
    private suspend fun existing(e: ContinueEntry): ContinueEntry? {
        val s = e.season ?: return e
        val n = e.episode ?: return e
        if (e.progress.duration > 0 || serverRow.value?.entries.orEmpty().any { it.key == e.key }) return e
        if (e.key !in checked) {
            val list = runCatching { container.catalog.episodes(e.id, s) }.getOrNull().orEmpty()
            if (list.isEmpty()) return e
            val here = list.firstOrNull { it.number == n }
            val later = here?.airDate?.let { it > com.movix.tv.data.explore.Explore.day(java.time.Instant.now()) } == true
            if (here != null && !later) checked[e.key] = s to n
            else {
                val show = runCatching { container.catalog.info(e.type, e.id) }.getOrNull() ?: return e
                checked[e.key] = Library.nextEpisode(show.episodeCounts, show.lastAired, s, n - 1)
            }
        }
        val (season, episode) = checked[e.key] ?: return null
        if (season == s && episode == n) return e
        val key = Library.episodeProgressKey(e.id, season, episode)
        val values = container.store.values.value
        return e.copy(key = key, season = season, episode = episode, progress = Library.progress(values, key) ?: e.progress, meta = Library.watchMeta(values)[key] ?: e.meta?.copy(episodeName = null))
    }

    private fun enrich(e: ContinueEntry) = viewModelScope.launch {
        enrichPermits.withPermit { enrichNow(e) }
    }

    private suspend fun enrichNow(e: ContinueEntry) {
        val lang = container.titleLanguage()
        val d = runCatching { container.catalog.info(e.type, e.id) }
            .onFailure { android.util.Log.w("MovixContinue", "fiche ${e.type.path} ${e.id} introuvable : $it") }
            .getOrNull() ?: return
        val episode = if (e.season != null && e.episode != null) {
            runCatching { container.catalog.episodes(e.id, e.season).firstOrNull { it.number == e.episode } }.getOrNull()
        } else null
        val meta = com.movix.tv.data.local.WatchMeta(
            title = d.item.title,
            backdropPath = d.item.backdropPath ?: d.item.posterPath,
            episodeName = episode?.title?.takeIf { it.isNotBlank() } ?: e.meta?.episodeName,
            // Résumé de l'épisode s'il existe, sinon celui de la série ou du film.
            overview = episode?.overview?.takeIf { it.isNotBlank() } ?: d.item.overview,
            rating = d.item.rating,
            year = d.item.year,
            lang = lang,
        )
        // Une écriture à la fois, relue sur disque : les fiches demandées en parallèle
        // s'écrasaient sinon les unes les autres (chacune partait de la même carte).
        metaLock.withLock {
            val current = container.store.snapshot()
            // Fiches des cartes affichées gardées : l'éviction prend d'abord les autres.
            val shown = continueRow.value.mapTo(HashSet()) { it.key }
            container.store.set(com.movix.tv.data.local.TvKeys.WATCH_META, Library.putWatchMeta(current, e.key, meta, shown))
        }
    }

    /** Nouvelles rangées à afficher (réglage de l'accueil) : rien ne bouge si ce sont les mêmes. */
    fun setSpecs(newSpecs: List<RowSpec>) {
        if (newSpecs.map { it.id } == specs.map { it.id }) return
        specs = newSpecs
        val ready = _state.value.status == BrowseStatus.Ready
        if (!ready || newSpecs.any(::missing)) {
            if (ready) refill() else load()
            return
        }
        val rows = CatalogRepository.assemble(specs, fetched, special)
        _state.value = settled(rows, _state.value.limit)
    }

    private fun missing(spec: RowSpec) = if (spec.kind != null) spec.id !in special else fetched[spec.id]?.isSuccess != true

    /** Rangées de [spec] ; en panne, elle manque seulement. */
    private suspend fun specialRows(spec: RowSpec, limit: Int?, tastes: Deferred<Map<RowKind, List<TasteGroup>>>): List<CatalogRow> = try {
        when (spec.kind) {
            RowKind.PROVIDERS -> container.explore.homeProviders().takeIf { it.isNotEmpty() }?.let { listOf(CatalogRow(spec, emptyList(), providers = it)) }.orEmpty()
            RowKind.SAGAS -> container.explore.sagas(HOME_SAGAS).takeIf { it.isNotEmpty() }?.let { listOf(CatalogRow(spec, emptyList(), sagas = it)) }.orEmpty()
            else -> tastes.await()[spec.kind].orEmpty().map { g ->
                CatalogRow(if (spec.each != null) spec.group(g.key, g.name) else spec, container.catalog.allowedOnly(g.items, limit) { TitleRef(it.type, it.id, it.adult) })
            }
        }
    } catch (e: kotlinx.coroutines.CancellationException) {
        throw e
    } catch (e: Exception) {
        android.util.Log.w("MovixPerf", "rangée ${spec.id} : $e")
        emptyList()
    }

    /** Charge les rangées de [wanted] qui ne viennent pas de TMDB, chacune affichée dès qu'elle arrive. */
    private fun CoroutineScope.loadSpecial(wanted: List<RowSpec>, limit: Int?, shown: () -> Unit): Map<RowKind?, Job> {
        val tastes = async<Map<RowKind, List<TasteGroup>>>(start = CoroutineStart.LAZY) {
            val account = container.accounts.current
            if (account == null || !Library.recommendationsEnabled(container.store.values.value)) emptyMap()
            else try {
                container.members.tastes(account, container.tmdb.language())
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                android.util.Log.w("MovixPerf", "recommandations : $e")
                emptyMap()
            }
        }
        val jobs = wanted.filter { it.kind != null }.associate { spec ->
            spec.kind to launch {
                special[spec.id] = specialRows(spec, limit, tastes)
                shown()
            }
        }
        // Personne ne l'attend : la page ne se terminerait jamais.
        if (wanted.none { it.kind?.personal == true }) tastes.cancel()
        return jobs
    }

    /** Charge les rangées manquantes sans vider l'écran. */
    private fun refill() {
        job?.cancel()
        val wanted = specs
        val limit = _state.value.limit
        job = viewModelScope.launch {
            val missing = wanted.filter(::missing)
            val show = {
                val rows = CatalogRepository.assemble(wanted, fetched, special)
                if (rows.isNotEmpty()) _state.value = BrowseState(BrowseStatus.Ready, rows, limit)
            }
            loadSpecial(missing, limit, show)
            fetched += container.catalog.fetch(missing.filter { it.kind == null })
            show()
        }
    }

    fun load() {
        // Restriction lue avant les requêtes : elle étiquette les rangées. Si elle
        // change pendant le chargement, un nouveau chargement annule celui-ci.
        val limit = container.catalog.ageLimit.value
        _state.value = BrowseState(limit = limit)
        fetched.clear()
        special.clear()
        job?.cancel()
        val wanted = specs
        job = viewModelScope.launch {
            val t0 = android.os.SystemClock.elapsedRealtime()
            var started = false
            val early = loadSpecial(wanted, limit) {
                val rows = CatalogRepository.assemble(wanted, fetched, special)
                if (started && rows.isNotEmpty()) _state.value = BrowseState(BrowseStatus.Ready, rows, limit)
            }
            for ((step, wave) in RowRegistry.waves(wanted.filter { it.kind == null }).withIndex()) {
                fetched += container.catalog.fetch(wave)
                android.util.Log.i("MovixPerf", "étape ${step + 1} chargée en ${android.os.SystemClock.elapsedRealtime() - t0} ms")
                if (fetched.values.any { it.exceptionOrNull() is MissingTmdbKeyException }) {
                    _state.value = BrowseState(BrowseStatus.NoKey, limit = limit)
                    return@launch
                }
                // Les recommandations viennent au-dessus : un court délai évite que la page bouge sous le focus.
                if (!started) withTimeoutOrNull(SPECIAL_WAIT_MS) { (early - RowKind.SAGAS).values.joinAll() }
                started = true
                val rows = CatalogRepository.assemble(wanted, fetched, special)
                if (rows.isNotEmpty()) _state.update { BrowseState(BrowseStatus.Ready, rows, limit) }
                // Réseau coupé : l'erreur s'affiche sans attendre l'échec de toutes les autres rangées.
                else if (fetched.values.all { it.isFailure }) break
            }
            early.values.joinAll()
            if (_state.value.rows.isEmpty()) _state.value = settled(emptyList(), limit)
        }
    }

    /**
     * État final : les rangées, sinon « Rien pour ce profil ici » quand toutes ont
     * répondu mais que la restriction d'âge masque tout, sinon une erreur.
     */
    private fun settled(rows: List<CatalogRow>, limit: Int?): BrowseState = when {
        rows.isNotEmpty() -> BrowseState(BrowseStatus.Ready, rows, limit)
        else -> BrowseState(emptyStatus(fetched.values, limit), limit = limit)
    }

    private companion object {
        /** Au plus un appel à `/api/history/continue` toutes les 30 s. */
        const val REFRESH_MIN_MS = 30_000L
        /** Délai laissé à la synchro pour envoyer une écriture locale avant la relecture. */
        const val SYNC_SETTLE_MS = 6_000L
        /** Délai après le réveil de la télé, le temps que le réseau revienne. */
        const val WAKE_SETTLE_MS = 3_000L
        /** Relecture de l'accueil resté affiché. */
        const val PERIODIC_MS = 3 * 60_000L
        /** Fiches de « Reprendre » demandées à TMDB en même temps, au plus. */
        const val ENRICH_CONCURRENCY = 4
        /** Attente des plateformes et des recommandations avant le premier affichage. */
        const val SPECIAL_WAIT_MS = 2_500L
        /** Sagas montrées sur l'accueil ; les autres sont dans Explorer. */
        const val HOME_SAGAS = 20
    }
}
