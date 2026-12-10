"""Encode les rendus de la scène aux trois rideaux pour le site (WebP + JSON).

Entrée (dossier de travail, écrit par curtains.py) pour chaque mise en page
`lg` et `sm` :

- `curtains-<mp>-stage.png`  : cadre de scène, fond transparent ;
- `curtains-<mp>-pelmet.png` : lambrequin de velours, fond transparent ;
- `curtains-<mp>-frame-00.png` … `-23.png` : la paire de rideaux qui s'ouvre ;
- `curtains-<mp>-motion-000.png` … `-066.png` : la même ouverture à 60 images
  par seconde (`curtains.queue_motion`) ;
- `curtains-<mp>-glory.png`  : lumière seule du projecteur du gagnant ;
- `curtains-<mp>-meta.json`  : mesures (boîtes en pixels de l'image entière).

Sortie (`src/assets/wrapped/curtains/`) :

- `curtains-<mp>-stage.webp`, `-pelmet.webp` (avec transparence) ;
- `curtains-<mp>-closed.webp`, `-open.webp` : première et dernière image de
  l'ouverture, en pleine définition ;
- `curtains-<mp>-sprite.webp` : les 24 images côte à côte, réduites (le film
  de fin les dessine une à une) ;
- `curtains-<mp>-opening.mp4` : l'ouverture que joue la page, 60 images par
  seconde, H.264 sans piste son (lu par la puce vidéo, sans saccade) ;
- `curtains-<mp>-glory.webp` : la lumière du gagnant, réduite, fondue vers
  les bords sur le plancher (le site l'ajoute en mode « écran ») ;
- `curtains-<mp>.json` : les mesures dont le site a besoin.

L'image déborde de l'écran dans presque tous les cas. Pour les autres (écran
très large, fenêtre presque carrée), ses bords se raccordent au fond de la
page : les côtés s'éteignent au noir, le bas de la face de scène rejoint le
noir de la page, et le haut du lambrequin rejoint un gris uni (`tone`, en
pour cent) que le site prolonge en aplat, multiplié comme lui par la couleur
du velours.

Usage : `python -I brand/wrapped-curtains/encode.py [--preview fichier.png]`
"""
import argparse
import json
import os
import subprocess

import numpy as np
from PIL import Image, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, '..', '..'))
LAYOUTS = ('lg', 'sm')
# Les images de l'ouverture sont réduites : en mouvement, la finesse ne se voit pas.
SPRITE_SCALE = {'lg': 0.75, 'sm': 1.0}
GLORY_SCALE = 0.75
# Fondus de bord (px du rendu) : `side`, les côtés vers le noir ; `rise`, le haut du lambrequin
# vers son gris uni ; `drop`, le bas de la face de scène vers le noir de la page.
BLEED = {'lg': {'side': 150, 'rise': 100, 'drop': 100}, 'sm': {'side': 60, 'rise': 80, 'drop': 80}}
PAGE_BLACK = 4.0      # #040404, le fond de la page (wrappedCurtains.css)
MOTION_FPS = 60       # curtains.MOTION_FPS / MOTION_FRAMES
MOTION_FRAMES = 67


