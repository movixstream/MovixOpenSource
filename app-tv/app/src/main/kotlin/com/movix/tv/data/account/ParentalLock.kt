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

    /** Refus du serveur, d'après le `code` de sa réponse. */
    fun outcome(refusal: String?): ParentalLock.Outcome = when (refusal) {
        "PARENTAL_CODE_WRONG", "PARENTAL_CODE_REQUIRED" -> ParentalLock.Outcome.WRONG
        "PARENTAL_CODE_WAIT" -> ParentalLock.Outcome.WAIT
        else -> ParentalLock.Outcome.OFFLINE
    }

    /** Limite à garder sur la télé quand le compte disparaît : la plus stricte entre celle du profil et celle de la télé. */
    fun limitAfterSignOut(profile: Int?, local: Int): Int =
        listOf(profile ?: AgeRules.UNREADABLE_LIMIT, local).filter { it > 0 }.minOrNull() ?: 0
}

/**
 * Code parental, facultatif. Télé reliée : celui du compte, gardé et vérifié
 * par le serveur ([ask], `null` sans compte). Télé sans compte : le sien. Sous
 * une limite d'âge, il est demandé pour la lever, passer sur un profil moins
 * limité, gérer les profils, relier un compte ou se déconnecter.
 */
class ParentalLock(
    private val store: LocalStore,
    private val ask: suspend (method: String, current: String?, code: String?) -> Outcome? = { _, _, _ -> null },
    private val now: () -> Long = System::currentTimeMillis,
) {
    /** [OFFLINE] : le serveur n'a pas pu répondre. */
    enum class Outcome { OK, WRONG, WAIT, OFFLINE }

    private val _ofAccount = MutableStateFlow(false)
    /** Le compte relié a un code. */
    val ofAccount: StateFlow<Boolean> = _ofAccount.asStateFlow()

    private val _hasCode = MutableStateFlow(false)
    val hasCode: StateFlow<Boolean> = _hasCode.asStateFlow()

    suspend fun restore() {
        _ofAccount.value = store.read(TvKeys.PARENTAL_ACCOUNT) != null
        _hasCode.value = _ofAccount.value || store.read(TvKeys.PARENTAL_CODE) != null
    }

    /** Change avec le code : une réponse demandée avant ne compte plus. */
    @Volatile var version = 0
        private set

    /** Le serveur répond : le compte a-t-il un code ? Celui de la télé reste tant que le compte n'en a pas eu. [seen] : [version] au moment de la demande. */
    suspend fun noteAccountCode(has: Boolean, seen: Int = version) {
        if (seen != version || has == _ofAccount.value) return
        if (!has) return forget()
        store.writeAll(mapOf(TvKeys.PARENTAL_ACCOUNT to "1"))
        restore()
    }

    /** Compte délié : le dernier code donné, s'il y en a un, reste celui de la télé. */
    suspend fun noteUnlinked() {
        store.writeAll(mapOf(TvKeys.PARENTAL_ACCOUNT to null))
        restore()
    }

    /** Le profil est limité : compte et profils sous code. */
    fun locks(limit: Int?): Boolean = hasCode.value && limit != 0

    fun guards(current: Int?, target: Int): Boolean = hasCode.value && ParentalRules.loosens(current, target)

    /** Télé reliée : le code devient celui du compte, qui demande l'actuel ([current]) s'il en a un. */
    suspend fun set(code: String, current: String? = null): Outcome {
        require(ParentalRules.isValid(code))
        val outcome = ask("PUT", current, code)
        if (outcome != null && outcome != Outcome.OK) return outcome
        version++
        keep(code)
        if (outcome != null) noteAccountCode(true)
        return Outcome.OK
    }

    /** Garde l'empreinte de [code] sur la télé. */
    private suspend fun keep(code: String) {
        val salt = UUID.randomUUID().toString()
        store.writeAll(NO_FAILURES + (TvKeys.PARENTAL_CODE to "$salt:${digest(code, salt)}"))
        _hasCode.value = true
    }

    suspend fun remove(current: String): Outcome {
        val outcome = (if (_ofAccount.value) ask("DELETE", current, null) else null) ?: Outcome.OK
        if (outcome == Outcome.OK) forget()
        return outcome
    }

    private suspend fun forget() {
        version++
        store.writeAll(NO_FAILURES + mapOf(TvKeys.PARENTAL_CODE to null, TvKeys.PARENTAL_ACCOUNT to null))
        restore()
    }

    /** Cinq erreurs, puis une minute d'attente après chaque nouvelle erreur ; oubliées après 24 h sans erreur, comme sur le serveur. Le compte est gardé : relancer l'appli ne le remet pas à zéro. */
    suspend fun check(code: String): Outcome {
        if (_ofAccount.value) ask("POST", code, null)?.let { outcome ->
            if (outcome == Outcome.OK) keep(code)
            return outcome
        }
        val left = (store.read(TvKeys.PARENTAL_BLOCKED)?.toLongOrNull() ?: 0L) - now()
        // Plus long que la pause : l'horloge a reculé, l'attente n'a plus de sens.
        if (left in 1..PAUSE_MS) return Outcome.WAIT
        val saved = store.read(TvKeys.PARENTAL_CODE).orEmpty()
        val salt = saved.substringBefore(':')
        if (saved == "$salt:${digest(code, salt)}") {
            store.writeAll(NO_FAILURES)
            return Outcome.OK
        }
        // « nombre:heure de la dernière ».
        val past = store.read(TvKeys.PARENTAL_FAILURES).orEmpty().split(':')
        val old = past.getOrNull(1)?.toLongOrNull()?.let { now() - it >= FORGET_MS } == true
        val failures = (if (old) 0 else past[0].toIntOrNull() ?: 0) + 1
        val blocked = failures >= MAX_FAILURES
        store.writeAll(
            mapOf(TvKeys.PARENTAL_FAILURES to "$failures:${now()}", TvKeys.PARENTAL_BLOCKED to if (blocked) "${now() + PAUSE_MS}" else null),
        )
        return if (blocked) Outcome.WAIT else Outcome.WRONG
    }

    private companion object {
        const val MAX_FAILURES = 5
        const val PAUSE_MS = 60_000L
        const val FORGET_MS = 24 * 3_600_000L
        val NO_FAILURES = mapOf<String, String?>(TvKeys.PARENTAL_FAILURES to null, TvKeys.PARENTAL_BLOCKED to null)

        fun digest(code: String, salt: String): String =
            MessageDigest.getInstance("SHA-256").digest((salt + code).toByteArray()).joinToString("") { "%02x".format(it) }
    }
}
