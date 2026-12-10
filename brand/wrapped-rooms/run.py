"""Construit une salle du Wrapped et la rend, dans un Blender sans fenêtre.

  blender -b --factory-startup --python brand/wrapped-rooms/run.py -- --room cinema --out <dossier>
        [--height 1400] [--samples 256] [--blend]

Chaque salle est un fichier de rooms/ qui définit `build(scene)` (renvoie les
coins de ses cadres) et `SPEC` (thème, caméra, plage du panorama, monde,
exposition). Écrit <dossier>/<salle>.png et <dossier>/<salle>.json : taille
de l'image, coins des cadres en pixels depuis le coin haut-gauche, courbure
de leurs bords et rapport largeur / hauteur de chaque cadre dans la salle.

Cadres attendus : `screen` (l'image du n°1), `poster2` à `poster5` (affiches
au format 2:3), et au besoin `plate2` à `plate5` (plaques sous les affiches).
"""
import argparse
import importlib
import json
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

import kit  # noqa: E402

REQUIRED = ('screen', 'poster2', 'poster3', 'poster4', 'poster5')


def available_rooms():
    folder = os.path.join(HERE, 'rooms')
    return sorted(name[:-3] for name in os.listdir(folder) if name.endswith('.py') and not name.startswith('_'))


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    parser = argparse.ArgumentParser()
    parser.add_argument('--room', required=True, choices=available_rooms())
    parser.add_argument('--out', required=True)
    parser.add_argument('--height', type=int, default=1400)
    parser.add_argument('--samples', type=int, default=256)
    parser.add_argument('--blend', action='store_true', help='garde aussi le .blend pour l’inspecter')
    args = parser.parse_args(argv)

    spec = importlib.import_module(f'rooms.{args.room}').SPEC
    scene = bpy.context.scene
    kit.clear_scene()

    u_min, u_max = spec['u_range']
    v_min, v_max = spec['v_range']
    # Projection cylindrique : un pixel couvre le même angle en largeur qu'en hauteur au centre.
    aspect = math.radians(u_max - u_min) / (v_max - v_min)
    width = int(round(args.height * aspect / 2)) * 2

    kit.setup_render(scene, width, args.height, args.samples, spec.get('exposure', 0.0))
    kit.setup_world(scene, spec['world'])
    frames = spec['build'](scene)
    missing = [name for name in REQUIRED if name not in frames]
    if missing:
        raise SystemExit(f'cadres manquants : {", ".join(missing)}')
    cam = kit.pano_camera(scene, spec['camera'], spec['yaw'], spec['u_range'], spec['v_range'])

    os.makedirs(args.out, exist_ok=True)
    png = os.path.join(args.out, f'{args.room}.png')
    scene.render.filepath = png
    started = time.time()
    bpy.ops.render.render(write_still=True)
    elapsed = time.time() - started

    projected = {name: [kit.project(cam, scene, c) for c in corners] for name, corners in frames.items()}
    # Dans un panorama cylindrique, un bord horizontal se courbe un peu : on
    # mesure de combien (en pixels) son milieu s'écarte de la droite entre les
    # deux coins, pour que le site agrandisse l'image d'autant.
    bulge = {}
    for name, corners in frames.items():
        worst = 0.0
        for a, b in ((0, 1), (3, 2)):
            mid = kit.project(cam, scene, [(p + q) / 2 for p, q in zip(corners[a], corners[b])])
            line_y = (projected[name][a][1] + projected[name][b][1]) / 2
            worst = max(worst, abs(mid[1] - line_y))
        bulge[name] = round(worst, 1)
    shape = {name: round((Vector(c[1]) - Vector(c[0])).length / (Vector(c[3]) - Vector(c[0])).length, 4)
             for name, c in frames.items()}
    meta = {
        'room': args.room,
        'theme': spec['theme'],
        'size': [width, args.height],
        'uRange': list(spec['u_range']),
        'vRange': list(spec['v_range']),
        # Coins dans l'ordre haut-gauche, haut-droit, bas-droit, bas-gauche.
        'frames': projected,
        'bulge': bulge,
        'aspect': shape,
    }
    with open(os.path.join(args.out, f'{args.room}.json'), 'w', encoding='utf-8') as handle:
        json.dump(meta, handle, ensure_ascii=False, indent=2)
    if args.blend:
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(args.out, f'{args.room}.blend'), copy=True)
    print(f'RENDERED {png} {width}x{args.height} in {elapsed:.1f}s')


main()
