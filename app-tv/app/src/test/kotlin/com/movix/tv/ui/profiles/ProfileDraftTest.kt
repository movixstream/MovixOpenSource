package com.movix.tv.ui.profiles

import com.movix.tv.data.account.ProfileRules
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ProfileDraftTest {
    /** Le nom est à remplir, et un nom vide ne se crée pas. */
    @Test
    fun nouveauProfilSansNom() {
        val draft = ProfileDraft.new(listOf(ProfileRules.NEW_PROFILE_AVATARS[0]))
        assertEquals("", draft.name)
        assertEquals(ProfileRules.NEW_PROFILE_AVATARS[1], draft.avatar)
        assertNull(ProfileRules.profileName(draft.name))
    }
}