def smooth(edge0, edge1, value):
    t = np.clip((value - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def ramp(length, size):
    """Poids par pixel : 0 au bord, 1 à partir de `size` pixels (montée lisse)."""
    return smooth(0.0, float(size), np.arange(length, dtype=np.float32))


def blend_edges(image, sides=0, top=0, bottom=0, side_to=0.0, top_to=0.0, bottom_to=0.0):
    """Ramène les couleurs d'une image RGBA vers une valeur unie près de ses bords ; sa transparence ne change pas."""
    data = np.asarray(image, dtype=np.float32).copy()
    height, width = data.shape[:2]
    color = data[..., :3]
    if top:
        weight = ramp(height, top)[:, None, None]
        color[:] = color * weight + top_to * (1 - weight)
    if bottom:
        weight = ramp(height, bottom)[::-1][:, None, None]
        color[:] = color * weight + bottom_to * (1 - weight)
    if sides:
        weight = (ramp(width, sides) * ramp(width, sides)[::-1])[None, :, None]
        color[:] = color * weight + side_to * (1 - weight)
    return Image.fromarray(np.clip(data + 0.5, 0, 255).astype(np.uint8), 'RGBA')


def save(image, path, quality, **options):
    image.save(path, 'WEBP', quality=quality, method=6, **options)
    return os.path.getsize(path)


def fade_glory(image, frame_height):
    """Sur le plancher (sous le pied des rideaux), la lumière qui sort de la travée est adoucie et
    s'éteint vers les côtés et vers le bas : ni la boîte de l'image ni l'ombre nette des piliers
    (un « paillasson » de lumière) ne doivent se voir."""
    height, width = image.size[1], image.size[0]
    soft = image.filter(ImageFilter.GaussianBlur(radius=max(4.0, width * 0.03)))
    data = np.asarray(image, dtype=np.float32)
    blurred = np.asarray(soft, dtype=np.float32)
    rows = np.arange(height, dtype=np.float32)
    on_floor = smooth(frame_height - 10.0, frame_height + 16.0, rows)[:, None, None]
    data = data * (1.0 - on_floor) + blurred * on_floor
    xs = np.arange(width, dtype=np.float32)
    side = smooth(0.0, width * 0.26, xs) * smooth(width, width * 0.74, xs)
    weight = 1.0 - on_floor[:, :, 0] * (1.0 - side[None, :])
    extra = max(1.0, height - frame_height)
    weight *= (1.0 - smooth(frame_height + extra * 0.05, height - 1.0, rows))[:, None] ** 1.5
    return Image.fromarray(np.clip(data * weight[:, :, None], 0, 255).astype(np.uint8))


def encode_motion(layout, work, path, size):
    """La vidéo de l'ouverture. H.264 en 4:2:0 veut des côtés pairs : une ligne ou une colonne
    impaire est doublée (le site étire la vidéo sur la boîte du rideau, l'écart ne se voit pas)."""
    width, height = size
    even = (width + width % 2, height + height % 2)
    frames = []
    for index in range(MOTION_FRAMES):
        name = os.path.join(work, f'curtains-{layout}-motion-{index:03d}.png')
        if not os.path.exists(name):
            raise SystemExit(f'{layout} : image {index} de la vidéo absente ({name}) : curtains.queue_motion')
        frame = Image.open(name).convert('RGB')
        if frame.size != (width, height):
            raise SystemExit(f'{layout} : une image de la vidéo fait {frame.size}, attendu {size}')
        if even != frame.size:
            padded = Image.new('RGB', even)
            padded.paste(frame, (0, 0))
            if even[0] > width:
                padded.paste(frame.crop((width - 1, 0, width, height)), (width, 0))
            if even[1] > height:
                padded.paste(padded.crop((0, height - 1, even[0], height)), (0, height))
            frame = padded
        frames.append(frame.tobytes())
    # Couleurs : matrice BT.709 en plage limitée, ce que les navigateurs supposent ; `-an` : jamais de son.
    command = ['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgb24',
               '-s', f'{even[0]}x{even[1]}', '-r', str(MOTION_FPS), '-i', '-',
               '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p',
               '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '18', '-tune', 'film', '-profile:v', 'high',
               '-g', str(MOTION_FRAMES), '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
               '-color_range', 'tv', '-an', '-movflags', '+faststart', path]
    subprocess.run(command, input=b''.join(frames), check=True)
    return os.path.getsize(path)


def encode(layout, work, out):
    with open(os.path.join(work, f'curtains-{layout}-meta.json'), encoding='utf-8') as handle:
        meta = json.load(handle)
    count = meta['frames']
    sizes = {}

    def source(name, mode):
        return Image.open(os.path.join(work, f'curtains-{layout}-{name}.png')).convert(mode)

    def target(name):
        return os.path.join(out, f'curtains-{layout}-{name}.webp')

    bleed = BLEED[layout]
    stage = source('stage', 'RGBA')
    if list(stage.size) != meta['size']:
        raise SystemExit(f'{layout} : le cadre de scène fait {stage.size}, attendu {meta["size"]}')
    stage = blend_edges(stage, sides=bleed['side'], bottom=bleed['drop'], side_to=PAGE_BLACK, bottom_to=PAGE_BLACK)
    sizes['stage'] = save(stage, target('stage'), 88, alpha_quality=92)

    pelmet = source('pelmet', 'RGBA')
    box = meta['pelmet']
    if abs(pelmet.width - box[2]) > 1 or abs(pelmet.height - box[3]) > 1:
        raise SystemExit(f'{layout} : le lambrequin fait {pelmet.size}, attendu {box[2:]}')
    meta['pelmet'] = [box[0], box[1], pelmet.width, pelmet.height]
    # Le gris du haut du lambrequin, là où le site le prolonge : médiane des premières lignes, hors des côtés.
    head = np.asarray(pelmet, dtype=np.float32)[:8, 2 * bleed['side']:pelmet.width - 2 * bleed['side'], :3]
    tone = float(np.median(head))
    pelmet = blend_edges(pelmet, sides=bleed['side'], top=bleed['rise'], side_to=0.0, top_to=tone)
    meta['tone'] = round(tone / 255 * 100, 1)
    meta['fade'] = bleed['side']
    sizes['pelmet'] = save(pelmet, target('pelmet'), 84, alpha_quality=90)

    frames = [source(f'frame-{index:02d}', 'RGB') for index in range(count)]
    width, height = frames[0].size
    box = meta['frame']
    if abs(width - box[2]) > 1 or abs(height - box[3]) > 1:
        raise SystemExit(f'{layout} : une image du rideau fait {frames[0].size}, attendu {box[2:]}')
    meta['frame'] = [box[0], box[1], width, height]
    sizes['closed'] = save(frames[0], target('closed'), 90)
    sizes['open'] = save(frames[-1], target('open'), 90)
    small = (round(width * SPRITE_SCALE[layout]), round(height * SPRITE_SCALE[layout]))
    sheet = Image.new('RGB', (small[0] * count, small[1]))
    for index, frame in enumerate(frames):
        sheet.paste(frame.resize(small, Image.LANCZOS), (index * small[0], 0))
    sizes['sprite'] = save(sheet, target('sprite'), 80)

    sizes['opening'] = encode_motion(layout, work, target('opening').replace('.webp', '.mp4'), (width, height))

    glory = source('glory', 'RGB')
    box = meta['glory']
    meta['glory'] = [box[0], box[1], glory.width, glory.height]
    glory = fade_glory(glory, height)
    glory = glory.resize((round(glory.width * GLORY_SCALE), round(glory.height * GLORY_SCALE)), Image.LANCZOS)
    sizes['glory'] = save(glory, target('glory'), 80)

    site = {key: meta[key] for key in ('layout', 'size', 'safe', 'title', 'floor', 'bays', 'frame', 'frameShift',
                                       'glory', 'pelmet', 'frames', 'tone', 'fade')}
    path = os.path.join(out, f'curtains-{layout}.json')
    with open(path, 'w', encoding='utf-8', newline='\n') as handle:
        json.dump(site, handle, ensure_ascii=False, separators=(',', ':'))
        handle.write('\n')
    sizes['json'] = os.path.getsize(path)
    total = sum(sizes.values())
    print(f'{layout} : ' + ', '.join(f'{name} {size / 1024:.0f} Kio' for name, size in sizes.items())
          + f' ; total {total / 1024:.0f} Kio')
    return site


def hex_rgb(value):
    value = value.lstrip('#')
    return np.array([int(value[i:i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255


def compose(layout, out, velvet, gold, states=('closed', 'open', 'open'), glory_bay=1):
    """Ce que le site affichera : velours multiplié par sa couleur, cadre par-dessus, gloire en « écran »."""
    with open(os.path.join(out, f'curtains-{layout}.json'), encoding='utf-8') as handle:
        meta = json.load(handle)

    def load(name, mode, size=None):
        image = Image.open(os.path.join(out, f'curtains-{layout}-{name}.webp')).convert(mode)
        if size and image.size != tuple(size):
            image = image.resize(tuple(size), Image.LANCZOS)
        return np.asarray(image, dtype=np.float32) / 255

    width, height = meta['size']
    tint = hex_rgb(velvet)
    canvas = np.zeros((height, width, 3), dtype=np.float32)
    fx, fy, fw, fh = meta['frame']
    for index, state in enumerate(states):
        x = fx + round((index - 1) * meta['frameShift'])
        canvas[fy:fy + fh, x:x + fw] = load(state, 'RGB', (fw, fh)) * tint
    px, py, pw, ph = meta['pelmet']
    pelmet = load('pelmet', 'RGBA')
    alpha = pelmet[..., 3:4]
    region = canvas[py:py + ph, px:px + pw]
    region[:] = region * (1 - alpha) + pelmet[..., :3] * tint * alpha
    stage = load('stage', 'RGBA')
    alpha = stage[..., 3:4]
    canvas = canvas * (1 - alpha) + stage[..., :3] * alpha
    if glory_bay is not None:
        gx, gy, gw, gh = meta['glory']
        glory = load('glory', 'RGB', (gw, gh)) * hex_rgb(gold)
        x = gx + round((glory_bay - 1) * meta['frameShift'])
        region = canvas[gy:gy + gh, x:x + gw]
        region[:] = 1 - (1 - region) * (1 - glory[:region.shape[0], :region.shape[1]])
    return Image.fromarray((np.clip(canvas, 0, 1) * 255).astype(np.uint8))


def main():
    parser = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    parser.add_argument('--work', default=os.path.join(REPO, 'work', 'wrapped-curtains'))
    parser.add_argument('--out', default=os.path.join(REPO, 'src', 'assets', 'wrapped', 'curtains'))
    parser.add_argument('--preview', help='planche de contrôle : les deux mises en page, deux ambiances')
    parser.add_argument('--only', choices=LAYOUTS, help='une seule mise en page')
    args = parser.parse_args()
    os.makedirs(args.out, exist_ok=True)
    layouts = (args.only,) if args.only else LAYOUTS
    for layout in layouts:
        encode(layout, args.work, args.out)
    if args.preview:
        tiles = []
        for layout in layouts:
            for velvet, gold in (('#176bff', '#f4cc83'), ('#c4122f', '#f2d9a6')):
                tiles.append(compose(layout, args.out, velvet, gold))
        tall = max(tile.height for tile in tiles)
        sheet = Image.new('RGB', (sum(tile.width for tile in tiles), tall), (24, 24, 24))
        x = 0
        for tile in tiles:
            sheet.paste(tile, (x, 0))
            x += tile.width
        sheet.save(args.preview)
        print(f'planche : {args.preview} {sheet.size}')


if __name__ == '__main__':
    main()
