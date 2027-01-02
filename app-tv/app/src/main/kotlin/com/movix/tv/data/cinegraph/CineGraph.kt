package com.movix.tv.data.cinegraph

import com.movix.tv.data.tmdb.NON_FICTION_GENRES
import com.movix.tv.data.tmdb.TmdbNamed
import com.movix.tv.data.tmdb.VOICE_MENTION
import com.movix.tv.data.tmdb.isNotARole

/**
 * Range les réponses de TMDB en zones et attache à chaque élément la raison de
 * sa présence, sans réseau. Mêmes règles et mêmes cas de test que le site
 * (`src/services/cineGraph/build.ts`, `tests/fixtures/cinegraph.json`).
 */
class CineGraph(private val words: CineKeywords, private val language: String) {
    class Candidate(val kind: CineKind, val raw: RawWork) {
        val key = "${kind.name.lowercase()}-${raw.id}"
        val entity get() = raw.entity(kind)
    }

    /** Réalisateurs d'un film ou créateurs d'une série, deux au plus ; six têtes d'affiche. */
    class Team(val directors: List<RawMember>, val actors: List<RawMember>, val job: CineJob) {
        val people = (directors + actors).distinctBy { it.id }
    }

    private class Role(val work: Candidate, val characters: MutableList<String> = mutableListOf()) {
        val reason get() = CineReason.Plays(characters.joinToString(" / ").ifEmpty { null })
    }
    private class Craft(val work: Candidate, val job: CineJob)
    private class Career(val roles: List<Role>, val crew: List<Craft>, val crewFirst: Boolean) {
        /** Un cinéaste joue peu : on lit alors la distribution de ses œuvres. */
        val sources get(): List<Candidate> {
            val played = roles.map { it.work }
            val made = crew.map { it.work }
            return (if (crewFirst) made.ifEmpty { played } else played.ifEmpty { made }).take(12)
        }
    }
    private class Linked(val work: Candidate, val people: MutableSet<Int> = linkedSetOf())

    // ---------- Choix faits avant les requêtes secondaires ----------

    fun team(kind: CineKind, links: RawLinks): Team {
        val movie = kind == CineKind.MOVIE
        val directors = if (movie) links.credits.crew.filter { it.job == "Director" } else links.createdBy
        // Séries : la liste est triée par présence à l'écran ; `order` y reflète la première saison.
        val cast = if (movie) links.credits.cast.sortedBy { it.order ?: Int.MAX_VALUE } else links.aggregateCredits.cast.map { it.copy(order = null) }
        return Team(directors.distinctBy { it.id }.take(2), cast.distinctBy { it.id }.take(6), if (movie) CineJob.DIRECTOR else CineJob.CREATOR)
    }

    /** Dix recommandations puis dix œuvres similaires, sans doublon ni œuvre confidentielle. */
    fun candidates(kind: CineKind, id: Int, links: RawLinks): List<Candidate> {
        val seen = hashSetOf("${kind.name.lowercase()}-$id")
        return listOf(links.recommendations, links.similar).flatMap { list ->
            list.results.asSequence()
                .mapNotNull { raw -> raw.kind(kind)?.takeIf { !raw.adult && raw.votes >= MIN_VOTES }?.let { Candidate(it, raw) } }
                .filter { seen.add(it.key) }.take(10).toList()
        }
    }

    /** Œuvres dont lire la distribution pour la carte d'un artiste. */
    fun sources(person: RawPerson): List<Candidate> = career(person).sources

    // ---------- Rôles et métiers ----------

    private fun label(character: String?, name: String, order: Int?) =
        character?.takeUnless { isNotARole(it, name, order) }?.replace(VOICE_MENTION, "")?.trim()?.ifEmpty { null }

    /** Un vrai rôle de fiction : ni talk-show ni documentaire, ni simple passage. */
    private fun realRole(credit: RawWork, kind: CineKind, name: String): Boolean = when {
        credit.adult || credit.genreIds.orEmpty().any { it in NON_FICTION_GENRES } -> false
        // Un seul épisode : rôle invité. Aucun genre : cérémonie ou émission spéciale.
        kind == CineKind.TV && (credit.episodes < 2 || credit.genreIds?.isEmpty() == true) -> false
        else -> !isNotARole(credit.character, name, credit.order)
    }

