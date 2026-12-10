"""Piste qui défile : la course du film de fin du Wrapped.

La page « La course » montre une piste immobile. Ici la caméra recule devant
le peloton, à la vitesse des affiches : le décor file vers le fond de l'image.
Le décor se répète tous les `PERIOD` mètres (un portique, ses lampes, les
marques au sol, les lumières des tribunes) et la caméra avance d'une période
en `FRAMES` images : la suite d'images boucle sans couture, et la caméra ne
bouge pas par rapport au peloton. Une seule matrice suffit donc au site pour
poser les affiches, quel que soit l'instant.

Dans Blender, par le MCP (chaque appel repart de zéro côté Python) :

    import sys, importlib
    for folder in ('brand/wrapped-rooms', 'brand/wrapped-track', 'brand/wrapped-run'):
        sys.path.insert(0, r'<dépôt movix>/' + folder)
    import run; importlib.reload(run)
    scene = run.reset(); run.build(scene)
    out = r'<dépôt movix>/work/wrapped-run'
    run.write_meta(scene, 'tall-lead', out)
    run.render(scene, 'tall-lead', 1, out)                             # … jusqu'à l'image 15, pour `lead` et `duel`
    run.render(scene, 'tall-grid', 1, out, blur=False, start=True)     # la grille : une image nette, ses feux allumables

Une caméra s'appelle `<cadrage>-<plan>` : c'est le nom de ses fichiers
(`run-tall-lead-01.png`, `run-tall-lead.json`), que `encode.py` prépare
ensuite pour le site.

Repères, comme `brand/wrapped-track/track.py` : X en travers, Y dans le sens
de la course, Z en haut. Le peloton a son origine en y = 0 à l'image 1 ; le
site compte en (s, p, z) : s en mètres vers la droite de l'image (−X), p en
mètres devant l'origine du peloton (vers la caméra), z la hauteur.
"""
import json
import math
import os
import time

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

import kit
import track

NAME = 'WR_Run'                  # préfixe de toutes nos données, et nom de la scène
PERIOD = 6.0                     # le décor se répète tous les six mètres
FRAMES = 15                      # images pour avancer d'une période
FPS = 60
SPEED = PERIOD * FPS / FRAMES    # 24 m/s
BACK, FRONT = 70, 4              # périodes derrière le peloton (jusqu'au point de fuite) et devant lui
LIT = 16                         # périodes derrière le peloton dont les lampes éclairent vraiment
SAMPLES = 96
EXPOSURE = 0.0
SHUTTER = 0.9                    # temps de pose, en images : le filé du sol

LANES, LANE_W = 5, 1.6
HALF = LANES * LANE_W / 2
SHOULDER = 1.2
EDGE = HALF + SHOULDER
LINE = 0.08
POSTER = (1.36, 2.04)

LEG_X, BEAM_Z = 5.95, 6.1        # portique : pied des jambes, axe de la poutre
BOARD_HALF, BOARD_Z = 2.3, (4.42, 5.38)
FACE_Y = 0.2                     # la dalle du tableau, côté caméra
LIGHTS_Z, LIGHTS_R = 3.84, 0.18  # les cinq feux du départ, sous le tableau
LIGHTS_X = (-1.7, -0.85, 0.0, 0.85, 1.7)
LAMP_POWER = 800.0               # chaque lampe d'un portique (W)
FILL_POWER = 750.0               # les deux projecteurs qui sortent du noir le portique d'avant
WALL_X, WALL_H = 6.9, 1.1
ROWS, TREAD, RISE = 9, 0.8, 0.42

