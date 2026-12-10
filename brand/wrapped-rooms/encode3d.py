"""Prépare pour le site les salles 3D exportées par live.py.

  python brand/wrapped-rooms/encode3d.py <dossier d'export> [--rooms cinema,tokyo]

Pour chaque salle du dossier :
- compresse le modèle avec gltfpack (meshopt ; positions et coordonnées de
  texture gardées en flottants, sinon gltfpack les range dans une matière que
  le modèle n'a pas) ;
- encode les textures de lumière en WebP, en taille pleine et en demi-taille
  (`-sm`, pour les petites mémoires) ;
- copie le tout, avec le JSON des mesures, dans src/assets/wrapped/rooms3d/.

Demande Pillow, et npx (gltfpack est téléchargé au premier lancement).
"""
import argparse
import json
import os
import shutil
import subprocess
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SITE = os.path.normpath(os.path.join(HERE, '..', '..', 'src', 'assets', 'wrapped', 'rooms3d'))
LAYERS = ('house', 'screen', 'far')
# Les valeurs sont des logarithmes de lumière : une compression plus forte efface les petits motifs
# (trous d'un panneau perforé) et fait des marches dans les ombres.
QUALITY = 97


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('folder')
    parser.add_argument('--rooms', default='')
    args = parser.parse_args()
    wanted = [name for name in args.rooms.split(',') if name]
    rooms = sorted(name[:-5] for name in os.listdir(args.folder) if name.endswith('.json'))
    os.makedirs(SITE, exist_ok=True)
    for room in rooms:
        if wanted and room not in wanted:
            continue
        raw = os.path.join(args.folder, f'{room}-raw.glb')
        packed = os.path.join(SITE, f'{room}.glb')
        subprocess.run(['npx', '--yes', 'gltfpack', '-i', raw, '-o', packed, '-cc', '-kn', '-kv', '-vtf', '-vpf'],
                       check=True, stdin=subprocess.DEVNULL, shell=os.name == 'nt', timeout=170)
        sizes = [os.path.getsize(packed)]
        for layer in LAYERS:
            source = os.path.join(args.folder, f'{room}-{layer}.png')
            if not os.path.exists(source):
                continue
            image = Image.open(source).convert('RGB')
            target = os.path.join(SITE, f'{room}-{layer}.webp')
            image.save(target, 'WEBP', quality=QUALITY, method=6)
            sizes.append(os.path.getsize(target))
            half = image.resize((image.width // 2, image.height // 2), Image.LANCZOS)
            half.save(os.path.join(SITE, f'{room}-{layer}-sm.webp'), 'WEBP', quality=QUALITY, method=6)
        with open(os.path.join(args.folder, f'{room}.json'), encoding='utf-8') as handle:
            meta = json.load(handle)
        with open(os.path.join(SITE, f'{room}.json'), 'w', encoding='utf-8') as handle:
            json.dump(meta, handle, ensure_ascii=False, separators=(',', ':'))
        print(f'{room}: modèle {sizes[0] // 1024} Ko, textures {sum(sizes[1:]) // 1024} Ko')
    shutil.rmtree(os.path.join(SITE, '__pycache__'), ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
