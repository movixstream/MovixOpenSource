"""Salle de 100 fauteuils vue depuis la scène : page « Ton temps » du Wrapped.

Le site montre le « top X % » du membre : X fauteuils s'allument un à un
dans une salle de 10 rangs de 10, dont le sien. Ce script tourne dans le
Blender ouvert de l'utilisateur, par le MCP « MCP for Blender ». Il construit
la salle dans sa propre scène `WR_Hall` (toutes ses données sont préfixées
`WR_Hall`, rien d'autre n'est touché) et la rend trois fois, même caméra :

- `off` : salle éteinte, presque neutre ; le site la teinte à la couleur de
  l'ambiance avec `mix-blend-mode: color`, seule sa luminance compte ;
- `lit` : la même, chaque fauteuil « allumé » (velours or, projecteur chaud
  juste au-dessus de lui) ; seuls les fauteuils changent ;
- `id` : en double taille, chaque fauteuil d'une couleur plate unique et
  tout le reste en noir ; encode.py en tire les pixels visibles de chaque
  fauteuil, rang de devant compris.

Dans Blender (chaque appel du MCP repart de zéro côté Python) :

    import sys, importlib
    sys.path.insert(0, r'<dépôt movix>\\brand\\wrapped-hall')
    import hall; importlib.reload(hall)
    scene = hall.reset()     # scène WR_Hall vide (seules les données WR_Hall sont effacées)
    hall.build(scene)
    hall.render(scene, 'off', r'<dépôt movix>\\work\\wrapped-hall')

Repères : X vers la droite de l'image, Y vers le fond de la salle (la caméra
regarde vers +Y), Z en haut. Le sol du premier rang est à z = 0, la caméra à
y = 0. Rang 0 = le plus près de la scène, rang 9 = le dernier ; colonne 0 =
le fauteuil le plus à gauche de l'image ; l'allée passe entre les colonnes 4
et 5.

Pourquoi ce point de vue : dans une image 4:5 où le premier rang occupe
85 % de la largeur et le haut du dernier rang tombe à 15 % du haut, une
salle aux gradins ordinaires ne remplit que le milieu du cadre. Les gradins
montent donc de plus en plus fort vers le fond (comme dans un amphithéâtre,
pour garder la vue sur l'écran), et la scène est haute et profonde : l'œil
est à 1,60 m au-dessus de son plancher, mais à 5 m au-dessus du sol du
premier rang et à 13 m de lui. Le bord de scène cache la fosse et le pied du
premier rang.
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

NAME = 'WR_Hall'                 # préfixe de toutes nos données, et nom de la scène
WIDTH, HEIGHT = 1600, 2000       # rendus off et lit (l'image id est en double taille)
ID_SCALE = 2
SAMPLES = 384
EXPOSURE = 0.0
SEED = 7

# ─── Salle ───────────────────────────────────────────────────────────────────

ROWS, COLUMNS, PER_BLOCK = 10, 10, 5
PITCH = 0.56                     # entraxe de deux fauteuils voisins
AISLE = 1.10                     # largeur libre de l'allée centrale
ROW_DEPTH = 1.10                 # profondeur d'un gradin
# Contremarches du rang i au rang i + 1 : elles grandissent vers le fond.
RISERS = tuple(round(0.50 + (0.85 - 0.50) * i / 8, 3) for i in range(ROWS - 1))
Z_ROWS = tuple(sum(RISERS[:r]) for r in range(ROWS))
Y_ROW0 = 13.0                    # milieu du premier rang, à 13 m de la caméra
Y_ROWS = tuple(Y_ROW0 + r * ROW_DEPTH for r in range(ROWS))
TREAD_FRONT, TREAD_BACK = -0.62, 0.48   # bornes d'un gradin autour du milieu du rang
STANDARD = 0.03                  # demi-épaisseur des joues entre fauteuils
INNER = AISLE / 2 + STANDARD     # axe de la joue côté allée
BLOCK_OUT = INNER + PER_BLOCK * PITCH + STANDARD   # bord extérieur d'un bloc de 5
SIDE_AISLE = 1.25
HALL = BLOCK_OUT + SIDE_AISLE    # demi-largeur intérieure de la salle
Y_BACK_WALL = Y_ROWS[-1] + TREAD_BACK + 1.30       # allée transversale derrière le dernier rang
CEILING = Z_ROWS[-1] + 4.0

STAGE_Z = 3.4                    # plancher de scène, au-dessus du sol du premier rang
EYE = Vector((0.0, 0.0, STAGE_Z + 1.6))
FILL = 0.85                      # largeur du premier rang dans l'image
TOP_PX = 300                     # haut du dossier du dernier rang, en pixels depuis le haut
SCREEN_Y, SCREEN_W, SCREEN_BOTTOM = -2.6, 11.0, STAGE_Z + 2.2   # le faisceau passe au-dessus de la caméra
SCREEN_H = SCREEN_W / 2.35
SCREEN_POWER = 1300.0            # lueur de l'écran (W)
FILL_POWER = 380.0               # lueur renvoyée par le plafond, sur les fauteuils seulement (W)
FOOT_GLOW = 1.5                  # lueur de chaque lampe de la rampe sur le plancher (W)
STEP_GLOW = 0.35                 # lueur de chaque lumière de marche sur la marche du dessous (W)
# Passe lit : velours or éclairé par un projecteur chaud au-dessus de chaque fauteuil.
LIT_SPOT = 500.0                 # puissance de chaque projecteur (W)
LIT_SPOT_COLOR = (1.0, 0.8, 0.3)
LIT_COLOR = '#f0c44c'            # couleur du velours or
LIT_SHEEN = (1.0, 0.75, 0.4)     # teinte de son lustre
LIT_EMISSION = '#e89a30'         # sa lueur propre…
LIT_GLOW = 0.1                   # … et son intensité
LIT_NAP = (0.55, 1.6)            # poil plus marqué qu'éteint

BACK_TILT = 14.0                 # inclinaison du dossier vers le fond
BACK_BASE = Vector((0.0, 0.15, 0.50))   # bas du dossier, dans le repère du fauteuil


def back_point(h, depth=0.0):
    """Point du dossier (repère du fauteuil) : `h` le long du dossier incliné,
    `depth` vers l'avant, c'est-à-dire vers la scène."""
    a = math.radians(BACK_TILT)
    return BACK_BASE + Vector((0.0, math.sin(a), math.cos(a))) * h + Vector((0.0, -math.cos(a), math.sin(a))) * depth


# Point d'ancrage d'un fauteuil (repère du fauteuil) : milieu du haut du dossier (haut de la coque).
SEAT_TOP = back_point(0.70, -0.045)


def seat_x(column):
    """Abscisse du milieu d'un fauteuil (colonne 0 à gauche de l'image)."""
    if column < PER_BLOCK:
        return -(INNER + PITCH / 2 + (PER_BLOCK - 1 - column) * PITCH)
    return INNER + PITCH / 2 + (column - PER_BLOCK) * PITCH


def seat_color(index):
    """Couleur d'identité sRGB (0-255) du fauteuil `index` = rang × 10 + colonne.

    100 couleurs bien séparées (5 × 5 × 4 niveaux), toutes loin du noir.
    """
    r, g, b = index // 20, (index // 4) % 5, index % 4
    return (48 + 51 * r, 48 + 51 * g, 56 + 66 * b)


def lin(value):
    """Couleur sRGB (« #rrggbb » ou triplet 0-255) en valeurs linéaires (celles de Blender)."""
    if isinstance(value, str):
        value = value.lstrip('#')
        value = [int(value[i:i + 2], 16) for i in (0, 2, 4)]
    out = []
    for c in value:
        c /= 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


# ─── Scène ───────────────────────────────────────────────────────────────────

def reset():
    """Scène `WR_Hall` vide. N'efface que les données dont le nom commence par WR_Hall."""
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


def show(scene):
    """Affiche la scène dans la fenêtre de Blender (l'outil `look` du MCP la regarde)."""
    for window in bpy.context.window_manager.windows:
        window.scene = scene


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


def hall_objects(scene):
    root = bpy.data.collections.get(NAME)
    return list(_walk(root)) if root else []


# ─── Matières ────────────────────────────────────────────────────────────────

def _bsdf(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def velvet(name, color, sheen_tint, emission=None, strength=0.0, nap=(0.62, 1.5)):
    """Velours : lustre (sheen) sur les arrondis, fin relief, et une petite
    variation de teinte d'un fauteuil à l'autre (usure, lots de tissu).

    `nap` imite le poil : vu de face on regarde dans le poil (plus sombre),
    vu en biais on voit le flanc des fibres (plus clair). Le lustre de
    Principled seul reste trop discret à cette distance. Des marbrures
    douces (poil couché par endroits) cassent l'aspect de mousse lisse ; le
    reflet spéculaire est faible, comme sur un tissu."""
    material = kit.principled(name, color, rough=0.8, sheen=1.0, sheen_tint=sheen_tint,
                              emission=emission, strength=strength)
    kit.add_noise_bump(material, 320, 0.07)
    tree = material.node_tree
    bsdf = _bsdf(material)
    bsdf.inputs['Sheen Roughness'].default_value = 0.3
    bsdf.inputs['Specular IOR Level'].default_value = 0.25

    def multiply(a, b):
        node = tree.nodes.new('ShaderNodeMath')
        node.operation = 'MULTIPLY'
        tree.links.new(a, node.inputs[0])
        tree.links.new(b, node.inputs[1])
        return node.outputs['Value']

    info = tree.nodes.new('ShaderNodeObjectInfo')
    spread = tree.nodes.new('ShaderNodeMapRange')
    spread.inputs['To Min'].default_value = 0.92
    spread.inputs['To Max'].default_value = 1.05
    tree.links.new(info.outputs['Random'], spread.inputs['Value'])
    weight = tree.nodes.new('ShaderNodeLayerWeight')
    weight.inputs['Blend'].default_value = 0.4
    pile = tree.nodes.new('ShaderNodeMapRange')
    pile.inputs['To Min'].default_value = nap[0]
    pile.inputs['To Max'].default_value = nap[1]
    tree.links.new(weight.outputs['Facing'], pile.inputs['Value'])
    coords = tree.nodes.new('ShaderNodeTexCoord')
    marble = tree.nodes.new('ShaderNodeTexNoise')
    marble.inputs['Scale'].default_value = 12.0
    marble.inputs['Detail'].default_value = 3.0
    marble.inputs['Roughness'].default_value = 0.6
    tree.links.new(coords.outputs['Object'], marble.inputs['Vector'])
    crush = tree.nodes.new('ShaderNodeMapRange')
    crush.inputs['From Min'].default_value = 0.35
    crush.inputs['From Max'].default_value = 0.65
    crush.inputs['To Min'].default_value = 0.91
    crush.inputs['To Max'].default_value = 1.08
    tree.links.new(marble.outputs['Fac'], crush.inputs['Value'])
    factor = multiply(multiply(spread.outputs['Result'], pile.outputs['Result']), crush.outputs['Result'])
    tint = tree.nodes.new('ShaderNodeVectorMath')
    tint.operation = 'SCALE'
    tint.inputs[0].default_value = color
    tree.links.new(factor, tint.inputs['Scale'])
    tree.links.new(tint.outputs['Vector'], bsdf.inputs['Base Color'])
    return material


def flat_emission(name, from_object=False, color=(0, 0, 0)):
    """Émission plate : couleur de l'objet (passe id) ou couleur fixe (noir)."""
    material = bpy.data.materials.new(kit.PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    emit = tree.nodes.new('ShaderNodeEmission')
    emit.inputs['Strength'].default_value = 1.0
    emit.inputs['Color'].default_value = (*color, 1)
    if from_object:
        info = tree.nodes.new('ShaderNodeObjectInfo')
        tree.links.new(info.outputs['Color'], emit.inputs['Color'])
    tree.links.new(emit.outputs['Emission'], output.inputs['Surface'])
    return material


def stage_planks(name):
    """Plancher de scène : lames de bois sombre verni, dans l'axe de la salle."""
    material = kit.principled(name, (0.04, 0.024, 0.014), rough=0.3, coat=0.5)
    tree = material.node_tree
    bsdf = _bsdf(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    mapping = tree.nodes.new('ShaderNodeMapping')
    mapping.inputs['Rotation'].default_value = (0.0, 0.0, math.radians(90))
    tree.links.new(coords.outputs['Object'], mapping.inputs['Vector'])
    brick = tree.nodes.new('ShaderNodeTexBrick')
    brick.offset = 0.37
    brick.offset_frequency = 1
    brick.inputs['Scale'].default_value = 1.0
    brick.inputs['Brick Width'].default_value = 2.4
    brick.inputs['Row Height'].default_value = 0.125
    brick.inputs['Mortar Size'].default_value = 0.0035
    brick.inputs['Mortar Smooth'].default_value = 0.3
    brick.inputs['Bias'].default_value = 0.0
    brick.inputs['Color1'].default_value = (0.07, 0.04, 0.022, 1)
    brick.inputs['Color2'].default_value = (0.045, 0.027, 0.015, 1)
    brick.inputs['Mortar'].default_value = (0.004, 0.003, 0.002, 1)
    tree.links.new(mapping.outputs['Vector'], brick.inputs['Vector'])
    # Fil du bois : un bruit étiré le long des lames.
    stretch = tree.nodes.new('ShaderNodeMapping')
    stretch.inputs['Scale'].default_value = (0.8, 40.0, 1.0)
    tree.links.new(mapping.outputs['Vector'], stretch.inputs['Vector'])
    grain = tree.nodes.new('ShaderNodeTexNoise')
    grain.inputs['Scale'].default_value = 3.0
    grain.inputs['Detail'].default_value = 6.0
    tree.links.new(stretch.outputs['Vector'], grain.inputs['Vector'])
    shade = tree.nodes.new('ShaderNodeMapRange')
    shade.inputs['To Min'].default_value = 0.7
    shade.inputs['To Max'].default_value = 1.25
    tree.links.new(grain.outputs['Fac'], shade.inputs['Value'])
    mix = tree.nodes.new('ShaderNodeVectorMath')
    mix.operation = 'SCALE'
    tree.links.new(brick.outputs['Color'], mix.inputs[0])
    tree.links.new(shade.outputs['Result'], mix.inputs['Scale'])
    tree.links.new(mix.outputs['Vector'], bsdf.inputs['Base Color'])
    rough = tree.nodes.new('ShaderNodeMapRange')
    rough.inputs['To Min'].default_value = 0.42
    rough.inputs['To Max'].default_value = 0.26
    tree.links.new(grain.outputs['Fac'], rough.inputs['Value'])
    tree.links.new(rough.outputs['Result'], bsdf.inputs['Roughness'])
    return material


def materials():
    """Toutes les matières, par rôle."""
    m = {}
    # Velours éteint : gris-beige moyen-clair, presque neutre.
    m['velvet'] = velvet('Hall_Velvet', lin('#b4aa9c'), (1.0, 0.98, 0.94))
    # Velours allumé : or chaud, avec une légère lueur propre. Couleurs très
    # saturées à l'entrée : AgX pâlit les tons clairs, et ressort des milieux
    # proches de #f4cc83 (voir LIT_*).
    m['velvet_lit'] = velvet('Hall_VelvetLit', lin(LIT_COLOR), LIT_SHEEN,
                             emission=lin(LIT_EMISSION), strength=LIT_GLOW, nap=LIT_NAP)
    m['seat_id'] = flat_emission('Hall_SeatID', from_object=True)
    m['black'] = flat_emission('Hall_Black')
    m['frame'] = kit.principled('Hall_Frame', (0.016, 0.012, 0.010), rough=0.32, coat=0.3)
    arm = kit.principled('Hall_Armrest', (0.07, 0.036, 0.018), rough=0.3, coat=0.35)
    m['armrest'] = kit.add_color_variation(arm, (0.055, 0.028, 0.014), (0.085, 0.045, 0.022), 30)
    carpet = kit.principled('Hall_Carpet', (0.02, 0.02, 0.022), rough=1.0, sheen=0.35)
    m['carpet'] = kit.add_noise_bump(carpet, 260, 0.2)
    aisle = kit.principled('Hall_AisleCarpet', (0.03, 0.029, 0.031), rough=1.0, sheen=0.35)
    kit.add_noise_bump(aisle, 260, 0.2)
    m['aisle'] = kit.add_color_variation(aisle, (0.024, 0.023, 0.025), (0.04, 0.038, 0.04), 9)
    m['nosing'] = kit.principled('Hall_Nosing', (0.13, 0.105, 0.08), rough=0.45, metal=1.0)
    m['step_led'] = kit.emissive('Hall_StepLed', (1.0, 0.7, 0.42), 4.5)
    wall = kit.principled('Hall_Wall', (0.016, 0.016, 0.018), rough=0.95, sheen=0.5)
    m['wall'] = kit.add_noise_bump(wall, 180, 0.12)
    m['batten'] = kit.principled('Hall_Batten', (0.026, 0.018, 0.013), rough=0.4, coat=0.2)
    m['ceiling'] = kit.principled('Hall_Ceiling', (0.008, 0.008, 0.009), rough=0.95)
    m['stage'] = stage_planks('Hall_Stage')
    m['stage_lip'] = kit.principled('Hall_StageLip', (0.022, 0.013, 0.008), rough=0.22, coat=0.5)
    m['stage_face'] = kit.principled('Hall_StageFace', (0.006, 0.006, 0.007), rough=0.9, sheen=0.3)
    m['brass'] = kit.principled('Hall_Brass', (0.78, 0.56, 0.32), rough=0.3, metal=1.0)
    m['foot_bulb'] = kit.emissive('Hall_FootBulb', (1.0, 0.56, 0.26), 4.0)
    m['booth_wall'] = kit.principled('Hall_BoothWall', (0.32, 0.24, 0.17), rough=0.9)
    m['booth_dark'] = kit.principled('Hall_BoothDark', (0.012, 0.012, 0.013), rough=0.45, metal=0.3)
    m['lens'] = kit.emissive('Hall_Lens', (0.9, 0.95, 1.0), 40.0)
    m['sconce_glow'] = kit.emissive('Hall_SconceGlow', (1.0, 0.66, 0.38), 4.0)
    m['door'] = kit.principled('Hall_Door', (0.012, 0.012, 0.013), rough=0.5)
    m['exit'] = kit.emissive('Hall_Exit', (0.12, 0.85, 0.42), 0.9)
    return m


# ─── Géométrie : pavés arrondis (fauteuils) ─────────────────────────────────

def _axis_coords(half, radius, steps, inner):
    flat = max(half - radius, 0.0)
    band = [flat + radius * math.tan(math.radians(45.0 * i / steps)) for i in range(steps + 1)]
    middle = [-flat + 2 * flat * (i + 1) / (inner + 1) for i in range(inner)] if flat > 1e-6 else []
    out = []
    for c in [-b for b in reversed(band)] + middle + band:
        if not out or abs(c - out[-1]) > 1e-7:
            out.append(c)
    return out


def rounded_box(bm, half, radius, center, tilt_deg=0.0, puff=None, steps=4, inner=(3, 3, 3), mat_index=0):
    """Pavé aux arêtes arrondies (pavé + boule de rayon `radius`), gonflé au besoin.

    `half` : demi-dimensions ; `puff` : {'+z': 0.02, '-y': 0.01, …}, bombé au
    milieu de ces faces, comme un coussin rembourré ; `tilt_deg` : rotation
    autour de X (positif = le haut part vers +Y, vers le fond de la salle).
    """
    puff = puff or {}
    radius = min(radius, *[h * 0.98 for h in half])
    coords = [_axis_coords(h, radius, steps, n) for h, n in zip(half, inner)]
    sizes = [len(c) for c in coords]
    matrix = Matrix.Translation(Vector(center)) @ Matrix.Rotation(math.radians(-tilt_deg), 4, 'X')
    made = {}

    def vert(ijk):
        if ijk in made:
            return made[ijk]
        p = Vector([coords[a][ijk[a]] for a in range(3)])
        q = Vector([max(-(half[a] - radius), min(half[a] - radius, p[a])) for a in range(3)])
        d = p - q
        pos = q + d.normalized() * radius if d.length > 1e-9 else q.copy()
        for axis in range(3):
            for sign, key in ((1, '+'), (-1, '-')):
                amount = puff.get(key + 'xyz'[axis], 0.0)
                if amount and sign * p[axis] >= half[axis] - 1e-9:
                    weight = 1.0
                    for other in range(3):
                        if other != axis:
                            t = p[other] / half[other]
                            weight *= max(0.0, 1.0 - t * t)
                    pos[axis] += sign * amount * weight
        made[ijk] = bm.verts.new(matrix @ pos)
        return made[ijk]

    faces = []
    for axis in range(3):
        a1, a2 = [a for a in range(3) if a != axis]
        for end in (0, sizes[axis] - 1):
            for i in range(sizes[a1] - 1):
                for j in range(sizes[a2] - 1):
                    quad = []
                    for di, dj in ((0, 0), (1, 0), (1, 1), (0, 1)):
                        ijk = [0, 0, 0]
                        ijk[axis], ijk[a1], ijk[a2] = end, i + di, j + dj
                        quad.append(vert(tuple(ijk)))
                    face = bm.faces.new(quad)
                    face.material_index = mat_index
                    face.smooth = True
                    faces.append(face)
    bmesh.ops.recalc_face_normals(bm, faces=faces)
    return faces


def seat_pad_mesh():
    """Un fauteuil tourné vers la scène (−Y), sans ses joues.

    Matière 0 : le velours (assise rembourrée, dossier en trois coussins
    piqués : reins, dos, tête) ; c'est lui seul qui « s'allume ». Matière 1 :
    la coque sombre qui tient le dossier ; elle dépasse un peu sur les côtés
    et en haut, et sépare ainsi chaque fauteuil de ses voisins.
    """
    mesh = bpy.data.meshes.new(NAME + '_SeatPadMesh')
    bm = bmesh.new()
    rounded_box(bm, (0.243, 0.24, 0.065), 0.048, (0.0, -0.075, 0.455), tilt_deg=4.0,
                puff={'+z': 0.024, '-y': 0.014}, inner=(4, 4, 1), mat_index=0)
    for h0, h1, thick, puff in ((0.0, 0.25, 0.066, {'-y': 0.02}),
                                (0.235, 0.47, 0.066, {'-y': 0.02}),
                                (0.455, 0.67, 0.07, {'-y': 0.018, '+z': 0.012})):
        half_h = (h1 - h0) / 2
        rounded_box(bm, (0.236, thick, half_h), min(0.05, half_h * 0.9), back_point((h0 + h1) / 2),
                    tilt_deg=BACK_TILT, puff=puff, inner=(4, 1, 2), mat_index=0)
    rounded_box(bm, (0.258, 0.055, 0.365), 0.04, back_point(0.335, -0.045), tilt_deg=BACK_TILT,
                inner=(3, 1, 3), mat_index=1)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


def ellipsoid(name, radii, loc, material, collection):
    """Petit ellipsoïde lisse (globe de lampe)."""
    mesh = bpy.data.meshes.new(kit.PREFIX + name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=12, radius=1.0)
    bmesh.ops.scale(bm, vec=Vector(radii), verts=bm.verts)
    for face in bm.faces:
        face.smooth = True
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(kit.PREFIX + name, mesh)
    collection.objects.link(obj)
    obj.location = loc
    mesh.materials.append(material)
    return obj


def block_frame_mesh():
    """Joues et accoudoirs d'un bloc de 5 fauteuils (6 joues, centrées sur le bloc).

    Matière 0 : joues laquées ; matière 1 : accoudoirs en noyer.
    """
    mesh = bpy.data.meshes.new(NAME + '_BlockFrameMesh')
    bm = bmesh.new()
    for k in range(PER_BLOCK + 1):
        x = (k - PER_BLOCK / 2) * PITCH
        end = k in (0, PER_BLOCK)
        half = (STANDARD + (0.006 if end else 0.0), 0.31 if end else 0.30, 0.335 if end else 0.31)
        rounded_box(bm, half, 0.022, (x, -0.03, half[2]), steps=3, inner=(1, 3, 3), mat_index=0)
        rounded_box(bm, (0.042, 0.27, 0.022), 0.02, (x, -0.05, 2 * half[2] + 0.012), steps=3,
                    inner=(1, 3, 1), puff={'+z': 0.004}, mat_index=1)
    bm.to_mesh(mesh)
    bm.free()
    return mesh


# ─── Construction ────────────────────────────────────────────────────────────

def _stage_edge_y():
    """Bord de scène : la ligne de l'œil qui l'effleure tombe au pied de l'assise du rang 0."""
    target = Vector((0.0, Y_ROWS[0] - 0.31, 0.22))
    lip = STAGE_Z + 0.03
    return EYE.y + (target.y - EYE.y) * (EYE.z - lip) / (EYE.z - target.z)


def frame_camera(cam):
    """Inclinaison et focale : rang 0 sur FILL de la largeur, haut du rang 9 à TOP_PX."""
    edge = Vector((BLOCK_OUT, Y_ROWS[0] - 0.05, 0.64))
    top = Vector((0.0, Y_ROWS[-1], Z_ROWS[-1])) + SEAT_TOP
    target_x = WIDTH * FILL / 2
    best = None
    for k in range(-3000, 1):
        pitch = math.radians(k / 100)
        fwd = Vector((0.0, math.cos(pitch), math.sin(pitch)))
        up = Vector((0.0, -math.sin(pitch), math.cos(pitch)))
        f = target_x * (edge - EYE).dot(fwd) / (edge.x - EYE.x)
        rel = top - EYE
        v = HEIGHT / 2 - rel.dot(up) / rel.dot(fwd) * f
        if best is None or abs(v - TOP_PX) < best[0]:
            best = (abs(v - TOP_PX), pitch, f)
    _, pitch, f = best
    cam.location = EYE
    cam.rotation_euler = (math.pi / 2 + pitch, 0.0, 0.0)
    cam.data.sensor_fit = 'HORIZONTAL'
    cam.data.sensor_width = 36.0
    cam.data.lens = f * cam.data.sensor_width / WIDTH
    return math.degrees(pitch), cam.data.lens


def _steps(name, zone, r, m, coll, lights=(-1, 1), lamps=None):
    """Marches d'une allée dans le gradin r (de Z_ROWS[r] à Z_ROWS[r + 1]).

    `zone` = (x0, x1). Chaque marche a un nez de bronze sombre et de petites
    lumières sur sa contremarche, près des bords de l'allée listés dans
    `lights` (−1 : bord gauche, 1 : bord droit). Avec `lamps` (collection),
    chaque lumière éclaire aussi un peu la marche du dessous.
    """
    x0, x1 = zone
    y_front = Y_ROWS[r] + TREAD_FRONT
    y_back = Y_ROWS[r] + TREAD_BACK
    riser = RISERS[r]
    n = max(1, math.ceil(riser / 0.205 - 1e-6))
    width = x1 - x0
    cx = (x0 + x1) / 2
    fronts = []
    for k in range(1, n):
        y0 = y_front + k * ROW_DEPTH / n
        top = Z_ROWS[r] + k * riser / n
        kit.box(f'{name}Step{r}_{k}', (width, y_back - y0, top - Z_ROWS[r]),
                (cx, (y0 + y_back) / 2, (top + Z_ROWS[r]) / 2), m['aisle'], collection=coll)
        fronts.append((y0, top))
    fronts.append((y_back, Z_ROWS[r + 1]))   # la contremarche du gradin suivant
    for y0, top in fronts:
        kit.box(f'{name}Nose{r}_{y0:.2f}', (width - 0.02, 0.03, 0.012), (cx, y0 + 0.012, top - 0.005),
                m['nosing'], collection=coll)
        for side in lights:
            x = cx + side * (width / 2 - 0.11)
            kit.box(f'{name}Led{r}_{y0:.2f}_{side}', (0.055, 0.006, 0.016),
                    (x, y0 - 0.003, top - 0.045), m['step_led'], collection=coll)
            # La petite flaque de lumière que la lampe pose sur la marche du dessous.
            if lamps is not None:
                kit.spot_light(f'{name}LedGlow{r}_{y0:.2f}_{side}', (x, y0 - 0.012, top - 0.04),
                               (x, y0 - 0.3, top - 0.25), STEP_GLOW, 80, 0.8, (1.0, 0.7, 0.42), 0.01,
                               collection=lamps)


def build(scene):
    """Construit toute la salle dans `scene` (supposée vide : appeler reset() avant)."""
    started = time.time()
    rng = random.Random(SEED)
    root = bpy.data.collections.new(NAME)
    scene.collection.children.link(root)
    arch = _collection(NAME + '_Architecture', root)
    seats_coll = _collection(NAME + '_Seats', root)
    frames_coll = _collection(NAME + '_SeatFrames', root)
    seat_lights = _collection(NAME + '_SeatLights', root)
    lights = _collection(NAME + '_Lights', root)
    volumes = _collection(NAME + '_Volumes', root)
    m = materials()
    y_edge = _stage_edge_y()

    # Mondes : nuit presque noire, et noir pur pour la passe id.
    for world_name, color in ((NAME + '_World', (0.0008, 0.0009, 0.0012)), (NAME + '_WorldID', (0, 0, 0))):
        world = bpy.data.worlds.new(world_name)
        background = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
        background.inputs['Color'].default_value = (*color, 1)
        background.inputs['Strength'].default_value = 1.0
    scene.world = bpy.data.worlds[NAME + '_World']

    # ── Gradins : un pavé plein par rang, d'un mur à l'autre.
    for r in range(ROWS):
        y0 = Y_ROWS[r] + TREAD_FRONT
        y1 = Y_ROWS[r] + TREAD_BACK if r < ROWS - 1 else Y_BACK_WALL + 0.2
        z = Z_ROWS[r]
        kit.box(f'Hall_Tread{r}', (2 * HALL + 0.4, y1 - y0, z + 1.0), (0, (y0 + y1) / 2, (z - 1.0) / 2),
                m['carpet'], collection=arch)
    # Fosse entre la scène et le premier rang (cachée par le bord de scène).
    pit_back = Y_ROWS[0] + TREAD_FRONT
    kit.box('Hall_Pit', (2 * HALL + 0.4, pit_back - y_edge + 0.5, 1.0), (0, (pit_back + y_edge - 0.5) / 2, -0.5),
            m['carpet'], collection=arch)
    # Moquette plus claire dans les allées, puis leurs marches.
    zones = {'Mid': (-AISLE / 2, AISLE / 2), 'Left': (-HALL, -BLOCK_OUT), 'Right': (BLOCK_OUT, HALL)}
    for zone_name, (x0, x1) in zones.items():
        for r in range(ROWS):
            y0 = Y_ROWS[r] + TREAD_FRONT
            y1 = Y_ROWS[r] + TREAD_BACK
            kit.box(f'Hall_{zone_name}Floor{r}', (x1 - x0, y1 - y0, 0.004),
                    ((x0 + x1) / 2, (y0 + y1) / 2, Z_ROWS[r] + 0.002), m['aisle'], collection=arch)
        # Allées latérales : lumières du seul côté des fauteuils.
        sides = {'Mid': (-1, 1), 'Left': (1,), 'Right': (-1,)}[zone_name]
        for r in range(ROWS - 1):
            _steps(f'Hall_{zone_name}', (x0, x1), r, m, arch, sides, lights)

    # ── Fauteuils : garniture (un objet par fauteuil) et joues (un objet par bloc).
    pad_mesh = seat_pad_mesh()
    pad_mesh.materials.append(m['velvet'])
    pad_mesh.materials.append(m['frame'])
    frame_mesh = block_frame_mesh()
    frame_mesh.materials.append(m['frame'])
    frame_mesh.materials.append(m['armrest'])
    block_mid = INNER + PER_BLOCK * PITCH / 2
    for r in range(ROWS):
        for side in (-1, 1):
            obj = bpy.data.objects.new(f'{NAME}_Frame{r}_{side}', frame_mesh)
            frames_coll.objects.link(obj)
            obj.location = (side * block_mid, Y_ROWS[r], Z_ROWS[r])
        for c in range(COLUMNS):
            obj = bpy.data.objects.new(f'{NAME}_Seat{r}_{c}', pad_mesh)
            seats_coll.objects.link(obj)
            obj.location = (seat_x(c), Y_ROWS[r] + rng.uniform(-0.006, 0.006), Z_ROWS[r])
            obj.rotation_euler = (0.0, 0.0, math.radians(rng.uniform(-0.5, 0.5)))
            index = r * COLUMNS + c
            obj.color = (*lin(seat_color(index)), 1.0)
            obj['hall_seat'] = index
            obj['hall_row'] = r
            obj['hall_column'] = c

    # ── Murs, fond, plafond.
    length = Y_BACK_WALL - y_edge + 1.0
    mid_y = (Y_BACK_WALL + y_edge - 1.0) / 2
    for side in (-1, 1):
        kit.box(f'Hall_Wall{side}', (0.2, length, CEILING + 1.2), (side * (HALL + 0.1), mid_y, (CEILING - 1.0) / 2),
                m['wall'], collection=arch)
        y = y_edge + 0.8
        while y < Y_BACK_WALL - 0.3:
            kit.box(f'Hall_Batten{side}_{y:.1f}', (0.05, 0.07, CEILING + 1.0), (side * (HALL - 0.025), y, (CEILING - 1.0) / 2),
                    m['batten'], bevel=0.008, collection=arch)
            y += 1.45
        # Appliques douces : abat-jour de laiton, lueur chaude, halo vers le haut et le bas.
        for k, r in enumerate((3, 6, 9)):
            y = Y_ROWS[r] - 0.3
            base = Vector((side * (HALL - 0.09), y, Z_ROWS[r] + 2.5))
            kit.box(f'Hall_SconcePlate{side}_{k}', (0.025, 0.16, 0.3), base + Vector((side * 0.07, 0, 0)), m['brass'],
                    bevel=0.006, collection=arch)
            glow = kit.cylinder(f'Hall_SconceGlow{side}_{k}', 0.06, 0.22, base, m['sconce_glow'], verts=24, collection=arch)
            glow.visible_shadow = False
            kit.spot_light(f'Hall_SconceUp{side}_{k}', base + Vector((-side * 0.08, 0, 0.16)),
                           base + Vector((side * 0.2, 0, 3.0)), 30, 100, 0.9, (1.0, 0.68, 0.4), 0.06, collection=lights)
            kit.spot_light(f'Hall_SconceDown{side}_{k}', base + Vector((-side * 0.08, 0, -0.16)),
                           base + Vector((side * 0.15, 0, -3.0)), 14, 90, 0.9, (1.0, 0.68, 0.4), 0.06, collection=lights)
    kit.box('Hall_Ceiling', (2 * HALL + 0.4, length, 0.2), (0, mid_y, CEILING + 0.1), m['ceiling'], collection=arch)

    # Mur du fond, percé de la fenêtre de la cabine de projection.
    win_z, win_w, win_h = Z_ROWS[-1] + 2.85, 1.3, 0.52
    wall_y = Y_BACK_WALL + 0.1
    bottom = Z_ROWS[-1] - 0.5
    kit.box('Hall_BackL', (HALL + 0.2 - win_w / 2, 0.2, CEILING - bottom),
            (-(HALL + 0.2 + win_w / 2) / 2, wall_y, (CEILING + bottom) / 2), m['wall'], collection=arch)
    kit.box('Hall_BackR', (HALL + 0.2 - win_w / 2, 0.2, CEILING - bottom),
            ((HALL + 0.2 + win_w / 2) / 2, wall_y, (CEILING + bottom) / 2), m['wall'], collection=arch)
    kit.box('Hall_BackB', (win_w, 0.2, win_z - win_h / 2 - bottom), (0, wall_y, (win_z - win_h / 2 + bottom) / 2),
            m['wall'], collection=arch)
    kit.box('Hall_BackT', (win_w, 0.2, CEILING - win_z - win_h / 2), (0, wall_y, (CEILING + win_z + win_h / 2) / 2),
            m['wall'], collection=arch)
    kit.box('Hall_WinSill', (win_w + 0.16, 0.26, 0.05), (0, Y_BACK_WALL - 0.02, win_z - win_h / 2 - 0.025),
            m['batten'], bevel=0.008, collection=arch)
    # La cabine : murs chauds éclairés, projecteur sombre dont l'objectif luit.
    booth_y0, booth_y1 = Y_BACK_WALL + 0.2, Y_BACK_WALL + 3.2
    by = (booth_y0 + booth_y1) / 2
    kit.box('Hall_BoothBack', (4.0, 0.2, 3.2), (0, booth_y1 + 0.1, win_z), m['booth_wall'], collection=arch)
    kit.box('Hall_BoothFloor', (4.0, 3.0, 0.2), (0, by, win_z - 1.3), m['booth_dark'], collection=arch)
    kit.box('Hall_BoothCeil', (4.0, 3.0, 0.2), (0, by, win_z + 1.4), m['booth_wall'], collection=arch)
    for side in (-1, 1):
        kit.box(f'Hall_BoothSide{side}', (0.2, 3.0, 3.2), (side * 2.0, by, win_z), m['booth_wall'], collection=arch)
    proj_y = Y_BACK_WALL + 1.35
    kit.box('Hall_ProjBody', (0.55, 1.0, 0.55), (0.05, proj_y + 0.35, win_z - 0.08), m['booth_dark'], bevel=0.03,
            collection=arch)
    kit.box('Hall_ProjFoot', (0.4, 0.5, 1.0), (0.05, proj_y + 0.4, win_z - 0.85), m['booth_dark'], collection=arch)
    barrel = kit.cylinder('Hall_ProjBarrel', 0.075, 0.32, (0.05, proj_y - 0.3, win_z - 0.05), m['booth_dark'],
                          rot=(90, 0, 0), verts=32, collection=arch)
    lens = kit.cylinder('Hall_ProjLens', 0.06, 0.01, (0.05, proj_y - 0.465, win_z - 0.05), m['lens'], rot=(90, 0, 0),
                        verts=32, collection=arch)
    lens.visible_shadow = False
    barrel.visible_shadow = True
    kit.area_light('Hall_BoothLamp', (0, by + 0.3, win_z + 1.25), (0, by + 0.3, win_z), 260, (1.6, 1.2),
                   (1.0, 0.66, 0.4), collection=lights)
    # Portes de sortie au fond des allées latérales, petit panneau au-dessus.
    for side in (-1, 1):
        x = side * (BLOCK_OUT + SIDE_AISLE / 2)
        kit.box(f'Hall_Door{side}', (1.0, 0.06, 2.1), (x, Y_BACK_WALL - 0.03, Z_ROWS[-1] + 1.05), m['door'],
                bevel=0.01, collection=arch)
        kit.box(f'Hall_Exit{side}', (0.32, 0.05, 0.13), (x, Y_BACK_WALL - 0.04, Z_ROWS[-1] + 2.35), m['exit'],
                bevel=0.008, collection=arch)

    # ── Scène : plancher de lames, nez arrondi, rampe de petites lampes.
    stage_back = SCREEN_Y - 3.0
    kit.box('Hall_Stage', (2 * HALL + 1.0, y_edge - stage_back, STAGE_Z + 1.0),
            (0, (y_edge + stage_back) / 2, (STAGE_Z - 1.0) / 2), m['stage'], collection=arch)
    kit.box('Hall_StageFace', (2 * HALL + 1.0, 0.1, STAGE_Z), (0, y_edge + 0.06, STAGE_Z / 2 - 0.05),
            m['stage_face'], collection=arch)
    kit.cylinder('Hall_StageLip', 0.045, 2 * HALL + 1.0, (0, y_edge, STAGE_Z - 0.035), m['stage_lip'],
                 rot=(0, 90, 0), verts=40, collection=arch)
    # Chaque lampe : une petite coupelle de laiton et un globe de verre dépoli
    # qui luit. Une lueur ponctuelle dans le globe pose une flaque chaude sur
    # les lames autour de lui ; un projecteur part vers les premiers rangs.
    spacing, x = 0.24, -HALL + 0.12
    k = 0
    while x <= HALL - 0.11:
        base = Vector((x, y_edge - 0.09, STAGE_Z))
        kit.cylinder(f'Hall_FootCup{k}', 0.026, 0.014, base + Vector((0, 0, 0.007)), m['brass'], verts=32,
                     collection=arch)
        bulb = ellipsoid(f'Hall_FootBulb{k}', (0.02, 0.02, 0.013), base + Vector((0, 0, 0.018)), m['foot_bulb'], arch)
        bulb.visible_shadow = False
        kit.point_light(f'Hall_FootGlow{k}', base + Vector((0, 0, 0.022)), FOOT_GLOW, (1.0, 0.6, 0.3), 0.012,
                        collection=lights)
        kit.spot_light(f'Hall_Foot{k}', base + Vector((0, 0.05, 0.04)),
                       Vector((x * 0.9, Y_ROWS[1], 0.7)), 22, 55, 0.85, (1.0, 0.7, 0.44), 0.03, collection=lights)
        x += spacing
        k += 1

    # ── Lumières de la salle éteinte.
    # L'écran, derrière la caméra : grande lueur douce et froide. Il n'éclaire
    # pas la scène elle-même (liaison de lumière), qui reste un premier plan
    # sombre où seules luisent les petites lampes de la rampe.
    screen = kit.area_light('Hall_Screen', (0, SCREEN_Y, SCREEN_BOTTOM + SCREEN_H / 2),
                            (0, SCREEN_Y + 10, SCREEN_BOTTOM + SCREEN_H / 2), SCREEN_POWER, (SCREEN_W, SCREEN_H),
                            (0.80, 0.87, 1.0), collection=lights)
    dark_stage = bpy.data.collections.new(NAME + '_NoScreenLight')
    for obj in arch.objects:
        if obj.name.startswith((NAME + '_Stage', NAME + '_FootCup')):
            dark_stage.objects.link(obj)
    for entry in dark_stage.collection_objects:
        entry.light_linking.link_state = 'EXCLUDE'
    screen.light_linking.receiver_collection = dark_stage
    # La lueur de l'écran renvoyée par le plafond : un appoint très doux au-dessus
    # des derniers rangs, qui n'éclaire que les fauteuils (ils restent lisibles
    # au fond, où l'écran porte moins).
    fill = kit.area_light('Hall_CeilingBounce', (0, Y_ROWS[6], CEILING - 0.3), (0, Y_ROWS[4], Z_ROWS[4]),
                          FILL_POWER, (2 * BLOCK_OUT + 1.0, 5.0), (0.86, 0.9, 1.0), collection=lights)
    fill_receivers = bpy.data.collections.new(NAME + '_FillReceivers')
    fill_receivers.children.link(seats_coll)
    fill_receivers.children.link(frames_coll)
    fill.light_linking.receiver_collection = fill_receivers
    kit.box('Hall_ScreenWall', (2 * HALL + 2, 0.2, 14), (0, SCREEN_Y - 0.4, STAGE_Z + 6), m['stage_face'],
            collection=arch)
    # Le projecteur : faisceau de la cabine vers l'écran, au-dessus de la caméra.
    lens_co = Vector((0.05, proj_y - 0.48, win_z - 0.05))
    screen_mid = Vector((0, SCREEN_Y, SCREEN_BOTTOM + SCREEN_H / 2))
    projector = kit.spot_light('Hall_Projector', lens_co, screen_mid, 9000, 24, 0.05, (0.86, 0.92, 1.0), 0.03,
                               collection=lights)
    # Cône aplati au format de l'écran (2,35:1) : le faisceau n'éclaire pas le plafond.
    projector.scale = (1.0, 1.0 / 2.35, 1.0)

    # ── Brume légère dans toute la salle (2 cm au-dessus du sol), faisceau plus dense.
    haze = kit.haze_box('Hall_Haze', (-HALL + 0.05, y_edge + 0.15, 0.02), (HALL - 0.05, Y_BACK_WALL - 0.05, CEILING - 0.05),
                        0.0045, noise_scale=0.35, anisotropy=0.35)
    _adopt(haze, volumes)
    near = [(lens_co.x + sx * win_w / 2 * 0.92, Y_BACK_WALL - 0.02, win_z + sz * win_h / 2 * 0.9)
            for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    far_y = 2.0
    reach = (lens_co.y - far_y) / (lens_co.y - SCREEN_Y)
    far = [(lens_co.x + (sx * SCREEN_W / 2 * 1.05 - lens_co.x) * reach, far_y,
            lens_co.z + (screen_mid.z + sz * SCREEN_H / 2 * 1.05 - lens_co.z) * reach)
           for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    beam = kit.light_shaft('Hall_Beam', near, far, 0.014, anisotropy=0.45, noise_scale=2.5, contrast=0.55,
                           ramps=((Y_BACK_WALL - 0.1, Y_BACK_WALL - 3.0, 0.35, 1.0), (9.0, far_y + 0.5, 1.0, 0.0)))
    _adopt(beam, volumes)
    for obj in volumes.objects:
        obj['hall_volume'] = True

    # ── Passe « lit » : un projecteur chaud au-dessus de chaque fauteuil, qui
    # n'éclaire que les fauteuils (liaison de lumière).
    for r in range(ROWS):
        for c in range(COLUMNS):
            x = seat_x(c)
            spot = kit.spot_light(f'Hall_SeatSpot{r}_{c}', (x, Y_ROWS[r] - 0.45, Z_ROWS[r] + 2.7),
                                  (x, Y_ROWS[r] + 0.1, Z_ROWS[r] + 0.72), LIT_SPOT, 40, 0.6, LIT_SPOT_COLOR, 0.12,
                                  collection=seat_lights)
            spot.light_linking.receiver_collection = seats_coll
            spot['hall_seat_light'] = True

    # ── Caméra.
    cam_data = bpy.data.cameras.new(NAME + '_Cam')
    cam_data.clip_start = 0.1
    cam_data.clip_end = 300.0
    cam = bpy.data.objects.new(NAME + '_Cam', cam_data)
    root.objects.link(cam)
    scene.camera = cam
    pitch, lens_mm = frame_camera(cam)

    # Chaque objet garde ses matières d'origine (les passes lit et id les échangent).
    for obj in hall_objects(scene):
        if obj.type != 'MESH':
            continue
        names = []
        for slot in obj.material_slots:
            material = slot.material
            slot.link = 'OBJECT'
            slot.material = material
            names.append(material.name if material else '')
        obj['hall_mats'] = names
    scene['hall_kind'] = 'off'
    settings(scene, 'off')
    show(scene)
    print(f'BUILT {len(hall_objects(scene))} objets en {time.time() - started:.1f} s ; '
          f'caméra inclinée de {pitch:.2f}°, focale {lens_mm:.1f} mm ; bord de scène à y = {y_edge:.2f}')
    return scene


# ─── Passes de rendu ─────────────────────────────────────────────────────────

def apply_kind(scene, kind):
    """Met la salle dans l'état d'une passe : matières, lumières, brume, monde."""
    if kind not in ('off', 'lit', 'id'):
        raise ValueError(f'passe inconnue : {kind}')
    black = bpy.data.materials[NAME + '_Black']
    seat_id = bpy.data.materials[NAME + '_SeatID']
    velvet_lit = bpy.data.materials[NAME + '_VelvetLit']
    for obj in hall_objects(scene):
        if obj.type == 'MESH' and 'hall_mats' in obj:
            is_seat = 'hall_seat' in obj
            for index, (slot, original) in enumerate(zip(obj.material_slots, obj['hall_mats'])):
                is_velvet = is_seat and index == 0   # la coque d'un fauteuil (matière 1) ne s'allume pas
                if kind == 'id':
                    material = seat_id if is_velvet else black
                elif kind == 'lit' and is_velvet:
                    material = velvet_lit
                else:
                    material = bpy.data.materials.get(original)
                slot.link = 'OBJECT'
                slot.material = material
        if obj.get('hall_volume'):
            obj.hide_render = kind == 'id'
        if obj.type == 'LIGHT':
            obj.hide_render = kind != 'lit' if obj.get('hall_seat_light') else kind == 'id'
    scene.world = bpy.data.worlds[NAME + ('_WorldID' if kind == 'id' else '_World')]
    scene['hall_kind'] = kind


def settings(scene, kind, width=WIDTH, samples=SAMPLES):
    """Réglages de rendu d'une passe ; `width` et `samples` réduits pour les essais."""
    height = round(width * HEIGHT / WIDTH)
    kit.setup_render(scene, width, height, samples, EXPOSURE)
    cycles = scene.cycles
    cycles.seed = SEED
    cycles.use_animated_seed = False
    cycles.volume_bounces = 1
    render = scene.render
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGB'
    render.image_settings.color_depth = '8'
    render.use_border = False
    if kind == 'id':
        render.resolution_x, render.resolution_y = width * ID_SCALE, height * ID_SCALE
        cycles.samples = 1
        cycles.use_adaptive_sampling = False
        cycles.use_denoising = False
        cycles.filter_width = 0.01
        cycles.max_bounces = 0
        cycles.diffuse_bounces = cycles.glossy_bounces = cycles.transmission_bounces = 0
        cycles.volume_bounces = 0
        render.dither_intensity = 0.0
        scene.view_settings.view_transform = 'Standard'
        scene.view_settings.look = 'None'
        scene.view_settings.exposure = 0.0
        scene.view_settings.gamma = 1.0
        scene.view_settings.use_curve_mapping = False
    else:
        cycles.filter_width = 1.5
        cycles.adaptive_threshold = 0.01
        render.dither_intensity = 1.0
        scene.view_settings.gamma = 1.0
        scene.view_settings.use_curve_mapping = False


def _matrix(obj):
    """Matrice monde d'un objet sans parent, recalculée (matrix_world peut dater)."""
    return Matrix.LocRotScale(obj.location, obj.rotation_euler.to_quaternion(), obj.scale)


def _px(scene, co):
    """Pixel (x, y depuis le haut) d'un point du monde dans l'image pleine taille."""
    cam = scene.camera
    cam.matrix_world = _matrix(cam)
    ndc = world_to_camera_view(scene, cam, Vector(co))
    return [round(ndc.x * WIDTH, 1), round((1 - ndc.y) * HEIGHT, 1)]


def seat_anchor(scene, obj):
    """Pixel (image pleine taille) du milieu du haut du dossier d'un fauteuil."""
    return _px(scene, _matrix(obj) @ SEAT_TOP)


def seats_info(scene):
    seats = sorted((o for o in hall_objects(scene) if 'hall_seat' in o), key=lambda o: o['hall_seat'])
    out = []
    for obj in seats:
        index = obj['hall_seat']
        out.append({'row': obj['hall_row'], 'column': obj['hall_column'], 'id': list(seat_color(index)),
                    'anchor': seat_anchor(scene, obj)})
    return out


def write_seats(scene, out_dir):
    """hall-seats.json : rang, colonne, couleur d'identité et ancre de chaque fauteuil."""
    cam = scene.camera
    meta = {
        'size': [WIDTH, HEIGHT],
        'idScale': ID_SCALE,
        'rows': ROWS,
        'columns': COLUMNS,
        'camera': {'location': [round(v, 4) for v in cam.location],
                   'rotation': [round(math.degrees(a), 4) for a in cam.rotation_euler],
                   'lens': round(cam.data.lens, 4), 'sensorWidth': cam.data.sensor_width},
        'seats': seats_info(scene),
    }
    path = os.path.join(out_dir, 'hall-seats.json')
    with open(path, 'w', encoding='utf-8') as handle:
        json.dump(meta, handle, ensure_ascii=False, indent=1)
    return path


def render(scene, kind, out_dir, width=WIDTH, samples=SAMPLES, name=None):
    """Rend une passe (`off`, `lit` ou `id`) dans out_dir/hall-<passe>.png.

    Écrit aussi hall-seats.json. `width` et `samples` servent aux essais
    rapides ; `name` change le nom du fichier (essais).
    """
    os.makedirs(out_dir, exist_ok=True)
    apply_kind(scene, kind)
    settings(scene, kind, width, samples)
    path = os.path.join(out_dir, name or f'hall-{kind}.png')
    scene.render.filepath = path
    started = time.time()
    bpy.ops.render.render(write_still=True, scene=scene.name)
    elapsed = time.time() - started
    seats = write_seats(scene, out_dir)
    print(f'RENDERED {kind} {scene.render.resolution_x}x{scene.render.resolution_y} '
          f'{scene.cycles.samples} éch. en {elapsed:.1f} s → {path} ; {seats}')
    return path


def report(scene):
    """Positions utiles dans l'image (pixels de la pleine taille), pour régler le cadrage."""
    def px(co):
        x, y = _px(scene, co)
        return round(x), round(y)
    y_edge = _stage_edge_y()
    lines = [f'bord de scène (x=0) : {px((0, y_edge, STAGE_Z + 0.03))}',
             f'rang 0, bords du bloc : {px((-BLOCK_OUT, Y_ROWS[0], 0.64))} {px((BLOCK_OUT, Y_ROWS[0], 0.64))}',
             f'rang 9, bords du bloc : {px((-BLOCK_OUT, Y_ROWS[-1], Z_ROWS[-1] + 0.64))} '
             f'{px((BLOCK_OUT, Y_ROWS[-1], Z_ROWS[-1] + 0.64))}',
             f'fenêtre de cabine : {px((0, Y_BACK_WALL, Z_ROWS[-1] + 2.85))}',
             f'plafond au fond : {px((0, Y_BACK_WALL, CEILING))}']
    for r in range(ROWS):
        lines.append(f'rang {r} : haut du dossier {px(Vector((0, Y_ROWS[r], Z_ROWS[r])) + SEAT_TOP)}, '
                     f'avant de l’assise {px((0, Y_ROWS[r] - 0.31, Z_ROWS[r] + 0.5))}')
    print('\n'.join(lines))
