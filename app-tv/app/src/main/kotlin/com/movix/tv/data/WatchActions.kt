package com.movix.tv.data

import com.movix.tv.AppContainer
import com.movix.tv.data.account.SessionRevokedException
import com.movix.tv.data.local.AiredEpisode
import com.movix.tv.data.local.ContinueHidden
import com.movix.tv.data.local.WatchMarks
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import kotlinx.coroutines.launch

/** « Vu » à la main et retrait de « Reprendre » : écrits sur la télé, la synchro les porte au compte. */
private fun AppContainer.write(change: suspend (Map<String, String>) -> Map<String, String?>) = appScope.launch {
    change(store.values.value).forEach { (key, value) -> store.set(key, value) }
}

private fun MediaItem.toMark() = WatchMarks.Title(id, title, posterPath)

/** Épisodes diffusés ; `null` : TMDB ne répond pas, rien n'est marqué. */
private suspend fun AppContainer.aired(id: Int): List<AiredEpisode>? =
    runCatching { catalog.airedEpisodes(id) }.onFailure { android.util.Log.w("MovixVu", "épisodes de $id illisibles : $it") }.getOrNull()

/** Film ou série entière. */
fun AppContainer.setMarked(item: MediaItem, seen: Boolean) = write { values ->
    if (!seen) return@write WatchMarks.unmark(values, item.type, item.id)
    val aired = if (item.type == MediaType.TV) aired(item.id) ?: return@write emptyMap() else emptyList()
    WatchMarks.mark(store.values.value, item.type, item.toMark(), aired)
}

fun AppContainer.setEpisodes(item: MediaItem, season: Int, episodes: List<Int>, seen: Boolean) = write { values ->
    val list = episodes.map { season to it }
    if (!seen) return@write WatchMarks.unmarkEpisodes(values, item.id, list)
    val aired = aired(item.id) ?: return@write emptyMap()
    WatchMarks.markEpisodes(store.values.value, item.toMark(), list, aired)
}

/** Retire un titre de « Reprendre », ici tout de suite et sur le compte ; il revient s'il est relu. */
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
