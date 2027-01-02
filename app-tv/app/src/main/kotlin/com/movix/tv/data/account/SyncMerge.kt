package com.movix.tv.data.account

import com.movix.tv.data.local.AntiSpoiler
import com.movix.tv.data.local.FollowedSettings
import com.movix.tv.data.local.Library
import com.movix.tv.ui.player.SkipSettings
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject

/**
 * Fusion entre la bibliothèque de la télé et le profil du serveur. Fonctions
 * pures (testées sans Android).
 *
 * - `progress_*` : le `timestamp` le plus récent gagne, dans les deux sens ;
 *   absente du serveur et rien en attente : supprimée ailleurs, elle l'est ici.
 * - Autres clés : le serveur gagne (comme le site), sauf si la télé a une
 *   écriture en attente sur la clé : on fusionne alors les deux ([union]) et
 *   les changements de la télé repartent au serveur ([ops]).
 */
object SyncMerge {
    private val SYNCED = listOf(
        Regex("^progress_\\d+$"),
        Regex("^progress_tv_\\d+_s\\d+_e\\d+$"),
        Regex("^continueWatching$"),
        Regex("^watchlist_(movie|tv)$"),
        Regex("^watched_(movie|tv)$"),
        Regex("^watched_episodes_tv_\\d+$"),
        Regex("^${AntiSpoiler.KEY}$"),
        Regex("^favorite_(movie|collections)$"),
        Regex("^favorites_tv$"),
        Regex("^watchlist_collections$"),
        Regex("^custom_lists$"),
        Regex("^live_tv_favorite_channels$"),
        Regex("^(episode|movie|show)ReleaseAlerts$"),
    )

    /** Réglages du site : reçus, jamais envoyés, pour qu'une vieille valeur de la télé ne les change pas. */
    private val RECEIVED = setOf(Library.HISTORY_DISABLED_KEY, Library.RECOMMENDATIONS_DISABLED_KEY, SkipSettings.KEY)

    fun isSynced(key: String): Boolean = key in RECEIVED || key in FollowedSettings.KEYS || SYNCED.any { it.matches(key) }

    private fun isProgress(key: String) = key.startsWith("progress_")

    /**
     * [applyLocal] : valeurs à écrire sur la télé (`null` = supprimer).
     * [push] : clés dont la valeur (après [applyLocal]) doit partir au serveur.
     */
    data class Result(val applyLocal: Map<String, String?>, val push: Set<String>)

    private val json = Json { ignoreUnknownKeys = true }

    /** [pending] : clés en attente d'envoi, avec la valeur du serveur dont la télé est partie. */
    fun merge(local: Map<String, String>, remote: Map<String, String>, pending: Map<String, String?>): Result {
        val apply = LinkedHashMap<String, String?>()
        val push = LinkedHashSet<String>()
        val keys = (local.keys + remote.keys).filter(::isSynced).toSortedSet()
        for (key in keys) {
            val l = local[key]
            val r = remote[key]
            if (l == r) continue
            // Réglage, profil entièrement vide (panne ?) : gardé.
            if (remote.isEmpty() && key in FollowedSettings.KEYS && key !in pending) continue
            // Profil entièrement vide (serveur en panne) : gardé.
            if (key in RECEIVED) {
                if (remote.isNotEmpty()) apply[key] = r
                continue
            }
            if (isProgress(key)) {
                when {
                    // Profil entièrement vide : le serveur répond ainsi quand il n'a pas pu lire son fichier.
                    r == null -> if (key in pending || remote.isEmpty()) push += key else apply[key] = null
                    // Supprimée sur la télé, et le serveur n'a pas bougé depuis : la suppression part.
                    l == null -> if (key in pending && pending[key] == r) push += key else apply[key] = r
                    timestampOf(r) > timestampOf(l) -> apply[key] = r
                    else -> push += key
                }
                continue
            }
            if (key in pending) {
                val merged = if (l != null && r != null) union(l, r, pending[key]) else l
                if (merged != l) apply[key] = merged
                push += key
            } else {
                apply[key] = r
            }
        }
        return Result(apply, push)
    }

    private fun timestampOf(raw: String): String =
        runCatching { (json.parseToJsonElement(raw).jsonObject["timestamp"] as? JsonPrimitive)?.contentOrNull }.getOrNull() ?: ""

    /**
     * Réunit deux valeurs JSON : tableaux par identité, objets clé par clé, y
     * compris les listes qu'ils contiennent (`continueWatching`). Ce que la télé
     * a changé depuis [baseRaw] l'emporte sur le serveur ; sans [baseRaw], tout
     * ce qu'elle a. Autre forme : la valeur de la télé.
     */
    fun union(localRaw: String, remoteRaw: String, baseRaw: String? = null): String {
        val l = parse(localRaw) ?: return localRaw
        val r = parse(remoteRaw) ?: return localRaw
        val b = baseRaw?.let(::parse)
        return when {
            l is JsonArray && r is JsonArray -> unionLists(l, r, b as? JsonArray).toString()
            l is JsonObject && r is JsonObject -> {
                val base = b as? JsonObject
                JsonObject((r.keys + l.keys).mapNotNull { name ->
                    val lv = l[name]
                    val rv = r[name]
                    val value = if (lv is JsonArray && rv is JsonArray) unionLists(lv, rv, base?.get(name) as? JsonArray) else pick(lv, rv, base?.get(name))
                    value?.let { name to it }
                }.toMap()).toString()
            }
            else -> localRaw
        }
    }