    private fun job(credit: RawWork, kind: CineKind): CineJob? = when {
        kind == CineKind.MOVIE && credit.job == "Director" -> CineJob.DIRECTOR
        kind == CineKind.MOVIE && (credit.job == "Writer" || credit.job == "Screenplay") -> CineJob.WRITER
        kind == CineKind.TV && credit.job == "Creator" -> CineJob.CREATOR
        kind == CineKind.TV && credit.job == "Director" && credit.episodes >= 2 -> CineJob.DIRECTOR
        else -> null
    }

    private fun career(person: RawPerson): Career {
        val roles = LinkedHashMap<String, Role>()
        for (credit in person.career.cast) {
            val kind = credit.kind() ?: continue
            if (credit.announced || !realRole(credit, kind, person.name)) continue
            val work = Candidate(kind, credit)
            val role = roles.getOrPut(work.key) { Role(work) }
            label(credit.character, person.name, credit.order)?.takeIf { it !in role.characters }?.let(role.characters::add)
        }
        val crew = LinkedHashMap<String, Craft>()
        for (credit in person.career.crew) {
            val kind = credit.kind() ?: continue
            // Pour les métiers, un documentaire réalisé reste une vraie œuvre.
            if (credit.adult || credit.announced || credit.genreIds.orEmpty().any { it in NON_FICTION_GENRES && it != DOCUMENTARY }) continue
            val job = job(credit, kind) ?: continue
            val work = Candidate(kind, credit)
            // Créer une série compte plus qu'en réaliser des épisodes, réaliser un film plus que l'écrire.
            val strongest = if (kind == CineKind.MOVIE) CineJob.DIRECTOR else CineJob.CREATOR
            if (work.key !in crew || (job == strongest && crew.getValue(work.key).job != strongest)) crew[work.key] = Craft(work, job)
        }
        return Career(roles.values.sortedByDescending { it.work.raw.votes }, crew.values.sortedByDescending { it.work.raw.votes }, person.department in CREW_DEPARTMENTS)
    }

    // ---------- Carte d'une œuvre ----------

