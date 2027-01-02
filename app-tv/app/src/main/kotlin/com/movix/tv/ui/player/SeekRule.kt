package com.movix.tv.ui.player

/**
 * Saut avec Gauche et Droite : 10 s, puis 30 s et 60 s quand les appuis se suivent
 * ou que la touche reste enfoncée. Même règle sur LG (`seek.ts`), cas communs :
 * `tests/fixtures/sauts.json`.
 */
class SeekRule {
    private var presses = 0
    private var last = 0L

    /** Saut de l'appui fait à l'instant [now] (ms). */
    fun press(now: Long): Long {
        presses = if (now - last < GROUPED_MS) presses + 1 else 1
        last = now
        return stepMs(presses)
    }

    companion object {
        /** Deux appuis plus espacés ne se suivent pas. */
        const val GROUPED_MS = 450L

        /** Saut du [press]e appui d'une suite. */
        fun stepMs(press: Int): Long = if (press > 20) 60_000 else if (press > 8) 30_000 else 10_000
    }
}
