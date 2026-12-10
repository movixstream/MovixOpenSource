"""Aperçu d'une salle avec de vraies images, posées comme le fera le site.

    python brand/wrapped-rooms/preview.py <salle.png> <salle.json> <sortie.png>
        [--backdrop image.jpg] [--posters a.jpg b.jpg c.jpg d.jpg]

Sans images données, prend celles des maquettes du dépôt (Arcane à l'écran,
Dune, John Wick, Star Wars et The Dark Knight au mur). Les affiches et
l'image de l'écran sont déformées pour tomber pile dans leurs cadres, puis
multipliées par le rendu : elles prennent la lumière de la salle. Les
plaques, s'il y en a, portent le rang. Écrit aussi une planche avec trois
vues « téléphone » : l'écran, l'affiche n°2 et l'affiche n°5.
"""
import argparse
import json
import math
import os

import numpy as np
from PIL import Image, ImageDraw, ImageFont

# Ordre de remplissage : n°2, n°3, n°4, n°5 du membre.
SLOTS = ('poster2', 'poster3', 'poster4', 'poster5')
SAMPLES = os.path.join(os.path.dirname(__file__), '..', '..', 'maquettes', 'fiches-2026-11', 'img')
SAMPLE_BACKDROP = os.path.join(SAMPLES, 'tv-backdrop.jpg')
SAMPLE_POSTERS = [os.path.join(SAMPLES, name) for name in
                  ('film-poster.jpg', 'saga-poster-04.jpg', 'saga-poster-03.jpg', 'saga-poster-06.jpg')]
SUPERSAMPLE = 3
FONT = os.path.join(os.path.dirname(__file__), '..', '..', 'node_modules', '@fontsource', 'archivo-black',
                    'files', 'archivo-black-latin-400-normal.woff')


def homography(src, dst):
    """Matrice 3 × 3 qui envoie les 4 points `src` sur les 4 points `dst`."""
    rows = []
    for (x, y), (u, v) in zip(src, dst):
        rows.append([x, y, 1, 0, 0, 0, -u * x, -u * y, -u])
        rows.append([0, 0, 0, x, y, 1, -v * x, -v * y, -v])
    _, _, vt = np.linalg.svd(np.asarray(rows, dtype=np.float64))
    matrix = vt[-1].reshape(3, 3)
    return matrix / matrix[2, 2]


