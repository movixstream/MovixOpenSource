"""Prépare une salle rendue par run.py pour le site.

    python -I brand/wrapped-rooms/encode.py <dossier du rendu> <salle> [--out src/assets/wrapped/rooms]

Lit <salle>.png et <salle>.json, vérifie le contrat des cadres, puis écrit :
- <salle>.webp : le panorama en pleine taille ;
- <salle>-sm.webp : une version de 1200 px de haut pour les petits écrans ;
- <salle>.json : taille du panorama, coins des cadres (pixels de la pleine
  taille), courbure des bords, rapport largeur / hauteur des cadres et une
  vignette floue (quelques centaines d'octets) à montrer pendant le chargement.
"""
import argparse
import base64
import io
import json
import os

from PIL import Image

REQUIRED = ('screen', 'poster2', 'poster3', 'poster4', 'poster5')
# Dans l'ordre de gauche à droite du panorama.
TOUR_ORDER = ('poster2', 'poster3', 'screen', 'poster4', 'poster5')
SMALL_HEIGHT = 1200
QUALITY = 90


def middle_x(quad):
    return sum(point[0] for point in quad) / 4


def check(meta):
    frames = meta['frames']
    missing = [name for name in REQUIRED if name not in frames]
    if missing:
        raise SystemExit(f'cadres manquants : {", ".join(missing)}')
    xs = [middle_x(frames[name]) for name in TOUR_ORDER]
    if xs != sorted(xs):
        raise SystemExit('ordre des cadres faux : il faut n°2 < n°3 < écran < n°4 < n°5 de gauche à droite')
    width, height = meta['size']
    for name, quad in frames.items():
        for x, y in quad:
            if not (0 <= x <= width and 0 <= y <= height):
                raise SystemExit(f'cadre {name} hors de l’image : ({x:.0f}, {y:.0f})')


def webp(image, path, quality=QUALITY):
    image.save(path, 'WEBP', quality=quality, method=6)
    return os.path.getsize(path)


def placeholder(image):
    """Vignette minuscule, floutée par le navigateur pendant le chargement."""
    small = image.resize((48, round(48 * image.height / image.width)), Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    small.save(buffer, 'WEBP', quality=60, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('render_dir')
    parser.add_argument('room')
    parser.add_argument('--out', default=os.path.join(os.path.dirname(__file__), '..', '..', 'src', 'assets', 'wrapped', 'rooms'))
    args = parser.parse_args()

    with open(os.path.join(args.render_dir, f'{args.room}.json'), encoding='utf-8') as handle:
        meta = json.load(handle)
    check(meta)
    image = Image.open(os.path.join(args.render_dir, f'{args.room}.png')).convert('RGB')
    if list(image.size) != meta['size']:
        raise SystemExit(f'taille du rendu {image.size} différente du JSON {meta["size"]}')

    os.makedirs(args.out, exist_ok=True)
    full = webp(image, os.path.join(args.out, f'{args.room}.webp'))
    small_height = min(SMALL_HEIGHT, image.height)
    small_image = image.resize((round(image.width * small_height / image.height), small_height), Image.Resampling.LANCZOS)
    small = webp(small_image, os.path.join(args.out, f'{args.room}-sm.webp'))

    rounded = {name: [[round(x, 1), round(y, 1)] for x, y in quad] for name, quad in meta['frames'].items()}
    out = {
        'room': meta['room'],
        'theme': meta['theme'],
        'size': meta['size'],
        'smallWidth': small_image.width,
        'frames': rounded,
        'bulge': meta.get('bulge', {}),
        'aspect': meta.get('aspect', {}),
        'placeholder': placeholder(image),
    }
    with open(os.path.join(args.out, f'{args.room}.json'), 'w', encoding='utf-8') as handle:
        json.dump(out, handle, ensure_ascii=False, separators=(',', ':'))
        handle.write('\n')
    print(f'ENCODED {args.room} {image.width}x{image.height} {full // 1024} Kio, '
          f'{small_image.width}x{small_height} {small // 1024} Kio')


main()
