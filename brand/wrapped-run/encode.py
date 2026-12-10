"""Prépare la piste qui défile (la course du film et de la page « La course ») pour le site.

    python -I brand/wrapped-run/encode.py [--work work/wrapped-run] [--out src/assets/wrapped/run]
        [--kinds tall wide] [--preview work/wrapped-run/preview.jpg]

Lit les rendus de run.py et leurs JSON, pour chaque cadrage (`tall` : portrait,
le film et le téléphone ; `wide` : paysage, l'ordinateur) et chacune de ses
trois caméras :
- grid : une image nette, `run-<cadrage>-grid-still.png` ;
- lead, duel : la boucle de quinze images, `run-<cadrage>-<caméra>-01.png` … `-15.png`.

Écrit dans --out :
- run-<cadrage>-grid.webp, run-<cadrage>-<caméra>-01.webp … -15.webp : les
  rendus, réduits à la taille que le site dessine (la grille, nette et tenue
  deux secondes, garde plus de pixels que les boucles en paysage) ;
- run-<cadrage>-<caméra>.json : ce que le site doit savoir pour poser ses
  affiches. La matrice de la caméra (elle envoie (s, p, z, 1) sur (u·w, v·w, w),
  voir run.py) et `size` sont en pixels du rendu d'origine ; `image` est la
  taille des fichiers écrits.

Un cadrage sans rendu est passé (avec un message) : le site s'en passe.
Le poids de chaque cadrage est vérifié. Écrit aussi une planche de contrôle
(--preview) : la première image de chaque caméra, avec des cartons posés par
la matrice du JSON.
"""
import argparse
import json
import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
# Pour chaque cadrage : taille du rendu, taille écrite (les boucles, puis la grille), poids maximal de l'ensemble (octets).
# En paysage la grille remplit un écran d'ordinateur et reste deux secondes à l'image : elle est écrite en grand
# (la rendre à cette largeur : `run.render(scene, 'wide-grid', 1, out, width=1920, blur=False, start=True)`).
KINDS = {
    'tall': {'size': (900, 1600), 'image': (720, 1280), 'still': (720, 1280), 'budget': 3 * 1024 * 1024},
    'wide': {'size': (1600, 900), 'image': (1280, 720), 'still': (1920, 1080), 'budget': 3 * 1024 * 1024},
}
LOOPS = ('lead', 'duel')
FRAMES = 15
# La boucle file sous un flou de mouvement : elle supporte une qualité moyenne. La grille, nette et tenue deux secondes, non.
LOOP_QUALITY, STILL_QUALITY = 80, 90
KEEP = ('size', 'matrix', 'lanes', 'poster', 'period', 'frames', 'board', 'lights')


def load_meta(work, kind, camera):
    with open(os.path.join(work, f'run-{kind}-{camera}.json'), encoding='utf-8') as handle:
        info = json.load(handle)
    spec = KINDS[kind]
    if tuple(info['size']) != spec['size']:
        raise SystemExit(f'run-{kind}-{camera}.json : taille {info["size"]}, attendu {list(spec["size"])}')
    if len(info['matrix']) != 3 or any(len(row) != 4 for row in info['matrix']):
        raise SystemExit(f'run-{kind}-{camera}.json : la matrice doit avoir 3 lignes de 4 valeurs')
    if len(info['lanes']) != 5 or info['frames'] != FRAMES:
        raise SystemExit(f'run-{kind}-{camera}.json : il faut 5 couloirs et {FRAMES} images par boucle')
    return info


def webp(source, path, size, quality):
    image = Image.open(source).convert('RGB')
    if image.size != size:
        image = image.resize(size, Image.LANCZOS)
    image.save(path, 'WEBP', quality=quality, method=6)
    return os.path.getsize(path)


def cards(image, info, placed):
    """Des cartons aux couleurs des couloirs, posés par la matrice : ils doivent tomber sur leur couloir."""
    scale = image.width / info['size'][0]
    matrix = info['matrix']

    def project(s, p, z):
        u, v, w = (row[0] * s + row[1] * p + row[2] * z + row[3] for row in matrix)
        return (u / w * scale, v / w * scale)

    colors = [(214, 70, 70), (70, 160, 220), (240, 200, 90), (90, 200, 130), (200, 110, 220)]
    draw = ImageDraw.Draw(image, 'RGBA')
    half, height = info['poster'][0] / 2, info['poster'][1]
    for lane, p in sorted(placed, key=lambda item: item[1]):
        s = info['lanes'][lane]
        draw.polygon([project(s - half, p, height), project(s + half, p, height), project(s + half, p, 0), project(s - half, p, 0)],
                     fill=colors[lane] + (225,), outline=(255, 255, 255, 255))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--work', default=os.path.join(ROOT, 'work', 'wrapped-run'))
    parser.add_argument('--out', default=os.path.join(ROOT, 'src', 'assets', 'wrapped', 'run'))
    parser.add_argument('--kinds', nargs='+', default=list(KINDS))
    parser.add_argument('--preview', default=None)
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    sheets = []
    for kind in args.kinds:
        spec = KINDS[kind]
        still = os.path.join(args.work, f'run-{kind}-grid-still.png')
        if not os.path.exists(still):
            print(f'{kind} : pas de rendu dans {args.work}, cadrage passé')
            continue
        total = webp(still, os.path.join(args.out, f'run-{kind}-grid.webp'), spec['still'], STILL_QUALITY)
        for camera in ('grid',) + LOOPS:
            info = load_meta(args.work, kind, camera)
            if camera != 'grid':
                for frame in range(1, FRAMES + 1):
                    name = f'run-{kind}-{camera}-{frame:02d}'
                    total += webp(os.path.join(args.work, name + '.png'), os.path.join(args.out, name + '.webp'), spec['image'], LOOP_QUALITY)
            data = {key: info[key] for key in KEEP}
            data['image'] = list(spec['still' if camera == 'grid' else 'image'])
            with open(os.path.join(args.out, f'run-{kind}-{camera}.json'), 'w', encoding='utf-8', newline='\n') as handle:
                json.dump(data, handle, ensure_ascii=False, separators=(',', ':'))
                handle.write('\n')
            first = f'run-{kind}-grid.webp' if camera == 'grid' else f'run-{kind}-{camera}-01.webp'
            picture = Image.open(os.path.join(args.out, first)).convert('RGB')
            cards(picture, info, [(0, 0.0), (1, 0.0), (2, 0.0), (3, 0.0), (4, 0.0)] if camera == 'grid' else [(2, 0.5), (1, -2.0), (3, -4.5), (0, -7.0), (4, -9.0)])
            sheets.append(picture)
        if total > spec['budget']:
            raise SystemExit(f'{kind} : {total} octets, plus que les {spec["budget"]} permis')
        print(f'{kind} : 31 images, {total / 1024:.0f} Kio')
    if args.preview and sheets:
        height = 640
        tiles = [picture.resize((round(picture.width * height / picture.height), height), Image.LANCZOS) for picture in sheets]
        board = Image.new('RGB', (sum(tile.width for tile in tiles) + 8 * (len(tiles) - 1), height), (12, 12, 14))
        x = 0
        for tile in tiles:
            board.paste(tile, (x, 0))
            x += tile.width + 8
        os.makedirs(os.path.dirname(os.path.abspath(args.preview)), exist_ok=True)
        board.save(args.preview, quality=88)
        print('planche :', args.preview)


if __name__ == '__main__':
    main()
