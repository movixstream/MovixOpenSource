"""Planches des trophées de la statuette, pour les relire d'un coup d'œil.

Deux usages :

1. Les vues d'essai. `statuette.contact(scene, dossier)` rend, dans Blender, quelques vues de
   chaque trophée : `<dossier>/contact/<id>-<angle>.png`. Ce script les range en planches, un
   trophée par bloc, avant les rendus finaux.

       python -I brand/wrapped-statuette/contact.py [--dir work/wrapped-statuette] [--per 8] [--scale 0.6] [id …]

2. Les rendus finaux (`--finals`). Une seule planche de tous les trophées, le haut de la figure
   à l'angle de repos, chacun sous le nom de son profil de spectateur et de son objet (lus dans
   les traductions du site quand elles sont là).

       python -I brand/wrapped-statuette/contact.py --finals [--angle 15] [--cols 8] [id …]

Sans identifiant : tous les trophées qui ont des vues. Les planches vont dans `<dossier>/contact/sheets/`.
"""
import argparse
import json
import os
import re
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.normpath(os.path.join(HERE, '..', '..'))
BACK = (14, 13, 18)
INK = (236, 214, 160)
PAPER = (244, 240, 232)
# Polices du système qui savent les accents ; à défaut, celle de Pillow.
FONTS = ('C:/Windows/Fonts/segoeuib.ttf', 'C:/Windows/Fonts/arialbd.ttf', '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
         '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf')


def font(size):
    for path in FONTS:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    try:
        return ImageFont.load_default(size=size)
    except TypeError:       # Pillow ancien : une seule taille
        return ImageFont.load_default()


def views(folder):
    """{id: [(angle, chemin), …]} des vues présentes, angles croissants."""
    found = {}
    for name in sorted(os.listdir(folder)):
        match = re.fullmatch(r'(.+)-(\d{3})\.png', name)
        if match:
            found.setdefault(match.group(1), []).append((int(match.group(2)), os.path.join(folder, name)))
    return {ident: sorted(shots) for ident, shots in found.items()}


def block(ident, shots, scale):
    """Un trophée : son nom, puis ses vues côte à côte."""
    tiles = []
    for _, path in shots:
        image = Image.open(path).convert('RGBA')
        size = (max(1, round(image.width * scale)), max(1, round(image.height * scale)))
        tiles.append(image.resize(size, Image.LANCZOS))
    label = 26
    out = Image.new('RGB', (sum(t.width for t in tiles), max(t.height for t in tiles) + label), BACK)
    x = 0
    for tile in tiles:
        out.paste(tile, (x, label), tile)
        x += tile.width
    ImageDraw.Draw(out).text((8, 4), ident, fill=INK, font=font(17))
    return out


def sheets(args):
    """Les vues d'essai, rangées en planches."""
    folder = os.path.join(args.dir, 'contact')
    found = views(folder)
    idents = args.ids or sorted(found)
    missing = [ident for ident in idents if ident not in found]
    if missing:
        print('sans vues :', ', '.join(missing))
    idents = [ident for ident in idents if ident in found]
    if not idents:
        sys.exit('aucune vue à ranger')
    out_dir = os.path.join(folder, 'sheets')
    os.makedirs(out_dir, exist_ok=True)
    per_row = args.cols or 2
    for number, first in enumerate(range(0, len(idents), args.per)):
        blocks = [block(ident, found[ident], args.scale) for ident in idents[first:first + args.per]]
        rows = [blocks[i:i + per_row] for i in range(0, len(blocks), per_row)]
        width = max(sum(b.width for b in row) for row in rows)
        height = sum(max(b.height for b in row) for row in rows)
        sheet = Image.new('RGB', (width, height), BACK)
        y = 0
        for row in rows:
            x = 0
            for item in row:
                sheet.paste(item, (x, y))
                x += item.width
            y += max(b.height for b in row)
        path = os.path.join(out_dir, f'{args.name}-{number + 1:02d}.png')
        sheet.save(path)
        print(path, sheet.size)


