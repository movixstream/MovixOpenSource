"""Fait les WebP du thème Noël à partir des rendus 3D (work/noel3d/*.png).

À lancer avec le Python du système (numpy et Pillow), après les rendus de
Blender (assets.py) :

    python scripts/christmas3d/encode.py               toutes les images
    python scripts/christmas3d/encode.py garland bow   celles dont le nom commence ainsi

Lueurs : une passe de rendu ne montre que des ampoules allumées sur fond
noir. Elle est floutée à plusieurs largeurs (comme une lentille qui bave),
puis la lumière devient une couleur et une opacité : posée sur un fond
sombre, l'image redonne exactement la lumière. `halo` l'ajoute, fixe, à
l'image elle-même ; `glow` en fait un calque à part, que le site fait
scintiller. Les bandes qui se répètent sont floutées en boucle, pour rester
raccord bord à bord.
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image

import noel_images

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
SRC = REPO / "work" / "noel3d"
DST = REPO / "src" / "assets" / "christmas"
IMAGES = noel_images.load()

# Halo : (écart type en px CSS, poids) de chaque flou.
BLOOM = ((1.4, 0.85), (4.0, 0.5), (10.0, 0.3))


def to_linear(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def to_srgb(c):
    c = np.clip(c, 0.0, 1.0)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def gaussian(img, sigma, wrap):
    """Flou gaussien séparable par FFT ; `wrap` : en boucle sur la largeur."""
    out = img
    for axis in (0, 1):
        n = out.shape[axis]
        pad = 0 if (wrap and axis == 1) else int(3 * sigma) + 2
        if pad:
            widths = [(0, 0)] * out.ndim
            widths[axis] = (pad, pad)
            out = np.pad(out, widths)
        m = out.shape[axis]
        freqs = np.fft.rfftfreq(m)
        kernel = np.exp(-2.0 * (np.pi * freqs * sigma) ** 2)
        shape = [1] * out.ndim
        shape[axis] = len(freqs)
        out = np.fft.irfft(np.fft.rfft(out, axis=axis) * kernel.reshape(shape), n=m, axis=axis)
        if pad:
            out = np.take(out, np.arange(pad, pad + n), axis=axis)
    return np.maximum(out, 0.0)


def load_rgba(path):
    return np.asarray(Image.open(path).convert("RGBA"), dtype=np.float64) / 255.0


def load_light(path):
    """Passe d'ampoules (RVB affiché) → lumière linéaire."""
    return to_linear(np.asarray(Image.open(path).convert("RGB"), dtype=np.float64) / 255.0)


def bloom(light, scale, wrap):
    halo = np.zeros_like(light)
    for sigma, weight in BLOOM:
        halo += gaussian(light, sigma * scale, wrap) * weight
    return halo


def light_to_rgba(light):
    """Lumière linéaire → couleur et opacité qui, posées sur du noir, la redonnent."""
    shown = to_srgb(light)
    alpha = shown.max(axis=2)
    rgb = shown / np.maximum(alpha[..., None], 1e-6)
    return np.concatenate([np.clip(rgb, 0, 1), alpha[..., None]], axis=2)


def over(top, bottom):
    """Image `top` posée sur `bottom` (opacités non prémultipliées)."""
    ta, ba = top[..., 3:], bottom[..., 3:]
    a = ta + ba * (1 - ta)
    rgb = (top[..., :3] * ta + bottom[..., :3] * ba * (1 - ta)) / np.maximum(a, 1e-6)
    return np.concatenate([rgb, a], axis=2)


def fit(img, shape):
    """Complète de noir (ou rogne) en bas et à droite jusqu'à `shape` (hauteur, largeur)."""
    out = np.zeros(tuple(shape) + img.shape[2:], dtype=img.dtype)
    h, w = min(shape[0], img.shape[0]), min(shape[1], img.shape[1])
    out[:h, :w] = img[:h, :w]
    return out


