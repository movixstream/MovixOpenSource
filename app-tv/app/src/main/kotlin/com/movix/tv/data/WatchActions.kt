package com.movix.tv.data

import com.movix.tv.AppContainer
import com.movix.tv.data.account.SessionRevokedException
import com.movix.tv.data.account.toContinueEntry
import com.movix.tv.data.explore.Explore
import com.movix.tv.data.local.AiredEpisode
import com.movix.tv.data.local.ContinueEntry
import com.movix.tv.data.local.ContinueHidden
import com.movix.tv.data.local.Library
import com.movix.tv.data.local.WatchMarks
import com.movix.tv.data.tmdb.Episode
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import java.time.Instant

/** « Vu » à la main et retrait de « Reprendre » : écrits sur la télé, la synchro les porte au compte. */
private fun AppContainer.write(change: suspend (Map<String, String>) -> Map<String, String?>) = appScope.launch {
    change(store.values.value).forEach { (key, value) -> store.set(key, value) }
}

private fun MediaItem.toMark() = WatchMarks.Title(id, title, posterPath)

/** Épisodes diffusés ; `null` : TMDB ne répond pas. */
private suspend fun AppContainer.aired(id: Int): List<AiredEpisode>? =
    runCatching { catalog.airedEpisodes(id) }.onFailure { android.util.Log.w("MovixVu", "épisodes de $id illisibles : $it") }.getOrNull()

/** Remet d'accord une série et ses épisodes diffusés ; sans réponse de TMDB, la prochaine ouverture de la fiche le fera. */
fun AppContainer.settleSeries(item: MediaItem) = write {
    val aired = aired(item.id) ?: return@write emptyMap()
    WatchMarks.settle(store.values.value, item.toMark(), aired)
}

/** Film ou série entière : écrit tout de suite, la série corrigée ensuite. */
fun AppContainer.setMarked(item: MediaItem, seen: Boolean) = appScope.launch {
    // Vu : le titre quitte « À voir » tout de suite, sans attendre le serveur.
    write { if (seen) WatchMarks.mark(it, item.type, item.toMark(), emptyList()) + WatchMarks.leaveWatchlist(it, item.type, item.id) else WatchMarks.unmark(it, item.type, item.id) }.join()
    if (seen && item.type == MediaType.TV) settleSeries(item)
}

/** Épisodes : ceux dont la date est passée tout de suite, ceux sans date si TMDB les dit diffusés. */
fun AppContainer.setEpisodes(item: MediaItem, season: Int, episodes: List<Episode>, seen: Boolean) = appScope.launch {
    if (!seen) {
        write { values -> WatchMarks.unmarkEpisodes(values, item.id, episodes.map { season to it.number }) }
        return@launch
    }
    val today = Explore.day(Instant.now())
    val (dated, undated) = episodes.partition { !it.airDate.isNullOrBlank() }
    write { values -> leaving(values, item, WatchMarks.addEpisodes(values, item.id, season, dated.filter { it.airDate!! <= today }.map { it.number })) }.join()
    write {
        val aired = aired(item.id) ?: return@write emptyMap()
        val values = store.values.value
        val writes = leaving(values, item, WatchMarks.markEpisodes(values, item.toMark(), undated.map { season to it.number }, aired))
        writes + WatchMarks.settle(values + writes.filterValues { it != null }.mapValues { it.value!! }, item.toMark(), aired)
    }
}

/** Épisode marqué : la série est commencée, elle quitte « À voir ». */
private fun leaving(values: Map<String, String>, item: MediaItem, writes: Map<String, String?>): Map<String, String?> =
    if (writes.isEmpty()) writes else writes + WatchMarks.leaveWatchlist(values, item.type, item.id)

/** Sans compte, c'est la télé qui range « À voir » ; sinon le serveur le dit. */
fun AppContainer.tidyWatchlist() = write { if (accounts.current != null || Library.historyDisabled(it)) emptyMap() else WatchMarks.settleWatchlist(it) }

/** Titres « En cours » : ceux du serveur, qui tient la règle ; sans compte ou sans réponse, ceux de la télé. */
suspend fun AppContainer.inProgress(): List<ContinueEntry> {
    val account = accounts.current
    if (account != null) try {
        // Ce qui vient d'être regardé compte.
        sync.flush()
        return history.inProgress(account.token, account.profileId, tmdb.language()).mapNotNull { it.toContinueEntry() }
    } catch (e: SessionRevokedException) {
        accounts.logout(remote = false)
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        android.util.Log.w("MovixContinue", "« En cours » du serveur indisponible : ${e.message}")
    }
    return store.snapshot().let { Library.started(it, ContinueHidden.read(it, accounts.current?.profileId)) }
}

/** Retire un titre de « Reprendre » et d'« En cours », ici tout de suite et sur le compte ; il revient s'il est relu. */
fun AppContainer.hideContinue(type: MediaType, id: Int) = appScope.launch {
    val account = accounts.current
    store.set(ContinueHidden.key(account?.profileId), ContinueHidden.hide(store.values.value, account?.profileId, type, id))
    if (account == null) return@launch
    try {
        history.hide(account.token, account.profileId, type, id)
    } catch (e: SessionRevokedException) {
        accounts.logout(remote = false)
    } catch (e: java.io.IOException) {
        android.util.Log.w("MovixContinue", "retrait non envoyé : ${e.message}")
    }
}
