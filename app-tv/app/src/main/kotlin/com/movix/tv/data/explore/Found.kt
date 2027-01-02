package com.movix.tv.data.explore

import com.movix.tv.data.tmdb.CatalogRepository
import com.movix.tv.data.tmdb.TmdbItem
import com.movix.tv.data.tmdb.TmdbPersonHit

enum class Job { ACTRESS, ACTOR, DIRECTING }

/** Rangées de la recherche, au-dessus des films. */
data class Extras(val sagas: List<Saga> = emptyList(), val people: List<TmdbPersonHit> = emptyList())

/** Règles des sagas et des personnes trouvées par la recherche (cas communs : `tests/fixtures/recherche.json`). */
object Found {
    /** TMDB propose aussi des gens sans rapport : chaque mot tapé doit commencer un mot du nom. */
    fun people(query: String, found: List<TmdbPersonHit>): List<TmdbPersonHit> {
        val typed = words(query)
        if (typed.isEmpty()) return emptyList()
        return found.filter { p ->
            val parts = words(p.name)
            p.profilePath != null && p.knownFor.isNotEmpty() && typed.all { w -> parts.any { it.startsWith(w) } }
        }.take(6)
    }

    fun job(department: String?, gender: Int): Job? = when (department) {
        "Acting" -> if (gender == 1) Job.ACTRESS else Job.ACTOR
        "Directing" -> Job.DIRECTING
        else -> null
    }

    fun sagaIds(found: List<TmdbItem>): List<Int> = found.filter { it.posterPath != null }.take(4).map { it.id }

    /** TMDB ne marque que les films, pas la saga : un seul film pour adultes suffit à l'écarter, quel que soit le profil. */
    fun sagaAdult(films: List<TmdbItem>): Boolean = films.any { it.adult }

    fun sagaShown(posters: List<String?>): Boolean = posters.count { it != null } >= 2

    private fun words(text: String) = CatalogRepository.fold(text).split(' ').filter { it.isNotEmpty() }
}
