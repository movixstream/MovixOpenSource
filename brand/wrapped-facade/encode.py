"""Encode les rendus de la façade (page « Ton rythme » du Wrapped) pour le site.

    python -I brand/wrapped-facade/encode.py

Lit dans work/wrapped-facade/ les rendus bruts de facade.py (une image par
vue et par passe : facade-<vue>-<passe>.png, ou des bandes à recoller
facade-<vue>-<passe>.band<i>of<n>.png) et la géométrie facade-<vue>.json.
Écrit dans src/assets/wrapped/facade/ :

- vue large  : facade-base.webp, facade-glow.webp, facade-lights.webp
  (2400 × 1400), leurs moitiés facade-md-*.webp (1200 × 700) et facade.json ;
- vue haute  : facade-sm-base.webp, facade-sm-glow.webp, facade-sm-lights.webp
  (1080 × 2340) et facade-sm.json.

Le site empile `base` (teintée à l'ambiance par `mix-blend-mode: color`),
puis `glow` et `lights` en `mix-blend-mode: screen`. Ce script :

- rend `glow` et `lights` vraiment noires hors lumière (seuil doux sur le
  bruit du rendu) ;
- leur ajoute un halo (la brume de la rue, moins chère ici que dans le rendu)
  et pose sur `lights` les faisceaux du ciel (passe `beams`, si elle existe) ;
- dans la vue haute, laisse le reflet de la marquise s'effacer vers le bas de
  la chaussée, là où le site pose le ticket ;
- ajoute un grain très léger, contre les bandes dans les dégradés sombres ;
- tient les poids (somme des trois WebP d'un jeu) ;
- écrit dans work/wrapped-facade/ des aperçus : la page simulée pour trois
  ambiances (preview-<vue>-<ambiance>.jpg : avec, puis sans la passe
  `lights`) et un contrôle des coins du JSON (debug-<vue>.jpg).
"""
import argparse
import base64
import io
import json
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, '..', '..'))

# Par vue : taille, préfixe des fichiers du site, poids visé et plafond (Kio), point d'ancrage horizontal.
VIEWS = {
    'wide': {'size': (2400, 1400), 'stem': 'facade', 'target': 600, 'limit': 1000,
             'small': (1200, 700), 'small_stem': 'facade-md', 'small_limit': 300, 'anchor_x': 0.75},
    # `ground_fade` : dans la vue haute la chaussée prend le bas de l'image, sous le ticket ; le reflet
    # de la marquise y perd jusqu'à cette part de sa force en descendant vers le bord.
    'tall': {'size': (1080, 2340), 'stem': 'facade-sm', 'target': 320, 'limit': 400, 'anchor_x': 0.5,
             'ground_fade': 0.35},
}
PASSES = (('night', 'base'), ('glow', 'glow'), ('lights', 'lights'))
MOODS = {'electric': '#176bff', 'thrill': '#c4122f', 'sun': '#0f7a8a'}
TINT_OPACITY = 0.6
QUALITY = 94                     # qualité WebP de départ ; elle baisse seulement si le poids dépasse
FLOOR = (2.0 / 255, 9.0 / 255)   # seuil doux du noir des passes de lumière
BEAM_GAIN, BEAM_FADE = 0.5, 0.5  # faisceaux du ciel posés sur `lights` : force, et ce qu'il en reste en haut de l'image
SEED = 11


# ─── Lecture ─────────────────────────────────────────────────────────────────

def to_float(image):
    return np.asarray(image.convert('RGB'), dtype=np.float32) / 255.0


def to_image(array):
    return Image.fromarray(np.clip(np.rint(array * 255.0), 0, 255).astype(np.uint8), 'RGB')


