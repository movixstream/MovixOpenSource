package com.movix.tv.ui.components

import androidx.tv.material3.Text
import com.movix.tv.ui.theme.MovixType
import androidx.compose.ui.Alignment
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Column
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.findRootCoordinates
import androidx.compose.ui.layout.layout
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.round
import com.movix.tv.ui.theme.MovixColors

/** Roue d'attente. */
@Composable
fun Spinner(modifier: Modifier = Modifier, diameter: Dp = 36.dp, color: Color = MovixColors.Text) {
    val transition = rememberInfiniteTransition(label = "spin")
    val angle by transition.animateFloat(
        0f, 360f,
        infiniteRepeatable(tween(900, easing = LinearEasing)),
        label = "angle",
    )
    Canvas(modifier.size(diameter)) {
        val width = (diameter / 12).toPx()
        drawArc(color.copy(alpha = 0.25f), 0f, 360f, false, style = Stroke(width))
        drawArc(color, angle, 90f, false, style = Stroke(width, cap = StrokeCap.Round))
    }
}

/** Attente d'une page : la roue au centre de l'écran, où que soit l'appel. Ne prend pas de place. */
@Composable
fun Loading(label: String? = null) = Column(
    Modifier.layout { measurable, _ ->
        val spinner = measurable.measure(Constraints())
        layout(0, 0) {
            coordinates?.let { here ->
                val screen = here.findRootCoordinates().size
                val at = here.positionInRoot().round()
                spinner.place((screen.width - spinner.width) / 2 - at.x, (screen.height - spinner.height) / 2 - at.y)
            }
        }
    },
    horizontalAlignment = Alignment.CenterHorizontally,
) {
    Spinner()
    if (label != null) Text(label, style = MovixType.Body, modifier = Modifier.padding(top = 12.dp))
}
