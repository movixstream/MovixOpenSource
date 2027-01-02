package com.movix.tv.ui.profiles

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Test

class ProfileVisualsTest {
    // Mêmes cas que app.test.ts (LG) et ProfileManagementTests.swift (Apple TV).
    @Test
    fun `la meme couleur sur chaque tele`() {
        assertEquals(Color(0xFFDC2626), initialColor("p1"))
        assertEquals(Color(0xFFDB2777), initialColor("3f2504e0-4f89-41d3-9a0c-0305e82c3301"))
        assertEquals(Color(0xFF2563EB), initialColor("1b4e28ba-2fa1-41d2-883f-0016d3cca427"))
    }
}
