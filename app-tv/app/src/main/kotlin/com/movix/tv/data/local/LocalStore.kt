package com.movix.tv.data.local

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn

private val Context.movixStore: DataStore<Preferences> by preferencesDataStore(name = "movix")

/**
 * Stockage clé → chaîne, au même format que le localStorage du site
 * (`progress_*`, `watchlist_*`, `watched_episodes_tv_*`…). La synchronisation
 * de la phase 4 n'aura qu'à copier ces paires dans `/api/sync`.
 *
 * Tout est lu une fois au démarrage dans [values] ; les écritures passent par
 * DataStore, qui republie la carte entière.
 */
class LocalStore(context: Context, scope: CoroutineScope) {
    private val store = context.movixStore

    val values: StateFlow<Map<String, String>> = store.data
        .map { prefs -> prefs.asMap().entries.associate { (k, v) -> k.name to v.toString() } }
        .stateIn(scope, SharingStarted.Eagerly, emptyMap())

    fun get(key: String): String? = values.value[key]

    /** Toutes les paires, lues sur disque (au démarrage, [values] peut être encore vide). */
    suspend fun snapshot(): Map<String, String> =
        store.data.first().asMap().entries.associate { (k, v) -> k.name to v.toString() }

    /** Valeur lue sur disque : à utiliser au démarrage, avant que [values] soit rempli. */
    suspend fun read(key: String): String? = store.data.first()[stringPreferencesKey(key)]

    /**
     * Prévenu de chaque écriture faite par l'appli (pas celles de la synchro),
     * avec la valeur d'avant : la synchro s'y branche.
     */
    @Volatile var onWrite: ((key: String, before: String?) -> Unit)? = null

    suspend fun set(key: String, value: String?) = update(key) { value }

    /** Nouvelle valeur tirée de celle d'avant, d'un seul tenant : deux appuis rapprochés comptent tous les deux. */
    suspend fun update(key: String, change: (String?) -> String?) {
        var before: String? = null
        store.edit { prefs ->
            val k = stringPreferencesKey(key)
            before = prefs[k]
            val value = change(before)
            if (value == null) prefs.remove(k) else prefs[k] = value
        }
        onWrite?.invoke(key, before)
    }

    /** Change des réglages : sur le compte relié pour ceux qui le suivent, sur la télé sinon ([UiPrefs.changes]). */
    suspend fun save(change: FollowedSettings) = UiPrefs.changes(snapshot(), change).forEach { (key, value) -> set(key, value) }

    /** Préférences de lecture du profil [scope] ; la version et la qualité suivent le compte. */
    suspend fun savePlayback(scope: String?, prefs: PlaybackPrefs) {
        val now = UiPrefs.playback(snapshot(), scope)
        set(UiPrefs.playbackKey(scope), if (scope == null && prefs == PlaybackPrefs()) null else UiPrefs.encode(prefs))
        if (scope != null) save(FollowedSettings(quality = prefs.quality.takeIf { it != now.quality }, version = prefs.version.takeIf { it != now.version }))
    }

    /** Écritures venues du serveur : en un seul passage, sans prévenir [onWrite]. */
    suspend fun writeAll(values: Map<String, String?>) {
        if (values.isEmpty()) return
        store.edit { prefs ->
            values.forEach { (key, value) ->
                val k = stringPreferencesKey(key)
                if (value == null) prefs.remove(k) else prefs[k] = value
            }
        }
    }
}

/** Clés propres à la télé, jamais synchronisées. */
object TvKeys {
    const val TMDB_KEY = "movix_tv_tmdb_key"
    /** Titre et images des cartes « Reprendre », par clé de progression. */
    const val WATCH_META = "movix_tv_watch_meta"
    /** Titres retirés de « Reprendre » (voir [ContinueHidden]). */
    const val CONTINUE_HIDDEN = "movix_tv_continue_hidden"
    /** Clé VIP (`VIP-…`), envoyée en `x-access-key` à la Main API. */
    const val VIP_KEY = "movix_tv_vip_key"
    /** Clé supprimée sur la télé, tant que le profil l'a encore : elle n'est pas reprise. */
    const val VIP_REMOVED = "movix_tv_vip_removed"
    /** Préférences du lecteur : langue d'abord, sous-titres, décalage, format. */
    const val PLAYER_PREFS = "movix_tv_player_prefs"
    /** Décalage des sous-titres de la dernière vidéo réglée : « clé de progression, millisecondes ». */
    const val SUB_OFFSET = "movix_tv_sub_offset"
    /** Compte relié (jeton de session, profil). Jamais synchronisé. */
    const val ACCOUNT = "movix_tv_account"
    /** Identifiant stable de la télé, envoyé à la liaison (sessions du site). */
    const val CLIENT_ID = "movix_tv_client_id"
    /** Clés synchronisées modifiées sur la télé, pas encore envoyées, avec la valeur du serveur dont elles sont parties. */
    const val SYNC_OUTBOX = "movix_tv_sync_outbox"
    /** Dernier instant où le serveur connaissait tout ce que la télé avait changé. */
    const val SENT_AT = "movix_tv_sent_at"
    /** Compte et profil à qui appartient la bibliothèque ; absent : télé jamais reliée. */
    const val LIBRARY_OWNER = "movix_tv_library_owner"
    /** Profils dont la première synchronisation des réglages est faite, un par ligne : voir [UiPrefs.settle]. */
    const val SETTLED = "movix_tv_settings_followed"
    /** Collecte de données choisie sur le site pour ce profil : « false » = refusée. */
    const val DATA_COLLECTION = "movix_tv_data_collection"
    /** L'écran de connexion a déjà été proposé au premier lancement. */
    const val LINK_PROMPTED = "movix_tv_link_prompted"
    /** Mode enfant de la télé sans compte relié : limite d'âge (« 7 », « 12 », « 16 »), absente = désactivé. */
    const val KID_LIMIT = "movix_tv_kid_limit"
    /** Code parental (sel et empreinte, jamais le code), erreurs de suite et fin de la pause (ms). */
    const val PARENTAL_CODE = "movix_tv_parental_code"
    const val PARENTAL_FAILURES = "movix_tv_parental_failures"
    const val PARENTAL_BLOCKED = "movix_tv_parental_blocked_until"
    /** Le compte relié a un code parental. */
    const val PARENTAL_ACCOUNT = "movix_tv_parental_account"
    /** Recherches récentes (liste JSON, la plus récente d'abord), sans compte relié ; par profil : `SearchInput.recentKey`. Restent sur la télé. */
    const val SEARCH_RECENT = "movix_tv_search_recent"
    /** TV en direct : dernière liste ouverte. */
    const val LIVE_CATALOG = "movix_tv_live_catalog"
    /** WatchParty : dernier nom donné dans un salon. */
    const val PARTY_NAME = "movix_tv_party_name"
    /** Mise à jour : dernière vérification (ms). */
    const val UPDATE_LAST_CHECK = "movix_tv_update_last_check"
    /** Mise à jour : dernier manifeste plus récent que l'appli, pour la proposer sans attendre le réseau. */
    const val UPDATE_MANIFEST = "movix_tv_update_manifest"
    /** Mise à jour : `versionCode` mis de côté par « Plus tard » sur l'accueil. */
    const val UPDATE_IGNORED = "movix_tv_update_ignored"
}
