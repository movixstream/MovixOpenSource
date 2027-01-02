package com.movix.tv.ui.live

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.movix.tv.data.live.LiveCatalog
import com.movix.tv.data.live.LiveChannel
import com.movix.tv.data.live.LiveTv
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** Listes et chaînes chargées, gardées pendant qu'une chaîne est à l'écran. */
class LiveTvViewModel(private val live: LiveTv) : ViewModel() {
    var catalogs by mutableStateOf<List<LiveCatalog>?>(null); private set
    var channels by mutableStateOf<List<LiveChannel>?>(null); private set
    var failed by mutableStateOf(false); private set
    private var vip: Boolean? = null
    private var opened: String? = null
    private var loadedAt = 0L
    private var job: Job? = null

    fun loadCatalogs(vip: Boolean) {
        if (vip == this.vip && catalogs != null) return
        this.vip = vip
        load { catalogs = live.catalogs(vip).ifEmpty { null }; failed = catalogs == null }
    }

    /** Chaînes de [catalog] ; relues sans rien effacer quand elles datent (rencontres, nouveaux serveurs). */
    fun open(catalog: String, favorites: String?, again: Boolean = false) {
        val fresh = System.currentTimeMillis() - loadedAt < FRESH_MS
        if (!again && catalog == opened && (job?.isActive == true || (channels != null && fresh))) return
        if (catalog != opened) channels = null
        opened = catalog
        load { channels = live.channels(catalog, favorites); loadedAt = System.currentTimeMillis() }
    }

    fun retry(favorites: String?) {
        val at = opened
        if (catalogs == null) vip?.let(::loadCatalogs) else if (at != null) { opened = null; open(at, favorites) }
    }

    private fun load(block: suspend () -> Unit) {
        job?.cancel()
        failed = false
        job = viewModelScope.launch {
            try {
                block()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                android.util.Log.w("MovixLive", "chaînes illisibles : $e")
                failed = channels == null
            }
        }
    }

    companion object {
        const val FRESH_MS = 60_000L
    }
}