    private fun unionLists(local: JsonArray, remote: JsonArray, base: JsonArray?): JsonArray {
        val l = local.associateBy(::identity)
        val r = remote.associateBy(::identity)
        val b = base.orEmpty().associateBy(::identity)
        return JsonArray((l.keys + r.keys).mapNotNull { pick(l[it], r[it], b[it]) })
    }

    /** Valeur gardée ; `null` : retirée. */
    private fun pick(local: JsonElement?, remote: JsonElement?, base: JsonElement?): JsonElement? {
        if (local == base) return remote
        // Titre ouvert des deux côtés : la dernière ouverture gagne.
        val localAt = local?.let { text(it, "lastAccessed") }
        val remoteAt = remote?.let { text(it, "lastAccessed") }
        if (localAt != null && remoteAt != null && remoteAt > localAt) return remote
        // Liste perso changée des deux côtés : ses titres sont réunis.
        val items = (local as? JsonObject)?.get("items") as? JsonArray ?: return local
        val theirs = (remote as? JsonObject)?.get("items") as? JsonArray ?: return local
        val old = base as? JsonObject
        val name = if (local["name"] == old?.get("name")) remote["name"] else local["name"]
        return JsonObject(local + listOfNotNull(name?.let { "name" to it }, "items" to unionLists(items, theirs, old?.get("items") as? JsonArray)))
    }

    /** Au plus autant de changements par opération : le serveur en refuse plus de 200. */
    private const val MAX_CHANGES = 100

    /**
     * Opérations qui portent au serveur ce que la télé a changé dans [key]
     * depuis [baseRaw], comme le site : la valeur entière effacerait ce qu'un
     * autre appareil vient d'y ajouter. Vide si rien n'a changé.
     */
    fun ops(key: String, value: String?, baseRaw: String?): List<SyncOp> {
        if (key in RECEIVED) return emptyList()
        if (value == null) return listOf(SyncOp(key, null))
        if (value == baseRaw) return emptyList()
        val new = if (isProgress(key)) null else parse(value)
        val base = baseRaw?.let(::parse)
        return when (new) {
            is JsonArray -> {
                val (added, removed) = changes(new, base as? JsonArray)
                // `arrayAdd` ne remplace pas un élément déjà là : l'ancien est d'abord retiré.
                removed.map { SyncOp(key, it.toString(), "arrayRemove") } + added.map { SyncOp(key, it.toString(), "arrayAdd") }
            }
            is JsonObject -> patches(new, base as? JsonObject ?: JsonObject(emptyMap())).map { SyncOp(key, it.toString(), "objPatch") }
            else -> listOf(SyncOp(key, value))
        }
    }

    private fun patches(new: JsonObject, base: JsonObject): List<JsonObject> {
        val lists = ArrayList<Pair<String, JsonObject>>()
        val values = ArrayList<Pair<String, JsonElement>>()
        for ((name, value) in new) {
            if (value == base[name]) continue
            // Le serveur perdrait les éléments sans identifiant (anciens films, un simple nombre) : liste entière.
            if (value !is JsonArray || value.any { serverIdentity(it) == null }) {
                values += name to value
                continue
            }
            val (added, removed) = changes(value, base[name] as? JsonArray)
            // Ici un ajout remplace l'élément de même identité : ne retirer que les disparus.
            val kept = value.map(::identity).toSet()
            fun patch(kind: String, items: List<JsonElement>) = items.chunked(MAX_CHANGES).forEach {
                lists += name to JsonObject(mapOf("__arrayPatch" to JsonObject(mapOf(kind to JsonArray(it)))))
            }
            patch("add", added)
            patch("remove", removed.filter { identity(it) !in kept })
        }
        val gone = (base.keys - new.keys).map(::JsonPrimitive)
        return (lists.map { listOf(it) } + values.chunked(MAX_CHANGES)).map { JsonObject(mapOf("set" to JsonObject(it.toMap()))) } +
            gone.chunked(MAX_CHANGES).map { JsonObject(mapOf("remove" to JsonArray(it))) }
    }

    /** Éléments nouveaux ou modifiés de [new], et anciennes versions à retirer. */
    private fun changes(new: JsonArray, base: JsonArray?): Pair<List<JsonElement>, List<JsonElement>> {
        val before = base.orEmpty().associateBy(::identity)
        val after = new.associateBy(::identity)
        return after.filter { (id, e) -> before[id] != e }.values.toList() to before.filter { (id, e) -> after[id] != e }.values.toList()
    }

    private fun parse(raw: String): JsonElement? = runCatching { json.parseToJsonElement(raw) }.getOrNull()

    private fun text(e: JsonElement?, name: String): String? = ((e as? JsonObject)?.get(name) as? JsonPrimitive)?.contentOrNull

    private fun identity(e: JsonElement): String = serverIdentity(e) ?: e.toString()

    /** Même règle que le serveur (`getArrayItemIdentity`) : ses `arrayAdd` et `arrayRemove` s'y fient. */
    private fun serverIdentity(e: JsonElement): String? {
        val episode = (e as? JsonObject)?.get("episodeInfo")
        val parts = listOf(text(e, "type"), text(e, "id"), text(episode, "season"), text(episode, "episode"))
        return parts.joinToString("|") { it.orEmpty() }.takeIf { it != "|||" }
    }
}
