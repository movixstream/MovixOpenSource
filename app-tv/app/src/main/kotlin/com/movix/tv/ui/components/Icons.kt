package com.movix.tv.ui.components

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

private const val EYE = "M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"
private const val PUPIL = "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z"
private const val HEART = "M20.8 5.6a5.5 5.5 0 0 0-7.8 0L12 6.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 22l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"
private const val MARK = "M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z"
private const val THUMB = "M7 10v12M15 5.880 14 10h5.830a2 2 0 0 1 1.920 2.560l-2.330 8A2 2 0 0 1 17.500 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.760a2 2 0 0 0 1.790-1.110L12 2a3.130 3.130 0 0 1 3 3.880Z"
private const val STAR = "M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z"

/**
 * Les quelques icônes de la maquette, en traits (style Lucide), écrites à la
 * main : pas de `material-icons-extended` (plusieurs Mo).
 */
object MovixIcons {
    private fun stroke(name: String, vararg paths: String, filled: Boolean = false, outlined: Boolean = !filled): ImageVector =
        ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
            paths.forEach { d ->
                addPath(
                    pathData = addPathNodes(d),
                    // La pupille de l'œil plein reste visible.
                    pathFillType = PathFillType.EvenOdd,
                    fill = if (filled) SolidColor(Color.White) else null,
                    stroke = if (outlined) SolidColor(Color.White) else null,
                    strokeLineWidth = 2f,
                    strokeLineCap = StrokeCap.Round,
                    strokeLineJoin = StrokeJoin.Round,
                )
            }
        }.build()

    val Search = stroke("search", "M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0z", "M20 20l-3.5-3.5")
    val Home = stroke("home", "M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z")
    val Film = stroke("film", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4")
    val Tv = stroke("tv", "M4 6h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z", "M8 2l4 4 4-4")
    val Spark = stroke("spark", "M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z")
    val Plus = stroke("plus", "M12 5v14M5 12h14")
    val Check = stroke("check", "M5 12.5 10 17l9-10")
    val Gear = stroke(
        "gear",
        "M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
        "M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z",
    )
    val Play = stroke("play", "M7 4.5v15l12.5-7.5z", filled = true)
    val Chevron = stroke("chevron", "m9 6 6 6-6 6")
    val Pause = stroke("pause", "M8 5v14M16 5v14")
    val Back = stroke("back", "M3 12a9 9 0 1 0 3-6.7L3 8", "M3 3v5h5")
    val Forward = stroke("forward", "M21 12a9 9 0 1 1-3-6.7L21 8", "M21 3v5h-5")
    val Next = stroke("next", "M5 5v14l10-7zM19 5v14")
    val Subtitles = stroke("cc", "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z", "M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3")
    val Audio = stroke("audio", "M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14")
    val Eye = stroke("eye", EYE, PUPIL)
    val EyeFull = stroke("eye-full", EYE + PUPIL, filled = true)
    val EyeOff = stroke("eye-off", "M9.9 5.2A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.2 3.1M6.6 6.6A16.6 16.6 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18")
    val Minus = stroke("minus", "M5 12h14")
    val Info = stroke("info", "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z", "M12 11v5M12 8v.01")
    val Heart = stroke("heart", HEART)
    val HeartFull = stroke("heart-full", HEART, filled = true)
    val Mark = stroke("mark", MARK)
    val MarkFull = stroke("mark-full", MARK, filled = true)
    val Star = stroke("star", STAR)
    val StarFull = stroke("star-full", STAR, filled = true)
    val Live = stroke("live", "M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z", "M8 16a5.7 5.7 0 0 1 0-8M16 8a5.7 5.7 0 0 1 0 8M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14")
    val People = stroke("people", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8")
    /** Dans un salon. */
    val PeopleFull = stroke("peopleFull", "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8", filled = true, outlined = true)
    val Qr = stroke("qr", "M4 3h5v6H3V4a1 1 0 0 1 1-1zM15 3h5a1 1 0 0 1 1 1v5h-6zM3 15h6v6H4a1 1 0 0 1-1-1zM15 15h2v2h-2zM21 15v2M15 21h2M21 20v1h-1M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1")
    val Smile = stroke("smile", "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01")
    val Bubble = stroke("bubble", "M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 8h8M8 12h5")
    val Sliders = stroke("sliders", "M3 6h9M16 6h5M3 12h3M10 12h11M3 18h11M18 18h3M12 4v4M10 10v4M14 16v4")
    val Hand = stroke("hand", "M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.5V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.86-5.99-2.34l-3.6-3.6a2 2 0 0 1 2.83-2.82L7 15")
    val Exit = stroke("exit", "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9")
    val Menu = stroke("menu", "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01")
    val Up = stroke("up", "m6 15 6-6 6 6")
    val Down = stroke("down", "m6 9 6 6 6-6")
    val Mouse = stroke("mouse", "M5 3l14 7-6 2-2 6z")
    val Mic = stroke("mic", "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 19v3")
    val History = stroke("history", "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5", "M12 7v5l4 2")
    val Lock = stroke("lock", "M6 11h12a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2z", "M8 11V7a4 4 0 0 1 8 0v4")
    val Compass = stroke("compass", "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z", "M15.500 8.500l-2 5-5 2 2-5z")
    val Trophy = stroke("trophy", "M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3")
    val Layers = stroke("layers", "M12 3 3 8l9 5 9-5zM3 12l9 5 9-5M3 16l9 5 9-5")
    val Calendar = stroke("calendar", "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4")
    val Dice = stroke("dice", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01")
    val Graph = stroke("graph", "M17 16h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM3 16h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM10 2h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3M12 12V8")
    val Chart = stroke("chart", "M6 20v-4M12 20V10M18 20V4")
    val ListPlus = stroke("listPlus", "M11 12H3M16 6H3M16 18H3M18 9v6M21 12h-6")
    val Swap = stroke("swap", "M8 4 4 8l4 4M4 8h16M16 12l4 4-4 4M20 16H4")
    val Close = stroke("close", "M6 6l12 12M18 6 6 18")
    val Clock = stroke("clock", "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 7v5l3.500 2")
    val Question = stroke("question", "M8.500 9a3.500 3.500 0 0 1 7 0c0 2.500-3.500 3-3.500 5.500M12 19v.01")
    val Hourglass = stroke("hourglass", "M5 22h14M5 2h14M17 22v-4.170a2 2 0 0 0-.590-1.420L12 12l-4.410 4.410A2 2 0 0 0 7 17.830V22M7 2v4.170a2 2 0 0 0 .590 1.420L12 12l4.410-4.410A2 2 0 0 0 17 6.170V2")
    val Thumb = stroke("thumb", THUMB)
    val ThumbFull = stroke("thumb-full", THUMB, filled = true)
    val Clapper = stroke("clapper", "M20.200 6 3 11l-.900-2.400c-.300-1.100.300-2.200 1.300-2.500l13.500-4c1.100-.300 2.200.300 2.500 1.300ZM6.200 5.300l3.100 3.900M12.400 3.400l3.100 4M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z")
    val Masks = stroke("masks", "M10 11h.01M14 6h.01M18 6h.01M6.500 13.100h.01M22 5c0 9-4 12-6 12s-6-3-6-12c0-2 2-3 6-3s6 1 6 3M17.400 9.900c-.800.800-2 .800-2.800 0M10.100 7.100C9 7.200 7.700 7.700 6 8.600c-3.500 2-4.700 3.900-3.700 5.600 4.500 7.800 9.500 8.400 11.200 7.400.900-.500 1.900-2.100 1.900-4.700M9.100 16.500c.300-1.100 1.400-1.700 2.400-1.400")
    val Camera = stroke("camera", "m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.870a.5.5 0 0 0-.752-.432L16 10.500M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z")
    val Bell = stroke("bell", "M18 9a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7M10 20a2 2 0 0 0 4 0")
    val Delete =stroke("delete", "M21 5H8l-6 7 6 7h13a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z", "M17 9l-6 6M11 9l6 6")
}
