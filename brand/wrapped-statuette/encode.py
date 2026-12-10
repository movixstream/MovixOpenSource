"""Prépare la statuette (page « Ton profil ») pour le site.

    python -I brand/wrapped-statuette/encode.py [--work work/wrapped-statuette]
        [--out src/assets/wrapped/statuette] [--only id,id] [--jobs 8]

Lit les rendus de statuette.py : base.png, statuette-render.json, et pour
chaque trophée `t/<id>/turn-000.png … turn-035.png` et
`t/<id>/turn-sm-000.png … turn-sm-023.png`. Écrit dans --out :

- trophy-<id>.webp : la planche des 36 vues de la figure qui lève l'objet du
  profil <id> (demi-tour, 5° par vue), rangées en lignes ;
- trophy-<id>-sm.webp : la planche des téléphones et des petits écrans,
  24 vues (7,5° par vue), réduites. Moins de vues mais plus grandes : à poids
  égal, la figure reste nette sur un écran dense ;
- base.webp : le socle, sa plaque vide et le pied doré (le même pour tous) ;
- base-mask.webp : où se trouve la laque du socle (opaque) et où se trouve
  l'or (transparent). Le site teinte la laque à la couleur de l'ambiance à
  travers ce masque : l'or, lui, reste or ;
- statuette.json : la taille de la composition, la place du socle, de la
  figure et de la plaque dedans, la ligne du sol, la grille des deux
  planches, la liste des trophées et un aperçu flou pour le chargement.

Toutes les planches ont la même grille et la même case : la boîte commune à
tous les trophées, sous tous les angles. La page pose le socle, puis la vue
voulue par-dessus : seule la figure tourne.

La qualité de chaque planche est la plus haute qui tient dans le poids fixé
(BUDGETS) : l'or poli, tout en reflets nets, pèse lourd.

`--only` ne refait que les trophées nommés ; il faut alors que la boîte
commune n'ait pas bougé depuis le dernier encodage complet.
"""
import argparse
import base64
import io
import json
import os
import sys
from concurrent.futures import ProcessPoolExecutor

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
MARGIN = 2                 # marge transparente autour de la figure, dans chaque case
# Les deux planches : suffixe du fichier, série de rendus, colonnes, échelle, clé dans le JSON.
SHEETS = (
    {'suffix': '', 'series': 'turn', 'columns': 9, 'scale': 1.0, 'key': 'sheet'},
    {'suffix': '-sm', 'series': 'turn-sm', 'columns': 6, 'scale': 0.66, 'key': 'small'},
)
QUALITIES = list(range(50, 88, 2))      # la plus haute qui tient est gardée
ALPHA_QUALITY = 50              # contours : quelques niveaux de transparence suffisent
BASE_QUALITY = 90
MASK_SCALE = 0.5
REST_ANGLE = 15.0          # vue montrée à l'arrêt (mouvement réduit, aperçu) : l'objet de trois quarts
# Poids à tenir, tout compris (planche + socle + masque + JSON) : 1 Mo sur grand écran, 400 Kio sur téléphone.
BUDGETS = (985_000, 392 * 1024)


def sheet_file(ident, suffix=''):
    return f'trophy-{ident}{suffix}.webp'


def frame_path(work, ident, series, index):
    return os.path.join(work, 't', ident, f'{series}-{index:03d}.png')


def load(path, size=None):
    image = Image.open(path).convert('RGBA')
    if size and image.size != tuple(size):
        raise SystemExit(f'{os.path.basename(path)} : taille {image.size}, attendu {tuple(size)}')
    return image


def alpha_box(alpha, floor=3):
    """Boîte des pixels visibles (x0, y0, x1, y1) ; `floor` écarte la poussière du débruiteur."""
    ys, xs = np.nonzero(alpha > floor)
    if not len(xs):
        raise SystemExit('image vide')
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def even(start, end, limit):
    """Élargit [start, end) pour une taille paire, sans sortir de [0, limit)."""
    if (end - start) % 2:
        if end < limit:
            end += 1
        else:
            start -= 1
    return start, end


def clean(image, low=3, high=252):
    """Transparence franche là où elle l'est presque : la poussière à 1 ou 2 sur 255 (débruiteur,
    rebonds du filtre de réduction) coûterait des octets pour rien, et salirait le fond."""
    rgba = np.asarray(image).copy()
    alpha = rgba[..., 3]
    alpha[alpha <= low] = 0
    alpha[alpha >= high] = 255
    rgba[alpha == 0, :3] = 0
    return Image.fromarray(rgba, 'RGBA')