def read_pass(work, prefix, view, kind, size, required=True):
    """Une passe en flottants 0-1 (valeurs d'écran), à la taille de la vue.

    Recolle les bandes si le rendu a été découpé ; agrandit un essai rendu plus petit.
    """
    path = os.path.join(work, f'{prefix}-{view}-{kind}.png')
    if os.path.exists(path):
        image = Image.open(path).convert('RGB')
    else:
        bands = sorted(name for name in os.listdir(work)
                       if name.startswith(f'{prefix}-{view}-{kind}.band') and name.endswith('.png'))
        if not bands:
            if required:
                raise SystemExit(f'RENDU MANQUANT : {path}')
            return None
        count = int(bands[0].split('of')[1].split('.')[0])
        if len(bands) != count:
            raise SystemExit(f'bandes incomplètes pour {view} {kind} : {bands}')
        image = None
        for name in bands:
            index = int(name.split('.band')[1].split('of')[0])
            band = Image.open(os.path.join(work, name)).convert('RGB')
            if image is None:
                image = Image.new('RGB', band.size)
            height = band.size[1]
            top, bottom = round(index * height / count), round((index + 1) * height / count)
            image.paste(band.crop((0, top, band.size[0], bottom)), (0, top))
    if image.size != tuple(size):
        image = image.resize(size, Image.LANCZOS)
    return to_float(image)


# ─── Retouches ───────────────────────────────────────────────────────────────

def luminance(array):
    return array[..., 0] * 0.3 + array[..., 1] * 0.59 + array[..., 2] * 0.11