# Une caméra par cadrage et par plan. `loc` : à l'image 1, le peloton en y = 0. `look` : le point visé.
# `tall` : portrait, le cadrage du film (et des téléphones).
CAMERAS = {
    # La grille : de face et bas, les cinq affiches sur la ligne, les feux au-dessus d'elles. Une image nette suffit.
    'tall-grid': {'size': (900, 1600), 'loc': (0.0, 5.6, 1.2), 'look': (0.0, 0.0, 2.3), 'lens': 22.5},
    # La poursuite : en hauteur devant le peloton. Le premier est en bas de l'image, les suivants au-dessus de lui :
    # l'ordre de la course se lit de bas en haut, et personne ne se cache derrière le premier.
    'tall-lead': {'size': (900, 1600), 'loc': (0.0, 4.6, 3.1), 'look': (0.0, -1.5, 1.0), 'lens': 28.0},
    # Le duel : au ras du sol, entre les couloirs 2 et 3. Les deux premiers remplissent l'image, côte à côte ;
    # de biais, celui qui remonte resterait caché derrière son rival jusqu'au dernier moment.
    'tall-duel': {'size': (900, 1600), 'loc': (-0.8, 3.3, 0.75), 'look': (-0.8, -2.0, 1.35), 'lens': 24.0},
    # `wide` : paysage, la page « La course » sur un ordinateur. Mêmes plans, cadrés pour un écran large.
    # La grille : tout le portique, du sol aux lampes. Entre les feux et les affiches, la place des mots du départ.
    'wide-grid': {'size': (1600, 900), 'loc': (0.0, 6.0, 1.1), 'look': (0.0, 0.0, 2.46), 'lens': 18.0},
    # La poursuite : de trois quarts, la caméra sur le côté. La piste file vers le haut à droite de l'image,
    # et l'ordre se lit le long de cette diagonale dans une image basse.
    'wide-lead': {'size': (1600, 900), 'loc': (-3.6, 6.8, 3.0), 'look': (0.8, -4.0, 0.29), 'lens': 26.0},
    # Le duel : au ras du sol mais de plus loin. Les cinq couloirs tiennent dans l'image, et les deux premiers
    # laissent de la place au-dessus d'eux pour « Photo-finish ».
    'wide-duel': {'size': (1600, 900), 'loc': (-0.8, 6.4, 0.75), 'look': (-0.8, -2.0, 1.5), 'lens': 20.0},
}


START = NAME + '_StartLights'    # l'objet qui porte les cinq feux, sur le portique du départ


def lane_x(lane):
    return HALF - LANE_W * (lane + 0.5)


# ─── Scène ───────────────────────────────────────────────────────────────────

def reset():
    """Scène `WR_Run` vide. N'efface que les données dont le nom commence par WR_Run."""
    scene = bpy.data.scenes.get(NAME) or bpy.data.scenes.new(NAME)
    scene.world = None
    for obj in list(bpy.data.objects):
        if obj.name.startswith(NAME):
            bpy.data.objects.remove(obj, do_unlink=True)
    for coll in list(bpy.data.collections):
        if coll.name.startswith(NAME):
            bpy.data.collections.remove(coll)
    for store in (bpy.data.meshes, bpy.data.curves, bpy.data.lights, bpy.data.cameras,
                  bpy.data.materials, bpy.data.node_groups, bpy.data.worlds, bpy.data.images):
        for block in list(store):
            if block.name.startswith(NAME) and block.users == 0:
                store.remove(block)
    return scene