def webp(image, quality, alpha_quality=ALPHA_QUALITY):
    buffer = io.BytesIO()
    image.save(buffer, 'WEBP', quality=quality, alpha_quality=alpha_quality, method=6)
    return buffer.getvalue()


def sheet(frames, cell, columns):
    """Planche : les vues en lignes de `columns`, chacune dans une case de taille `cell`."""
    rows = -(-len(frames) // columns)
    out = Image.new('RGBA', (cell[0] * columns, cell[1] * rows), (0, 0, 0, 0))
    for index, frame in enumerate(frames):
        if frame.size != tuple(cell):
            frame = frame.resize(cell, Image.LANCZOS)
        out.paste(clean(frame), ((index % columns) * cell[0], (index // columns) * cell[1]))
    return out, rows


def fit(image, room):
    """Planche encodée à la plus haute qualité qui pèse `room` octets au plus. Le poids monte avec
    la qualité : la recherche coupe l'intervalle en deux, cinq encodages au lieu de dix-neuf."""
    best = None
    low, high = 0, len(QUALITIES) - 1
    while low <= high:
        middle = (low + high) // 2
        data = webp(image, QUALITIES[middle])
        if len(data) <= room:
            best = (data, QUALITIES[middle])
            low = middle + 1
        else:
            high = middle - 1
    if best is None:
        raise SystemExit(f'planche trop lourde même à la qualité {QUALITIES[0]} : plus de {room} octets')
    return best


def lacquer_mask(base, foot):
    """Où teinter : la laque du socle (neutre) et pas l'or (rouge bien au-dessus du bleu).
    `foot` est la boîte du pied doré dans `base` : son dessus reflète le noir du studio, sans
    couleur, mais c'est de l'or."""
    rgba = np.asarray(base, dtype=np.float64)
    r, g, b, a = (rgba[..., i] for i in range(4))
    peak = np.maximum(np.maximum(r, g), np.maximum(b, 1.0))
    # Dans le noir, deux ou trois unités d'écart font un grand rapport : il faut aussi un écart franc.
    gold = np.clip(((r - b) / peak - 0.10) / 0.22, 0.0, 1.0) * np.clip((r - b - 12.0) / 28.0, 0.0, 1.0)
    x0, y0, x1, y1 = (int(round(v)) for v in foot)
    gold[max(0, y0 - 2):y1 + 2, max(0, x0 - 2):x1 + 2] = 1.0
    # Un pixel d'or sombre a peu de couleur : l'or voisin le protège.
    gold_image = Image.fromarray(np.round(gold * 255).astype(np.uint8), 'L')
    gold = np.asarray(gold_image.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(1.2)), dtype=np.float64) / 255
    alpha = np.round(a * (1.0 - gold)).astype(np.uint8)
    white = np.full(alpha.shape + (3,), 255, dtype=np.uint8)
    return Image.fromarray(np.dstack([white, alpha]), 'RGBA')


def over(under, top, at):
    """Pose `top` sur `under` (tous deux RGBA) à la position `at`."""
    layer = Image.new('RGBA', under.size, (0, 0, 0, 0))
    layer.paste(top, at)
    return Image.alpha_composite(under, layer)


def rest_index(count, half_turn):
    """Numéro de la vue de repos dans une série de `count` vues."""
    index = REST_ANGLE / (half_turn / count)
    if abs(index - round(index)) > 1e-6:
        raise SystemExit(f'pas de vue à {REST_ANGLE:g}° dans une série de {count} vues')
    return int(round(index)) % count


# ─── Travail d'un trophée (dans un processus à part) ─────────────────────────

def measure(job):
    """Boîte de tout ce qu'un trophée montre, sous tous ses angles."""
    work, ident, series, size = job
    union = None
    for name, count in series.items():
        for index in range(count):
            alpha = np.asarray(load(frame_path(work, ident, name, index), size))[..., 3]
            union = alpha if union is None else np.maximum(union, alpha)
    return ident, alpha_box(union)


def encode(job):
    """Les deux planches d'un trophée, à la qualité qui tient dans leur poids."""
    work, ident, series, size, box, rooms = job
    out = {}
    for spec, room in zip(SHEETS, rooms):
        count = series[spec['series']]
        frames = [load(frame_path(work, ident, spec['series'], index), size).crop(box) for index in range(count)]
        cell = (round((box[2] - box[0]) * spec['scale']), round((box[3] - box[1]) * spec['scale']))
        image, rows = sheet(frames, cell, spec['columns'])
        data, quality = fit(image, room)
        out[spec['key']] = {'data': data, 'quality': quality, 'frames': count, 'columns': spec['columns'], 'rows': rows, 'cell': [cell[0], cell[1]]}
    return ident, out


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--work', default=os.path.join(ROOT, 'work', 'wrapped-statuette'))
    parser.add_argument('--out', default=os.path.join(ROOT, 'src', 'assets', 'wrapped', 'statuette'))
    parser.add_argument('--preview', default=None)
    parser.add_argument('--only', default='', help='trophées à refaire, séparés par des virgules (les autres fichiers restent)')
    parser.add_argument('--jobs', type=int, default=max(1, min(10, (os.cpu_count() or 2) - 1)))
    args = parser.parse_args()
    preview_path = args.preview or os.path.join(args.work, 'encode-preview.jpg')

    with open(os.path.join(args.work, 'statuette-render.json'), encoding='utf-8') as handle:
        meta = json.load(handle)
    size = tuple(meta['size'])
    half_turn = meta['half_turn']
    series = meta['series']
    default = meta['default']
    turn_x, turn_y, turn_w, turn_h = meta['turn']
    turn_size = (turn_w, turn_h)

    # ── Les trophées dont toutes les vues sont rendues.
    trophies, partial = [], []
    for ident in meta['trophies']:
        missing = sum(not os.path.exists(frame_path(args.work, ident, name, index)) for name, count in series.items() for index in range(count))
        (partial if missing else trophies).append(ident)
    if partial:
        print('vues manquantes, trophées laissés de côté :', ', '.join(partial))
    if default not in trophies:
        raise SystemExit(f'le trophée par défaut ({default}) n\'est pas rendu en entier')
    only = [ident for ident in args.only.split(',') if ident]
    unknown = [ident for ident in only if ident not in trophies]
    if unknown:
        raise SystemExit('trophées inconnus ou incomplets : ' + ', '.join(unknown))

    base = load(os.path.join(args.work, 'base.png'), size)

    with ProcessPoolExecutor(max_workers=args.jobs) as pool:
        # ── Boîte commune des vues : la plus petite qui contient tous les trophées sous tous leurs angles.
        boxes = dict(pool.map(measure, [(args.work, ident, series, turn_size) for ident in trophies]))
        x0, y0 = min(b[0] for b in boxes.values()), min(b[1] for b in boxes.values())
        x1, y1 = max(b[2] for b in boxes.values()), max(b[3] for b in boxes.values())
        x0, x1 = even(max(0, x0 - MARGIN), min(turn_w, x1 + MARGIN), turn_w)
        y0, y1 = even(max(0, y0 - MARGIN), min(turn_h, y1 + MARGIN), turn_h)
        box = (x0, y0, x1, y1)
        cell = (x1 - x0, y1 - y0)
        figure_box = [turn_x + x0, turn_y + y0, cell[0], cell[1]]      # dans l'image entière
        widest = max(boxes, key=lambda ident: boxes[ident][2] - boxes[ident][0])
        print(f'boîte commune {box} (case {cell}) ; le plus large : {widest} {boxes[widest]}')

        # ── Socle, recadré sur ce qu'on en voit.
        bx0, by0, bx1, by1 = alpha_box(np.asarray(base)[..., 3])
        bx0, bx1 = even(max(0, bx0 - MARGIN), min(size[0], bx1 + MARGIN), size[0])
        by0, by1 = even(max(0, by0 - MARGIN), min(size[1], by1 + MARGIN), size[1])
        base_crop = clean(base.crop((bx0, by0, bx1, by1)))

        # ── Composition : la boîte qui contient le socle et la figure. Tout le JSON est dans ses pixels.
        cx0, cy0 = min(bx0, figure_box[0]), min(by0, figure_box[1])
        cx1, cy1 = max(bx1, figure_box[0] + cell[0]), max(by1, figure_box[1] + cell[1])
        comp = (cx1 - cx0, cy1 - cy0)
        px0, py0 = meta['plaque'][0]
        px1, py1 = meta['plaque'][2]
        foot = [meta['foot'][0] - bx0, meta['foot'][1] - by0, meta['foot'][2] - bx0, meta['foot'][3] - by0]   # dans base_crop

        def composed(frame):
            whole = over(over(Image.new('RGBA', size, (0, 0, 0, 0)), base, (0, 0)), frame, (figure_box[0], figure_box[1]))
            return whole.crop((cx0, cy0, cx1, cy1))

        # ── Aperçu flou en ligne : le socle et la figure au repos, tout petits. L'objet y est la
        # moyenne de tous les trophées : une tache dorée, qui convient à chacun.
        rest = rest_index(series['turn'], half_turn)
        total = np.zeros((cell[1], cell[0], 4), dtype=np.float64)
        for ident in trophies:
            rgba = np.asarray(load(frame_path(args.work, ident, 'turn', rest), turn_size).crop(box), dtype=np.float64)
            total[..., :3] += rgba[..., :3] * rgba[..., 3:] / 255
            total[..., 3] += rgba[..., 3]
        total /= len(trophies)
        mean = np.dstack([np.clip(total[..., :3] / np.maximum(total[..., 3:], 1e-6) * 255, 0, 255), total[..., 3]])
        blend = Image.fromarray(np.round(mean).astype(np.uint8), 'RGBA')
        tiny_h = 56
        tiny = composed(blend).resize((max(1, round(comp[0] * tiny_h / comp[1])), tiny_h), Image.LANCZOS)
        placeholder = 'data:image/webp;base64,' + base64.b64encode(webp(tiny, 42, 60)).decode('ascii')

        grid = {}
        for spec in SHEETS:
            count = series[spec['series']]
            rest_index(count, half_turn)
            scaled = [round(cell[0] * spec['scale']), round(cell[1] * spec['scale'])]
            grid[spec['key']] = {'frames': count, 'columns': spec['columns'], 'rows': -(-count // spec['columns']), 'cell': scaled}
        out = {
            # Taille de la composition (socle + figure), en pixels du rendu.
            'size': [comp[0], comp[1]],
            # Ligne où le socle touche le sol (y) : l'axe du reflet.
            'ground': round(meta['ground'] - cy0, 2),
            # Place du socle dans la composition : x, y, largeur, hauteur.
            'base': [bx0 - cx0, by0 - cy0, base_crop.width, base_crop.height],
            # Place d'une vue de la figure dans la composition.
            'figure': [figure_box[0] - cx0, figure_box[1] - cy0, cell[0], cell[1]],
            # Face plate de la plaque, où le site grave le pseudo.
            'plaque': [round(px0 - cx0, 2), round(py0 - cy0, 2), round(px1 - px0, 2), round(py1 - py0, 2)],
            # Les vues d'une planche couvrent `turn` degrés : la figure est identique à elle-même
            # tournée d'un demi-tour, les mêmes vues servent donc au tour complet.
            'turn': half_turn,
            # Angle de la vue montrée à l'arrêt (elle existe dans les deux planches).
            'rest': REST_ANGLE,
            # Planche des grands écrans, puis celle des téléphones : `frames` vues en lignes de `columns`,
            # case de taille `cell`. Les planches de tous les trophées ont cette grille.
            'sheet': grid['sheet'],
            'small': grid['small'],
            # Un trophée par profil de spectateur : trophy-<id>.webp et trophy-<id>-sm.webp.
            # `default` : celui d'un profil sans objet à lui.
            'trophies': trophies,
            'default': default,
            'placeholder': placeholder,
        }
        shared = {
            'base.webp': webp(base_crop, BASE_QUALITY, 90),
            # Le masque sert agrandi et adouci : la moitié de la taille suffit.
            'base-mask.webp': webp(lacquer_mask(base_crop, foot).resize((round(base_crop.width * MASK_SCALE), round(base_crop.height * MASK_SCALE)),
                                                                 Image.LANCZOS), 60, 80),
            'statuette.json': (json.dumps(out, ensure_ascii=False, indent=1) + '\n').encode('utf-8'),
        }
        others = sum(len(data) for data in shared.values())
        rooms = [budget - others for budget in BUDGETS]

        # ── Un encodage partiel n'est juste que si rien de commun n'a changé.
        todo = trophies
        if only:
            previous = os.path.join(args.out, 'statuette.json')
            try:
                with open(previous, encoding='utf-8') as handle:
                    before = json.load(handle)
            except (OSError, ValueError):
                before = {}
            same = all(before.get(key) == out[key] for key in ('size', 'base', 'figure', 'plaque', 'sheet', 'small'))
            stale = [ident for ident in trophies if ident not in only and not all(os.path.exists(os.path.join(args.out, sheet_file(ident, spec['suffix']))) for spec in SHEETS)]
            if not same or stale:
                raise SystemExit('--only impossible : la boîte commune a changé, ou des planches manquent (' + ', '.join(stale[:6]) + ') ; relancer sans --only')
            todo = only

        encoded = dict(pool.map(encode, [(args.work, ident, series, turn_size, box, rooms) for ident in todo]))

    files = dict(shared)
    for ident, sheets in encoded.items():
        for spec in SHEETS:
            files[sheet_file(ident, spec['suffix'])] = sheets[spec['key']]['data']
    keep = set(files) | {sheet_file(ident, spec['suffix']) for ident in trophies for spec in SHEETS}
    os.makedirs(args.out, exist_ok=True)
    for name in os.listdir(args.out):
        if name not in keep and name.endswith(('.webp', '.json')):
            os.remove(os.path.join(args.out, name))       # un fichier d'un ancien encodage ne doit pas rester chargé
    for name, data in files.items():
        with open(os.path.join(args.out, name), 'wb') as handle:
            handle.write(data)

    for name, data in shared.items():
        print(f'{name:28s} {len(data) / 1024:8.1f} Kio')
    for ident in todo:
        full, small = encoded[ident]['sheet'], encoded[ident]['small']
        print(f'{ident:16s} grand écran {(others + len(full["data"])) / 1000:6.0f} ko (qualité {full["quality"]})   '
              f'téléphone {(others + len(small["data"])) / 1024:5.0f} Kio (qualité {small["quality"]})')
    weight = sum(os.path.getsize(os.path.join(args.out, name)) for name in os.listdir(args.out))
    print(f'composition {comp}, case {cell}, petite case {out["small"]["cell"]}, socle {base_crop.size}, plaque {out["plaque"]}, sol {out["ground"]}')
    print(f'{len(trophies)} trophées, dossier : {weight / 1e6:.1f} Mo')

    # ── Contrôle : le socle + la vue de repos doivent redonner l'aperçu rendu d'un seul tenant.
    for ident in trophies:
        check = os.path.join(args.work, 'preview.png') if ident == default else os.path.join(args.work, 't', ident, 'preview.png')
        if not os.path.exists(check):
            continue
        whole = load(check, size)
        frame = load(frame_path(args.work, ident, 'turn', rest), turn_size).crop(box)
        rebuilt = over(over(Image.new('RGBA', size, (0, 0, 0, 0)), base, (0, 0)), frame, (figure_box[0], figure_box[1]))
        a = np.asarray(whole, dtype=np.float64)
        b = np.asarray(rebuilt, dtype=np.float64)
        diff = np.abs(a[..., :3] * a[..., 3:] - b[..., :3] * b[..., 3:]) / 255
        print(f'contrôle {ident} (socle + vue à {REST_ANGLE:g}° contre son aperçu) : écart moyen {diff.mean():.3f}, '
              f'99,9e centile {np.percentile(diff, 99.9):.1f}, maximum {diff.max():.0f} sur 255')

    # ── Aperçu : la vue de repos de chaque trophée, relue dans son WebP et posée sur le socle, telle
    # que la page la montre ; la planche des téléphones pour un trophée sur quatre ; puis le masque.
    back = (16, 20, 34, 255)
    decoded_base = Image.open(io.BytesIO(shared['base.webp'])).convert('RGBA')
    shrink = 0.42
    views = []
    for position, ident in enumerate(trophies):
        key = 'small' if position % 4 == 3 else 'sheet'
        info = grid[key]
        suffix = next(spec['suffix'] for spec in SHEETS if spec['key'] == key)
        decoded = Image.open(os.path.join(args.out, sheet_file(ident, suffix))).convert('RGBA')
        w, h = info['cell']
        index = rest_index(info['frames'], half_turn)
        x, y = (index % info['columns']) * w, (index // info['columns']) * h
        frame = decoded.crop((x, y, x + w, y + h)).resize(cell, Image.BICUBIC)
        canvas = over(Image.new('RGBA', comp, back), decoded_base, (out['base'][0], out['base'][1]))
        view = over(canvas, frame, (out['figure'][0], out['figure'][1]))
        views.append(view.resize((round(comp[0] * shrink), round(comp[1] * shrink)), Image.LANCZOS))
    mask = Image.open(io.BytesIO(shared['base-mask.webp'])).convert('RGBA').resize(base_crop.size, Image.BICUBIC)
    tint = Image.merge('RGBA', (*Image.new('RGB', mask.size, (60, 120, 255)).split(), mask.getchannel('A').point(lambda v: round(v * 0.55))))
    tinted = over(over(Image.new('RGBA', comp, back), decoded_base, (out['base'][0], out['base'][1])), tint, (out['base'][0], out['base'][1]))
    views.append(tinted.resize(views[0].size, Image.LANCZOS))
    columns = 11
    rows = -(-len(views) // columns)
    board = Image.new('RGB', (columns * (views[0].width + 6) + 6, rows * (views[0].height + 6) + 6), back[:3])
    for position, view in enumerate(views):
        board.paste(view.convert('RGB'), (6 + (position % columns) * (view.width + 6), 6 + (position // columns) * (view.height + 6)))
    board.save(preview_path, quality=88)
    print(f'aperçu : {preview_path} {board.size}')


if __name__ == '__main__':
    sys.exit(main())