def cover(img, aspect):
    """Recadre au centre au rapport largeur / hauteur demandé."""
    w, h = img.size
    if w / h > aspect:
        nw = round(h * aspect)
        return img.crop(((w - nw) // 2, 0, (w - nw) // 2 + nw, h))
    nh = round(w / aspect)
    return img.crop((0, (h - nh) // 2, w, (h - nh) // 2 + nh))


def grow(quad, dy):
    """Agrandit un cadre de dy pixels en haut et en bas (bords courbés du panorama)."""
    tl, tr, br, bl = quad
    return [(tl[0], tl[1] - dy), (tr[0], tr[1] - dy), (br[0], br[1] + dy), (bl[0], bl[1] + dy)]


def warp(img, quad, size):
    """Image déformée dans le quadrilatère (haut-gauche, haut-droit, bas-droit, bas-gauche).

    Rendue en suréchantillonnage puis réduite : des bords nets, sans escaliers.
    """
    xs, ys = [p[0] for p in quad], [p[1] for p in quad]
    x0, y0 = max(0, math.floor(min(xs)) - 2), max(0, math.floor(min(ys)) - 2)
    x1, y1 = min(size[0], math.ceil(max(xs)) + 2), min(size[1], math.ceil(max(ys)) + 2)
    local = [((x - x0) * SUPERSAMPLE, (y - y0) * SUPERSAMPLE) for x, y in quad]
    target_h = max(math.dist(local[0], local[3]), math.dist(local[1], local[2]))
    if img.height > target_h * 1.5:
        ratio = target_h * 1.5 / img.height
        img = img.resize((max(1, round(img.width * ratio)), max(1, round(img.height * ratio))), Image.Resampling.LANCZOS)
    w, h = img.size
    matrix = homography(local, [(0, 0), (w, 0), (w, h), (0, h)])  # sortie → source
    big = img.convert('RGBA').transform(((x1 - x0) * SUPERSAMPLE, (y1 - y0) * SUPERSAMPLE),
                                        Image.Transform.PERSPECTIVE, tuple(matrix.flatten()[:8]),
                                        Image.Resampling.BICUBIC)
    layer = Image.new('RGBA', size, (0, 0, 0, 0))
    layer.paste(big.resize((x1 - x0, y1 - y0), Image.Resampling.LANCZOS), (x0, y0))
    return layer


def multiply(base, layer):
    b = np.asarray(base.convert('RGB'), dtype=np.float32) / 255
    top = np.asarray(layer, dtype=np.float32) / 255
    alpha = top[..., 3:4]
    out = b * (1 - alpha) + b * top[..., :3] * alpha
    return Image.fromarray((out * 255 + 0.5).clip(0, 255).astype(np.uint8))


def engraving(text, width_m, height_m):
    """Titre gravé : lettres brun foncé sur fond transparent, au format de la plaque."""
    w = 1200
    h = round(w * height_m / width_m)
    img = Image.new('RGBA', (w, h), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    size = int(h * 0.7)
    while size > 10:
        font = ImageFont.truetype(FONT, size)
        box = draw.textbbox((0, 0), text, font=font)
        if box[2] - box[0] <= w * 0.86:
            break
        size -= 2
    box = draw.textbbox((0, 0), text, font=font)
    draw.text(((w - (box[2] - box[0])) / 2 - box[0], (h - (box[3] - box[1])) / 2 - box[1]), text,
              font=font, fill=(52, 34, 18, 235))
    return img


def phone_view(img, center_x, aspect=9 / 19.5):
    w = round(img.height * aspect)
    left = int(min(max(0, center_x - w / 2), img.width - w))
    return img.crop((left, 0, left + w, img.height))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('render')
    parser.add_argument('meta')
    parser.add_argument('out')
    parser.add_argument('--backdrop', default=SAMPLE_BACKDROP)
    parser.add_argument('--posters', nargs=4, default=SAMPLE_POSTERS)
    args = parser.parse_args()

    meta = json.load(open(args.meta, encoding='utf-8'))
    frames, bulge, shape = meta['frames'], meta.get('bulge', {}), meta.get('aspect', {})
    room = Image.open(args.render).convert('RGB')
    size = room.size

    screen = cover(Image.open(args.backdrop).convert('RGB'), shape.get('screen', 16 / 9))
    room = multiply(room, warp(screen, grow(frames['screen'], bulge.get('screen', 0) + 1.5), size))
    for rank, (slot, poster) in enumerate(zip(SLOTS, args.posters), start=2):
        art = cover(Image.open(poster).convert('RGB'), shape.get(slot, 2 / 3))
        room = multiply(room, warp(art, grow(frames[slot], bulge.get(slot, 0) + 0.8), size))
        plate = f'plate{rank}'
        if plate in frames:
            # Le titre serait illisible si petit : la plaque porte le rang, le
            # site écrit le titre en légende quand on regarde l'affiche.
            ratio = shape.get(plate, 1.06 / 0.22)
            room = multiply(room, warp(engraving(f'N° {rank}', ratio, 1.0), frames[plate], size))
    room.save(args.out)

    # Planche : le panorama entier, puis deux vues de téléphone.
    def middle(name):
        return sum(p[0] for p in frames[name]) / 4

    phones = [phone_view(room, middle(name)) for name in ('screen', SLOTS[0], SLOTS[-1])]
    sheet_w = 1500
    pano = room.resize((sheet_w, round(room.height * sheet_w / room.width)), Image.Resampling.LANCZOS)
    phone_h = 760
    phones = [p.resize((round(p.width * phone_h / p.height), phone_h), Image.Resampling.LANCZOS) for p in phones]
    gap = 40
    sheet = Image.new('RGB', (sheet_w + 2 * gap, pano.height + phone_h + 3 * gap), (11, 11, 16))
    sheet.paste(pano, (gap, gap))
    total = sum(p.width for p in phones) + gap * (len(phones) - 1)
    x = (sheet.width - total) // 2
    for phone in phones:
        sheet.paste(phone, (x, pano.height + 2 * gap))
        x += phone.width + gap
    root, ext = os.path.splitext(args.out)
    sheet.save(f'{root}-sheet{ext}')
    print('PREVIEW', args.out, f'{root}-sheet{ext}')


main()
