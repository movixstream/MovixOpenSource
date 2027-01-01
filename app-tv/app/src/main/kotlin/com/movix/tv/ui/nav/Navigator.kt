package com.movix.tv.ui.nav

import androidx.compose.runtime.Stable
import androidx.compose.runtime.mutableStateListOf
import com.movix.tv.data.cinegraph.CineKind
import com.movix.tv.data.explore.DiscoverFilter
import com.movix.tv.data.explore.TitleRequest
import com.movix.tv.data.explore.SharedList
import com.movix.tv.data.live.LiveChannel
import com.movix.tv.data.party.PartySeat
import com.movix.tv.data.tmdb.MediaItem
import com.movix.tv.data.tmdb.MediaType
import com.movix.tv.ui.player.PlayTarget

/** Sections du rail. */
enum class Section { SEARCH, HOME, MOVIES, SERIES, ANIME, EXPLORE, LIVE, PARTY, WATCHLIST, SETTINGS }

/** Pages d'« Explorer » ouvertes par ses tuiles (la grille filtrée a sa propre route). */
enum class ExplorePage { TOPTEN, SAGAS, CALENDAR, SURPRISE, CINEGRAPH, SHARED, YEAR, REQUESTS }

sealed interface Route {
    data class Main(val section: Section) : Route
    /** `preview` : ce qu'on sait déjà du titre, affiché tout de suite pendant le chargement de la fiche. */
    data class Details(val type: MediaType, val id: Int, val preview: MediaItem? = null) : Route
    /** Acteur ouvert depuis une fiche : nom et photo déjà connus, montrés pendant le chargement. */
    data class Person(val id: Int, val name: String, val profilePath: String? = null) : Route
    /**
     * « Voir tout » d'une rangée du registre (`rowId`). `openedAt` distingue deux
     * ouvertures : chacune repart du début, le retour d'une fiche garde la même.
     */
    data class Collection(val rowId: String, val openedAt: Long = System.nanoTime()) : Route
    /** Chaque ouverture repart du début ; le retour d'une fiche garde la même. */
    data class Explore(val page: ExplorePage, val openedAt: Long = System.nanoTime()) : Route
    data class Saga(val id: Int) : Route
    /** Une demande, ouverte depuis « Demandes ». */
    data class Request(val request: TitleRequest) : Route
    /** Carte CinéGraph autour d'un titre ou d'un artiste. */
    data class CineMap(val kind: CineKind, val id: Int, val title: String, val openedAt: Long = System.nanoTime()) : Route
    /** « Pourquoi c'est là ? », pour l'élément [start] de [map]. */
    data class CineWhy(val map: com.movix.tv.data.cinegraph.CineMap, val start: String, val openedAt: Long = System.nanoTime()) : Route
    /** Liste d'un membre, ouverte depuis « Listes partagées ». */
    data class Shared(val list: SharedList) : Route
    data class Discover(val filter: DiscoverFilter, val openedAt: Long = System.nanoTime()) : Route
    /** Chaîne de TV en direct ; [channels] : la liste d'où elle vient, pour zapper. */
    data class Channel(val channels: List<LiveChannel>, val channel: LiveChannel) : Route
    /** [seat] : place prise dans un salon WatchParty, que le lecteur va suivre. */
    data class Player(val target: PlayTarget, val seat: PartySeat? = null) : Route
    /** Liaison au compte (code à 5 caractères). */
    data object Link : Route
}

/**
 * Pile de routes maison (pas de navigation-compose) : le focus de retour est
 * géré par chaque écran, et l'APK reste petit.
 */
@Stable
class Navigator {
    private val stack = mutableStateListOf<Route>(Route.Main(Section.HOME))

    val current: Route get() = stack.last()
    val depth: Int get() = stack.size
    /** Écran juste sous l'écran courant (`null` à la racine). */
    val previous: Route? get() = stack.getOrNull(stack.lastIndex - 1)

    /** Les quatre dernières cartes CinéGraph enchaînées jusqu'à l'écran courant ; revenir sur une étape coupe la suite, comme sur le site. */
    fun cineTrail(): List<String> {
        val steps = mutableListOf<Route.CineMap>()
        stack.takeLastWhile { it is Route.CineMap || it is Route.CineWhy }.filterIsInstance<Route.CineMap>().forEach { map ->
            val at = steps.indexOfFirst { it.kind == map.kind && it.id == map.id }
            if (at >= 0) steps.subList(at, steps.size).clear()
            steps += map
        }
        return steps.takeLast(4).map { it.title }
    }

    fun push(route: Route) {
        if (stack.last() != route) stack.add(route)
    }

    /** Change de section sans empiler : le rail remplace l'écran principal. */
    fun select(section: Section) {
        stack.clear()
        stack.add(Route.Main(section))
    }

    /** `false` s'il n'y a plus rien à dépiler (l'appelant décide de quitter). */
    fun pop(): Boolean {
        if (stack.size <= 1) return false
        stack.removeAt(stack.lastIndex)
        return true
    }
}
