package com.movix.tv.ui.theme

import android.content.ContextWrapper
import android.content.res.Configuration
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import java.util.Locale

/** Langue des textes affichés (« fr », « en »…). */
@Composable
fun appLanguage(): String = LocalConfiguration.current.locales[0].language

/** Affiche [content] dans [language], sans redémarrer l'appli ; `null` : la langue de la télé, l'anglais si l'appli ne la parle pas. */
@Composable
fun AppLanguage(language: String?, content: @Composable () -> Unit) {
    val base = LocalContext.current
    val device = LocalConfiguration.current
    val config = remember(device, language) {
        val shown = language ?: "en".takeIf { device.locales[0].language !in setOf("fr", "en") }
        Configuration(device).apply { if (shown != null) setLocale(Locale.forLanguageTag(shown)) }
    }
    // Enveloppe, et non le contexte traduit seul : la dictée retrouve l'activité à travers elle.
    val context = remember(base, config) {
        val texts = base.createConfigurationContext(config).resources
        object : ContextWrapper(base) {
            override fun getResources() = texts
        }
    }
    CompositionLocalProvider(LocalContext provides context, LocalConfiguration provides config, content = content)
}
