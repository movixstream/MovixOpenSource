"""Prépare la salle de 100 fauteuils (page « Ton temps ») pour le site.

    python -I brand/wrapped-hall/encode.py [--work work/wrapped-hall] [--out src/assets/wrapped/hall]
        [--preview work/wrapped-hall/preview.jpg]

Lit les trois rendus de hall.py (hall-off.png, hall-lit.png, hall-id.png en
double taille) et hall-seats.json, puis écrit dans --out :
- hall.webp (1600 × 2000) et hall-sm.webp (1080 × 1350) : la salle éteinte ;
- hall-seats.webp : un atlas des 100 fauteuils allumés, avec transparence ;
  hall-seats-sm.webp : le même atlas à l'échelle 1080 / 1600 ;
- hall.json : pour chaque fauteuil (seats[rang × 10 + colonne]), le
  rectangle qu'il occupe dans l'image (box = [x, y, largeur, hauteur]), le
  coin haut-gauche du même rectangle dans l'atlas (sprite) et l'ancre, juste
  au-dessus du milieu du haut visible du dossier ; plus la taille des
  versions « sm » (small) et une vignette floue pour le chargement.

Transparence d'un fauteuil : la part de ses pixels dans la passe id (deux
fois plus fine), moyennée sur 2 × 2. Couleur : le rendu allumé. Sur les
bords à demi couverts, le pixel allumé mélange le velours et ce qu'il y a
derrière : on y reprend la couleur du pixel plein le plus proche, sinon le
fauteuil collé sur la salle éteinte aurait un liseré sombre.

Écrit aussi un aperçu (--preview) : la salle éteinte, la salle allumée, et
la salle éteinte avec cinq fauteuils de l'atlas posés à leur place.
"""
import argparse
import base64
import io
import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
SIZE = (1600, 2000)
SMALL = (1080, 1350)
QUALITY = 90
SMALL_QUALITY = 88
MARGIN = 2           # marge autour des pixels visibles d'un fauteuil
GAP = 4              # écart entre deux fauteuils dans l'atlas
UNKNOWN_LIMIT = 32   # pixels de couleur inconnue tolérés dans la passe id
PREVIEW_SEATS = ((0, 1), (1, 8), (4, 4), (6, 5), (9, 9))


def load_rgb(path, size):
    image = Image.open(path).convert('RGB')
    if image.size != size:
        raise SystemExit(f'{os.path.basename(path)} : taille {image.size}, attendu {size}')
    return image


def labels(id_image, seats):
    """Numéro de fauteuil de chaque pixel de la passe id (-1 : rien)."""
    rgb = np.asarray(id_image, dtype=np.uint32)
    code = (rgb[..., 0] << 16) | (rgb[..., 1] << 8) | rgb[..., 2]
    table = {}
    for index, seat in enumerate(seats):
        r, g, b = seat['id']
        key = (r << 16) | (g << 8) | b
        if key in table:
            raise SystemExit(f'couleur id en double : {seat["id"]}')
        table[key] = index
    keys = np.array(sorted(table), dtype=np.uint32)
    found = np.searchsorted(keys, code)
    found = np.clip(found, 0, len(keys) - 1)
    known = keys[found] == code
    label = np.full(code.shape, -1, dtype=np.int16)
    label[known] = np.array([table[int(k)] for k in keys], dtype=np.int16)[found[known]]
    unknown = (~known) & (code != 0)
    count = int(unknown.sum())
    if count > UNKNOWN_LIMIT:
        values, counts = np.unique(code[unknown], return_counts=True)
        worst = ', '.join(f'#{int(v):06x} × {int(c)}' for v, c in sorted(zip(values, counts), key=lambda t: -t[1])[:5])
        raise SystemExit(f'passe id : {count} pixels d’une couleur inconnue ({worst}) — '
                         'filtre de pixel, débruitage ou gestion des couleurs à revoir')
    if count:
        print(f'attention : {count} pixels de couleur inconnue ignorés dans la passe id')
    return label


