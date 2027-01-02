package com.movix.tv.data.account

import com.movix.tv.data.account.VipProfileRule.Action
import com.movix.tv.data.movix.VipState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VipProfileRuleTest {
    private val confirmed = VipState("VIP-tv", vip = true, expiresAt = "2027-01-01T00:00:00.000Z", checked = true)

    @Test
    fun profileKeyStripsQuotesAndBlanks() {
        assertEquals("VIP-1", VipProfileRule.profileKey(" \"VIP-1\" "))
        assertNull(VipProfileRule.profileKey("  "))
        assertNull(VipProfileRule.profileKey(null))
    }

    @Test
    fun tvWithoutVipImportsTheProfileKey() {
        assertEquals(Action.IMPORT, VipProfileRule.action(VipState(), "VIP-1"))
        assertEquals(Action.NONE, VipProfileRule.action(VipState(), null))
    }

    @Test
    fun profileWithoutKeyReceivesTheConfirmedTvKey() {
        assertEquals(Action.SHARE, VipProfileRule.action(confirmed, null))
    }

    @Test
    fun keyOnlyReadFromStorageIsNeverShared() {
        val restored = confirmed.copy(checked = false)
        assertEquals(Action.NONE, VipProfileRule.action(restored, null))
        assertTrue(VipProfileRule.shareOps(restored).isEmpty())
    }

    @Test
    fun differentKeysDoNotOverwriteEachOther() {
        assertEquals(Action.NONE, VipProfileRule.action(confirmed, "VIP-other"))
        assertEquals(Action.NONE, VipProfileRule.action(confirmed, "VIP-tv"))
    }

    @Test
    fun aKeyRemovedOnTheTvLeavesTheProfileInsteadOfComingBack() {
        assertEquals(Action.REMOVE, VipProfileRule.action(VipState(), "VIP-tv", removed = "VIP-tv"))
        assertEquals(Action.IMPORT, VipProfileRule.action(VipState(), "VIP-other", removed = "VIP-tv"))
        assertEquals(Action.NONE, VipProfileRule.action(VipState(), null, removed = "VIP-tv"))
    }

    @Test
    fun numericExpiryIsSentAsIso() {
        assertEquals("2027-01-15T08:00:00Z", VipProfileRule.isoExpiry("1800000000"))
        assertEquals("2027-01-15T08:00:00Z", VipProfileRule.isoExpiry("1800000000000"))
    }

    @Test
    fun shareOpsUseTheSiteFormat() {
        assertEquals(
            listOf(
                SyncOp("access_code", "VIP-tv"),
                SyncOp("access_code_expires", "2027-01-01T00:00:00.000Z"),
                SyncOp("is_vip", "true"),
            ),
            VipProfileRule.shareOps(confirmed),
        )
        assertEquals("never", VipProfileRule.shareOps(confirmed.copy(expiresAt = null))[1].value)
    }
}