def names(default):
    """{id: (profil, objet)} d'après les traductions françaises du site ; vide si elles manquent."""
    try:
        with open(os.path.join(ROOT, 'src', 'i18n', 'locales', 'fr.json'), encoding='utf-8') as handle:
            texts = json.load(handle)
        personas, objects = texts['wrappedStory']['personas'], texts.get('wrappedTrophy', {})
    except (OSError, ValueError, KeyError):
        return {}
    found = {ident: (title, objects.get(ident, '')) for ident, title in personas.items() if ident != 'default'}
    found[default] = (personas.get('default', default), objects.get(default, ''))
    return found


def finals(args):
    """Tous les trophées finaux sur une planche : le haut de la figure, à l'angle de repos."""
    with open(os.path.join(args.dir, 'statuette-render.json'), encoding='utf-8') as handle:
        meta = json.load(handle)
    count = meta['series']['turn']
    index = args.angle / (meta['half_turn'] / count)
    if abs(index - round(index)) > 1e-6:
        sys.exit(f'pas de vue à {args.angle:g}° : un multiple de {meta["half_turn"] / count:g}° est attendu')
    index = int(round(index)) % count
    labels = names(meta['default'])
    idents = args.ids or meta['trophies']
    tiles = []
    for ident in idents:
        path = os.path.join(args.dir, 't', ident, f'turn-{index:03d}.png')
        if not os.path.exists(path):
            print('pas encore rendu :', ident)
            continue
        image = Image.open(path).convert('RGBA')
        # Le haut de la vue : l'objet, les bras, la tête et les épaules.
        top = image.crop((0, 0, image.width, round(image.height * args.crop)))
        size = (round(top.width * args.scale), round(top.height * args.scale))
        tiles.append((ident, top.resize(size, Image.LANCZOS)))
    if not tiles:
        sys.exit('aucun trophée rendu')
    columns = args.cols or 8
    gap, label = 14, 56
    width, height = tiles[0][1].size
    rows = -(-len(tiles) // columns)
    board = Image.new('RGB', (gap + columns * (width + gap), gap + rows * (height + label + gap)), BACK)
    draw = ImageDraw.Draw(board)
    big, small = font(19), font(15)
    for position, (ident, tile) in enumerate(tiles):
        x, y = gap + (position % columns) * (width + gap), gap + (position // columns) * (height + label + gap)
        draw.rectangle((x, y, x + width - 1, y + height + label - 1), fill=(24, 22, 30))
        board.paste(tile, (x, y), tile)
        title, thing = labels.get(ident, (ident, ''))
        for text, face, ink, line in ((title, big, PAPER, 6), (thing or ident, small, INK, 31)):
            # Un texte trop long pour sa case rétrécit.
            while draw.textlength(text, font=face) > width - 12 and face.size > 10:
                face = font(face.size - 1)
            draw.text((x + width / 2, y + height + line), text, fill=ink, font=face, anchor='ma')
    out_dir = os.path.join(args.dir, 'contact', 'sheets')
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f'{args.name}.jpg')
    board.save(path, quality=90)
    print(path, board.size, f'{len(tiles)} trophées')


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--dir', default=os.path.join(ROOT, 'work', 'wrapped-statuette'))
    parser.add_argument('--per', type=int, default=8, help='trophées par planche (vues d\'essai)')
    parser.add_argument('--cols', type=int, default=0, help='trophées par rangée (2 pour les vues d\'essai, 8 pour les rendus finaux)')
    parser.add_argument('--scale', type=float, default=None, help='réduction des vues (0,6 pour les vues d\'essai, 0,8 pour les rendus finaux)')
    parser.add_argument('--name', default=None, help='nom des planches (sheet, ou finals)')
    parser.add_argument('--finals', action='store_true', help='une planche des rendus finaux, avec le nom des profils')
    parser.add_argument('--angle', type=float, default=15.0, help='angle de la vue montrée (rendus finaux)')
    parser.add_argument('--crop', type=float, default=0.47, help='part du haut de la vue gardée (rendus finaux)')
    parser.add_argument('ids', nargs='*')
    args = parser.parse_args()
    if args.finals:
        args.scale = args.scale or 0.8
        args.name = args.name or 'finals'
        finals(args)
    else:
        args.scale = args.scale or 0.6
        args.name = args.name or 'sheet'
        sheets(args)


if __name__ == '__main__':
    main()
