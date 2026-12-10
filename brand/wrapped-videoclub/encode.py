"""Prépare les pièces du vidéoclub (page « Ton vidéoclub ») pour le site.

    python -I brand/wrapped-videoclub/encode.py [--work work/wrapped-videoclub]
        [--out src/assets/wrapped/videoclub] [--preview work/wrapped-videoclub/preview.png]

Lit les rendus de videoclub.py (shelf-mid.png, shelf-ends.png, spines.png,
wall.png : en double taille, marges comprises) et videoclub-render.json, puis :

- réduit chaque rendu à la taille finale (moyenne 2 × 2, en alpha
  prémultiplié) et rogne les marges ;
- étagère : la tuile du milieu vient du rendu de la planche sans fin (elle
  se répète sans couture par construction) ; les bouts viennent du rendu à
  deux bouts, fondus dans le rendu sans fin sur leurs FADE colonnes
  intérieures. L'ombre sous la planche est ramenée à zéro en bas de l'image
  et au-delà des bouts de la planche ;
- tranches : passées en gris pur (R = G = B), pastilles à 255, ombre sur
  le mur éteinte vers le haut de la bande ;
- mur : rogné, rien d'autre.

Vérifie ensuite les raccords (colonnes de bord des pièces qui se répètent,
lignes de bord du mur), après encodage, compare les tailles au JSON, et
écrit dans --out : shelf.webp, shelf-tile.webp (les colonnes [L, W − R) de
shelf.webp, la partie que le site répète), spines.webp, wall.webp et
videoclub.json. L'aperçu montre le mur et trois rayons de longueurs
différentes (bout gauche + tuile répétée + bout droit), garnis de tranches
teintées en cyan, or et rose comme le fera le site.
"""
import argparse
import io
import json
import os

import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
FADE = 16                  # colonnes de fondu entre un bout et la tuile
SHADOW_FADE = 18           # lignes du bas où l'ombre de la planche s'éteint
TOP_FADE = 14              # lignes du haut des tranches où l'ombre sur le mur s'éteint
QUALITY = {'shelf': 90, 'spines': 85, 'wall': 80}
BUDGET = 180 * 1024        # poids total visé
NEONS = {'cyan': (0x2b, 0xe4, 0xff), 'or': (0xff, 0xc6, 0x3d), 'rose': (0xff, 0x4f, 0xa6)}