def extend(color, known, steps):
    """Étend la couleur des pixels connus sur `steps` pixels autour d'eux
    (dilatation pas à pas : moyenne des voisins déjà connus)."""
    color = color.astype(np.float64)
    h, w = known.shape
    for _ in range(steps):
        acc = np.zeros_like(color)
        n = np.zeros((h, w))
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            src_y = slice(max(0, -dy), h - max(0, dy))
            dst_y = slice(max(0, dy), h - max(0, -dy))
            src_x = slice(max(0, -dx), w - max(0, dx))
            dst_x = slice(max(0, dx), w - max(0, -dx))
            mask = known[src_y, src_x]
            acc[dst_y, dst_x] += color[src_y, src_x] * mask[..., None]
            n[dst_y, dst_x] += mask
        grow = (~known) & (n > 0)
        if not grow.any():
            break
        color[grow] = acc[grow] / n[grow][:, None]
        known = known | grow
    return np.clip(color + 0.5, 0, 255).astype(np.uint8)


def cut_seats(label, lit, seats):
    """Rectangle, transparence et couleur de chaque fauteuil (pleine taille)."""
    width, height = SIZE
    blocks = label.reshape(height, 2, width, 2).transpose(0, 2, 1, 3).reshape(height, width, 4)
    lit = np.asarray(lit, dtype=np.float64)
    ys, xs = np.nonzero((blocks >= 0).any(axis=2))
    owners = blocks[ys, xs]
    cuts = []
    for index, seat in enumerate(seats):
        mine = (owners == index).any(axis=1)
        if not mine.any():
            raise SystemExit(f'fauteuil rang {seat["row"]}, colonne {seat["column"]} : aucun pixel visible')
        x0 = max(0, int(xs[mine].min()) - MARGIN)
        y0 = max(0, int(ys[mine].min()) - MARGIN)
        x1 = min(width, int(xs[mine].max()) + 1 + MARGIN)
        y1 = min(height, int(ys[mine].max()) + 1 + MARGIN)
        cover = (blocks[y0:y1, x0:x1] == index).mean(axis=2)
        solid = cover >= 1.0
        if not solid.any():
            solid = cover >= cover.max()
        color = extend(np.where(solid[..., None], lit[y0:y1, x0:x1], 0.0), solid, (x1 - x0) + (y1 - y0))
        rgba = np.dstack([color, np.round(cover * 255).astype(np.uint8)])
        cuts.append({'seat': seat, 'box': (x0, y0, x1 - x0, y1 - y0), 'rgba': rgba, 'cover': cover})
    return cuts


def anchor(cut):
    """Juste au-dessus du milieu du haut visible du dossier.

    x : le milieu du dossier projeté par hall.py ; y : le plus haut pixel du
    fauteuil autour de ce milieu, moins 3 px.
    """
    x0, y0, w, h = cut['box']
    ax = cut['seat']['anchor'][0]
    cover = cut['cover']
    cols = np.nonzero(cover.any(axis=0))[0]
    span = cols.max() - cols.min() + 1
    band = slice(max(0, int(round(ax - x0 - span * 0.15))), min(w, int(round(ax - x0 + span * 0.15)) + 1))
    rows = np.nonzero(cover[:, band].any(axis=1))[0]
    top = y0 + (rows.min() if len(rows) else np.nonzero(cover.any(axis=1))[0].min())
    return [round(float(ax), 1), round(float(top) - 3.0, 1)]


