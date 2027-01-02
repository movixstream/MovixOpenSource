package com.movix.tv.data.account

import com.movix.tv.data.age.AgeRules
import com.movix.tv.data.local.LocalStore
import com.movix.tv.data.local.TvKeys
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.security.MessageDigest
import java.util.UUID

/** Quand le code parental est demandé. Cas partagés : `tests/fixtures/parental.json`. */
object ParentalRules {
    const val LENGTH = 4

    fun isValid(code: String): Boolean = code.length == LENGTH && code.all { it in '0'..'9' }

    /** Passer de la limite [current] à [target] montre-t-il plus de titres ? Limite inconnue (`null`) : oui, par prudence. 0 : aucune limite. */
    fun loosens(current: Int?, target: Int): Boolean =
        current == null || (current > 0 && (target <= 0 || target > current))

    /** Limite à garder sur la télé quand le compte disparaît : la plus stricte entre celle du profil et celle de la télé. */
    fun limitAfterSignOut(profile: Int?, local: Int): Int =
        listOf(profile ?: AgeRules.UNREADABLE_LIMIT, local).filter { it > 0 }.minOrNull() ?: 0
}

/**
 * Code parental, propre à cette télé et facultatif. Sous une limite d'âge, il
 * est demandé pour la lever, passer sur un profil moins limité, gérer les
 * profils, relier un compte ou se déconnecter. Code oublié : réinstaller l'appli.
 */
class ParentalLock(private val store: LocalStore, private val now: () -> Long = System::currentTimeMillis) {
    enum class Outcome { OK, WRONG, WAIT }

    private val _hasCode = MutableStateFlow(false)
    val hasCode: StateFlow<Boolean> = _hasCode.asStateFlow()

    suspend fun restore() {
        _hasCode.value = store.read(TvKeys.PARENTAL_CODE) != null
    }

    /** Le profil est limité : compte et profils sous code. */
    fun locks(limit: Int?): Boolean = hasCode.value && limit != 0

    fun guards(current: Int?, target: Int): Boolean = hasCode.value && ParentalRules.loosens(current, target)

    suspend fun set(code: String) {
        require(ParentalRules.isValid(code))
        val salt = UUID.randomUUID().toString()
        store.writeAll(NO_FAILURES + (TvKeys.PARENTAL_CODE to "$salt:${digest(code, salt)}"))
        _hasCode.value = true
    }

    suspend fun remove() {
        store.writeAll(NO_FAILURES + (TvKeys.PARENTAL_CODE to null))
        _hasCode.value = false
    }

    /** Cinq erreurs, puis une minute d'attente après chaque nouvelle erreur. Le compte est gardé : relancer l'appli ne le remet pas à zéro. */
    suspend fun check(code: String): Outcome {
        val left = (store.read(TvKeys.PARENTAL_BLOCKED)?.toLongOrNull() ?: 0L) - now()
        // Plus long que la pause : l'horloge a reculé, l'attente n'a plus de sens.
        if (left in 1..PAUSE_MS) return Outcome.WAIT
        val saved = store.read(TvKeys.PARENTAL_CODE).orEmpty()
        val salt = saved.substringBefore(':')
        if (saved == "$salt:${digest(code, salt)}") {
            store.writeAll(NO_FAILURES)
            return Outcome.OK
        }
        val failures = (store.read(TvKeys.PARENTAL_FAILURES)?.toIntOrNull() ?: 0) + 1
        val blocked = failures >= MAX_FAILURES
        store.writeAll(
            mapOf(TvKeys.PARENTAL_FAILURES to "$failures", TvKeys.PARENTAL_BLOCKED to if (blocked) "${now() + PAUSE_MS}" else null),
        )
        return if (blocked) Outcome.WAIT else Outcome.WRONG
    }

    private companion object {
        const val MAX_FAILURES = 5
        const val PAUSE_MS = 60_000L
        val NO_FAILURES = mapOf<String, String?>(TvKeys.PARENTAL_FAILURES to null, TvKeys.PARENTAL_BLOCKED to null)

        fun digest(code: String, salt: String): String =
            MessageDigest.getInstance("SHA-256").digest((salt + code).toByteArray()).joinToString("") { "%02x".format(it) }
    }
}