def smoothstep(t):
    t = np.clip(t, 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def load(path, size, scale, margin, alpha=True):
    """Rendu → tableau (h, w, 4) en alpha prémultiplié, ou (h, w, 3), à la taille finale, marges rognées."""
    image = Image.open(path).convert('RGBA' if alpha else 'RGB')
    expected = ((size[0] + 2 * margin) * scale, (size[1] + 2 * margin) * scale)
    if image.size != expected:
        raise SystemExit(f'{os.path.basename(path)} : taille {image.size}, attendu {expected}')
    data = np.asarray(image, dtype=np.float64) / 255.0
    if alpha:
        data = np.dstack([data[..., :3] * data[..., 3:], data[..., 3]])
    h, w = data.shape[0] // scale, data.shape[1] // scale
    data = data.reshape(h, scale, w, scale, -1).mean(axis=(1, 3))
    return data[margin:margin + size[1], margin:margin + size[0]]


def straight(pre):
    """Alpha prémultiplié → image RGBA 8 bits (couleur noire sous l'alpha nul)."""
    alpha = pre[..., 3:]
    rgb = np.where(alpha > 1e-6, pre[..., :3] / np.maximum(alpha, 1e-6), 0.0)
    out = np.dstack([np.clip(rgb, 0, 1), alpha])
    return Image.fromarray(np.round(out * 255).astype(np.uint8), 'RGBA')


def shelf_piece(mid, ends, layout):
    """Étagère finale : tuile du rendu sans fin, bouts du rendu à deux bouts."""
    height, width = mid.shape[:2]
    left, right = layout['ends']
    tile = layout['tile']
    cols = np.arange(width) + 0.5
    weight = np.ones(width)
    weight[:left] = smoothstep((cols[:left] - (left - FADE)) / FADE)
    weight[left + tile:] = smoothstep(((left + tile + FADE) - cols[left + tile:]) / FADE)
    out = ends * (1.0 - weight)[None, :, None] + mid * weight[None, :, None]
    # L'ombre s'éteint en bas de l'image…
    rows = np.arange(height) + 0.5
    bottom = smoothstep((height - rows) / SHADOW_FADE)
    shadow = rows > layout['plank_bottom'] + 1.0
    factor = np.where(shadow, bottom, 1.0)
    out *= factor[:, None, None]
    # … et au-delà des bouts de la planche (pénombre qui déborde).
    plank_left, plank_right = layout['plank']
    side = np.ones(width)
    side[:plank_left] = smoothstep(cols[:plank_left] / plank_left)
    side[plank_right:] = smoothstep((width - cols[plank_right:]) / (width - plank_right))
    out *= side[None, :, None]
    return out


def spines_piece(pre):
    """Tranches en gris pur ; les pastilles (presque blanches) à 255 tout rond.

    Au-dessus des boîtes, le mur reçoit un peu d'ombre (6 à 14 %) : coupée net
    au bord du haut de la bande, elle dessinerait un trait sur le mur du site.
    Les pixels d'ombre seule (noirs : le capteur d'ombre ne rend que l'alpha)
    s'éteignent donc vers le haut, sur les TOP_FADE premières lignes, là où
    commencent les boîtes les plus hautes."""
    gray = pre[..., 0] * 0.2126 + pre[..., 1] * 0.7152 + pre[..., 2] * 0.0722
    alpha = pre[..., 3]
    rows = np.arange(alpha.shape[0]) + 0.5
    shadow = gray < 1.0 / 255
    alpha = np.where(shadow, alpha * smoothstep(rows / TOP_FADE)[:, None], alpha)
    level = np.where(alpha > 1e-6, gray / np.maximum(alpha, 1e-6), 0.0)
    level = np.where(level > 0.975, 1.0, level)
    return np.dstack([level * alpha, level * alpha, level * alpha, alpha])


def seam(image, axis=1, floor=0.0):
    """Écart moyen (en niveaux sur 255) entre les deux bords qui se touchent
    quand l'image se répète, comparé aux écarts entre colonnes (ou lignes)
    voisines à l'intérieur. Le raccord passe s'il ne dépasse pas le 90e
    centile de ces écarts, ou s'il reste sous `floor` : un écart d'un niveau
    ou moins vient de l'arrondi ou de la compression, et ne se voit pas."""
    a = np.moveaxis(np.asarray(image, dtype=np.float64), axis, 0)
    inner = np.abs(np.diff(a, axis=0)).reshape(a.shape[0] - 1, -1).mean(axis=1)
    wrap = float(np.abs(a[0] - a[-1]).mean())
    p90 = float(np.percentile(inner, 90))
    return {'bord': round(wrap, 3), 'médiane': round(float(np.median(inner)), 3),
            'p90': round(p90, 3), 'ok': wrap <= max(p90, floor)}


def cuts(tile, end):
    """Le site coupe la tuile où le rayon s'arrête, puis pose le bout droit :
    écart moyen à cette jonction pour chaque coupe possible (colonne m,
    1 ≤ m ≤ T), et écarts entre colonnes voisines de la tuile, pour comparer."""
    a = np.asarray(tile, dtype=np.float64)
    e = np.asarray(end, dtype=np.float64)
    gaps = np.array([np.abs(a[:, m - 1] - e).mean() for m in range(1, a.shape[1] + 1)])
    inner = np.abs(np.diff(a, axis=1)).mean(axis=(0, 2))
    return gaps, inner


def webp(image, path, quality):
    image.save(path, 'WEBP', quality=quality, method=6)
    return os.path.getsize(path)


def decoded(path, mode):
    with Image.open(path) as image:
        return np.asarray(image.convert(mode), dtype=np.float64)


def premultiplied(rgba):
    data = rgba / 255.0
    return np.dstack([data[..., :3] * data[..., 3:], data[..., 3]])


def over(base, layer, x, y):
    """Pose `layer` (prémultiplié) sur `base` (RGB) en (x, y), en le coupant aux bords."""
    h, w = layer.shape[:2]
    x0, y0 = max(0, x), max(0, y)
    x1, y1 = min(base.shape[1], x + w), min(base.shape[0], y + h)
    if x1 <= x0 or y1 <= y0:
        return
    part = layer[y0 - y:y1 - y, x0 - x:x1 - x]
    base[y0:y1, x0:x1] = part[..., :3] + base[y0:y1, x0:x1] * (1.0 - part[..., 3:])


def shelf_row(shelf, tile, ends, length):
    """Rayon de `length` px : bout gauche + tuile répétée (coupée où il faut) + bout droit."""
    left, right = ends
    width = shelf.shape[1]
    middle = length - left - right
    reps = int(np.ceil(middle / tile.shape[1])) + 1
    run = np.concatenate([tile] * reps, axis=1)[:, :middle]
    return np.concatenate([shelf[:, :left], run, shelf[:, width - right:]], axis=1)


def preview(out_dir, meta, path):
    """Le mur, et trois rayons garnis comme sur le site : des jaquettes de face
    (ici des boîtiers muets), puis des tranches teintées en cases entières."""
    shelf = premultiplied(decoded(os.path.join(out_dir, 'shelf.webp'), 'RGBA'))
    tile = premultiplied(decoded(os.path.join(out_dir, 'shelf-tile.webp'), 'RGBA'))
    spines = premultiplied(decoded(os.path.join(out_dir, 'spines.webp'), 'RGBA'))
    wall = decoded(os.path.join(out_dir, 'wall.webp'), 'RGB') / 255.0
    box, stand, base = meta['box'], meta['shelf']['stand'], meta['spines']['base']
    left, right = meta['shelf']['ends']
    pitch = meta['spines']['size'][0] // meta['spines']['count']
    # Jaquette du site à l'échelle 1 (cover = box) : bord, largeur, écart.
    rim = box * 0.025
    cover_w = round((box - 2 * rim) * 2 / 3 + 2 * rim)
    cover_gap = round(box * 0.1)
    # (jaquettes, tranches) par rayon : la tuile se coupe à des colonnes
    # différentes, et le 3e rayon passe la reprise de la bande (case 40 → 0).
    rows = ((2, 18), (1, 16), (0, 14))
    offsets = (5, 18, 31)                 # première cassette de chaque rayon : (index × 13 + 5) % 40
    sign = 46                             # place laissée à l'enseigne au-dessus de chaque rayon
    canvas_w = 1240
    row_h = sign + base + (shelf.shape[0] - stand)
    canvas_h = 30 + 3 * row_h + 40
    reps_x = int(np.ceil(canvas_w / wall.shape[1]))
    reps_y = int(np.ceil(canvas_h / wall.shape[0]))
    canvas = np.tile(wall, (reps_y, reps_x, 1))[:canvas_h, :canvas_w].copy()
    lengths = []
    for k, ((covers, count), offset, (name, neon)) in enumerate(zip(rows, offsets, NEONS.items())):
        length = left + right + covers * (cover_w + cover_gap) + count * pitch
        lengths.append(length)
        top = 30 + k * row_h + sign
        x = 54
        floor = top + base                # ligne où posent les boîtes
        over(canvas, shelf_row(shelf, tile, (left, right), length), x, floor - stand)
        # Jaquettes : boîtier sombre, affiche muette dedans.
        for c in range(covers):
            cx = x + left + c * (cover_w + cover_gap)
            shade = np.linspace(0.15, 0.05, box)[:, None, None]
            canvas[floor - box:floor, cx:cx + cover_w] = shade
            r = int(round(rim))
            canvas[floor - box + r:floor - r, cx + r:cx + cover_w - r] = np.linspace(0.36, 0.2, box - 2 * r)[:, None, None] * np.array(neon) / 255.0
        # Tranches : cases entières de la bande, à partir de la cassette `offset`,
        # multipliées par le néon mêlé à 28 % de blanc (color-mix du site).
        span = count * pitch
        start = offset * pitch
        band = np.concatenate([spines] * (int(np.ceil((start + span) / spines.shape[1])) + 1), axis=1)
        band = band[:, start:start + span].copy()
        band[..., :3] *= (0.72 * np.array(neon) + 0.28 * 255) / 255.0
        over(canvas, band, x + left + covers * (cover_w + cover_gap), floor - base)
        # Petit trait de la couleur du néon, à la place de l'enseigne.
        canvas[top - 30:top - 26, x + 20:x + 140] = np.array(neon) / 255.0
    sheet = Image.fromarray(np.round(np.clip(canvas, 0, 1) * 255).astype(np.uint8), 'RGB')
    # Dessous : détails à 300 % du 1er rayon sans ses boîtes (bout gauche et
    # tuile, raccord tuile-tuile, coupe de la tuile et bout droit).
    zoom = 3
    first = shelf_row(shelf, tile, (left, right), lengths[0])
    first_bg = np.tile(wall, (1, int(np.ceil(first.shape[1] / wall.shape[1])) + 1, 1))[:first.shape[0], :first.shape[1]].copy()
    over(first_bg, first, 0, 0)
    tw = tile.shape[1]
    crops = [(0, 120), (left + tw - 60, left + tw + 60), (lengths[0] - 120, lengths[0])]
    pieces = [Image.fromarray(np.round(first_bg[:, a:b] * 255).astype(np.uint8), 'RGB') for a, b in crops]
    detail_h = first.shape[0] * zoom
    full = Image.new('RGB', (canvas_w, canvas_h + detail_h + 30), (12, 12, 16))
    full.paste(sheet, (0, 0))
    px = 10
    for piece in pieces:
        big = piece.resize((piece.width * zoom, piece.height * zoom), Image.Resampling.NEAREST)
        full.paste(big, (px, canvas_h + 15))
        px += big.width + 10
    full.save(path)
    return full.size


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', default=os.path.join(ROOT, 'work', 'wrapped-videoclub'))
    parser.add_argument('--out', default=os.path.join(ROOT, 'src', 'assets', 'wrapped', 'videoclub'))
    parser.add_argument('--preview', default=None)
    args = parser.parse_args()
    preview_path = args.preview or os.path.join(args.work, 'preview.png')

    with open(os.path.join(args.work, 'videoclub-render.json'), encoding='utf-8') as handle:
        info = json.load(handle)
    lay, margin, renders = info['layout'], info['margin'], info['renders']

    def scale_of(name):
        if name not in renders:
            raise SystemExit(f'{name} manque : le rendre avec videoclub.render()')
        return renders[name]['super']

    shelf_lay, spines_lay, wall_lay = lay['shelf'], lay['spines'], lay['wall']
    mid = load(os.path.join(args.work, 'shelf-mid.png'), shelf_lay['size'], scale_of('shelf-mid.png'), margin)
    ends = load(os.path.join(args.work, 'shelf-ends.png'), shelf_lay['size'], scale_of('shelf-ends.png'), margin)
    spines = load(os.path.join(args.work, 'spines.png'), spines_lay['size'], scale_of('spines.png'), margin)
    wall = load(os.path.join(args.work, 'wall.png'), wall_lay['size'], scale_of('wall.png'), margin, alpha=False)

    shelf = shelf_piece(mid, ends, shelf_lay)
    left, right = shelf_lay['ends']
    width = shelf_lay['size'][0]
    spines = spines_piece(spines)

    os.makedirs(args.out, exist_ok=True)
    shelf_img = straight(shelf)
    tile_img = straight(shelf[:, left:width - right])
    spines_img = straight(spines)
    wall_img = Image.fromarray(np.round(np.clip(wall, 0, 1) * 255).astype(np.uint8), 'RGB')
    sizes = {
        'shelf.webp': webp(shelf_img, os.path.join(args.out, 'shelf.webp'), QUALITY['shelf']),
        'shelf-tile.webp': webp(tile_img, os.path.join(args.out, 'shelf-tile.webp'), QUALITY['shelf']),
        'spines.webp': webp(spines_img, os.path.join(args.out, 'spines.webp'), QUALITY['spines']),
        'wall.webp': webp(wall_img, os.path.join(args.out, 'wall.webp'), QUALITY['wall']),
    }

    # Lignes d'ombre sous la planche, au bas de l'image : le site les laisse
    # tomber dans l'écart entre deux rayons au lieu de leur réserver la place.
    shadow_rows = shelf_lay['size'][1] - int(np.ceil(shelf_lay['plank_bottom']))
    meta = {
        'box': info['box'],
        'shelf': {'size': shelf_lay['size'], 'ends': shelf_lay['ends'], 'stand': shelf_lay['stand'],
                  'shadow': shadow_rows},
        'spines': {'size': spines_lay['size'], 'count': spines_lay['count'], 'base': spines_lay['base']},
        'wall': {'size': wall_lay['size']},
    }
    with open(os.path.join(args.out, 'videoclub.json'), 'w', encoding='utf-8') as handle:
        json.dump(meta, handle, ensure_ascii=False, indent=2)
        handle.write('\n')

    # ── Vérifications, sur les images telles que le site les recevra.
    problems = []
    got = {name: Image.open(os.path.join(args.out, name)).size for name in sizes}
    for name, expected in (('shelf.webp', meta['shelf']['size']), ('spines.webp', meta['spines']['size']),
                           ('wall.webp', meta['wall']['size']),
                           ('shelf-tile.webp', [width - left - right, meta['shelf']['size'][1]])):
        if list(got[name]) != list(expected):
            problems.append(f'{name} : {got[name]} au lieu de {expected}')
    if meta['shelf']['size'][0] != left + shelf_lay['tile'] + right:
        problems.append('largeur de shelf ≠ L + T + R')
    if meta['spines']['size'][0] != meta['spines']['count'] * spines_lay['pitch']:
        problems.append('largeur de spines ≠ count × 32')
    # Raccords : d'abord sur les images 8 bits avant compression (au plus un
    # demi-niveau toléré au-delà des écarts entre voisines), puis sur les
    # WebP décodés, où la compression ajoute un niveau ou deux par endroits.
    tile_dec = premultiplied(decoded(os.path.join(args.out, 'shelf-tile.webp'), 'RGBA')) * 255
    spines_pre = premultiplied(decoded(os.path.join(args.out, 'spines.webp'), 'RGBA')) * 255
    wall_dec = decoded(os.path.join(args.out, 'wall.webp'), 'RGB')
    tile_raw = premultiplied(np.asarray(tile_img, dtype=np.float64)) * 255
    checks = {
        'tuile de l’étagère (x), avant WebP': seam(tile_raw, 1, 0.5),
        'tranches (x), avant WebP': seam(premultiplied(np.asarray(spines_img, dtype=np.float64)) * 255, 1, 0.5),
        'mur (x), avant WebP': seam(np.asarray(wall_img, dtype=np.float64), 1, 0.5),
        'mur (y), avant WebP': seam(np.asarray(wall_img, dtype=np.float64), 0, 0.5),
        'tuile de l’étagère (x), WebP': seam(tile_dec, 1, 1.5),
        'tranches (x), WebP': seam(spines_pre, 1, 1.5),
        'mur (x), WebP': seam(wall_dec, 1, 1.5),
        'mur (y), WebP': seam(wall_dec, 0, 1.5),
    }
    for name, result in checks.items():
        print(f'raccord {name} : {result}')
        if not result['ok']:
            problems.append(f'raccord {name} visible')
    # Coupe quelconque de la tuile devant le bout droit (le site coupe où le
    # rayon s'arrête) : rien à exiger, une coupe ne peut pas être parfaite,
    # mais l'écart doit rester de l'ordre des écarts entre colonnes voisines.
    shelf_raw = premultiplied(np.asarray(shelf_img, dtype=np.float64)) * 255
    # L'ombre annoncée n'est que de l'ombre : du noir plus ou moins transparent, sans morceau de planche.
    if not 0 <= shadow_rows < meta['shelf']['size'][1] - meta['shelf']['stand']:
        problems.append(f'ombre de {shadow_rows} lignes hors de la planche')
    elif shadow_rows and shelf_raw[-shadow_rows:, :, :3].max() > 12:
        problems.append(f'les {shadow_rows} lignes d’ombre contiennent autre chose que du noir')
    gaps, inner = cuts(tile_raw, shelf_raw[:, width - right])
    worst = int(np.argmax(gaps)) + 1
    print(f'coupe de la tuile avant le bout droit : écart médian {np.median(gaps):.2f}, '
          f'pire {gaps.max():.2f} (coupe à la colonne {worst}) ; voisines : médiane {np.median(inner):.2f}, '
          f'p90 {np.percentile(inner, 90):.2f}, max {inner.max():.2f}')
    # La tuile est bien la partie du milieu de shelf.webp.
    if not np.array_equal(np.asarray(tile_img), np.asarray(shelf_img)[:, left:width - right]):
        problems.append('shelf-tile ≠ colonnes [L, W − R) de shelf')
    spines_dec = decoded(os.path.join(args.out, 'spines.webp'), 'RGBA')
    chroma = float(np.abs(spines_dec[..., 0] - spines_dec[..., 1]).max() + np.abs(spines_dec[..., 1] - spines_dec[..., 2]).max())
    white = np.asarray(spines_img)
    dots = [int(((white[:, c * 32:(c + 1) * 32, 0] == 255) & (white[:, c * 32:(c + 1) * 32, 3] == 255)).sum())
            for c in range(meta['spines']['count'])]
    print(f'tranches : écart de teinte max après WebP {chroma:.0f} ; pixels à 255 par case : min {min(dots)}, max {max(dots)}')
    if min(dots) < 20:
        problems.append('une case sans pastille blanche')
    lum = wall.mean() * 255
    print(f'mur : luminance moyenne {lum:.1f} / 255')
    if not 50 <= lum <= 70:
        problems.append(f'mur : luminance moyenne {lum:.1f}, hors de 50 à 70')
    total = sum(sizes.values())
    for name, size in sizes.items():
        print(f'{name} : {size / 1024:.1f} Kio')
    print(f'total : {total / 1024:.1f} Kio (budget {BUDGET / 1024:.0f} Kio)')
    if total >= BUDGET:
        problems.append('poids total au-dessus du budget')
    print('videoclub.json :', json.dumps(meta, ensure_ascii=False))

    sheet = preview(args.out, meta, preview_path)
    print(f'aperçu {sheet[0]} × {sheet[1]} → {preview_path}')
    if problems:
        raise SystemExit('PROBLÈMES : ' + ' ; '.join(problems))
    print('tout est bon')


main()