def pack(cuts):
    """Rangement en étagères : du plus haut au plus bas, de gauche à droite."""
    area = sum((c['box'][2] + GAP) * (c['box'][3] + GAP) for c in cuts)
    atlas_w = int(math.ceil(math.sqrt(area) * 1.08 / 4) * 4)
    atlas_w = max(atlas_w, max(c['box'][2] for c in cuts))
    order = sorted(range(len(cuts)), key=lambda i: (-cuts[i]['box'][3], i))
    x = y = shelf = 0
    for i in order:
        w, h = cuts[i]['box'][2:]
        if x and x + w > atlas_w:
            x, y, shelf = 0, y + shelf + GAP, 0
        cuts[i]['sprite'] = (x, y)
        x += w + GAP
        shelf = max(shelf, h)
    atlas_h = y + shelf
    atlas = np.zeros((atlas_h, atlas_w, 4), dtype=np.uint8)
    inside = np.zeros((atlas_h, atlas_w), dtype=bool)
    for cut in cuts:
        sx, sy = cut['sprite']
        h, w = cut['rgba'].shape[:2]
        atlas[sy:sy + h, sx:sx + w] = cut['rgba']
        inside[sy:sy + h, sx:sx + w] = True
    # Les écarts prennent la couleur des fauteuils voisins (transparence nulle) :
    # pas de noir qui baverait sur les bords à la réduction, et moins d'octets.
    atlas[..., :3] = extend(atlas[..., :3], inside, GAP + 4)
    return Image.fromarray(atlas, 'RGBA')


def webp(image, path, quality):
    image.save(path, 'WEBP', quality=quality, method=6)
    return os.path.getsize(path)


def scaled(image, size):
    if image.mode == 'RGBA':
        # Couleur et transparence réduites à part : la couleur est déjà étendue
        # sous les pixels transparents, donc pas de liseré sombre. La
        # transparence est une part de surface : moyenne par zone (BOX), sans
        # les ondulations de Lanczos qui coûtent cher en WebP.
        rgb = image.convert('RGB').resize(size, Image.Resampling.LANCZOS)
        alpha = image.getchannel('A').resize(size, Image.Resampling.BOX)
        rgb.putalpha(alpha)
        return rgb
    return image.resize(size, Image.Resampling.LANCZOS)


def placeholder(image):
    """Vignette minuscule, floutée par le navigateur pendant le chargement."""
    small = image.resize((48, round(48 * image.height / image.width)), Image.Resampling.LANCZOS)
    buffer = io.BytesIO()
    small.save(buffer, 'WEBP', quality=60, method=6)
    return 'data:image/webp;base64,' + base64.b64encode(buffer.getvalue()).decode('ascii')