def _bsdf(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def surface(name):
    """Revêtement encore humide. Ses plaques lisses se répètent tous les PERIOD
    mètres (le bruit est lu sur un cylindre) : la boucle ne saute pas."""
    material = kit.principled(name, (0.066, 0.068, 0.074), rough=0.34)
    tree = material.node_tree
    bsdf = _bsdf(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    angle = tree.nodes.new('ShaderNodeMath')
    angle.operation = 'MULTIPLY'
    angle.inputs[1].default_value = 2 * math.pi / PERIOD
    tree.links.new(split.outputs['Y'], angle.inputs[0])
    radius = PERIOD / (2 * math.pi) * 0.5
    turns = []
    for operation in ('COSINE', 'SINE'):
        wave = tree.nodes.new('ShaderNodeMath')
        wave.operation = operation
        tree.links.new(angle.outputs['Value'], wave.inputs[0])
        scaled = tree.nodes.new('ShaderNodeMath')
        scaled.operation = 'MULTIPLY'
        scaled.inputs[1].default_value = radius
        tree.links.new(wave.outputs['Value'], scaled.inputs[0])
        turns.append(scaled)
    wrap = tree.nodes.new('ShaderNodeCombineXYZ')
    tree.links.new(split.outputs['X'], wrap.inputs['X'])
    tree.links.new(turns[0].outputs['Value'], wrap.inputs['Y'])
    tree.links.new(turns[1].outputs['Value'], wrap.inputs['Z'])
    noise = tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 1.1
    noise.inputs['Detail'].default_value = 3.0
    noise.inputs['Roughness'].default_value = 0.55
    tree.links.new(wrap.outputs['Vector'], noise.inputs['Vector'])
    rough = tree.nodes.new('ShaderNodeMapRange')
    rough.inputs['From Min'].default_value = 0.3
    rough.inputs['From Max'].default_value = 0.72
    rough.inputs['To Min'].default_value = 0.09
    rough.inputs['To Max'].default_value = 0.36
    tree.links.new(noise.outputs['Fac'], rough.inputs['Value'])
    tree.links.new(rough.outputs['Result'], bsdf.inputs['Roughness'])
    return material


def materials():
    m = {}
    m['track'] = surface('Run_Surface')
    m['line'] = kit.principled('Run_Line', (0.8, 0.8, 0.78), rough=0.42)
    m['paint'] = kit.principled('Run_Paint', (0.3, 0.3, 0.31), rough=0.5)
    m['ground'] = kit.principled('Run_Ground', (0.012, 0.013, 0.015), rough=0.9)
    m['wall'] = kit.principled('Run_Wall', (0.03, 0.031, 0.035), rough=0.5)
    m['led'] = kit.emissive('Run_Led', (0.86, 0.92, 1.0), 7.0)
    m['tier'] = kit.principled('Run_Tier', (0.022, 0.022, 0.025), rough=0.85)
    m['step'] = kit.emissive('Run_StepLight', (1.0, 0.8, 0.58), 4.0)
    m['truss'] = kit.principled('Run_Truss', (0.3, 0.3, 0.31), rough=0.34, metal=1.0)
    m['bezel'] = kit.principled('Run_Bezel', (0.035, 0.035, 0.04), rough=0.4, metal=0.6)
    m['screen'] = kit.principled('Run_Screen', (0.004, 0.004, 0.005), rough=0.22, coat=0.4)
    m['glass'] = kit.principled('Run_Glass', (0.012, 0.012, 0.014), rough=0.12, coat=0.6)
    m['lamp'] = kit.emissive('Run_Lamp', (1.0, 0.97, 0.92), 60.0)
    m['can'] = kit.principled('Run_Can', (0.02, 0.02, 0.022), rough=0.5, metal=0.7)
    m['gate'] = kit.emissive('Run_Gate', (0.9, 0.94, 1.0), 9.0)
    m['rim'] = kit.emissive('Run_Rim', (0.9, 0.94, 1.0), 2.2)
    m['ring'] = kit.principled('Run_Ring', (0.5, 0.5, 0.52), rough=0.3, metal=1.0)
    return m


def _collection(name, parent=None):
    coll = bpy.data.collections.new(name)
    if parent:
        parent.children.link(coll)
    return coll


def module(m, deco, lamps, start):
    """Une période du décor, portique en y = 0 : tout ce qui se répète. `start` reçoit
    les cinq feux, que seul le portique du départ porte : sous chaque portique, leur
    barre cacherait le tableau du portique suivant."""
    # ── Le portique : deux jambes, une poutre, le tableau éteint et les cinq feux du départ.
    for side in (-1, 1):
        track.truss(f'Run_Leg{side}', (side * LEG_X, 0, 0.06), (side * LEG_X, 0, BEAM_Z - 0.3), 0.5, 0.6, m['truss'], deco)
        kit.box(f'Run_Foot{side}', (0.95, 0.95, 0.06), (side * LEG_X, 0, 0.03), m['can'], bevel=0.01, collection=deco)
    track.truss('Run_Beam', (-LEG_X - 0.25, 0, BEAM_Z), (LEG_X + 0.25, 0, BEAM_Z), 0.6, 0.6, m['truss'], deco)
    z0, z1 = BOARD_Z
    kit.box('Run_Board', (2 * BOARD_HALF + 0.24, 0.12, z1 - z0 + 0.24), (0, FACE_Y - 0.062, (z0 + z1) / 2), m['bezel'],
            bevel=0.015, collection=deco)
    kit.quad('Run_Screen', [(BOARD_HALF, FACE_Y, z1), (-BOARD_HALF, FACE_Y, z1), (-BOARD_HALF, FACE_Y, z0), (BOARD_HALF, FACE_Y, z0)],
             m['screen'], collection=deco)
    for side in (-1, 1):
        kit.box(f'Run_Hanger{side}', (0.08, 0.2, BEAM_Z - 0.3 - z1), (side * (BOARD_HALF - 0.5), 0.1, (BEAM_Z - 0.3 + z1) / 2),
                m['can'], collection=deco)
    kit.box('Run_LightBar', (LIGHTS_X[-1] * 2 + 0.72, 0.12, 0.56), (0, FACE_Y - 0.062, LIGHTS_Z), m['bezel'], bevel=0.02,
            collection=start)
    for k, x in enumerate(LIGHTS_X):
        kit.cylinder(f'Run_Light{k}', LIGHTS_R, 0.02, (x, FACE_Y + 0.005, LIGHTS_Z), m['glass'], rot=(90, 0, 0), verts=28,
                     collection=start)
    # Un liseré lumineux autour du tableau et un anneau de métal autour de chaque feu : on les lit dans la nuit.
    rim, y = 0.035, FACE_Y - 0.02
    for name, size, loc in (('Top', (2 * BOARD_HALF + 0.24, 0.02, rim), (0, y, z1 + 0.12)), ('Bottom', (2 * BOARD_HALF + 0.24, 0.02, rim), (0, y, z0 - 0.12)),
                            ('Left', (rim, 0.02, z1 - z0 + 0.24), (BOARD_HALF + 0.12, y, (z0 + z1) / 2)), ('Right', (rim, 0.02, z1 - z0 + 0.24), (-BOARD_HALF - 0.12, y, (z0 + z1) / 2))):
        edge = kit.box(f'Run_Rim{name}', size, loc, m['rim'], collection=deco)
        edge.visible_shadow = False
    for k, x in enumerate(LIGHTS_X):
        kit.cylinder(f'Run_LightRing{k}', LIGHTS_R + 0.035, 0.016, (x, FACE_Y - 0.004, LIGHTS_Z), m['ring'], rot=(90, 0, 0), verts=28,
                     collection=start)
    # Les jambes portent un ruban lumineux, face à la caméra : chaque portique devient une porte de lumière.
    for side in (-1, 1):
        gate = kit.box(f'Run_Gate{side}', (0.09, 0.03, BEAM_Z - 1.3), (side * (LEG_X - 0.34), 0.27, (BEAM_Z - 0.5) / 2 + 0.2), m['gate'], collection=deco)
        gate.visible_shadow = False
    # Deux petits projecteurs regardent le portique d'avant : sa face, ses jambes et son tableau sortent du noir.
    for side in (-1, 1):
        fill = kit.spot_light(f'Run_Fill{side}', (side * 2.6, -0.5, BEAM_Z - 0.5), (side * 1.6, -PERIOD, 3.4), FILL_POWER, 70, 0.8,
                              (1.0, 0.97, 0.92), 0.2, collection=lamps)
        fill.visible_glossy = False
    # ── La rampe : six lampes sous la poutre. Elles éclairent une flaque devant le
    # portique, côté caméra, et regardent un peu vers elle : on voit leurs lentilles.
    for k in range(6):
        x = (k - 2.5) * 1.72
        head = Vector((x, 0.36, BEAM_Z - 0.46))
        target = Vector((x * 0.92, 2.3, 0.0))
        aim = (target - head).normalized()
        tilt = aim.to_track_quat('-Z', 'Y').to_euler()
        can = kit.cylinder(f'Run_LampCan{k}', 0.11, 0.22, head, m['can'], verts=20, collection=deco)
        can.rotation_euler = tilt
        lens = kit.cylinder(f'Run_LampLens{k}', 0.092, 0.01, head + aim * 0.115, m['lamp'], verts=20, collection=deco)
        lens.rotation_euler = tilt
        lens.visible_shadow = False
        lamp = kit.spot_light(f'Run_Lamp{k}', head + aim * 0.14, target, LAMP_POWER, 58, 0.75, (1.0, 0.97, 0.92), 0.08,
                              collection=lamps)
        lamp.visible_glossy = False
    # ── Au sol : la ligne du mois sous le portique, un chevron par couloir, des repères sur les bords.
    kit.box('Run_MonthLine', (2 * HALF + LINE, 0.14, 0.007), (0, 0, 0.0035), m['line'], collection=deco)
    for lane in range(LANES):
        x = lane_x(lane)
        for side in (-1, 1):
            kit.box(f'Run_Chevron{lane}_{side}', (0.62, 0.13, 0.006), (x + side * 0.24, 3.0 + 0.0, 0.003), m['paint'],
                    rot=(0, 0, -side * 38), collection=deco)
    for k in range(4):
        for side in (-1, 1):
            kit.box(f'Run_Mark{k}_{side}', (0.34, 0.1, 0.006), (side * (HALF + 0.3), k * PERIOD / 4, 0.003), m['line'],
                    collection=deco)
    # ── Sur les côtés : le ruban lumineux du muret, en tirets, et les lumières de marche des tribunes.
    for side in (-1, 1):
        for k, y in enumerate((1.5, 4.5)):
            strip = kit.box(f'Run_Led{side}_{k}', (0.03, 2.2, 0.07), (side * (WALL_X - 0.115), y, WALL_H - 0.1), m['led'],
                            collection=deco)
            strip.visible_shadow = False
        for r in range(ROWS):
            top = WALL_H + r * RISE
            light = kit.box(f'Run_Step{side}_{r}', (0.02, 0.5, 0.04), (side * (WALL_X + r * TREAD - 0.012), 3.0, top - 0.1),
                            m['step'], collection=deco)
            light.visible_shadow = False


def build(scene):
    """Construit toute la piste dans `scene` (supposée vide : appeler reset() avant)."""
    started = time.time()
    root = _collection(NAME)
    scene.collection.children.link(root)
    ground = _collection(NAME + '_Ground', root)
    deco = _collection(NAME + '_Deco')
    lamps = _collection(NAME + '_Lamps')
    start = _collection(NAME + '_Start')
    m = materials()

    world = bpy.data.worlds.new(NAME + '_World')
    background = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    background.inputs['Color'].default_value = (0.0012, 0.0016, 0.0028, 1)
    background.inputs['Strength'].default_value = 1.0
    scene.world = world

    # ── Ce qui ne se répète pas : le sol, la piste et ses lignes, les murets, les gradins.
    y0, y1 = -(BACK + 2) * PERIOD, (FRONT + 2) * PERIOD
    length, mid = y1 - y0, (y0 + y1) / 2
    kit.box('Run_GroundPlane', (400.0, length + 200.0, 0.2), (0, mid, -0.16), m['ground'], collection=ground)
    kit.box('Run_Slab', (2 * EDGE, length, 0.2), (0, mid, -0.1), m['track'], collection=ground)
    for i in range(LANES + 1):
        kit.box(f'Run_LaneLine{i}', (LINE, length, 0.006), (-HALF + i * LANE_W, mid, 0.003), m['line'], collection=ground)
    for side in (-1, 1):
        kit.box(f'Run_Wall{side}', (0.2, length, WALL_H + 0.2), (side * (WALL_X - 0.1), mid, (WALL_H - 0.2) / 2), m['wall'],
                collection=ground)
        for r in range(ROWS):
            top = WALL_H + r * RISE
            kit.box(f'Run_Tier{side}_{r}', (TREAD, length, top + 0.4), (side * (WALL_X + (r + 0.5) * TREAD), mid, (top - 0.4) / 2),
                    m['tier'], collection=ground)

    # ── Le décor répété : une copie par période. Les lampes n'éclairent que près du peloton.
    module(m, deco, lamps, start)
    copy = bpy.data.objects.new(START, None)
    copy.instance_type = 'COLLECTION'
    copy.instance_collection = start
    root.objects.link(copy)
    for k in range(-BACK, FRONT + 1):
        for coll in ((deco, lamps) if k >= -LIT else (deco,)):
            copy = bpy.data.objects.new(f'{NAME}_Copy{k}_{coll.name[len(NAME) + 1:]}', None)
            copy.instance_type = 'COLLECTION'
            copy.instance_collection = coll
            copy.location = (0, k * PERIOD, 0)
            root.objects.link(copy)

    # ── Les caméras : elles avancent d'une période en FRAMES images, sans fin.
    for key, layout in CAMERAS.items():
        data = bpy.data.cameras.new(f'{NAME}_Cam_{key}')
        data.clip_start = 0.2
        data.clip_end = 900.0
        data.sensor_fit = 'HORIZONTAL'
        data.sensor_width = 36.0
        data.lens = layout['lens']
        cam = bpy.data.objects.new(f'{NAME}_Cam_{key}', data)
        root.objects.link(cam)
        cam.location = layout['loc']
        direction = Vector(layout['look']) - Vector(layout['loc'])
        cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
        curve = cam.driver_add('location', 1)
        curve.driver.type = 'SCRIPTED'
        curve.driver.expression = f'{layout["loc"][1]} + (frame - 1) * {PERIOD / FRAMES}'

    scene.render.fps = FPS
    scene.frame_start, scene.frame_end = 1, FRAMES
    scene.camera = camera_of('tall-lead')
    settings(scene, 'tall-lead')
    print(f'BUILT {len(list(root.all_objects))} objets en {time.time() - started:.1f} s')
    return scene


# ─── Caméras et projection ───────────────────────────────────────────────────

def camera_of(key):
    return bpy.data.objects[f'{NAME}_Cam_{key}']


def _matrix(key):
    """Matrice monde de la caméra à l'image 1 (le pilote change sa position au fil des images)."""
    cam = camera_of(key)
    return Matrix.LocRotScale(Vector(CAMERAS[key]['loc']), cam.rotation_euler.to_quaternion(), Vector((1, 1, 1)))


def projection(key):
    """Matrice 3 × 4 du site : (s, p, z, 1) → (u·w, v·w, w), en pixels du rendu ; p en mètres devant l'origine du peloton."""
    width, height = CAMERAS[key]['size']
    cam = camera_of(key)
    to_cam = _matrix(key).inverted()
    focal = cam.data.lens / cam.data.sensor_width * width
    cx = width * (0.5 - cam.data.shift_x)
    cy = height * 0.5 + width * cam.data.shift_y
    rows = [list(to_cam[i]) for i in range(3)]
    world = [[focal * rows[0][j] - cx * rows[2][j] for j in range(4)],
             [-focal * rows[1][j] - cy * rows[2][j] for j in range(4)],
             [-rows[2][j] for j in range(4)]]
    site = [[-1.0, 0.0, 0.0, 0.0], [0.0, 1.0, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]]
    return [[sum(world[i][k] * site[k][j] for k in range(4)) for j in range(4)] for i in range(3)]


def project(matrix, s, p, z):
    u, v, w = (matrix[i][0] * s + matrix[i][1] * p + matrix[i][2] * z + matrix[i][3] for i in range(3))
    return [u / w, v / w]


def check_projection(scene, key):
    """Écart maximal (px) entre notre matrice et la projection de Blender, à l'image 1."""
    width, height = CAMERAS[key]['size']
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.resolution_percentage = 100
    scene.camera = camera_of(key)
    scene.frame_set(1)
    cam = camera_of(key)
    # La scène n'est pas celle de la fenêtre : la matrice monde de la caméra peut dater.
    cam.matrix_world = _matrix(key)
    matrix = projection(key)
    worst = 0.0
    for s in (-HALF, -1.3, 0.0, 2.1, HALF):
        for p in (-30.0, -6.0, 0.0, 2.5):
            for z in (0.0, POSTER[1], 5.0):
                ndc = world_to_camera_view(scene, cam, Vector((-s, p, z)))
                u, v = project(matrix, s, p, z)
                worst = max(worst, abs(u - ndc.x * width), abs(v - (1 - ndc.y) * height))
    return worst


def meta(scene, key):
    error = check_projection(scene, key)
    if error > 0.05:
        raise RuntimeError(f'projection {key} : {error:.3f} px d’écart avec Blender')
    layout = CAMERAS[key]
    return {
        'kind': key,
        'size': list(layout['size']),
        'matrix': [[round(value, 6) for value in row] for row in projection(key)],
        'lanes': [round(-lane_x(lane), 4) for lane in range(LANES)],
        'laneWidth': LANE_W,
        'half': HALF,
        'edge': EDGE,
        'poster': list(POSTER),
        'period': PERIOD,
        'frames': FRAMES,
        'fps': FPS,
        'speed': SPEED,
        'board': {'half': BOARD_HALF, 'z': list(BOARD_Z), 'p': FACE_Y},
        'lights': {'s': [-x for x in LIGHTS_X], 'z': LIGHTS_Z, 'p': FACE_Y + 0.02, 'r': LIGHTS_R},
        'camera': {'location': list(layout['loc']), 'look': list(layout['look']), 'lens': layout['lens']},
    }


# ─── Rendu ───────────────────────────────────────────────────────────────────

def settings(scene, key, width=None, samples=SAMPLES, blur=True):
    full_w, full_h = CAMERAS[key]['size']
    width = width or full_w
    kit.setup_render(scene, width, round(width * full_h / full_w), samples, EXPOSURE)
    cycles = scene.cycles
    cycles.seed = 7
    cycles.use_animated_seed = False
    cycles.filter_width = 1.5
    cycles.adaptive_threshold = 0.02
    cycles.sample_clamp_indirect = 10.0
    render = scene.render
    render.use_motion_blur = blur
    render.motion_blur_shutter = SHUTTER
    # Le réglage a changé de place entre les versions de Blender.
    for owner in (render, cycles):
        if hasattr(owner, 'motion_blur_position'):
            owner.motion_blur_position = 'CENTER'
            break
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGB'
    render.image_settings.color_depth = '8'
    render.use_border = False
    render.dither_intensity = 1.0
    scene.view_settings.gamma = 1.0
    scene.view_settings.use_curve_mapping = False


def write_meta(scene, key, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f'run-{key}.json')
    with open(path, 'w', encoding='utf-8') as handle:
        json.dump(meta(scene, key), handle, ensure_ascii=False, indent=1)
    return path


def render(scene, key, frame, out_dir, width=None, samples=SAMPLES, blur=True, name=None, start=False):
    """Rend l'image `frame` (1 à FRAMES) d'une caméra. Sans `blur` : une image nette (grille de départ,
    arrêt sur image). `start` montre les cinq feux du départ : jamais dans une boucle, ils ne se répètent pas."""
    os.makedirs(out_dir, exist_ok=True)
    bpy.data.objects[START].hide_render = not start
    scene.camera = camera_of(key)
    settings(scene, key, width, samples, blur)
    scene.frame_set(frame)
    path = os.path.join(out_dir, name or (f'run-{key}-{frame:02d}.png' if blur else f'run-{key}-still.png'))
    scene.render.filepath = path
    started = time.time()
    # Sans la scène en contexte, le rendu prend l'image courante de la scène affichée dans la fenêtre.
    with bpy.context.temp_override(scene=scene):
        bpy.ops.render.render(write_still=True, scene=scene.name)
    print(f'RENDERED {key} image {frame} {scene.render.resolution_x}x{scene.render.resolution_y} '
          f'{scene.cycles.samples} éch. en {time.time() - started:.1f} s → {path}')
    return path
