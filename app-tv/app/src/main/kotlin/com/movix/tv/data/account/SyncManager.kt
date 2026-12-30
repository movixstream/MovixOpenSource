package com.movix.tv.data.account

import android.util.Log
import com.movix.tv.data.local.LocalStore
import com.movix.tv.data.local.Shelves
import com.movix.tv.data.local.TvKeys
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.MapSerializer
import kotlinx.serialization.builtins.nullable
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.json.Json

/**
 * Synchronisation télé ↔ site (reprise, historique, Ma liste, favoris, listes, épisodes vus).
 *
 * - Chaque écriture locale d'une clé synchronisée entre dans une file
 *   persistante, envoyée par lots 5 s après la dernière écriture, et tout de
 *   suite quand l'appli passe en arrière-plan. Seul ce qui a changé part
 *   ([SyncMerge.ops]).
 * - Tirage du profil au démarrage, au retour au premier plan (au plus toutes
 *   les 30 s) et toutes les 5 min : fusion par [SyncMerge].
 * - Un 401 du serveur = session supprimée depuis le site : déconnexion.
 */
class SyncManager(
    private val scope: CoroutineScope,
    private val store: LocalStore,
    private val api: AccountApi,
    private val accounts: AccountManager,
    private val json: Json,
) {
    private val mutex = Mutex()
    /** Clés à envoyer et, pour chacune, la valeur du serveur dont la télé est partie (`null` : aucune). */
    private val outbox = LinkedHashMap<String, String?>()
    private var flushJob: Job? = null
    private var periodicJob: Job? = null
    private var lastPullAt = 0L
    /** Envois réussis : un tirage commencé avant l'un d'eux est à refaire. */
    @Volatile private var flushCount = 0
    private val outboxSerializer = MapSerializer(String.serializer(), String.serializer().nullable)

    suspend fun start() {
        store.read(TvKeys.SYNC_OUTBOX)?.let { raw ->
            val saved = runCatching { json.decodeFromString(outboxSerializer, raw) }.getOrNull()
                // File d'une version qui ne gardait que les clés.
                ?: runCatching { json.decodeFromString(ListSerializer(String.serializer()), raw) }.getOrNull()?.associateWith { null }
            synchronized(outbox) { outbox += saved.orEmpty() }
        }
        mutex.withLock { claimLibrary() }
        store.onWrite = { key, before -> if (accounts.current != null && SyncMerge.isSynced(key)) markDirty(key, before) }
    }

    /**
     * Première synchro après la liaison : la bibliothèque de la télé est réunie
     * à celle du profil, sauf si elle vient d'un autre compte ou profil.
     */
    fun onLinked() {
        scope.launch {
            mutex.withLock {
                claimLibrary()
                enqueue(store.snapshot().keys.filter(SyncMerge::isSynced).associateWith { null })
                persistOutbox()
            }
            pull(force = true)
        }
    }

    private val Account.libraryOwner get() = "$userType/$userId/$profileId"

    /** La bibliothèque de la télé passe au compte relié ; celle d'un autre compte ou profil est d'abord vidée. */
    private suspend fun claimLibrary() {
        val owner = accounts.current?.libraryOwner ?: return
        val values = store.snapshot()
        val previous = values[TvKeys.LIBRARY_OWNER]
        if (previous == owner) return
        if (previous != null) {
            synchronized(outbox) { outbox.clear() }
            store.writeAll(values.keys.filter(SyncMerge::isSynced).associateWith { null } + (TvKeys.SYNC_OUTBOX to null))
        }
        store.writeAll(mapOf(TvKeys.LIBRARY_OWNER to owner))
    }

    fun onForeground() {
        if (accounts.current == null) return
        scope.launch { pull(force = false) }
        // Restriction d'âge changée sur le site par un parent : liste des profils
        // relue au lancement puis au plus tous les quarts d'heure (une petite requête).
        scope.launch { accounts.refreshProfiles(PROFILES_REFRESH_MS) }
        periodicJob?.cancel()
        periodicJob = scope.launch {
            while (isActive) {
                delay(5 * 60_000L)
                pull(force = true)
            }
        }
    }

    fun onBackground() {
        periodicJob?.cancel()
        flushJob?.cancel()
        scope.launch { flush() }
    }

    /** Ajoute des clés à la file ; celles qui y sont déjà gardent leur valeur de départ. */
    private fun enqueue(bases: Map<String, String?>): Boolean = synchronized(outbox) {
        val new = bases - outbox.keys
        outbox += new
        new.isNotEmpty()
    }

    private fun markDirty(key: String, before: String?) {
        if (enqueue(mapOf(key to before))) scope.launch { persistOutbox() }
        flushJob?.cancel()
        flushJob = scope.launch {
            delay(5_000)
            flush()
        }
    }

    private suspend fun persistOutbox() {
        val snapshot = synchronized(outbox) { outbox.toMap() }
        store.writeAll(mapOf(TvKeys.SYNC_OUTBOX to if (snapshot.isEmpty()) null else json.encodeToString(outboxSerializer, snapshot)))
    }

    /** Envoie la file : ce que la télé a changé dans chaque clé. */
    suspend fun flush() = mutex.withLock {
        val account = accounts.current ?: return@withLock
        if (synchronized(outbox) { outbox.isEmpty() }) return@withLock
        // Compte tout juste relié : la bibliothèque est encore celle du précédent ([onLinked]).
        if (store.read(TvKeys.LIBRARY_OWNER) != account.libraryOwner) return@withLock
        try {
            refreshLists(account)
            val pending = synchronized(outbox) { outbox.toMap() }
            val sent = store.snapshot()
            pending.flatMap { (key, base) -> SyncMerge.ops(key, sent[key], base) }.chunked(100).forEach { ops ->
                api.sync(account.token, account.userType, account.userId, account.profileId, ops)
            }
            flushCount++
            // Une clé réécrite pendant l'envoi reste dans la file.
            val now = store.snapshot()
            synchronized(outbox) { pending.keys.forEach { k -> if (now[k] == sent[k]) outbox.remove(k) else outbox[k] = sent[k] } }
            persistOutbox()
        } catch (e: SessionRevokedException) {
            accounts.logout(remote = false)
        } catch (e: Exception) {
            Log.w("MovixSync", "envoi reporté : ${e.message}")
        }
    }

    /**
     * Une liste perso changée part entière : celles du serveur sont relues juste
     * avant, pour garder un titre qu'un autre appareil vient d'y ajouter.
     */
    private suspend fun refreshLists(account: Account) {
        if (synchronized(outbox) { Shelves.LISTS !in outbox }) return
        val remote = api.profileData(account.token, account.profileId)
        // Profil entièrement vide : le serveur n'a pas pu lire son fichier.
        if (remote.isEmpty()) return
        val pending = synchronized(outbox) { outbox.filterKeys { it == Shelves.LISTS } }
        val local = store.snapshot().filterKeys { it == Shelves.LISTS }
        store.writeAll(SyncMerge.merge(local, remote.filterKeys { it == Shelves.LISTS }, pending).applyLocal)
        synchronized(outbox) { outbox[Shelves.LISTS] = remote[Shelves.LISTS] }
        persistOutbox()
    }

    /**
     * « Qui regarde ? » : la télé passe sur [profile]. Les écritures en attente
     * partent d'abord à l'ancien profil ; puis la bibliothèque de la télé
     * (reprise, Ma liste, vus) est remplacée par celle du nouveau profil, sans
     * fusion : sinon l'historique d'un profil se recopierait dans l'autre.
     *
     * `false` si le serveur ne répond pas (rien n'a changé) ou si la session
     * a été supprimée depuis le site (déconnexion).
     */
    suspend fun switchProfile(profile: LinkedProfile): Boolean {
        val account = accounts.current ?: return false
        if (account.profileId == profile.id) return true
        flush()
        if (accounts.current == null) return false
        // Envoi impossible : on ne jette pas les écritures de l'ancien profil.
        if (synchronized(outbox) { outbox.isNotEmpty() }) return false
        val remote = try {
            api.profileData(account.token, profile.id)
        } catch (e: SessionRevokedException) {
            accounts.logout(remote = false)
            return false
        } catch (e: Exception) {
            Log.w("MovixSync", "changement de profil impossible : ${e.message}")
            return false
        }
        mutex.withLock {
            val local = store.snapshot()
            val cleared = local.keys.filter(SyncMerge::isSynced).associateWith<String, String?> { null }
            store.writeAll(cleared + remote.filterKeys(SyncMerge::isSynced) + (TvKeys.LIBRARY_OWNER to account.copy(profileId = profile.id).libraryOwner))
            synchronized(outbox) { outbox.clear() }
            persistOutbox()
            accounts.useProfile(profile)
            lastPullAt = System.currentTimeMillis()
        }
        accounts.syncProfileVip(remote["access_code"])
        Log.i("MovixSync", "profil changé : ${remote.count { SyncMerge.isSynced(it.key) }} clé(s) reçue(s)")
        return true
    }

    /** Tire le profil du serveur et fusionne. */
    suspend fun pull(force: Boolean) {
        val account = accounts.current ?: return
        val now = System.currentTimeMillis()
        if (!force && now - lastPullAt < 30_000) return
        lastPullAt = now
        val sentBefore = flushCount
        val remote = try {
            api.profileData(account.token, account.profileId)
        } catch (e: SessionRevokedException) {
            accounts.logout(remote = false)
            return
        } catch (e: Exception) {
            Log.w("MovixSync", "tirage reporté : ${e.message}")
            return
        }
        val stale = mutex.withLock {
            // Profil changé pendant le tirage : ces données sont celles de l'ancien.
            if (accounts.current?.profileId != account.profileId) return
            val local = store.snapshot()
            if (local[TvKeys.LIBRARY_OWNER] != account.libraryOwner) return
            // Envoi passé pendant le tirage : ces données ne le contiennent peut-être pas.
            if (flushCount != sentBefore) return@withLock true
            val pending = synchronized(outbox) { outbox.toMap() }
            val result = SyncMerge.merge(local, remote, pending)
            store.writeAll(result.applyLocal)
            synchronized(outbox) { (outbox.keys + result.push).toList().forEach { outbox[it] = remote[it] } }
            persistOutbox()
            Log.i("MovixSync", "profil fusionné : ${result.applyLocal.size} reçue(s), ${result.push.size} à envoyer")
            false
        }
        if (stale) return pull(force = true)
        // Clé VIP posée sur le site après la liaison (ou profil sans clé) : voir VipProfileRule.
        accounts.syncProfileVip(remote["access_code"])
        flush()
    }

    private companion object {
        const val PROFILES_REFRESH_MS = 15 * 60_000L
    }
}
