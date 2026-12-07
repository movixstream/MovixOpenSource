package com.movix.app.systembars

import android.app.Activity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Plein écran du lecteur tenu par la page (pont `MovixAppChrome`) : cache la
 * barre d'état et la barre de navigation. Un glissement depuis le bord les
 * rappelle un instant, puis elles repartent.
 */
class SystemBarsModule(
    reactContext: ReactApplicationContext,
) : ReactContextBaseJavaModule(reactContext) {
    override fun getName() = "SystemBars"

    @ReactMethod
    fun setImmersive(immersive: Boolean) {
        val activity = currentActivity ?: return
        activity.runOnUiThread { apply(activity, immersive) }
    }

    override fun invalidate() {
        val activity = currentActivity
        activity?.runOnUiThread { apply(activity, false) }
        super.invalidate()
    }

    private fun apply(activity: Activity, immersive: Boolean) {
        val window = activity.window ?: return
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        if (immersive) {
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }
}
