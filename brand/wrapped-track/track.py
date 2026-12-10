"""Piste d'athlétisme de nuit : page « La course » du Wrapped (page 3.9).

Les affiches des titres du membre courent sur cette piste, mois par mois,
jusqu'à la photo-finish. Le rendu ne contient ni affiche ni texte : le site
pose les affiches debout sur leur couloir et écrit le mois sur le tableau du
portique. Ce script tourne dans le Blender ouvert de l'utilisateur, par le
MCP « MCP for Blender ». Il construit tout dans sa propre scène `WR_Track`
(toutes ses données sont préfixées `WR_Track`, rien d'autre n'est touché) et
la rend avec deux caméras :

- `wide` (2400 × 1400, ordinateur) : la piste occupe la droite de l'image,
  la tribune de gauche laisse la place du titre et du classement ;
- `tall` (1080 × 2340, téléphone) : la piste est au milieu et monte dans
  l'image.

Dans Blender (chaque appel du MCP repart de zéro côté Python) :

    import sys, importlib
    sys.path.insert(0, r'<dépôt movix>\\brand\\wrapped-track')
    import track; importlib.reload(track)
    scene = track.reset()     # scène WR_Track vide (seules les données WR_Track sont effacées)
    track.build(scene)
    out = r'<dépôt movix>\\work\\wrapped-track'
    track.render(scene, 'wide', out)     # un rendu par appel
    track.render(scene, 'tall', out)

Chaque rendu écrit aussi track-<caméra>.json : la matrice de la caméra, les
couloirs, les coins du tableau et les coins d'une affiche aux 13 positions
de chaque couloir (départ + 12 mois). Puis `python -I
brand/wrapped-track/encode.py` écrit les WebP et les JSON du site.

Repères : X en travers de la piste, Y le long de la piste (départ en y = 0,
arrivée en y = LENGTH), Z en haut. Les caméras sont au-delà de l'arrivée,
dans l'axe, et regardent vers le départ : les affiches viennent vers nous et
grandissent, la première est la plus basse et la plus grande. La droite de
l'image est donc vers −X. Le site, lui, compte en (s, p, z) : s en mètres
vers la droite de l'image, p de 0 (départ) à 1 (arrivée), z la hauteur ; la
matrice du JSON envoie (s, p, z, 1) sur (u·w, v·w, w), u et v en pixels
depuis le coin haut gauche du rendu.

Pourquoi ce point de vue : de face et de haut, deux affiches au même mois
sont côte à côte sans se cacher, et l'ordre de la course se lit de haut en
bas. La caméra est loin et sa focale longue : entre le départ et l'arrivée
une affiche ne fait que doubler de taille. Le portique est à l'arrivée, donc
devant la piste : son tableau reste au-dessus du haut des affiches du
départ, et ses jambes sont hors des couloirs ; rien du rendu ne passe devant
une affiche. La caméra du téléphone est plus haute (la piste doit monter
dans une image étroite) : son portique est plus haut lui aussi, pour que le
tableau ne cache pas le départ. Chaque caméra a donc son portique.
"""
import json
import math
import os
import random
import sys
import time

import bmesh
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOMS = os.path.normpath(os.path.join(HERE, '..', 'wrapped-rooms'))
if ROOMS not in sys.path:
    sys.path.insert(0, ROOMS)

import kit  # noqa: E402  (outils communs des salles : matières, boîtes, lumières, brume)

NAME = 'WR_Track'                # préfixe de toutes nos données, et nom de la scène
SAMPLES = 320
EXPOSURE = 0.0
SEED = 11

# ─── Piste ───────────────────────────────────────────────────────────────────

LANES = 5
LANE_W = 1.6                     # largeur d'un couloir
HALF = LANES * LANE_W / 2        # demi-largeur des couloirs
LENGTH = 26.0                    # du départ (y = 0) à l'arrivée
STOPS = 13                       # positions exportées par couloir : départ + 12 mois
POSTER = (1.36, 2.04)            # affiche 2:3 debout sur son couloir (largeur, hauteur)
SHOULDER = 1.2                   # bande de piste de chaque côté des couloirs
LINE = 0.08                      # largeur d'une ligne de couloir
Y_FAR, Y_NEAR = -64.0, 60.0      # la piste continue derrière le départ et sous la caméra

WALL_X = 6.6                     # pied des tribunes
WALL_H = 1.2
ROWS, TREAD, RISE = 16, 0.8, 0.42
STAND_Y = (-62.0, 42.0)
SEAT_PITCH, BLOCK_SEATS, AISLE = 0.55, 18, 1.2
END_Y = -66.0                    # pied de la tribune du fond, face à la piste
END_ROWS, END_RISE, END_HALF = 22, 0.5, 30.0

# Une caméra par format. `finish_y` et `start_y` : hauteur des pieds d'une
# affiche à l'arrivée et au départ (part de la hauteur de l'image) ;
# `center_x` : place de l'axe de la piste dans la largeur ; `banner_y` : haut
# et bas du tableau du portique dans l'image (sa hauteur dans la scène s'en
# déduit, voir banner_z) ; `banner_half` : sa demi-largeur en mètres.
LAYOUTS = {
    'wide': {'size': (2400, 1400), 'eye': 7.1, 'back': 22.0, 'finish_y': 0.855, 'start_y': 0.40, 'center_x': 0.63,
             'banner_y': (0.124, 0.258), 'banner_half': 3.6, 'leg_x': 4.6},
    'tall': {'size': (1080, 2340), 'eye': 13.0, 'back': 22.0, 'finish_y': 0.745, 'start_y': 0.385, 'center_x': 0.5,
             'banner_y': (0.235, 0.307), 'banner_half': 3.5, 'leg_x': 4.6},
}
BOARD_Y = LENGTH + 0.42          # milieu du caisson du tableau, côté caméra de la poutre
FACE_Y = BOARD_Y + 0.062         # sa dalle de verre