    /** Chaque œuvre n'apparaît qu'une fois, dans la zone la plus forte ; ses autres liens sont des raisons en plus. */
    fun map(kind: CineKind, details: RawWork, links: RawLinks, collection: RawCollection?, careers: Map<Int, RawCareer>, keywords: Map<String, List<TmdbNamed>>): CineMap {
        val team = team(kind, links)
        val root = details.entity(kind)
        val items = LinkedHashMap<String, CineItem>()
        val zones = mutableListOf<CineZone>()
        fun free(work: Candidate) = work.key != root.key && work.key !in items
        fun add(work: Candidate, zone: CineZoneKind, reason: CineReason): String {
            items[work.key] = CineItem(work.entity, zone, listOf(reason))
            return work.key
        }
        fun also(key: String, reason: CineReason) { items.computeIfPresent(key) { _, item -> item.copy(reasons = item.reasons + reason) } }
        fun named(ids: Set<Int>, members: List<RawMember>) = members.filter { it.id in ids }.map { it.entity }

        fun member(m: RawMember, reason: CineReason) {
            // Qui réalise et joue garde une seule fiche, avec deux raisons.
            if (m.entity.key in items) also(m.entity.key, reason) else items[m.entity.key] = CineItem(m.entity, CineZoneKind.TEAM, listOf(reason))
        }
        team.directors.forEach { member(it, CineReason.Crew(team.job)) }
        team.actors.forEach { member(it, CineReason.Plays(label(it.mainCharacter, it.name, it.order))) }
        zones += CineZone(CineZoneKind.TEAM, items.keys.take(CineZoneKind.TEAM.limit))

        if (kind == CineKind.MOVIE && collection != null && collection.parts.isNotEmpty()) {
            val parts = collection.parts.filter { !it.adult && it.kind(CineKind.MOVIE) == CineKind.MOVIE }.distinctBy { it.id }
            // Volet annoncé sans date : en dernier.
            val sorted = (if (parts.any { it.id == details.id }) parts else parts + details).sortedBy { it.releaseDate?.ifEmpty { null } ?: "9999" }
            val keys = sorted.withIndex().filter { it.value.id != details.id }.take(CineZoneKind.SAGA.limit)
                .map { (n, part) -> add(Candidate(CineKind.MOVIE, part), CineZoneKind.SAGA, CineReason.Saga(collection.name, n + 1, sorted.size)) }
            zones += CineZone(CineZoneKind.SAGA, keys, saga = collection.name)
        }

        val made = LinkedHashMap<String, Linked>()
        for (director in team.directors) for (credit in careers[director.id]?.crew.orEmpty()) {
            val work = credit.kind() ?: continue
            // Un épisode réalisé ne fait pas de la série une œuvre du cinéaste.
            val same = if (kind == CineKind.MOVIE) credit.job == "Director" && work == CineKind.MOVIE else credit.job == "Creator"
            if (same && !credit.adult && !credit.announced) Candidate(work, credit).let { made.getOrPut(it.key) { Linked(it) }.people += director.id }
        }
        val madeKeys = made.values.filter { free(it.work) }.sortedByDescending { it.work.raw.votes }.take(CineZoneKind.DIRECTOR.limit)
            .map { add(it.work, CineZoneKind.DIRECTOR, CineReason.SameDirector(named(it.people, team.directors), team.job)) }
        zones += CineZone(CineZoneKind.DIRECTOR, madeKeys, named(madeKeys.flatMapTo(HashSet()) { made.getValue(it).people }, team.directors), team.job)

        val played = LinkedHashMap<String, Linked>()
        for (actor in team.actors) for (credit in careers[actor.id]?.cast.orEmpty()) {
            val work = credit.kind() ?: continue
            if (realRole(credit, work, actor.name)) Candidate(work, credit).let { played.getOrPut(it.key) { Linked(it) }.people += actor.id }
        }
        val playedKeys = played.values.filter { free(it.work) && it.work.raw.votes >= MIN_VOTES }
            .sortedWith(compareByDescending<Linked> { it.people.size }.thenByDescending { it.work.raw.votes }).take(CineZoneKind.CAST.limit)
            .map { add(it.work, CineZoneKind.CAST, CineReason.SharedCast(named(it.people, team.actors))) }
        zones += CineZone(CineZoneKind.CAST, playedKeys)

        // Ambiance : des thèmes et des genres partagés, jamais un simple « similaire » sans explication.
        class Match(val work: Candidate, val themes: List<TmdbNamed>, val genres: List<TmdbNamed>) { val score = 3 * themes.size + genres.size }
        val themes = links.keywords.all.filterNot { words.isMeta(it.name) }.distinctBy { it.id }
        val moodKeys = candidates(kind, details.id, links).filter(::free).mapNotNull { work ->
            val ids = keywords[work.key]?.mapTo(HashSet()) { it.id } ?: return@mapNotNull null
            Match(work, themes.filter { it.id in ids }, links.genres.filter { it.id in work.raw.genreIds.orEmpty() }).takeIf { it.themes.isNotEmpty() || it.genres.size >= 2 }
        }.sortedWith(compareByDescending<Match> { it.score }.thenByDescending { it.work.raw.votes }).take(CineZoneKind.MOOD.limit).map { m ->
            // « dream » et « dreams » donnent le même libellé.
            val labels = m.themes.map { words.label(it.name, language) }.distinctBy { it.lowercase() }.take(3)
            add(m.work, CineZoneKind.MOOD, CineReason.Themes(labels, m.genres.take(3)))
        }
        zones += CineZone(CineZoneKind.MOOD, moodKeys)

        val works = zones.filter { it.kind != CineZoneKind.TEAM }.flatMap { it.items }
        for (key in works) {
            val zone = items.getValue(key).zone
            if (zone != CineZoneKind.DIRECTOR) made[key]?.let { also(key, CineReason.SameDirector(named(it.people, team.directors), team.job)) }
            if (zone != CineZoneKind.CAST) played[key]?.let { also(key, CineReason.SharedCast(named(it.people, team.actors))) }
        }
        for (m in team.people) {
            val linked = linkedWorks(careers[m.id], m.name)
            works.filter { it in linked }.forEach { relate(items, m.entity.key, it) }
        }
        return CineMap(root, links.genres, false, zones.filter { it.items.isNotEmpty() }, items)
    }

    private fun linkedWorks(career: RawCareer?, name: String): Set<String> = buildSet {
        career?.cast?.forEach { c -> c.kind()?.takeIf { realRole(c, it, name) }?.let { add(Candidate(it, c).key) } }
        career?.crew?.forEach { c -> c.kind()?.takeIf { job(c, it) in setOf(CineJob.DIRECTOR, CineJob.CREATOR) }?.let { add(Candidate(it, c).key) } }
    }

    private fun relate(items: MutableMap<String, CineItem>, first: String, second: String) {
        items.computeIfPresent(first) { _, i -> i.copy(related = i.related + second) }
        items.computeIfPresent(second) { _, i -> i.copy(related = i.related + first) }
    }

    // ---------- Carte d'un artiste ----------