def shrink(img, factor):
    """Réduction d'un facteur entier (moyenne des blocs)."""
    if factor == 1:
        return img
    h, w = img.shape[0] // factor * factor, img.shape[1] // factor * factor
    img = img[:h, :w]
    return img.reshape(h // factor, factor, w // factor, factor, -1).mean(axis=(1, 3))


def pixels(s):
    """Taille de l'image en px (hauteur, largeur), arrondie comme scripts/christmas/assets.js."""
    return int(s["h"] * s["scale"] + 0.5), int(s["w"] * s["scale"] + 0.5)


def trim(img, s, scale):
    """Retire la marge `overscan` (px CSS) rendue de chaque côté en largeur."""
    px = round(s.get("overscan", 0) * scale)
    return img[:, px:img.shape[1] - px] if px else img


def render_scale(recipe):
    return max(s["scale"] for s in IMAGES.values() if s["recipe"] == recipe and "glow" not in s)


def hex_rgb(color):
    return np.array([int(color[i:i + 2], 16) for i in (1, 3, 5)], dtype=np.float64) / 255.0


def haze(rgba, color, amount):
    """Voile de couleur (lointain) : les teintes glissent vers `color`, l'opacité ne change pas."""
    rgba[..., :3] = rgba[..., :3] * (1 - amount) + hex_rgb(color) * amount
    return rgba


def blur(rgba, sigma):
    """Flou gaussien de l'image entière (couleurs prémultipliées : pas de liseré sombre)."""
    pre = np.concatenate([rgba[..., :3] * rgba[..., 3:], rgba[..., 3:]], axis=2)
    pre = gaussian(pre, sigma, False)
    a = np.clip(pre[..., 3:], 0, 1)
    return np.concatenate([pre[..., :3] / np.maximum(a, 1e-6), a], axis=2)


# Rideau de sapins (px CSS) et brume bleue au pied, comme l'ancien dessin.
CURTAIN = (380, 720)
FOG = "#7896D6"


def finish_firs(rgba, s):
    """Sapins du fond, dans le repère de tout le rideau de leur bord : brume
    qui monte du pied (sur les sapins seulement) et fondu vers le milieu de
    l'écran, sur toute la moitié intérieure."""
    h, w = rgba.shape[:2]
    ox, oy = s.get("origin", (0, 0))
    cw, ch = CURTAIN
    ys = oy + (np.arange(h) + 0.5) / s["scale"]
    xs = ox + (np.arange(w) + 0.5) / s["scale"]
    fog = (np.clip((ys - ch * 0.5) / (ch * 0.5), 0, 1) * 0.22)[:, None, None]
    rgba[..., :3] = rgba[..., :3] * (1 - fog) + hex_rgb(FOG) * fog
    if s["finish"]["side"] == "left":
        inner = np.clip((xs - cw * 0.45) / (cw * 0.55), 0, 1)
    else:
        inner = np.clip((cw * 0.55 - xs) / (cw * 0.55), 0, 1)
    rgba[..., 3] *= (1 - inner)[None, :]
    return rgba


def sky(rgba, spec):
    """Ciel posé sous l'image : sa couleur monte de transparent (en haut) à
    `alpha` aux `to` de la hauteur, puis reste égale jusqu'en bas."""
    h = rgba.shape[0]
    layer = np.zeros_like(rgba)
    layer[..., :3] = hex_rgb(spec["color"])
    layer[..., 3] = (np.clip((np.arange(h) + 0.5) / (spec["to"] * h), 0, 1) * spec["alpha"])[:, None]
    return over(rgba, layer)


def save(rgba, name, quality):
    data = (np.clip(rgba, 0, 1) * 255 + 0.5).astype(np.uint8)
    path = DST / f"{name}.webp"
    path.parent.mkdir(parents=True, exist_ok=True)
    Image.fromarray(data, "RGBA").save(path, "WEBP", quality=quality, alpha_quality=100, method=6)
    return path


def encode(name):
    s = IMAGES[name]
    wrap = bool(s.get("tile"))
    expected = pixels(s)
    if "glow" in s:
        scale = render_scale(s["recipe"])
        light = trim(load_light(SRC / f"{s['glow']['src']}.png"), s, scale)
        glow = bloom(light, scale, wrap) * s["glow"].get("strength", 1.0)
        factor = round(scale / s["scale"])
        glow = fit(glow, (expected[0] * factor, expected[1] * factor))
        rgba = light_to_rgba(shrink(glow, factor))
    else:
        rgba = trim(load_rgba(SRC / f"{name}.png"), s, s["scale"])
        if "haze" in s:
            rgba = haze(rgba, s["haze"]["color"], s["haze"]["amount"])
        if "blur" in s:
            rgba = blur(rgba, s["blur"] * s["scale"])
        if "finish" in s:
            rgba = finish_firs(rgba, s)
        if "sky" in s:
            rgba = sky(rgba, s["sky"])
        if "halo" in s:
            light = trim(load_light(SRC / f"{s['halo']['src']}.png"), s, s["scale"])
            rgba = over(light_to_rgba(bloom(light, s["scale"], wrap) * s["halo"]["strength"]), rgba)
        if s.get("fade"):
            # Bas de l'image fondu vers le noir du pied de page.
            h = rgba.shape[0]
            band = int(s["fade"] * s["scale"])
            ramp = np.clip((np.arange(h) - (h - band)) / max(band, 1), 0, 1)[:, None, None]
            black = np.zeros_like(rgba)
            black[..., 3] = 1.0
            rgba = over(np.concatenate([black[..., :3], black[..., 3:] * ramp], axis=2), rgba)
        if "fade_top" in s:
            # Haut de l'image fondu vers le transparent, de y0 à y1 (px CSS) :
            # le haut d'une patte disparaît sous le corps du renne.
            y0, y1 = (v * s["scale"] for v in s["fade_top"])
            ramp = np.clip((np.arange(rgba.shape[0]) + 0.5 - y0) / max(y1 - y0, 1e-6), 0, 1)[:, None]
            rgba = rgba.copy()
            rgba[..., 3] *= ramp
    if rgba.shape[:2] != expected:
        raise SystemExit(f"{name} : {rgba.shape[1]}×{rgba.shape[0]} au lieu de {expected[1]}×{expected[0]}")
    path = save(rgba, name, s["quality"])
    print(f"{name}.webp  {expected[1]}×{expected[0]}  {path.stat().st_size / 1024:.1f} Ko")


def main(prefixes):
    names = [n for n in IMAGES if not prefixes or any(n.startswith(p) for p in prefixes)]
    missing = []
    for name in names:
        try:
            encode(name)
        except FileNotFoundError as error:
            missing.append(f"{name} ({Path(error.filename).name})")
    if missing:
        print("rendus manquants :", ", ".join(missing))


if __name__ == "__main__":
    main(sys.argv[1:])
