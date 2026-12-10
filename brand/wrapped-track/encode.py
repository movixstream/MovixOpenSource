"""Prépare la piste de nuit (page « La course ») pour le site.

    python -I brand/wrapped-track/encode.py [--work work/wrapped-track] [--out src/assets/wrapped/track]
        [--preview work/wrapped-track/preview.jpg]

Lit les deux rendus de track.py (track-wide.png, track-tall.png) et leurs
JSON, puis écrit dans --out, pour chaque caméra :
- track-<caméra>.webp : le rendu entier (2400 × 1400 et 1080 × 2340) ;
- track-<caméra>-sm.webp : le même, réduit, pour les écrans qui n'ont pas
  besoin de tous les pixels (1440 × 840 et 720 × 1560) ;
- track-<caméra>.json : ce que le site doit savoir pour poser ses affiches.
  Toutes les mesures sont en pixels du rendu entier : la matrice de la
  caméra (elle envoie (s, p, z, 1) sur (u·w, v·w, w), voir track.py), les
  couloirs, la taille d'une affiche en mètres, les coins du tableau, les
  coins d'une affiche aux 13 positions de chaque couloir, la boîte à garder
  visible (`focus`), la taille de la version « sm » et une vignette floue
  pour le chargement.

Les poids sont vérifiés : 1 Mio au plus pour l'ordinateur, 400 Kio au plus
pour le téléphone. Écrit aussi un aperçu (--preview) : les deux rendus avec
des cartons posés aux coins du JSON (départ, milieu, arrivée), le tableau et
la boîte `focus`, pour voir d'un coup d'œil que tout tombe juste.
"""
import argparse
import base64
import io
import json
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
# Pour chaque caméra : taille du rendu, taille de la version « sm », qualités, poids maximal (octets).
KINDS = {
    'wide': {'size': (2400, 1400), 'small': (1440, 840), 'quality': 95, 'small_quality': 93, 'budget': 1024 * 1024},
    'tall': {'size': (1080, 2340), 'small': (720, 1560), 'quality': 95, 'small_quality': 93, 'budget': 400 * 1024},
}
LANES, STOPS = 5, 13
PREVIEW_STOPS = (0, 6, 12)


def load(work, kind):
    """Le rendu et son JSON, vérifiés : taille, cinq couloirs, treize positions."""
    spec = KINDS[kind]
    image = Image.open(os.path.join(work, f'track-{kind}.png')).convert('RGB')
    if image.size != spec['size']:
        raise SystemExit(f'track-{kind}.png : taille {image.size}, attendu {spec["size"]}')
    with open(os.path.join(work, f'track-{kind}.json'), encoding='utf-8') as handle:
        info = json.load(handle)
    if tuple(info['size']) != spec['size']:
        raise SystemExit(f'track-{kind}.json : taille {info["size"]}, attendu {list(spec["size"])}')
    if len(info['lanes']) != LANES or len(info['stops']) != LANES or any(len(lane) != STOPS for lane in info['stops']):
        raise SystemExit(f'track-{kind}.json : il faut {LANES} couloirs de {STOPS} positions')
    if len(info['matrix']) != 3 or any(len(row) != 4 for row in info['matrix']):
        raise SystemExit(f'track-{kind}.json : la matrice doit avoir 3 lignes de 4 valeurs')
    return image, info


def webp(image, path, quality):
    image.save(path, 'WEBP', quality=quality, method=6)
    return os.path.getsize(path)


def placeholder(image):
    """Vignette minuscule, floutée par le navigateur pendant le chargement."""
    width = 48 if image.width >= image.height else 32
    small = image.resize((width, round(width * image.height / image.width)), Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    small.save(buffer, 'WEBP', quality=60, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')


def site_meta(image, info, kind):
    """Le JSON du site : le strict nécessaire, sans les notes de réglage de track.py."""
    return {
        'size': list(info['size']),
        'small': list(KINDS[kind]['small']),
        'focus': info['focus'],
        'matrix': info['matrix'],
        'lanes': info['lanes'],
        'laneWidth': info['laneWidth'],
        'poster': info['poster'],
        'banner': info['banner'],
        'stops': info['stops'],
        'placeholder': placeholder(image),
    }


def preview(out_dir, metas, path):
    """Les deux rendus côte à côte, à la même hauteur, avec les repères du JSON."""
    height, gap = 1000, 24
    panels = []
    for kind, meta in metas.items():
        image = Image.open(os.path.join(out_dir, f'track-{kind}.webp')).convert('RGB')
        draw = ImageDraw.Draw(image, 'RGBA')
        for lane in range(LANES):
            for stop in PREVIEW_STOPS:
                quad = [tuple(point) for point in meta['stops'][lane][stop]]
                draw.polygon(quad, fill=(255, 255, 255, 60), outline=(80, 220, 255, 255))
        draw.line([tuple(p) for p in meta['banner']] + [tuple(meta['banner'][0])], fill=(255, 200, 60, 255), width=4)
        x0, y0, x1, y1 = meta['focus']
        draw.rectangle((x0, y0, x1 - 1, y1), outline=(255, 90, 90, 255), width=3)
        panels.append(image.resize((round(height * image.width / image.height), height), Image.Resampling.LANCZOS))
    sheet = Image.new('RGB', (sum(p.width for p in panels) + gap * (len(panels) + 1), height + 2 * gap), (12, 12, 16))
    x = gap
    for panel in panels:
        sheet.paste(panel, (x, gap))
        x += panel.width + gap
    sheet.save(path, quality=88)
    return sheet.size


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', default=os.path.join(ROOT, 'work', 'wrapped-track'))
    parser.add_argument('--out', default=os.path.join(ROOT, 'src', 'assets', 'wrapped', 'track'))
    parser.add_argument('--preview', default=None)
    args = parser.parse_args()
    preview_path = args.preview or os.path.join(args.work, 'preview.jpg')

    os.makedirs(args.out, exist_ok=True)
    sizes, metas, heavy = {}, {}, []
    for kind, spec in KINDS.items():
        image, info = load(args.work, kind)
        names = {f'track-{kind}.webp': (image, spec['quality']),
                 f'track-{kind}-sm.webp': (image.resize(spec['small'], Image.Resampling.LANCZOS), spec['small_quality'])}
        for name, (picture, quality) in names.items():
            sizes[name] = webp(picture, os.path.join(args.out, name), quality)
            if sizes[name] > spec['budget']:
                heavy.append(f'{name} : {sizes[name] / 1024:.0f} Kio, {spec["budget"] / 1024:.0f} au plus')
        metas[kind] = site_meta(image, info, kind)
        with open(os.path.join(args.out, f'track-{kind}.json'), 'w', encoding='utf-8') as handle:
            json.dump(metas[kind], handle, ensure_ascii=False, separators=(',', ':'))
            handle.write('\n')
        sizes[f'track-{kind}.json'] = os.path.getsize(os.path.join(args.out, f'track-{kind}.json'))

    sheet = preview(args.out, metas, preview_path)
    for name, size in sizes.items():
        print(f'{name} : {size / 1024:.1f} Kio')
    print(f'aperçu {sheet[0]} × {sheet[1]} → {preview_path}')
    if heavy:
        raise SystemExit('trop lourd — ' + ' ; '.join(heavy))


main()