# Puissances (W). Les projecteurs sont loin : il en faut beaucoup, même pour une nuit.
FAR_POWER = 30000.0              # deux mâts derrière le départ, à contre-jour (deux lampes chacun)
MID_POWER = 5000.0               # deux mâts de côté, lumière rasante en travers
NEAR_POWER = 14000.0             # deux mâts derrière la caméra, face au portique
GANTRY_POWER = 420.0             # chaque lampe du portique, par mètre de hauteur au carré / 25
# Panneaux lumineux derrière le départ, qui ne servent qu'à se refléter dans la
# piste : (y, hauteur, largeur, hauteur du panneau). Voir reflectors().
REFLECTORS = ((-83.6, 13.8, 2.2, 1.0), (-60.0, 18.0, 3.0, 1.6), (-52.0, 30.0, 4.0, 2.4))
REFLECTOR_GLOW = 7.0
STAND_FILL = 900.0               # lueur du ciel sur les tribunes, pour qu'on les devine
HAZE = 0.0007                    # densité de la brume


def lane_x(lane):
    """Abscisse du milieu d'un couloir ; le couloir 0 est à gauche de l'image (vers +X)."""
    return HALF - LANE_W * (lane + 0.5)


# ─── Scène ───────────────────────────────────────────────────────────────────

def reset():
    """Scène `WR_Track` vide. N'efface que les données dont le nom commence par WR_Track."""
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


def _collection(name, parent):
    coll = bpy.data.collections.new(name)
    parent.children.link(coll)
    return coll


def _adopt(obj, coll):
    """Range dans `coll` un objet que kit a posé dans la scène affichée."""
    for other in list(obj.users_collection):
        other.objects.unlink(obj)
    coll.objects.link(obj)
    return obj


def _walk(coll):
    for obj in coll.objects:
        yield obj
    for child in coll.children:
        yield from _walk(child)


def track_objects():
    root = bpy.data.collections.get(NAME)
    return list(_walk(root)) if root else []


# ─── Matières ────────────────────────────────────────────────────────────────

