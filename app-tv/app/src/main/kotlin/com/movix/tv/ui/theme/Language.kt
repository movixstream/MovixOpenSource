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

/** Affiche [content] dans [language], sans redémarrer l'appli ; `null` : la langue de la télé. */
@Composable
fun AppLanguage(language: String?, content: @Composable () -> Unit) {
    val base = LocalContext.current
    val device = LocalConfiguration.current
    val config = remember(device, language) {
        Configuration(device).apply { if (language != null) setLocale(Locale.forLanguageTag(language)) }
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