    fun map(person: RawPerson, credits: Map<String, RawCredits>): CineMap {
        val career = career(person)
        val items = LinkedHashMap<String, CineItem>()
        val roles = career.roles.associateBy { it.work.key }
        val crafts = career.crew.associateBy { it.work.key }
        fun role(r: Role): String {
            items[r.work.key] = CineItem(r.work.entity, CineZoneKind.ROLES, listOfNotNull(r.reason, crafts[r.work.key]?.let { CineReason.CrewOn(it.job) }))
            return r.work.key
        }
        fun craft(c: Craft): String {
            items[c.work.key] = CineItem(c.work.entity, CineZoneKind.CREW, listOfNotNull(CineReason.CrewOn(c.job), roles[c.work.key]?.reason))
            return c.work.key
        }
        // Le métier principal ouvre la carte et garde les œuvres communes ; l'autre ne montre que des œuvres connues.
        fun secondary(work: Candidate) = work.key !in items && work.raw.votes >= MIN_VOTES
        val zones = mutableListOf<CineZone>()
        if (career.crewFirst) {
            zones += CineZone(CineZoneKind.CREW, career.crew.take(CineZoneKind.CREW.limit).map(::craft))
            zones += CineZone(CineZoneKind.ROLES, career.roles.filter { secondary(it.work) }.take(CineZoneKind.ROLES.limit).map(::role))
        } else {
            zones += CineZone(CineZoneKind.ROLES, career.roles.take(CineZoneKind.ROLES.limit).map(::role))
            zones += CineZone(CineZoneKind.CREW, career.crew.filter { secondary(it.work) }.take(CineZoneKind.CREW.limit).map(::craft))
        }
        // Fond du centre : l'œuvre la plus connue du métier principal.
        val backdrop = items.values.firstNotNullOfOrNull { it.entity.backdrop }

        class Shared(val member: RawMember, val works: MutableMap<String, Candidate> = linkedMapOf())
        val partners = LinkedHashMap<Int, Shared>()
        val directors = LinkedHashMap<Int, Shared>()
        for (source in career.sources) {
            val found = credits[source.key] ?: continue
            val movie = source.kind == CineKind.MOVIE
            found.cast.forEachIndexed { n, m ->
                val rank = if (movie) m.order ?: n else n
                // Têtes d'affiche seulement, pas la figuration.
                if (rank < 15 && m.id != person.id && !isNotARole(m.mainCharacter, m.name, if (movie) m.order else null)) partners.getOrPut(m.id) { Shared(m) }.works[source.key] = source
            }
            if (movie) found.crew.filter { it.job == "Director" && it.id != person.id }.forEach { directors.getOrPut(it.id) { Shared(it) }.works[source.key] = source }
        }
        for ((found, zone) in listOf(partners to CineZoneKind.PARTNERS, directors to CineZoneKind.DIRECTORS)) {
            // Au moins deux œuvres ensemble ; partenaire avant réalisateur.
            val faithful = found.values.filter { it.works.size >= 2 && it.member.entity.key !in items }
                .sortedWith(compareByDescending<Shared> { it.works.size }.thenByDescending { it.member.popularity }).take(zone.limit)
            for (s in faithful) {
                val works = s.works.values.sortedByDescending { it.raw.votes }
                items[s.member.entity.key] = CineItem(s.member.entity, zone, listOf(CineReason.Together(works.map { it.entity })))
                works.filter { it.key in items }.forEach { relate(items, s.member.entity.key, it.key) }
            }
            zones += CineZone(zone, faithful.map { it.member.entity.key })
        }
        val root = CineEntity(CineKind.PERSON, person.id, person.name, person.profilePath, backdrop)
        return CineMap(root, emptyList(), career.crewFirst, zones.filter { it.items.isNotEmpty() }, items)
    }

    companion object {
        /** En dessous, l'œuvre est trop confidentielle pour la carte. */
        private const val MIN_VOTES = 50
        private const val DOCUMENTARY = 99
        private val CREW_DEPARTMENTS = setOf("Directing", "Writing", "Creator")

        /** Recherche et tendances : films, séries et artistes. */
        fun hits(results: List<RawWork>): List<CineEntity> = results.filter { !it.adult }.mapNotNull { r ->
            if (r.mediaType != "person") return@mapNotNull r.kind()?.let(r::entity)
            val known = r.knownFor.map { it.entity(it.kind() ?: CineKind.MOVIE).title }.filter { it.isNotEmpty() }.take(2)
            CineEntity(CineKind.PERSON, r.id, r.name.orEmpty(), r.profilePath, knownFor = known.joinToString(", ").ifEmpty { null })
        }.distinctBy { it.key }
    }
}