def _bsdf(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def track_surface(name):
    """Revêtement de piste, presque neutre (le site le teinte), encore humide :
    un grain fin, et des plaques plus lisses qui renvoient les projecteurs en
    longues traînées vers la caméra."""
    material = kit.principled(name, (0.115, 0.118, 0.126), rough=0.4)
    kit.add_noise_bump(material, 700.0, 0.015)
    tree = material.node_tree
    bsdf = _bsdf(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    # Plaques étirées dans le sens de la course, comme les traces de l'arrosage.
    stretch = tree.nodes.new('ShaderNodeMapping')
    stretch.inputs['Scale'].default_value = (1.0, 0.07, 1.0)
    tree.links.new(coords.outputs['Object'], stretch.inputs['Vector'])
    noise = tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 0.9
    noise.inputs['Detail'].default_value = 4.0
    noise.inputs['Roughness'].default_value = 0.55
    tree.links.new(stretch.outputs['Vector'], noise.inputs['Vector'])
    rough = tree.nodes.new('ShaderNodeMapRange')
    rough.inputs['From Min'].default_value = 0.3
    rough.inputs['From Max'].default_value = 0.72
    rough.inputs['To Min'].default_value = 0.1
    rough.inputs['To Max'].default_value = 0.38
    tree.links.new(noise.outputs['Fac'], rough.inputs['Value'])
    tree.links.new(rough.outputs['Result'], bsdf.inputs['Roughness'])
    shade = tree.nodes.new('ShaderNodeMapRange')
    shade.inputs['From Min'].default_value = 0.3
    shade.inputs['From Max'].default_value = 0.7
    shade.inputs['To Min'].default_value = 0.93
    shade.inputs['To Max'].default_value = 1.07
    tree.links.new(noise.outputs['Fac'], shade.inputs['Value'])
    tint = tree.nodes.new('ShaderNodeVectorMath')
    tint.operation = 'SCALE'
    tint.inputs[0].default_value = (0.115, 0.118, 0.126)
    tree.links.new(shade.outputs['Result'], tint.inputs['Scale'])
    tree.links.new(tint.outputs['Vector'], bsdf.inputs['Base Color'])
    return material


def checker(name, size, offset):
    """Damier blanc et noir, cases de `size` m ; `offset` aligne les cases sur l'objet."""
    material = kit.principled(name, (0.8, 0.8, 0.8), rough=0.4)
    tree = material.node_tree
    bsdf = _bsdf(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    shift = tree.nodes.new('ShaderNodeMapping')
    shift.inputs['Location'].default_value = offset
    tree.links.new(coords.outputs['Object'], shift.inputs['Vector'])
    check = tree.nodes.new('ShaderNodeTexChecker')
    check.inputs['Scale'].default_value = 1.0 / size
    check.inputs['Color1'].default_value = (0.82, 0.82, 0.8, 1)
    check.inputs['Color2'].default_value = (0.012, 0.012, 0.014, 1)
    tree.links.new(shift.outputs['Vector'], check.inputs['Vector'])
    tree.links.new(check.outputs['Color'], bsdf.inputs['Base Color'])
    return material


def materials():
    """Toutes les matières, par rôle. Rien que des gris : le site teinte le rendu."""
    m = {}
    m['track'] = track_surface('Track_Surface')
    m['line'] = kit.principled('Track_Line', (0.8, 0.8, 0.78), rough=0.42)
    m['checker'] = checker('Track_Checker', 0.5, (0.0, 0.75, 0.01))
    ground = kit.principled('Track_Ground', (0.012, 0.013, 0.015), rough=0.9)
    m['ground'] = kit.add_noise_bump(ground, 40.0, 0.3)
    m['wall'] = kit.principled('Track_Wall', (0.028, 0.029, 0.033), rough=0.55)
    m['led'] = kit.emissive('Track_Led', (0.86, 0.92, 1.0), 5.0)
    tier = kit.principled('Track_Tier', (0.02, 0.02, 0.023), rough=0.85)
    m['tier'] = kit.add_noise_bump(tier, 30.0, 0.2)
    m['seat'] = kit.principled('Track_Seat', (0.07, 0.073, 0.08), rough=0.38)
    m['step'] = kit.emissive('Track_StepLight', (1.0, 0.78, 0.55), 2.6)
    m['truss'] = kit.principled('Track_Truss', (0.3, 0.3, 0.31), rough=0.34, metal=1.0)
    m['bezel'] = kit.principled('Track_Bezel', (0.035, 0.035, 0.04), rough=0.4, metal=0.6)
    # Le tableau éteint : un verre noir, où le site écrit le mois en lettres lumineuses.
    m['screen'] = kit.principled('Track_Screen', (0.004, 0.004, 0.005), rough=0.22, coat=0.4)
    m['lamp'] = kit.emissive('Track_Lamp', (1.0, 0.97, 0.92), 45.0)
    m['panel'] = kit.emissive('Track_Reflector', (0.95, 0.97, 1.0), REFLECTOR_GLOW)
    m['can'] = kit.principled('Track_Can', (0.02, 0.02, 0.022), rough=0.5, metal=0.7)
    m['block'] = kit.principled('Track_Block', (0.5, 0.5, 0.52), rough=0.3, metal=1.0)
    m['card'] = kit.emissive('Track_Card', (1.0, 1.0, 1.0), 1.0)
    return m


# ─── Géométrie ───────────────────────────────────────────────────────────────

def _tube(bm, a, b, radius, segments=8):
    a, b = Vector(a), Vector(b)
    axis = b - a
    rotation = Vector((0.0, 0.0, 1.0)).rotation_difference(axis.normalized()).to_matrix().to_4x4()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=radius, radius2=radius,
                          depth=axis.length, matrix=Matrix.Translation((a + b) / 2) @ rotation)


def truss(name, a, b, size, bay, material, collection, chord=0.04, brace=0.022):
    """Poutre en treillis à section carrée, de `a` à `b` : quatre membrures,
    un cadre à chaque travée et des diagonales en zigzag sur les quatre faces."""
    a, b = Vector(a), Vector(b)
    axis = (b - a).normalized()
    ref = Vector((0.0, 1.0, 0.0)) if abs(axis.y) < 0.9 else Vector((1.0, 0.0, 0.0))
    u = axis.cross(ref).normalized()
    v = axis.cross(u).normalized()
    corners = [(u * sx + v * sy) * (size / 2) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    length = (b - a).length
    bays = max(1, round(length / bay))
    bm = bmesh.new()
    for corner in corners:
        _tube(bm, a + corner, b + corner, chord)
    for i in range(bays + 1):
        base = a + axis * (length * i / bays)
        for k in range(4):
            _tube(bm, base + corners[k], base + corners[(k + 1) % 4], brace, 6)
        if i < bays:
            nxt = a + axis * (length * (i + 1) / bays)
            for k in range(4):
                p, q = (corners[k], corners[(k + 1) % 4]) if i % 2 == 0 else (corners[(k + 1) % 4], corners[k])
                _tube(bm, base + p, nxt + q, brace, 6)
    mesh = bpy.data.meshes.new(kit.PREFIX + name)
    bm.to_mesh(mesh)
    bm.free()
    kit.finish_mesh(mesh, 50)
    obj = bpy.data.objects.new(kit.PREFIX + name, mesh)
    collection.objects.link(obj)
    mesh.materials.append(material)
    return obj


def seat_mesh():
    """Un siège de tribune : dossier vers +X local, rangée le long de +Y local."""
    mesh = bpy.data.meshes.new(NAME + '_SeatMesh')
    bm = bmesh.new()
    for size, loc in (((0.05, 0.46, 0.40), (0.30, 0.0, 0.46)), ((0.36, 0.46, 0.05), (0.10, 0.0, 0.28))):
        made = bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=Vector(size), verts=made['verts'])
        bmesh.ops.translate(bm, vec=Vector(loc), verts=made['verts'])
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def seat_row(name, mesh, start, count, turn, collection):
    """`count` sièges côte à côte à partir de `start` ; `turn` (degrés autour de Z) oriente la rangée."""
    obj = bpy.data.objects.new(name, mesh)
    collection.objects.link(obj)
    obj.location = start
    obj.rotation_euler = (0.0, 0.0, math.radians(turn))
    array = obj.modifiers.new('Array', 'ARRAY')
    array.count = count
    array.use_relative_offset = False
    array.use_constant_offset = True
    array.constant_offset_displace = (0.0, SEAT_PITCH, 0.0)
    return obj


def gantry(kind, layout, m, coll):
    """Portique d'arrivée d'une caméra : deux jambes et une poutre en treillis,
    le tableau éteint suspendu côté caméra, et sa rampe de lampes."""
    z0, z1 = banner_z(kind)
    half, leg_x, top = layout['banner_half'], layout['leg_x'], z1 + 0.8
    for side in (-1, 1):
        truss(f'Track_Leg_{kind}_{side}', (side * leg_x, LENGTH, 0.06), (side * leg_x, LENGTH, top - 0.6), 0.5, 0.6,
              m['truss'], coll)
        kit.box(f'Track_Foot_{kind}_{side}', (0.95, 0.95, 0.06), (side * leg_x, LENGTH, 0.03), m['can'], bevel=0.01,
                collection=coll)
    truss(f'Track_Beam_{kind}', (-leg_x - 0.25, LENGTH, top - 0.3), (leg_x + 0.25, LENGTH, top - 0.3), 0.6, 0.6,
          m['truss'], coll)
    # Le tableau : un caisson sombre, sa dalle de verre, deux suspentes.
    board_y, face_y = BOARD_Y, FACE_Y
    kit.box(f'Track_Board_{kind}', (2 * half + 0.24, 0.12, z1 - z0 + 0.24), (0, board_y, (z0 + z1) / 2), m['bezel'],
            bevel=0.015, collection=coll)
    corners = [(half, face_y, z1), (-half, face_y, z1), (-half, face_y, z0), (half, face_y, z0)]
    kit.quad(f'Track_Screen_{kind}', corners, m['screen'], collection=coll)
    for side in (-1, 1):
        kit.box(f'Track_Hanger_{kind}_{side}', (0.08, 0.3, max(0.1, top - 0.6 - z1)),
                (side * (half - 0.6), LENGTH + 0.3, (top - 0.6 + z1) / 2), m['can'], collection=coll)
    # La rampe : six lampes au bout de petits bras, devant le bas de la poutre et
    # au-dessus du tableau (sous lui, elles seraient devant les affiches du départ).
    # Elles éclairent l'arrivée et regardent un peu la caméra : on voit leurs lentilles.
    lamp_y, lamp_z = LENGTH + 0.64, z1 + 0.28
    for k in range(6):
        x = (k - 2.5) * (2 * half - 0.9) / 5
        head = Vector((x, lamp_y, lamp_z))
        target = Vector((x * 0.9, LENGTH + 0.8, 0.0))
        aim = (target - head).normalized()
        tilt = aim.to_track_quat('-Z', 'Y').to_euler()
        kit.box(f'Track_LampArm_{kind}_{k}', (0.04, lamp_y - LENGTH - 0.28, 0.04),
                (x, (lamp_y + LENGTH + 0.28) / 2, lamp_z + 0.02), m['can'], collection=coll)
        can = kit.cylinder(f'Track_LampCan_{kind}_{k}', 0.1, 0.2, head, m['can'], verts=20, collection=coll)
        can.rotation_euler = tilt
        lens = kit.cylinder(f'Track_LampLens_{kind}_{k}', 0.085, 0.01, head + aim * 0.105, m['lamp'], verts=20,
                            collection=coll)
        lens.rotation_euler = tilt
        lens.visible_shadow = False
        height = head.z
        lamp = kit.spot_light(f'Track_Lamp_{kind}_{k}', head + aim * 0.13, target, GANTRY_POWER * height * height / 25.0,
                              72, 0.7, (1.0, 0.97, 0.92), 0.08, collection=coll)
        lamp['track_lamp'] = True
    # L'appareil de la photo-finish, sur la jambe de gauche de l'image, dans l'axe de la ligne.
    cam_x = leg_x - 0.42
    kit.box(f'Track_FinishArm_{kind}', (0.5, 0.06, 0.06), (leg_x - 0.2, LENGTH, 2.05), m['can'], collection=coll)
    kit.box(f'Track_FinishCam_{kind}', (0.34, 0.2, 0.22), (cam_x, LENGTH, 2.2), m['bezel'], bevel=0.02, collection=coll)
    kit.cylinder(f'Track_FinishLens_{kind}', 0.07, 0.12, (cam_x - 0.22, LENGTH, 2.2), m['can'], rot=(0, 90, 0), verts=20,
                 collection=coll)


def flood(name, loc, target, power, size_deg, lights):
    """Un projecteur de stade. Il éclaire, mais ne se reflète pas : dans la piste,
    le reflet d'une lampe si vive blanchirait tout un couloir d'un bloc. Les
    reflets viennent des panneaux de reflectors()."""
    light = kit.spot_light(name, loc, target, power, size_deg, 0.5, (0.95, 0.97, 1.0), 0.9, collection=lights)
    light.visible_glossy = False
    return light


def reflectors(kind, layout, m, coll):
    """Trois rangées de cinq panneaux lumineux derrière le départ, placés pour la
    caméra `kind` : le reflet de chacun tombe au milieu d'un couloir (près du
    départ pour la rangée basse, vers l'arrivée pour la haute). La piste humide
    l'étire en une longue traînée : chaque couloir accroche la lumière."""
    eye, cam_y = layout['eye'], LENGTH + layout['back']
    for row, (y, z, width, height) in enumerate(REFLECTORS):
        # Le reflet d'un point à la hauteur z se voit là où le rayon vers son image sous le sol touche la piste.
        t = eye / (eye + z)
        for lane in range(LANES):
            loc = Vector((lane_x(lane) / t, y, z))
            spot = Vector((lane_x(lane), cam_y + (y - cam_y) * t, 0.0))
            panel = kit.box(f'Track_Reflector_{kind}_{row}_{lane}', (width, height, 0.2), loc, m['panel'], collection=coll)
            panel.rotation_euler = (spot - loc).to_track_quat('-Z', 'Y').to_euler()
            panel.visible_shadow = False
            # Hors champ ou presque : on n'en veut que le reflet, pas un pavé blanc au bord de l'image.
            panel.visible_camera = False


def build(scene):
    """Construit toute la piste dans `scene` (supposée vide : appeler reset() avant)."""
    started = time.time()
    root = bpy.data.collections.new(NAME)
    scene.collection.children.link(root)
    ground = _collection(NAME + '_Ground', root)
    stands = _collection(NAME + '_Stands', root)
    lights = _collection(NAME + '_Lights', root)
    volumes = _collection(NAME + '_Volumes', root)
    _collection(NAME + '_Cards', root)
    gantries = {kind: _collection(f'{NAME}_Gantry_{kind}', root) for kind in LAYOUTS}
    rigs = {kind: _collection(f'{NAME}_Rig_{kind}', root) for kind in LAYOUTS}
    m = materials()

    # Monde : nuit presque noire, à peine bleue.
    world = bpy.data.worlds.new(NAME + '_World')
    background = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    background.inputs['Color'].default_value = (0.0012, 0.0016, 0.0028, 1)
    background.inputs['Strength'].default_value = 1.0
    scene.world = world

    # ── Sol et piste.
    kit.box('Track_GroundPlane', (400.0, 400.0, 0.2), (0, 0, -0.16), m['ground'], collection=ground)
    width = 2 * (HALF + SHOULDER)
    kit.box('Track_Slab', (width, Y_NEAR - Y_FAR, 0.2), (0, (Y_NEAR + Y_FAR) / 2, -0.1), m['track'], collection=ground)
    for i in range(LANES + 1):
        x = -HALF + i * LANE_W
        kit.box(f'Track_LaneLine{i}', (LINE, Y_NEAR - Y_FAR, 0.006), (x, (Y_NEAR + Y_FAR) / 2, 0.003), m['line'],
                collection=ground)
    kit.box('Track_StartLine', (2 * HALF + LINE, 0.14, 0.007), (0, 0, 0.0035), m['line'], collection=ground)
    kit.box('Track_FinishLine', (2 * HALF + LINE, 0.24, 0.007), (0, LENGTH, 0.0035), m['line'], collection=ground)
    # Damier juste après la ligne, côté caméra : trois rangées de cases de 50 cm.
    kit.box('Track_Checker', (2 * HALF, 1.5, 0.006), (0, LENGTH + 0.12 + 0.12 + 0.75, 0.003), m['checker'],
            collection=ground)
    # Repères des 13 positions sur les deux bords, et plots de départ.
    for stop in range(STOPS):
        y = LENGTH * stop / (STOPS - 1)
        for side in (-1, 1):
            kit.box(f'Track_Mark{stop}_{side}', (0.34, 0.1, 0.006), (side * (HALF + 0.3), y, 0.003), m['line'],
                    collection=ground)
    for lane in range(LANES):
        x = lane_x(lane)
        kit.box(f'Track_BlockRail{lane}', (0.09, 0.95, 0.035), (x, -0.72, 0.018), m['block'], collection=ground)
        for k, (dx, y) in enumerate(((-0.17, -0.5), (0.17, -0.92))):
            kit.box(f'Track_BlockPedal{lane}_{k}', (0.15, 0.2, 0.05), (x + dx, y, 0.075), m['block'], bevel=0.008,
                    rot=(-48, 0, 0), collection=ground)

    # ── Tribunes des deux côtés : gradins, sièges, escaliers aux lumières de marche.
    seat = seat_mesh()
    seat.materials.append(m['seat'])
    length = STAND_Y[1] - STAND_Y[0]
    mid_y = (STAND_Y[0] + STAND_Y[1]) / 2
    block = BLOCK_SEATS * SEAT_PITCH
    blocks = int((length + AISLE) // (block + AISLE))
    step_mesh = bpy.data.meshes.new(NAME + '_StepLightMesh')
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector((0.02, 0.5, 0.035)), verts=bm.verts)
    bm.to_mesh(step_mesh)
    bm.free()
    step_mesh.materials.append(m['step'])
    for side in (-1, 1):
        kit.box(f'Track_Wall{side}', (0.2, length, WALL_H + 0.2), (side * (WALL_X - 0.1), mid_y, (WALL_H - 0.2) / 2),
                m['wall'], collection=stands)
        # Le ruban lumineux en haut du muret : deux lignes de fuite qui longent la piste.
        strip = kit.box(f'Track_WallLed{side}', (0.03, length, 0.06), (side * (WALL_X - 0.215), mid_y, WALL_H - 0.08),
                        m['led'], collection=stands)
        strip.visible_shadow = False
        for r in range(ROWS):
            top = WALL_H + r * RISE
            x = side * (WALL_X + (r + 0.5) * TREAD)
            kit.box(f'Track_Tier{side}_{r}', (TREAD, length, top + 0.4), (x, mid_y, (top - 0.4) / 2), m['tier'],
                    collection=stands)
            for b in range(blocks):
                y0 = STAND_Y[0] + b * (block + AISLE)
                # Le dossier est du côté opposé à la piste : la rangée de droite est retournée.
                if side > 0:
                    seat_row(f'{NAME}_Seats{side}_{r}_{b}', seat, (x - 0.05, y0 + SEAT_PITCH / 2, top), BLOCK_SEATS, 0, stands)
                else:
                    seat_row(f'{NAME}_Seats{side}_{r}_{b}', seat, (x + 0.05, y0 + block - SEAT_PITCH / 2, top),
                             BLOCK_SEATS, 180, stands)
                if b < blocks - 1:
                    light = bpy.data.objects.new(f'{NAME}_StepLight{side}_{r}_{b}', step_mesh)
                    stands.objects.link(light)
                    light.location = (side * (WALL_X + r * TREAD - 0.012), y0 + block + AISLE / 2, top - 0.1)
                    light.visible_shadow = False
    # Tribune du fond, face à la piste : elle remplit le haut de l'image du téléphone.
    kit.box('Track_EndWall', (2 * END_HALF, 0.2, WALL_H + 0.2), (0, END_Y + 0.1, (WALL_H - 0.2) / 2), m['wall'],
            collection=stands)
    count = int(2 * END_HALF / SEAT_PITCH) - 2
    for r in range(END_ROWS):
        top = WALL_H + r * END_RISE
        y = END_Y - (r + 0.5) * TREAD
        kit.box(f'Track_EndTier{r}', (2 * END_HALF, TREAD, top + 0.4), (0, y, (top - 0.4) / 2), m['tier'],
                collection=stands)
        seat_row(f'{NAME}_EndSeats{r}', seat, (-END_HALF + SEAT_PITCH, y + 0.05, top), count, -90, stands)
        for k in range(-3, 4):
            light = bpy.data.objects.new(f'{NAME}_EndStepLight{r}_{k}', step_mesh)
            stands.objects.link(light)
            light.location = (k * 8.4, END_Y - r * TREAD + 0.012, top - 0.1)
            light.rotation_euler = (0.0, 0.0, math.radians(90))
            light.visible_shadow = False

    # ── Caméras, puis portiques (un par caméra ; render() cache l'autre) : la
    # hauteur de chaque tableau se règle sur l'image de sa caméra.
    for kind, layout in LAYOUTS.items():
        data = bpy.data.cameras.new(f'{NAME}_Cam_{kind}')
        data.clip_start = 0.5
        data.clip_end = 600.0
        cam = bpy.data.objects.new(f'{NAME}_Cam_{kind}', data)
        root.objects.link(cam)
        frame_camera(cam, layout)
        gantry(kind, layout, m, gantries[kind])
        reflectors(kind, layout, m, rigs[kind])

    # ── Projecteurs. À contre-jour derrière le départ : ce sont eux que la piste
    # renvoie vers la caméra. De côté, à mi-piste : ils donnent son grain au sol
    # et laissent deviner les tribunes. Derrière la caméra : la face du portique.
    for side in (-1, 1):
        flood(f'Track_FloodFarHigh{side}', (side * 9.0, -52.0, 30.0), (-side * 1.0, 8.0, 0.0), FAR_POWER * 0.6, 34, lights)
        flood(f'Track_FloodFarLow{side}', (side * 9.0, -52.0, 20.0), (-side * 1.0, 12.0, 0.0), FAR_POWER * 0.4, 34, lights)
        flood(f'Track_FloodMid{side}', (side * 26.0, 15.0, 27.0), (-side * 3.0, 13.0, 0.0), MID_POWER, 46, lights)
        # Visés haut : ils prennent le portique et la fin de la ligne droite, pas le sol sous la caméra.
        flood(f'Track_FloodNear{side}', (side * 19.0, LENGTH + 40.0, 26.0), (0.0, LENGTH - 2.0, 4.0), NEAR_POWER, 22,
              lights)
    bank_y = END_Y - END_ROWS * TREAD

    # ── Brume légère sur toute la piste : les faisceaux se voient, le fond s'estompe.
    haze = kit.haze_box('Track_Haze', (-34.0, bank_y - 6.0, 0.05), (34.0, LENGTH + 46.0, 34.0), HAZE, noise_scale=0.05,
                        anisotropy=0.55)
    _adopt(haze, volumes)

    # Les projecteurs n'éclairent que la piste, les portiques et la brume (liaison
    # de lumière) : les tribunes restent dans le noir. On les devine à leurs
    # rubans, à leurs lumières de marche et à une lueur de ciel très faible.
    lit = bpy.data.collections.new(NAME + '_FloodReceivers')
    for coll in (ground, volumes, bpy.data.collections[NAME + '_Cards'], *gantries.values()):
        lit.children.link(coll)
    for obj in lights.objects:
        obj.light_linking.receiver_collection = lit
    # Les lampes du portique éclairent le sol, pas la dalle du tableau juste sous
    # elles : elle doit rester noire, le site y écrit en lettres lumineuses.
    floor = bpy.data.collections.new(NAME + '_LampReceivers')
    for coll in (ground, stands, volumes, bpy.data.collections[NAME + '_Cards']):
        floor.children.link(coll)
    for coll in gantries.values():
        for obj in coll.objects:
            if obj.get('track_lamp'):
                obj.light_linking.receiver_collection = floor
    for side in (-1, 1):
        x = side * (WALL_X + ROWS * TREAD / 2)
        fill = kit.area_light(f'Track_StandFill{side}', (x - side * 4.0, mid_y, 22.0), (x, mid_y, 3.0), STAND_FILL,
                              (14.0, length), (0.8, 0.88, 1.0), collection=stands)
        fill.light_linking.receiver_collection = stands
    fill = kit.area_light('Track_EndFill', (0, END_Y + 6.0, 24.0), (0, END_Y - 8.0, 5.0), STAND_FILL * 0.6,
                          (2 * END_HALF, 16.0), (0.8, 0.88, 1.0), collection=stands)
    fill.light_linking.receiver_collection = stands

    scene.camera = bpy.data.objects[f'{NAME}_Cam_wide']
    settings(scene, 'wide')
    print(f'BUILT {len(track_objects())} objets en {time.time() - started:.1f} s')
    return scene


# ─── Caméras et projection ───────────────────────────────────────────────────

def frame_camera(cam, layout):
    """Inclinaison et focale : pieds des affiches à `finish_y` à l'arrivée et à `start_y` au départ."""
    width, height = layout['size']
    eye, back = layout['eye'], layout['back']
    a0, a1 = math.atan2(eye, back), math.atan2(eye, back + LENGTH)
    yf, ys = (layout['finish_y'] - 0.5) * height, (layout['start_y'] - 0.5) * height
    best = None
    for k in range(-20000, 60000):
        pitch = math.radians(k / 1000)
        if a0 - pitch <= 1e-4:
            break
        focal = yf / math.tan(a0 - pitch)
        error = abs(focal * math.tan(a1 - pitch) - ys)
        if best is None or error < best[0]:
            best = (error, pitch, focal)
    _, pitch, focal = best
    cam.location = (0.0, LENGTH + back, eye)
    direction = Vector((0.0, -math.cos(pitch), -math.sin(pitch)))
    cam.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    cam.data.sensor_fit = 'HORIZONTAL'
    cam.data.sensor_width = 36.0
    cam.data.lens = focal * cam.data.sensor_width / width
    # Décentrement : l'axe de la piste à `center_x` de la largeur, sans tourner la caméra
    # (les couloirs restent symétriques, la ligne d'arrivée reste horizontale).
    cam.data.shift_x = 0.5 - layout['center_x']
    cam.data.shift_y = 0.0
    return math.degrees(pitch), cam.data.lens


def _matrix(obj):
    """Matrice monde d'un objet sans parent, recalculée (matrix_world peut dater)."""
    return Matrix.LocRotScale(obj.location, obj.rotation_euler.to_quaternion(), obj.scale)


def camera_of(kind):
    return bpy.data.objects[f'{NAME}_Cam_{kind}']


def projection(kind):
    """Matrice 3 × 4 du site : (s, p, z, 1) → (u·w, v·w, w), en pixels du rendu entier."""
    layout = LAYOUTS[kind]
    width, height = layout['size']
    cam = camera_of(kind)
    to_cam = _matrix(cam).inverted()
    focal = cam.data.lens / cam.data.sensor_width * width
    cx = width * (0.5 - cam.data.shift_x)
    cy = height * 0.5 + width * cam.data.shift_y
    rows = [list(to_cam[i]) for i in range(3)]
    # La caméra regarde vers −Z : la profondeur est −z.
    world = [[focal * rows[0][j] - cx * rows[2][j] for j in range(4)],
             [-focal * rows[1][j] - cy * rows[2][j] for j in range(4)],
             [-rows[2][j] for j in range(4)]]
    site = [[-1.0, 0.0, 0.0, 0.0], [0.0, LENGTH, 0.0, 0.0], [0.0, 0.0, 1.0, 0.0], [0.0, 0.0, 0.0, 1.0]]
    return [[sum(world[i][k] * site[k][j] for k in range(4)) for j in range(4)] for i in range(3)]


def project(matrix, s, p, z):
    u, v, w = (matrix[i][0] * s + matrix[i][1] * p + matrix[i][2] * z + matrix[i][3] for i in range(3))
    return [u / w, v / w]


def banner_z(kind):
    """Bas et haut du tableau (m) pour qu'il tombe sur `banner_y` dans l'image de sa caméra."""
    layout = LAYOUTS[kind]
    matrix = projection(kind)
    p = FACE_Y / LENGTH
    out = []
    for frac in reversed(layout['banner_y']):
        v = frac * layout['size'][1]
        # v = (m1·X) / (m2·X) sur l'axe de la piste (s = 0) : une équation du premier degré en z.
        out.append(-((matrix[1][1] - v * matrix[2][1]) * p + matrix[1][3] - v * matrix[2][3]) / (matrix[1][2] - v * matrix[2][2]))
    return tuple(out)


def lane_s(lane):
    """Milieu d'un couloir dans le repère du site (mètres vers la droite de l'image)."""
    return -lane_x(lane)


def poster_quad(matrix, lane, p):
    """Coins haut-gauche, haut-droit, bas-droit, bas-gauche d'une affiche debout sur son couloir."""
    s, (w, h) = lane_s(lane), POSTER
    return [project(matrix, s - w / 2, p, h), project(matrix, s + w / 2, p, h),
            project(matrix, s + w / 2, p, 0.0), project(matrix, s - w / 2, p, 0.0)]


def check_projection(scene, kind):
    """Écart maximal (px) entre notre matrice et la projection de Blender, sur des points de la piste."""
    layout = LAYOUTS[kind]
    width, height = layout['size']
    scene.render.resolution_x, scene.render.resolution_y = width, height
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = scene.render.pixel_aspect_y = 1.0
    cam = camera_of(kind)
    cam.matrix_world = _matrix(cam)
    matrix = projection(kind)
    worst = 0.0
    for s in (-HALF, -1.3, 0.0, 2.1, HALF):
        for p in (0.0, 0.31, 0.77, 1.0):
            for z in (0.0, POSTER[1], 7.0):
                ndc = world_to_camera_view(scene, cam, Vector((-s, p * LENGTH, z)))
                u, v = project(matrix, s, p, z)
                worst = max(worst, abs(u - ndc.x * width), abs(v - (1 - ndc.y) * height))
    return worst


def meta(scene, kind):
    """Ce que le site doit savoir d'une caméra (track-<caméra>.json)."""
    layout = LAYOUTS[kind]
    error = check_projection(scene, kind)
    if error > 0.05:
        raise RuntimeError(f'projection {kind} : {error:.3f} px d’écart avec Blender')
    matrix = projection(kind)
    z0, z1 = banner_z(kind)
    half = layout['banner_half']
    face = FACE_Y / LENGTH
    rnd = lambda quad: [[round(x, 1), round(y, 1)] for x, y in quad]
    cam = camera_of(kind)
    # Ce qui doit rester visible quand le site cadre le rendu dans la page : le
    # tableau, les cinq couloirs à l'arrivée et un mètre de sol devant la ligne
    # (les reflets des affiches). Gauche, haut, droite, bas, en pixels du rendu.
    edge = HALF + 0.45
    focus = [max(0.0, project(matrix, -edge, 1.0, 0.0)[0]), project(matrix, 0.0, face, z1 + 0.15)[1],
             min(float(layout['size'][0]), project(matrix, edge, 1.0, 0.0)[0]), project(matrix, 0.0, 1.0 + 1.0 / LENGTH, 0.0)[1]]
    return {
        'kind': kind,
        'size': list(layout['size']),
        'focus': [round(value, 1) for value in focus],
        'matrix': [[round(value, 6) for value in row] for row in matrix],
        'lanes': [round(lane_s(lane), 4) for lane in range(LANES)],
        'laneWidth': LANE_W,
        'length': LENGTH,
        'poster': list(POSTER),
        'banner': rnd([project(matrix, -half, face, z1), project(matrix, half, face, z1),
                       project(matrix, half, face, z0), project(matrix, -half, face, z0)]),
        'stops': [[rnd(poster_quad(matrix, lane, stop / (STOPS - 1))) for stop in range(STOPS)] for lane in range(LANES)],
        'camera': {'location': [round(v, 4) for v in cam.location],
                   'rotation': [round(math.degrees(a), 4) for a in cam.rotation_euler],
                   'lens': round(cam.data.lens, 4), 'sensorWidth': cam.data.sensor_width,
                   'shiftX': round(cam.data.shift_x, 4)},
    }


# ─── Rendu ───────────────────────────────────────────────────────────────────

def settings(scene, kind, width=None, samples=SAMPLES):
    """Réglages de rendu d'une caméra ; `width` et `samples` réduits pour les essais."""
    full_w, full_h = LAYOUTS[kind]['size']
    width = width or full_w
    kit.setup_render(scene, width, round(width * full_h / full_w), samples, EXPOSURE)
    cycles = scene.cycles
    cycles.seed = SEED
    cycles.use_animated_seed = False
    cycles.volume_bounces = 1
    cycles.filter_width = 1.5
    cycles.adaptive_threshold = 0.012
    # Les reflets des projecteurs dans la piste font des lucioles : on les écrête un peu.
    cycles.sample_clamp_indirect = 12.0
    render = scene.render
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGB'
    render.image_settings.color_depth = '8'
    render.use_border = False
    render.dither_intensity = 1.0
    scene.view_settings.gamma = 1.0
    scene.view_settings.use_curve_mapping = False


def cards(scene, stops=(0, 6, 12)):
    """Cartons blancs debout aux positions données de chaque couloir : pour vérifier
    que les coins du JSON tombent bien sur des affiches rendues. render(cards=True) les montre."""
    coll = bpy.data.collections[NAME + '_Cards']
    for obj in list(coll.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    material = bpy.data.materials[NAME + '_Card']
    w, h = POSTER
    for lane in range(LANES):
        x = lane_x(lane)
        for stop in stops:
            y = LENGTH * stop / (STOPS - 1)
            kit.quad(f'Track_Card{lane}_{stop}', [(x + w / 2, y, h), (x - w / 2, y, h), (x - w / 2, y, 0.0), (x + w / 2, y, 0.0)],
                     material, collection=coll)


def write_meta(scene, kind, out_dir):
    """Écrit track-<caméra>.json seul : la taille d'une affiche ou le cadrage du
    site changent sans qu'il faille rendre l'image de nouveau."""
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f'track-{kind}.json')
    with open(path, 'w', encoding='utf-8') as handle:
        json.dump(meta(scene, kind), handle, ensure_ascii=False, indent=1)
    return path


def render(scene, kind, out_dir, width=None, samples=SAMPLES, name=None, cards=False):
    """Rend une caméra (`wide` ou `tall`) dans out_dir/track-<caméra>.png et écrit track-<caméra>.json.

    `width` et `samples` servent aux essais rapides ; `name` change le nom du
    fichier ; `cards` montre les cartons d'essai posés par cards().
    """
    if kind not in LAYOUTS:
        raise ValueError(f'caméra inconnue : {kind}')
    os.makedirs(out_dir, exist_ok=True)
    scene.camera = camera_of(kind)
    for other in LAYOUTS:
        hidden = other != kind
        for part in ('Gantry', 'Rig'):
            for obj in bpy.data.collections[f'{NAME}_{part}_{other}'].objects:
                obj.hide_render = hidden
    for obj in bpy.data.collections[NAME + '_Cards'].objects:
        obj.hide_render = not cards
    meta_path = write_meta(scene, kind, out_dir)
    settings(scene, kind, width, samples)
    path = os.path.join(out_dir, name or f'track-{kind}.png')
    scene.render.filepath = path
    started = time.time()
    bpy.ops.render.render(write_still=True, scene=scene.name)
    elapsed = time.time() - started
    print(f'RENDERED {kind} {scene.render.resolution_x}x{scene.render.resolution_y} '
          f'{scene.cycles.samples} éch. en {elapsed:.1f} s → {path} ; {meta_path}')
    return path


def report(scene, kind):
    """Positions utiles dans l'image entière (pixels), pour régler le cadrage."""
    layout = LAYOUTS[kind]
    width, height = layout['size']
    matrix = projection(kind)
    cam = camera_of(kind)

    def px(s, p, z):
        x, y = project(matrix, s, p, z)
        return f'({x:.0f}, {y:.0f})'
    lines = [f'{kind} {width}x{height} : focale {cam.data.lens:.1f} mm, inclinaison {90 - math.degrees(cam.rotation_euler.x):.2f}°, '
             f'écart de projection {check_projection(scene, kind):.4f} px']
    for label, p in (('départ', 0.0), ('milieu', 0.5), ('arrivée', 1.0)):
        quad = poster_quad(matrix, 2, p)
        lines.append(f'{label} : couloirs de {px(-HALF, p, 0)} à {px(HALF, p, 0)} ; affiche du milieu '
                     f'{quad[1][0] - quad[0][0]:.0f} × {quad[3][1] - quad[0][1]:.0f} px, haut à y = {quad[0][1]:.0f}')
    info = meta(scene, kind)
    lines.append(f'tableau : {info["banner"]}')
    z0, z1 = banner_z(kind)
    lines.append(f'tableau de z = {z0:.2f} à {z1:.2f} m ; jambes : {px(-layout["leg_x"], 1, 0)} et {px(layout["leg_x"], 1, 0)} ; '
                 f'haut du portique {px(0, 1, z1 + 0.8)}')
    print('\n'.join(lines))