def smoothstep(low, high, value):
    t = np.clip((value - low) / (high - low), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def soft_floor(array):
    """Noir pur là où une passe de lumière n'a que du bruit, sans marche visible."""
    return array * smoothstep(FLOOR[0], FLOOR[1], array.max(axis=-1))[..., None]


def blur(array, radius):
    """Flou gaussien d'une image en flottants ; les grands rayons passent par une image réduite."""
    height, width = array.shape[:2]
    step = max(1, int(radius // 6))
    image = to_image(array)
    if step > 1:
        image = image.resize((max(1, width // step), max(1, height // step)), Image.BILINEAR)
    image = image.filter(ImageFilter.GaussianBlur(radius / step))
    if step > 1:
        image = image.resize((width, height), Image.BICUBIC)
    return to_float(image)


def screen(a, b):
    return 1.0 - (1.0 - a) * (1.0 - b)


def bloom(array, scale, layers):
    """Halo autour des lumières : la brume de la rue.

    `layers` : (seuil, rayon en pixels pour une image de 2400 de large, force,
    teinte). Seul ce qui dépasse le seuil rayonne, et le halo ne se pose pas
    sur les plages déjà claires : le verre du caisson garde la valeur unie du rendu.
    """
    out = array
    lum = luminance(array)
    room = (1.0 - smoothstep(0.72, 0.88, lum))[..., None]
    for threshold, radius, gain, tint in layers:
        bright = array * smoothstep(threshold, min(1.0, threshold + 0.25), lum)[..., None]
        halo = blur(bright, radius * scale) * np.asarray(tint, dtype=np.float32) * gain
        out = screen(out, np.clip(halo, 0.0, 1.0) * room)
    return out


def grain(array, amount, rng, mask=None):
    """Grain très léger (bruit triangulaire) : il casse les bandes des dégradés sombres."""
    noise = (rng.random(array.shape[:2], dtype=np.float32) - rng.random(array.shape[:2], dtype=np.float32)) * amount
    if mask is not None:
        noise = noise * mask
    return np.clip(array + noise[..., None], 0.0, 1.0)


# ─── Simulation du site ──────────────────────────────────────────────────────

def hex_color(value):
    value = value.lstrip('#')
    return np.asarray([int(value[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], dtype=np.float32)


def blend_color(backdrop, color):
    """`mix-blend-mode: color` du CSS : luminance du fond, teinte et saturation de la couleur.

    Formule du W3C : SetLum(couleur, Lum(fond)), avec Lum = 0,3 R + 0,59 G + 0,11 B et ClipColor.
    """
    target = luminance(backdrop)
    out = color[None, None, :] + (target - float(color[0] * 0.3 + color[1] * 0.59 + color[2] * 0.11))[..., None]
    lum = luminance(out)[..., None]
    low = out.min(axis=-1, keepdims=True)
    high = out.max(axis=-1, keepdims=True)
    under = low < 0.0
    out = np.where(under, lum + (out - lum) * lum / np.maximum(lum - low, 1e-6), out)
    over = high > 1.0
    out = np.where(over, lum + (out - lum) * (1.0 - lum) / np.maximum(high - lum, 1e-6), out)
    return np.clip(out, 0.0, 1.0)


def simulate(base, glow, lights, mood):
    """La page telle que le site l'empile ; `lights` peut manquer (marquise éteinte)."""
    color = hex_color(mood)
    out = base * (1.0 - TINT_OPACITY) + blend_color(base, color) * TINT_OPACITY
    out = screen(out, glow)
    if lights is not None:
        out = screen(out, lights)
    return out


# ─── Écriture ────────────────────────────────────────────────────────────────

def webp_bytes(image, quality):
    buffer = io.BytesIO()
    image.save(buffer, 'WEBP', quality=quality, method=6)
    return buffer.getvalue()


def write_set(out, stem, images, target, limit):
    """Écrit un jeu de trois WebP (base, glow, lights) ; baisse la qualité tant que la somme dépasse `target` Kio."""
    quality = QUALITY
    while True:
        blobs = {name: webp_bytes(image, quality) for name, image in images.items()}
        total = sum(len(blob) for blob in blobs.values()) / 1024
        if total <= target or quality <= 60:
            break
        quality -= 3
    sizes = {}
    for name, blob in blobs.items():
        path = os.path.join(out, f'{stem}-{name}.webp')
        with open(path, 'wb') as handle:
            handle.write(blob)
        sizes[path] = len(blob)
    state = 'OK' if total <= limit else 'TROP LOURD'
    print(f'  {stem}-*.webp : qualité {quality}, {total:.0f} Kio (visé {target}, plafond {limit}) {state}')
    for path, size in sizes.items():
        print(f'    {os.path.relpath(path, REPO)} : {size / 1024:.0f} Kio')
    return quality


def placeholder(image, width=48):
    small = image.resize((width, max(1, round(width * image.size[1] / image.size[0]))), Image.LANCZOS)
    buffer = io.BytesIO()
    small.save(buffer, 'WEBP', quality=60, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')


def site_json(geometry, spec, base_image):
    """Le JSON du site : coins et ampoules en pixels de l'image, à une décimale."""
    width, height = spec['size']

    def points(items):
        return [[round(float(v), 1) for v in item] for item in items]

    sign = points(geometry['sign'])
    data = {
        'size': [width, height],
        'anchor': [spec['anchor_x'], round(sum(p[1] for p in sign) / 4 / height, 3)],
        'sign': sign,
        'signAspect': geometry['signAspect'],
        'blade': points(geometry['blade']),
        'bladeAspect': geometry['bladeAspect'],
        'showcases': [points(case) for case in geometry['showcases']],
        'hours': points(geometry['hours']),
        'bulbs': points(geometry['bulbs']),
    }
    if 'small' in spec:
        data['small'] = list(spec['small'])
    data['placeholder'] = placeholder(base_image)
    return data


# ─── Aperçus ─────────────────────────────────────────────────────────────────

def homography(source, target):
    """Coefficients de Image.transform(PERSPECTIVE) : pour un pixel de `target`, sa place dans `source`."""
    rows, values = [], []
    for (sx, sy), (tx, ty) in zip(source, target):
        rows.append([tx, ty, 1, 0, 0, 0, -sx * tx, -sx * ty])
        rows.append([0, 0, 0, tx, ty, 1, -sy * tx, -sy * ty])
        values.extend([sx, sy])
    return np.linalg.solve(np.asarray(rows, dtype=np.float64), np.asarray(values, dtype=np.float64)).tolist()


def font(size):
    for name in ('impact.ttf', 'ariblk.ttf', 'arialbd.ttf'):
        try:
            return ImageFont.truetype(os.path.join(os.environ.get('WINDIR', r'C:\Windows'), 'Fonts', name), size)
        except OSError:
            continue
    return ImageFont.load_default()


def text_plate(lines, aspect, height=360, color=(26, 20, 16, 255)):
    """Lignes de lettres sur un calque transparent, au format du rectangle qu'elles occuperont."""
    width = max(8, round(height * aspect))
    plate = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(plate)
    row = height / len(lines)
    for index, line in enumerate(lines):
        size = int(row * 0.78)
        face = font(size)
        box = draw.textbbox((0, 0), line, font=face)
        while box[2] - box[0] > width * 0.92 and size > 8:
            size -= 2
            face = font(size)
            box = draw.textbbox((0, 0), line, font=face)
        draw.text(((width - (box[2] - box[0])) / 2 - box[0], index * row + (row - (box[3] - box[1])) / 2 - box[1]),
                  line, font=face, fill=color)
    return plate


def paste_in_quad(image, plate, quad):
    """Pose un calque dans un quadrilatère (haut-gauche, haut-droit, bas-droit, bas-gauche)."""
    width, height = plate.size
    coeffs = homography([(0, 0), (width, 0), (width, height), (0, height)], quad)
    warped = plate.transform(image.size, Image.PERSPECTIVE, coeffs, Image.BICUBIC)
    image.paste(warped, (0, 0), warped)


def debug_image(lit, data, path):
    """Rendu allumé + quadrilatères du JSON, un cercle par ampoule des heures, lettres dans le caisson."""
    image = to_image(lit).convert('RGB')
    paste_in_quad(image, text_plate(['SÉANCE DE', '21 H'], data['signAspect']), data['sign'])
    paste_in_quad(image, text_plate(list('MOVIX'), data['bladeAspect'], 720, (255, 190, 90, 255)), data['blade'])
    draw = ImageDraw.Draw(image)
    for quad, color in ((data['sign'], (0, 255, 255)), (data['blade'], (255, 0, 255)),
                        (data['showcases'][0], (0, 255, 0)), (data['showcases'][1], (0, 255, 0))):
        draw.line([tuple(p) for p in quad] + [tuple(quad[0])], fill=color, width=3)
        for index, (x, y) in enumerate(quad):
            draw.text((x + 6, y + 4), str(index), fill=color, font=font(22))
    for index, (x, y, r) in enumerate(data['hours']):
        draw.ellipse((x - r, y - r, x + r, y + r), outline=(255, 60, 60), width=2)
        if index % 6 == 0:
            draw.text((x - 6, y + r + 2), str(index), fill=(255, 60, 60), font=font(18))
    for index, (x, y, r) in enumerate(data['bulbs']):
        draw.ellipse((x - r, y - r, x + r, y + r), outline=(80, 160, 255), width=1)
        if index % 10 == 0:
            draw.text((x + r + 2, y - 8), str(index), fill=(80, 160, 255), font=font(16))
    ax, ay = data['anchor'][0] * image.size[0], data['anchor'][1] * image.size[1]
    draw.line((ax - 18, ay, ax + 18, ay), fill=(255, 255, 0), width=3)
    draw.line((ax, ay - 18, ax, ay + 18), fill=(255, 255, 0), width=3)
    scale = min(1.0, 1200 / image.size[0])
    if scale < 1.0:
        image = image.resize((round(image.size[0] * scale), round(image.size[1] * scale)), Image.LANCZOS)
    image.save(path, 'JPEG', quality=88)


def preview_image(base, glow, lights, mood, view, path):
    """La page simulée, avec puis sans la passe `lights`, côte à côte (vue haute) ou l'une sous l'autre."""
    panels = [to_image(simulate(base, glow, lights, mood)), to_image(simulate(base, glow, None, mood))]
    if view == 'wide':
        size = (1200, round(1200 * panels[0].size[1] / panels[0].size[0]))
        sheet = Image.new('RGB', (size[0], size[1] * 2 + 8), (255, 255, 255))
        for index, panel in enumerate(panels):
            sheet.paste(panel.resize(size, Image.LANCZOS), (0, index * (size[1] + 8)))
    else:
        size = (540, round(540 * panels[0].size[1] / panels[0].size[0]))
        sheet = Image.new('RGB', (size[0] * 2 + 8, size[1]), (255, 255, 255))
        for index, panel in enumerate(panels):
            sheet.paste(panel.resize(size, Image.LANCZOS), (index * (size[0] + 8), 0))
    sheet.save(path, 'JPEG', quality=88)


# ─── Chaîne ──────────────────────────────────────────────────────────────────

def process(view, work, out, preview, prefix):
    spec = VIEWS[view]
    size = spec['size']
    scale = size[0] / 2400 if view == 'wide' else size[0] / 1300   # les rayons de halo suivent la taille des objets
    rng = np.random.default_rng(SEED)
    with open(os.path.join(work, f'facade-{view}.json'), encoding='utf-8') as handle:
        geometry = json.load(handle)
    night = read_pass(work, prefix, view, 'night', size)
    glow = soft_floor(read_pass(work, prefix, view, 'glow', size))
    lights = soft_floor(read_pass(work, prefix, view, 'lights', size))
    beams = read_pass(work, prefix, view, 'beams', size, required=False)
    rows = np.linspace(0.0, 1.0, size[1], dtype=np.float32)[:, None, None]
    if spec.get('ground_fade'):
        curb = geometry['marks']['curb'][1] / size[1]
        lights = lights * (1.0 - spec['ground_fade'] * smoothstep(curb, 1.0, rows))

    warm = (1.0, 0.80, 0.56)
    lights = bloom(lights, scale, ((0.80, 7.0, 0.50, warm), (0.62, 30.0, 0.34, warm), (0.55, 110.0, 0.22, warm)))
    glow = bloom(glow, scale, ((0.78, 8.0, 0.35, warm), (0.55, 60.0, 0.22, warm)))
    night = bloom(night, scale, ((0.60, 6.0, 0.45, (1.0, 1.0, 1.0)), (0.50, 26.0, 0.25, (1.0, 1.0, 1.0))))
    if beams is not None:
        # Les faisceaux s'effacent en montant : le haut de l'image reste un ciel sombre, pour le titre.
        roof = geometry['marks']['top'][1] / size[1]
        fade = BEAM_FADE + (1.0 - BEAM_FADE) * smoothstep(0.04, max(roof, 0.1), rows)
        lights = screen(lights, np.clip(blur(soft_floor(beams), 5.0 * scale) * BEAM_GAIN * fade, 0.0, 1.0))
    night = grain(night, 1.6 / 255, rng)
    lights = grain(lights, 1.4 / 255, rng, smoothstep(0.0, 6.0 / 255, lights.max(axis=-1)))
    glow = grain(glow, 1.4 / 255, rng, smoothstep(0.0, 6.0 / 255, glow.max(axis=-1)))

    images = {'base': to_image(night), 'glow': to_image(glow), 'lights': to_image(lights)}
    print(f'{view} {size[0]}×{size[1]}')
    write_set(out, spec['stem'], images, spec['target'], spec['limit'])
    if 'small' in spec:
        small = {name: image.resize(spec['small'], Image.LANCZOS) for name, image in images.items()}
        write_set(out, spec['small_stem'], small, spec['small_limit'] * 0.8, spec['small_limit'])
    data = site_json(geometry, spec, images['base'])
    path = os.path.join(out, spec['stem'] + '.json')
    with open(path, 'w', encoding='utf-8') as handle:
        json.dump(data, handle, ensure_ascii=False, separators=(',', ':'))
    print(f'    {os.path.relpath(path, REPO)} : {os.path.getsize(path) / 1024:.1f} Kio')

    # Les aperçus partent des WebP écrits : on juge ce que le site affichera.
    decoded = {name: to_float(Image.open(os.path.join(out, f'{spec["stem"]}-{name}.webp'))) for name in images}
    for mood, color in MOODS.items():
        preview_image(decoded['base'], decoded['glow'], decoded['lights'], color, view,
                      os.path.join(preview, f'preview-{view}-{mood}.jpg'))
    debug_image(simulate(decoded['base'], decoded['glow'], decoded['lights'], MOODS['electric']), data,
                os.path.join(preview, f'debug-{view}.jpg'))
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--work', default=os.path.join(REPO, 'work', 'wrapped-facade'))
    parser.add_argument('--out', default=os.path.join(REPO, 'src', 'assets', 'wrapped', 'facade'))
    parser.add_argument('--preview', default=None, help='dossier des aperçus (par défaut : --work)')
    parser.add_argument('--prefix', default='facade', help='préfixe des rendus bruts (essais : try)')
    parser.add_argument('--views', default='wide,tall')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    preview = args.preview or args.work
    os.makedirs(preview, exist_ok=True)
    for view in args.views.split(','):
        process(view, args.work, args.out, preview, args.prefix)


if __name__ == '__main__':
    main()
