package com.movix.tv.ui.live

import android.content.Context
import com.movix.tv.R
import com.movix.tv.data.live.LiveChannel
import com.movix.tv.data.live.LiveRules
import com.movix.tv.data.live.LiveServer
import java.util.Locale

/** Genres donnés en anglais par le serveur. */
private val GENRES = mapOf(
    "sport" to R.string.live_genre_sport, "sports" to R.string.live_genre_sport, "general" to R.string.live_genre_general,
    "movies" to R.string.live_genre_movies, "kids" to R.string.live_genre_kids, "entertainment" to R.string.live_genre_entertainment,
    "documentary" to R.string.live_genre_documentary, "music" to R.string.live_genre_music, "news" to R.string.live_genre_news,
    "lifestyle" to R.string.live_genre_lifestyle,
)
private val CATALOGS = mapOf(
    LiveRules.FAVORITES to R.string.live_favorites,
    "vavoo_france" to R.string.live_country_france, "vavoo_france-sport" to R.string.live_country_france_sport,
    "vavoo_united-kingdom" to R.string.live_country_united_kingdom, "vavoo_germany" to R.string.live_country_germany,
    "vavoo_italy" to R.string.live_country_italy, "vavoo_spain" to R.string.live_country_spain,
    "vavoo_portugal" to R.string.live_country_portugal, "vavoo_netherlands" to R.string.live_country_netherlands,
    "vavoo_poland" to R.string.live_country_poland, "vavoo_romania" to R.string.live_country_romania,
    "vavoo_bulgaria" to R.string.live_country_bulgaria, "vavoo_croatia" to R.string.live_country_croatia,
    "vavoo_albania" to R.string.live_country_albania, "vavoo_turkey" to R.string.live_country_turkey,
    "vavoo_balkans" to R.string.live_country_balkans, "vavoo_arabia" to R.string.live_country_arabia,
    "vavoo_russia" to R.string.live_country_russia,
)

/** [name] quand le serveur envoie un genre ou une liste que l'appli ne connaît pas. */
internal fun genreName(context: Context, name: String): String = GENRES[name.lowercase(Locale.ROOT)]?.let(context::getString) ?: name
internal fun catalogName(context: Context, id: String, name: String): String = CATALOGS[id]?.let(context::getString) ?: name

/** « FHD · Serveur 7 », sinon « Standard » ; une rencontre garde le nom de son flux. */
internal fun serverName(context: Context, s: LiveServer, index: Int): String =
    if (s.stream != null) s.label.ifEmpty { context.getString(R.string.live_server_n, index + 1) }
    else s.label.replace("#", context.getString(R.string.live_servers) + " ").ifEmpty { context.getString(R.string.live_standard) }

/** « France · Sport ». */
internal fun origin(context: Context, c: LiveChannel): String = listOfNotNull(
    c.catalog?.takeIf { c.event == null }?.let { catalogName(context, it, "") },
    c.genre?.let { genreName(context, it) },
    c.event?.competition,
).filter { it.isNotEmpty() }.joinToString(" · ")
