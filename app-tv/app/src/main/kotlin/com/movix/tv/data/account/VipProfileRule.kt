package com.movix.tv.data.account

import com.movix.tv.data.movix.VipState

/**
 * Clé VIP entre la télé et le profil du site. La clé vaut pour tout le compte :
 * le serveur recopie dans tous les profils une clé posée sur l'un d'eux.
 * Mêmes règles que le site (`loadProfileData`) :
 * - télé sans VIP, profil avec une clé : la télé la prend (revérifiée) ;
 * - télé VIP (clé confirmée par le serveur), profil sans clé : le profil
 *   reçoit celle de la télé ;
 * - deux clés différentes : personne n'écrase l'autre.
 */
object VipProfileRule {
    enum class Action { NONE, IMPORT, SHARE }

    /** Clé du profil telle que rangée par le site (texte brut, parfois entre guillemets). */
    fun profileKey(raw: String?): String? =
        raw?.trim()?.removeSurrounding("\"")?.trim()?.takeIf { it.isNotEmpty() }

    fun action(tv: VipState, profileKey: String?): Action = when {
        !tv.vip -> if (profileKey != null) Action.IMPORT else Action.NONE
        profileKey == null && tv.checked && tv.key != null -> Action.SHARE
        else -> Action.NONE
    }

    /** Opérations `/api/sync` qui rangent la clé dans le profil, au format du site. */
    fun shareOps(tv: VipState): List<SyncOp> {
        val key = tv.key?.takeIf { tv.vip && tv.checked } ?: return emptyList()
        return listOf(
            SyncOp("access_code", key),
            SyncOp("access_code_expires", tv.expiresAt?.takeIf { it.isNotBlank() } ?: "never"),
            SyncOp("is_vip", "true"),
        )
    }
}
