package com.movix.tv.data.cinegraph

import com.movix.tv.data.tmdb.TmdbApi
import com.movix.tv.data.tmdb.TmdbNamed
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext

/** Les mêmes requêtes que le site (`src/services/cineGraphService.ts`) ; [words] n'est lu qu'à la première carte. */
class CineGraphRepository(private val api: TmdbApi, words: () -> CineKeywords) {
    private val keywords by lazy(words)
    /** Relu à chaque carte : la langue de l'appli peut changer. */
    private val graph get() = CineGraph(keywords, api.language())

    /** Un échec secondaire ne retire qu'une info. */
    private suspend inline fun <reified T : Any> optional(path: String): T? = try {
        api.get<T>(path)
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }

    private suspend fun <K, V : Any> each(keys: List<K>, load: suspend (K) -> V?): Map<K, V> = coroutineScope {
        keys.map { k -> async { load(k)?.let { k to it } } }.awaitAll().filterNotNull().toMap()
    }

    suspend fun search(query: String): List<CineEntity> =
        CineGraph.hits(api.get<RawResults>("/search/multi", mapOf("query" to query, "include_adult" to "false")).results)

    /** Films et séries de la semaine, pour un premier centre. */
    suspend fun trending(): List<CineEntity> = CineGraph.hits(api.get<RawResults>("/trending/all/week").results).filter { it.kind != CineKind.PERSON }

    /** Calculée hors du fil d'affichage : une filmographie compte des centaines de titres. */
    suspend fun map(kind: CineKind, id: Int): CineMap = withContext(Dispatchers.Default) {
        if (kind == CineKind.PERSON) person(id) else work(kind, id)
    }

    private suspend fun person(id: Int): CineMap {
        val person = api.get<RawPerson>("/person/$id", mapOf("append_to_response" to "combined_credits"))
        val works = graph.sources(person).associateBy { it.key }
        val credits = each(works.keys.toList()) { key ->
            val w = works.getValue(key)
            optional<RawCredits>(if (w.kind == CineKind.MOVIE) "/movie/${w.raw.id}/credits" else "/tv/${w.raw.id}/aggregate_credits")
        }
        return graph.map(person, credits)
    }

    private suspend fun work(kind: CineKind, id: Int): CineMap = coroutineScope {
        val type = kind.name.lowercase()
        // Lue deux fois : l'œuvre, puis ses liens.
        val answer = api.get<kotlinx.serialization.json.JsonObject>(
            "/$type/$id",
            mapOf("append_to_response" to "${if (kind == CineKind.MOVIE) "credits" else "aggregate_credits"},keywords,similar,recommendations"),
        )
        val details = api.decode<RawWork>(answer)
        val links = api.decode<RawLinks>(answer)
        val team = graph.team(kind, links)
        val near = graph.candidates(kind, id, links).associateBy { it.key }
        val collection = async { links.collection?.takeIf { kind == CineKind.MOVIE }?.let { optional<RawCollection>("/collection/${it.id}") } }
        val careers = async { each((team.directors + team.actors).map { it.id }.distinct()) { optional<RawCareer>("/person/$it/combined_credits") } }
        val keywords = async {
            each<String, List<TmdbNamed>>(near.keys.toList()) { key ->
                near.getValue(key).let { optional<RawKeywords>("/${it.kind.name.lowercase()}/${it.raw.id}/keywords") }?.all
            }
        }
        graph.map(kind, details, links, collection.await(), careers.await(), keywords.await())
    }
}
