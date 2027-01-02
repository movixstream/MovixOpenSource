package com.movix.tv.data.account

import com.movix.tv.data.movix.VipState
import java.time.Instant

/**
 * Clé VIP entre la télé et le profil du site. La clé vaut pour tout le compte :
 * le serveur recopie dans tous les profils une clé posée sur l'un d'eux.
 * Mêmes règles que le site (`loadProfileData`) :
 * - télé sans VIP, profil avec une clé : la télé la prend (revérifiée) ;
 * - télé VIP (clé confirmée par le serveur), profil sans clé : le profil
 *   reçoit celle de la télé ;
 * - deux clés différentes : personne n'écrase l'autre ;
 * - clé supprimée sur la télé et encore dans le profil : retirée du profil.
 */
object VipProfileRule {
    enum class Action { NONE, IMPORT, SHARE, REMOVE }

    /** Clé du profil telle que rangée par le site (texte brut, parfois entre guillemets). */
    fun profileKey(raw: String?): String? =
        raw?.trim()?.removeSurrounding("\"")?.trim()?.takeIf { it.isNotEmpty() }

    /** [removed] : clé supprimée sur la télé, que le profil avait encore. */
    fun action(tv: VipState, profileKey: String?, removed: String? = null): Action = when {
        profileKey != null && profileKey == removed -> Action.REMOVE
        !tv.vip -> if (profileKey != null) Action.IMPORT else Action.NONE
        profileKey == null && tv.checked && tv.key != null -> Action.SHARE
        else -> Action.NONE
    }

    /** Date de fin en ISO : la base la garde en texte, en secondes ou en millisecondes, et le site ne relit pas un nombre. */
    fun isoExpiry(raw: String): String =
        raw.toLongOrNull()?.let { Instant.ofEpochMilli(if (it < 1_000_000_000_000L) it * 1000 else it).toString() } ?: raw

    /** Retrait de la clé du profil ; le serveur la retire aussi des autres profils qui l'ont. */
    val removeOps = listOf(SyncOp("access_code", null), SyncOp("access_code_expires", null), SyncOp("is_vip", null))

    /** Opérations `/api/sync` qui rangent la clé dans le profil, au format du site. */
    fun shareOps(tv: VipState): List<SyncOp> {
        val key = tv.key?.takeIf { tv.vip && tv.checked } ?: return emptyList()
        return listOf(
            SyncOp("access_code", key),
            SyncOp("access_code_expires", tv.expiresAt?.takeIf { it.isNotBlank() }?.let(::isoExpiry) ?: "never"),
            SyncOp("is_vip", "true"),
        )
    }
}
