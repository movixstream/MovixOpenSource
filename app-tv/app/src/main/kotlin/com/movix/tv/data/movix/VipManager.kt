package com.movix.tv.data.movix

import androidx.compose.runtime.Immutable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

@Immutable
data class VipState(
    val key: String? = null,
    val vip: Boolean = false,
    val expiresAt: String? = null,
    /**
     * Clé confirmée par le serveur depuis le lancement. Une clé seulement
     * relue du stockage peut être périmée : on ne la recopie pas dans le compte.
     */
    val checked: Boolean = false,
) {
    /** Clé gardée, mais que le serveur ne reconnaît plus. */
    val refused: Boolean get() = key != null && !vip && checked
}

/** Résultat d'une saisie de clé dans les réglages. */
enum class VipSubmitResult { OK, UNKNOWN, EXPIRED, INACTIVE, UNAVAILABLE, NETWORK }

/**
 * État de la clé VIP, comme l'ancienne appli TV : vérifiée au démarrage puis
 * toutes les 10 min. `vip:false` désactive la clé, gardée pour le dire dans les
 * réglages et la revérifier ; une erreur réseau ne change rien (on ne punit pas une coupure de box).
 *
 * `read`/`write` lisent et écrivent la clé dans le stockage local : le
 * gestionnaire reste testable sans Android.
 */
class VipManager(
    private val api: MovixApi,
    private val scope: CoroutineScope,
    private val read: suspend () -> String?,
    private val write: suspend (String?) -> Unit,
    private val periodMs: Long = 10 * 60 * 1000L,
) {
    private val _state = MutableStateFlow(VipState())
    val state: StateFlow<VipState> = _state.asStateFlow()
    private var loop: Job? = null

    /** Clé à envoyer en `x-access-key`, seulement si elle est reconnue VIP. */
    val activeKey: String? get() = _state.value.takeIf { it.vip }?.key

    /**
     * La clé enregistrée est réputée valide jusqu'à preuve du contraire :
     * l'appli démarre hors ligne sans perdre le VIP.
     */
    suspend fun restore() {
        read()?.takeIf { it.isNotBlank() }?.let { _state.value = VipState(it, vip = true) }
    }

    fun start() {
        loop?.cancel()
        loop = scope.launch {
            restore()
            while (isActive) {
                refresh()
                delay(periodMs)
            }
        }
    }

    suspend fun refresh() {
        val key = _state.value.key ?: return
        val check = runCatching { api.checkVip(key) }.getOrNull() ?: return
        if (_state.value.key != key) return
        _state.value = VipState(key, check.vip, check.expiresAtText, checked = true)
    }

    /**
     * [typed] : clé tapée, dont le serveur peut corriger une lettre confondue.
     * [wanted] : relu après la réponse, pour ne pas ranger la clé d'un compte déconnecté entre-temps.
     */
    suspend fun submit(raw: String, typed: Boolean = false, wanted: () -> Boolean = { true }): VipSubmitResult {
        val key = raw.trim()
        if (key.isEmpty()) return VipSubmitResult.UNKNOWN
        val check = runCatching { api.checkVip(key) }.getOrElse {
            return if (it is MovixHttpException) VipSubmitResult.UNAVAILABLE else VipSubmitResult.NETWORK
        }
        if (!check.vip) return when (check.reason) {
            "key_expired" -> VipSubmitResult.EXPIRED
            "key_inactive" -> VipSubmitResult.INACTIVE
            else -> {
                val exact = if (typed) runCatching { api.exactVipKey(key) }.getOrNull() else null
                if (exact != null && exact != key) submit(exact, wanted = wanted) else VipSubmitResult.UNKNOWN
            }
        }
        if (!wanted()) return VipSubmitResult.UNKNOWN
        write(key)
        _state.value = VipState(key, true, check.expiresAtText, checked = true)
        return VipSubmitResult.OK
    }

    suspend fun clear() {
        write(null)
        _state.value = VipState()
    }
}
