package com.movix.tv.ui.components

import org.junit.Assert.assertEquals
import org.junit.Test

class HeaderBringIntoViewSpecTest {
    private var scroll = 0
    private val spec = HeaderBringIntoViewSpec(PivotBringIntoViewSpec(300f), { scroll }, { 600 })

    @Test
    fun `le bouton de l'en-tete ne fait pas descendre la page`() {
        assertEquals(0f, spec.calculateScrollDistance(520f, 80f, 1080f), 0.01f)
    }

    @Test
    fun `revenir a l'en-tete remonte tout en haut`() {
        scroll = 400
        assertEquals(-400f, spec.calculateScrollDistance(120f, 80f, 1080f), 0.01f)
    }

    @Test
    fun `une rangee du bas garde son reglage`() {
        assertEquals(400f, spec.calculateScrollDistance(700f, 250f, 1080f), 0.01f)
        scroll = 400
        assertEquals(0f, spec.calculateScrollDistance(300f, 250f, 1080f), 0.01f)
    }

    @Test
    fun `un en-tete plus haut que l'ecran laisse voir ses boutons`() {
        val tall = HeaderBringIntoViewSpec(PivotBringIntoViewSpec(300f), { 0 }, { 1300 })
        assertEquals(900f, tall.calculateScrollDistance(1200f, 80f, 1080f), 0.01f)
    }
}