def preview(out_dir, meta, path):
    """Éteinte, allumée, et éteinte avec cinq fauteuils de l'atlas, côte à côte ;
    dessous, ces fauteuils à taille réelle."""
    off = Image.open(os.path.join(out_dir, 'hall.webp')).convert('RGB')
    atlas = Image.open(os.path.join(out_dir, 'hall-seats.webp')).convert('RGBA')
    lit = Image.open(meta['lit_path']).convert('RGB')
    mixed = off.copy()
    for row, column in PREVIEW_SEATS:
        seat = meta['seats'][row * meta['columns'] + column]
        x, y, w, h = seat['box']
        sx, sy = seat['sprite']
        sprite = atlas.crop((sx, sy, sx + w, sy + h))
        mixed.paste(sprite, (x, y), sprite)
    panel_w, gap = 520, 20
    panel_h = round(panel_w * SIZE[1] / SIZE[0])
    zoom_h = 420
    sheet = Image.new('RGB', (3 * panel_w + 4 * gap, panel_h + zoom_h + 3 * gap), (12, 12, 16))
    for k, image in enumerate((off, lit, mixed)):
        sheet.paste(image.resize((panel_w, panel_h), Image.Resampling.LANCZOS), (gap + k * (panel_w + gap), gap))
    draw = ImageDraw.Draw(sheet)
    for k, (row, column) in enumerate(PREVIEW_SEATS[1:4]):
        seat = meta['seats'][row * meta['columns'] + column]
        cx = seat['box'][0] + seat['box'][2] / 2
        cy = seat['box'][1] + seat['box'][3] / 2
        left = int(min(max(0, cx - panel_w / 2), SIZE[0] - panel_w))
        top = int(min(max(0, cy - zoom_h / 2), SIZE[1] - zoom_h))
        crop = mixed.crop((left, top, left + panel_w, top + zoom_h))
        sheet.paste(crop, (gap + k * (panel_w + gap), panel_h + 2 * gap))
        ax, ay = seat['anchor']
        px, py = gap + k * (panel_w + gap) + ax - left, panel_h + 2 * gap + ay - top
        draw.ellipse((px - 3, py - 3, px + 3, py + 3), outline=(80, 220, 255), width=2)
    sheet.save(path, quality=90)
    return sheet.size


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', default=os.path.join(ROOT, 'work', 'wrapped-hall'))
    parser.add_argument('--out', default=os.path.join(ROOT, 'src', 'assets', 'wrapped', 'hall'))
    parser.add_argument('--preview', default=None)
    args = parser.parse_args()
    preview_path = args.preview or os.path.join(args.work, 'preview.jpg')

    with open(os.path.join(args.work, 'hall-seats.json'), encoding='utf-8') as handle:
        info = json.load(handle)
    rows, columns = info['rows'], info['columns']
    seats = sorted(info['seats'], key=lambda s: (s['row'], s['column']))
    if len(seats) != rows * columns or any(s['row'] * columns + s['column'] != i for i, s in enumerate(seats)):
        raise SystemExit(f'hall-seats.json : il faut {rows * columns} fauteuils, un par rang et par colonne')
    if list(info['size']) != list(SIZE):
        raise SystemExit(f'hall-seats.json : taille {info["size"]}, attendu {list(SIZE)}')

    off = load_rgb(os.path.join(args.work, 'hall-off.png'), SIZE)
    lit = load_rgb(os.path.join(args.work, 'hall-lit.png'), SIZE)
    id_image = load_rgb(os.path.join(args.work, 'hall-id.png'), (SIZE[0] * 2, SIZE[1] * 2))

    label = labels(id_image, seats)
    cuts = cut_seats(label, lit, seats)
    atlas = pack(cuts)

    os.makedirs(args.out, exist_ok=True)
    sizes = {
        'hall.webp': webp(off, os.path.join(args.out, 'hall.webp'), QUALITY),
        'hall-sm.webp': webp(scaled(off, SMALL), os.path.join(args.out, 'hall-sm.webp'), SMALL_QUALITY),
        'hall-seats.webp': webp(atlas, os.path.join(args.out, 'hall-seats.webp'), QUALITY),
    }
    ratio = SMALL[0] / SIZE[0]
    small_atlas = scaled(atlas, (round(atlas.width * ratio), round(atlas.height * ratio)))
    sizes['hall-seats-sm.webp'] = webp(small_atlas, os.path.join(args.out, 'hall-seats-sm.webp'), QUALITY)

    out = {
        'size': list(SIZE),
        'small': list(SMALL),
        'atlas': [atlas.width, atlas.height],
        'rows': rows,
        'columns': columns,
        'seats': [{'row': c['seat']['row'], 'column': c['seat']['column'], 'box': list(c['box']),
                   'sprite': list(c['sprite']), 'anchor': anchor(c)} for c in cuts],
        'placeholder': placeholder(off),
    }
    with open(os.path.join(args.out, 'hall.json'), 'w', encoding='utf-8') as handle:
        json.dump(out, handle, ensure_ascii=False, separators=(',', ':'))
        handle.write('\n')

    sheet = preview(args.out, dict(out, lit_path=os.path.join(args.work, 'hall-lit.png')), preview_path)
    for name, size in sizes.items():
        print(f'{name} : {size / 1024:.0f} Kio')
    print(f'atlas {atlas.width} × {atlas.height} ({small_atlas.width} × {small_atlas.height} en petit) ; '
          f'vignette {len(out["placeholder"])} caractères ; aperçu {sheet[0]} × {sheet[1]} → {preview_path}')


main()
