package com.movix.tv.data.tmdb

import android.content.Context
import com.movix.tv.R
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** Date d'un épisode pas encore sorti. Même règle que `src/utils/episodeDates.ts` ; cas communs : `tests/fixtures/episodes-a-venir.json`. */
object EpisodeDates {
    /** Jour annoncé, s'il n'est pas encore arrivé. Sans heure connue, l'épisode compte comme sorti dès le jour même. */
    fun upcoming(airDate: String?, today: LocalDate = LocalDate.now()): LocalDate? =
        runCatching { LocalDate.parse(airDate.orEmpty()) }.getOrNull()?.takeIf { it > today }

    /** « 13 janv. 2027 », « Jan 13, 2027 ». */
    fun format(day: LocalDate, locale: Locale): String =
        day.format(DateTimeFormatter.ofPattern(if (locale.language == "fr") "d MMM yyyy" else "MMM d, yyyy", locale))

    /** « Diffusion prévue le 13 janv. 2027 » ; `null` pour un épisode sorti ou sans date. */
    fun label(context: Context, airDate: String?): String? = say(context, airDate, R.string.scheduled_date)

    /** « Sortie prévue le 13 janv. 2027 » ; `null` pour un film sorti ou sans date. */
    fun releasing(context: Context, date: String?): String? = say(context, date, R.string.release_date)

    /** « Pas sorti · 13 janv. 2027 » ; `null` pour un film sorti ou sans date. */
    fun unreleased(context: Context, date: String?): String? = say(context, date, R.string.not_released)

    private fun say(context: Context, day: String?, text: Int): String? = upcoming(day)?.let {
        context.getString(text, format(it, locale(context)))
    }

    /** Mêmes langues que les textes de l'appli : anglais, sinon français. */
    fun locale(context: Context): Locale =
        if (context.resources.configuration.locales[0].language == "en") Locale.US else Locale.FRANCE
}
