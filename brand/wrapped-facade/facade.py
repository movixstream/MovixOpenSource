"""Façade de cinéma Art déco, la nuit : page « Ton rythme » du Wrapped.

Le site écrit l'heure préférée du membre sur l'enseigne lumineuse d'un
cinéma (« Séance de 21 h »), allume 24 ampoules pour ses 24 heures et pose
ses affiches dans les vitrines. Ce script tourne dans le Blender ouvert de
l'utilisateur, par le MCP « MCP for Blender ». Il construit la rue dans sa
propre scène `WR_Facade` (toutes ses données sont préfixées `WR_Facade`,
rien d'autre n'est touché) et la rend, pour deux cadrages (`wide`,
2400 × 1400, et `tall`, 1080 × 2340), en passes que le site empile :

- `night` : la nuit seule (ciel, lune, lanternes de la rue), presque neutre ;
  le site la teinte à la couleur de l'ambiance (`mix-blend-mode: color`) ;
- `glow` : seulement le hall et les deux vitrines d'affiches, sur fond noir ;
- `lights` : seulement la marquise (caisson allumé, ampoules, sous-face,
  filet du pylône, projecteurs qui lèchent le haut de la façade), sur fond noir ;
- `beams` : seulement les deux faisceaux dans le ciel, derrière le toit
  (utile dans la vue haute) ; encode.py les ajoute à `lights`.

`glow` et `lights` se posent en `mix-blend-mode: screen`. Aucun texte dans
le rendu : le caisson, le panneau du pylône et les vitrines sont vides, le
site y écrit. Les 24 « ampoules des heures », sous le caisson, restent
éteintes dans toutes les passes : le site les allume. encode.py tire de ces
rendus les WebP et les JSON (coins du caisson, du panneau et des vitrines,
centre de chaque ampoule).

Les deux vues partagent la même rue, à quelques lampes près de la passe
`lights` : les projecteurs qui lèchent la façade sont plus serrés dans la vue
large (son bord haut reste sombre, pour les barres du récit), et la vue haute
a en plus le projecteur du soleil de laiton et la lumière du haut du pylône.
render() s'en occupe ; à la main, c'est `apply_kind(scene, passe, vue)`.

Dans Blender (chaque appel du MCP repart de zéro côté Python) :

    import sys, importlib
    sys.path.insert(0, r'<dépôt movix>\\brand\\wrapped-facade')
    import facade; importlib.reload(facade)
    scene = facade.reset()      # scène WR_Facade vide (seules les données WR_Facade sont effacées)
    facade.build(scene)
    facade.report(scene, 'wide')
    facade.render(scene, 'night', r'<dépôt movix>\\work\\wrapped-facade', view='wide')

Un appel suivant retrouve la scène : `scene = bpy.data.scenes['WR_Facade']`.
La scène n'est jamais affichée dans la fenêtre de Blender (d'autres scripts
partagent ce Blender) : on juge sur les rendus.

Repères (mètres) : X vers la droite de l'image, Y vers le fond (la caméra
regarde vers +Y), Z en haut. Le plan de la façade est à y = 0, le trottoir à
z = 0. La rue tourne à gauche du cinéma : la rangée des voisins part vers le
fond, ce qui la fait fuir vers le bord gauche de l'image.

Pourquoi ce point de vue : l'œil est bas (1,25 m), comme un passant de
l'autre côté de la rue. Pour garder le caisson au milieu du cadre sans
basculer la caméra (les verticales resteraient penchées), le cadre est
décentré vers le haut (`shift_y`), comme avec un objectif à décentrement.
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

NAME = 'WR_Facade'               # préfixe de toutes nos données, et nom de la scène
SEED = 11
EXPOSURE = 0.0
KINDS = ('night', 'glow', 'lights', 'beams')

# ─── Cadrages ────────────────────────────────────────────────────────────────
# Trouvés par calcul (work/wrapped-facade/frame.py) pour que le caisson, le
# panneau du pylône, les vitrines et le pied de la façade tombent aux bons
# endroits de l'image ; report() les vérifie.
VIEWS = {
    'wide': {'size': (2400, 1400), 'samples': 320, 'loc': (1.479, -15.0, 1.25),
             'yaw': 8.0, 'pitch': 5.0, 'lens': 22.37, 'shift_y': 0.1002},
    'tall': {'size': (1080, 2340), 'samples': 320, 'loc': (2.515, -24.0, 1.25),
             'yaw': 4.0, 'pitch': 3.0, 'lens': 52.71, 'shift_y': 0.2653},
}
BAND_PAD = 16                    # recouvrement des bandes d'un rendu découpé (pixels)

# ─── Bâtiment ────────────────────────────────────────────────────────────────
HALF = 9.0                       # demi-largeur du cinéma
WING_H = 11.5                    # hauteur des ailes
DEPTH = 12.0
CENTER_Y = -0.35                 # l'avant-corps central avance de 35 cm
TIERS = ((5.0, 12.2), (3.8, 13.35), (2.5, 14.5))   # gradins : demi-largeur, sommet
BAYS = (-2.6, -1.3, 0.0, 1.3, 2.6)                  # axes des cinq hautes baies
BAY_W, BAY_Z0, BAY_Z1 = 0.66, 7.5, 11.5

# ─── Marquise ────────────────────────────────────────────────────────────────
MQ_X, MQ_Y, MQ_Z0, MQ_Z1 = 6.0, -3.4, 3.5, 7.0      # demi-largeur, face avant, sous-face, sommet
SIGN = (-5.4, 5.4, 3.95, 6.75)   # verre du caisson : x0, x1, z0, z1 (10,8 × 2,8 m)
SIGN_Y = MQ_Y - 0.03             # plan de la face avant du verre
HOURS = 24                       # les ampoules des heures, sous le caisson
HOUR_R, HOUR_Z, HOUR_Y = 0.085, 3.72, MQ_Y - 0.115
DECO_R, DECO_Y = 0.05, MQ_Y - 0.075
DECO_STEP = 0.3
DECO_TOP_Z = 6.915               # rangée du haut : x de -5,7 à 5,7
DECO_SIDE_X = 5.7                # montants : z de 6,615 à 4,215
SOFFIT_COLUMNS, SOFFIT_ROWS, SOFFIT_R = 22, 6, 0.045

# ─── Pylône (enseigne verticale) ────────────────────────────────────────────
PY_X0, PY_X1, PY_Y, PY_H = 6.1, 7.7, -3.6, 12.5
BLADE = (6.35, 7.45, 3.95, 8.0)  # panneau sombre vide : x0, x1, z0, z1
BLADE_Y = PY_Y - 0.02

# ─── Entrée, hall, vitrines ─────────────────────────────────────────────────
DOOR_X, RECESS, RECESS_H, DOOR_H = 3.0, 1.5, 3.3, 2.5
HALL_X, HALL_Y = 4.4, 9.5        # demi-largeur et fond du hall
SHOWCASE_X, SHOWCASE_W, SHOWCASE_H, SHOWCASE_Z = 4.5, 1.5, 2.25, 0.75
SHOWCASE_Y = -0.022              # plan du panneau d'affiche

# ─── Rue ─────────────────────────────────────────────────────────────────────
WALK, WALK2, ROAD_Z = 4.6, 3.2, -0.14               # trottoirs (cinéma, voisins), chaussée
ROW_START, BEND = (-9.6, 0.0), 40.0                 # la rangée des voisins part de là, tournée de 40°
ROW = ((14.0, 10.5), (13.5, 15.5), (12.5, 12.0), (15.0, 14.5), (17.0, 16.0), (16.0, 12.5), (20.0, 15.0))
LANTERNS = (6.0, 20.0, 34.0, 48.0, 62.0, 78.0)      # lanternes en applique, le long de la rangée

# ─── Lumières (puissances réglées sur les aperçus) ──────────────────────────
MOON = 0.40                      # lune (W/m²), du haut-avant-gauche
SKY_ZENITH, SKY_HORIZON = (0.0110, 0.0115, 0.0130), (0.0235, 0.0240, 0.0260)
LANTERN = 170.0                  # chaque lanterne de la rue (W)
LANTERN_GLOW = 5.0
WINDOW_GLOW = 0.28               # les rares fenêtres allumées des voisins lointains
WARM = (1.0, 0.72, 0.44)         # teinte des lampes à incandescence
SIGN_COLOR, SIGN_STRENGTH = (1.0, 0.60, 0.28), 3.2  # verre du caisson allumé
BULB_COLOR = (1.0, 0.60, 0.26)
DECO_GLOW, DECO_POWER = 14.0, 4.0                   # ampoules décoratives : lueur du globe, puissance (W)
SOFFIT_GLOW, SOFFIT_POWER = 12.0, 6.5              # grille de la sous-face
TUBE_GLOW = 16.0                 # filet lumineux du pylône
WASH_POWER, WASH_SUN = 240.0, 1800.0   # projecteurs posés sur l'auvent, vue haute : la façade, le soleil de laiton (W)
WASH_LOW, WASH_LOW_AIM = 190.0, 9.0    # les mêmes pour la vue large : puissance (W), hauteur visée (m)
PYLON_UP, PYLON_DOWN = 22.0, 45.0   # lumières rasantes du pylône, au-dessus (vue haute) et au-dessous du panneau (W)
COFFER_GLOW, NICHE_GLOW, SCONCE_GLOW = 5.0, 6.0, 10.0   # hall : caissons du plafond, niche du comptoir, appliques
SHOWCASE_POWER, SHOWCASE_FILL, SHOWCASE_STRIP = 20.0, 16.0, 12.0   # vitrines : rampe, appoint, filet lumineux
BEAM_POWER, BEAM_DENSITY = 150000.0, 0.02           # faisceaux dans le ciel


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
    """Scène `WR_Facade` vide. N'efface que les données dont le nom commence par WR_Facade."""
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


def facade_objects(scene):
    root = bpy.data.collections.get(NAME)
    return list(_walk(root)) if root else []


def _span(name, x0, x1, y0, y1, z0, z1, material, coll, bevel=0.0):
    """Pavé donné par ses bornes."""
    return kit.box(name, (x1 - x0, y1 - y0, z1 - z0), ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2),
                   material, bevel=bevel, collection=coll)


class Batch:
    """Beaucoup de petites pièces d'une même matière dans un seul maillage."""

    def __init__(self):
        self.bm = bmesh.new()

    def _place(self, verts, loc, rot=None):
        if rot is not None:
            bmesh.ops.rotate(self.bm, cent=(0, 0, 0), matrix=rot.to_3x3(), verts=verts)
        bmesh.ops.translate(self.bm, vec=Vector(loc), verts=verts)

    def box(self, size, loc, rot=None):
        verts = bmesh.ops.create_cube(self.bm, size=1.0)['verts']
        bmesh.ops.scale(self.bm, vec=Vector(size), verts=verts)
        self._place(verts, loc, rot)

    def span(self, x0, x1, y0, y1, z0, z1):
        self.box((x1 - x0, y1 - y0, z1 - z0), ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2))

    def cylinder(self, radius, depth, loc, axis='Z', segments=16, radius2=None):
        verts = bmesh.ops.create_cone(self.bm, cap_ends=True, segments=segments, radius1=radius,
                                      radius2=radius if radius2 is None else radius2, depth=depth)['verts']
        rot = {'Z': None, 'Y': Matrix.Rotation(math.radians(90), 4, 'X'),
               'X': Matrix.Rotation(math.radians(90), 4, 'Y')}[axis]
        self._place(verts, loc, rot)

    def sphere(self, radius, loc, segments=16, rings=8):
        verts = bmesh.ops.create_uvsphere(self.bm, u_segments=segments, v_segments=rings, radius=radius)['verts']
        self._place(verts, loc)

    def prism(self, outline, y0, y1):
        """Polygone du plan XZ (points (x, z)) étiré de y0 à y1."""
        front = [self.bm.verts.new((x, y0, z)) for x, z in outline]
        back = [self.bm.verts.new((x, y1, z)) for x, z in outline]
        self.bm.faces.new(front)
        self.bm.faces.new(list(reversed(back)))
        count = len(outline)
        for i in range(count):
            j = (i + 1) % count
            self.bm.faces.new((front[i], back[i], back[j], front[j]))

    def slab(self, outline, z0, z1):
        """Polygone du plan XY (points (x, y)) étiré de z0 à z1."""
        low = [self.bm.verts.new((x, y, z0)) for x, y in outline]
        top = [self.bm.verts.new((x, y, z1)) for x, y in outline]
        self.bm.faces.new(top)
        self.bm.faces.new(list(reversed(low)))
        count = len(outline)
        for i in range(count):
            j = (i + 1) % count
            self.bm.faces.new((low[i], top[i], top[j], low[j]))

    def finish(self, name, material, collection, smooth=35.0):
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        mesh = bpy.data.meshes.new(kit.PREFIX + name)
        self.bm.to_mesh(mesh)
        self.bm.free()
        kit.finish_mesh(mesh, smooth)
        obj = bpy.data.objects.new(kit.PREFIX + name, mesh)
        collection.objects.link(obj)
        mesh.materials.append(material)
        return obj


# ─── Matières ────────────────────────────────────────────────────────────────

class Nodes:
    """Petites aides pour câbler une matière Principled."""

    def __init__(self, material):
        self.tree = material.node_tree
        self.bsdf = next((n for n in self.tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        self.out = next(n for n in self.tree.nodes if n.type == 'OUTPUT_MATERIAL')
        self._coords = None
        self._world = None

    def new(self, kind):
        return self.tree.nodes.new(kind)

    def put(self, socket, value):
        """Relie une sortie à `socket`, ou y pose une valeur fixe."""
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        elif hasattr(value, '__len__'):
            size = len(socket.default_value)
            socket.default_value = tuple(value) + (1.0,) * (size - len(value))
        else:
            socket.default_value = value

    @property
    def coords(self):
        if self._coords is None:
            self._coords = self.new('ShaderNodeTexCoord').outputs['Object']
        return self._coords

    @property
    def world(self):
        """Position dans le monde : un même dessin court d'un bloc de mur à l'autre."""
        if self._world is None:
            self._world = self.new('ShaderNodeNewGeometry').outputs['Position']
        return self._world

    def mapping(self, scale=(1, 1, 1), rotation=(0, 0, 0), vector=None):
        node = self.new('ShaderNodeMapping')
        node.inputs['Scale'].default_value = scale
        node.inputs['Rotation'].default_value = rotation
        self.tree.links.new(vector or self.coords, node.inputs['Vector'])
        return node.outputs['Vector']

    def noise(self, scale, detail=3.0, roughness=0.5, vector=None):
        node = self.new('ShaderNodeTexNoise')
        node.inputs['Scale'].default_value = scale
        node.inputs['Detail'].default_value = detail
        node.inputs['Roughness'].default_value = roughness
        self.tree.links.new(vector or self.coords, node.inputs['Vector'])
        return node.outputs['Fac']

    def remap(self, value, from_min, from_max, to_min, to_max, smooth=False):
        node = self.new('ShaderNodeMapRange')
        if smooth:
            node.interpolation_type = 'SMOOTHSTEP'
        for key, item in (('Value', value), ('From Min', from_min), ('From Max', from_max),
                          ('To Min', to_min), ('To Max', to_max)):
            self.put(node.inputs[key], item)
        return node.outputs['Result']

    def math(self, operation, a, b=None):
        node = self.new('ShaderNodeMath')
        node.operation = operation
        self.put(node.inputs[0], a)
        if b is not None:
            self.put(node.inputs[1], b)
        return node.outputs['Value']

    def tint(self, color, factor):
        """Couleur (fixe ou reliée) multipliée par un facteur."""
        node = self.new('ShaderNodeVectorMath')
        node.operation = 'SCALE'
        self.put(node.inputs[0], color)
        self.put(node.inputs['Scale'], factor)
        return node.outputs['Vector']

    def bump(self, height, strength, distance=0.01):
        node = self.new('ShaderNodeBump')
        node.inputs['Strength'].default_value = strength
        node.inputs['Distance'].default_value = distance
        self.tree.links.new(height, node.inputs['Height'])
        self.tree.links.new(node.outputs['Normal'], self.bsdf.inputs['Normal'])


def _emitter(material, group, strength):
    """Note sur la matière la passe qui l'allume et sa lueur (voir apply_kind)."""
    material['facade_group'] = group
    material['facade_strength'] = float(strength)
    return material


def glowing(name, group, color, strength, base=(0.80, 0.78, 0.74), rough=0.35):
    """Verre dépoli qui luit dans la passe `group` ; éteint, un simple globe laiteux."""
    return _emitter(kit.principled(name, base, rough=rough, emission=color, strength=strength), group, strength)


def stone(name, color, rough=0.78, courses=True, relief=0.35):
    """Pierre claire un peu rugueuse : grain, nuances douces, joints d'assises."""
    material = kit.principled(name, color, rough=rough)
    n = Nodes(material)
    shade = n.remap(n.noise(1.3, 4.0), 0.3, 0.7, 0.88, 1.08)
    stain = n.remap(n.noise(0.22, 2.0), 0.35, 0.75, 0.92, 1.04)
    tone = n.math('MULTIPLY', shade, stain)
    height = n.math('MULTIPLY', n.noise(42.0, 6.0), 0.35)
    if courses:
        # Grand appareil : blocs de 1,40 × 0,575 m. Le dessin suit la position dans le monde, pour
        # que les assises filent d'un bloc de mur à l'autre ; 20 assises font la hauteur des ailes,
        # et aucun joint vertical ne tombe dans le plan d'un tableau visible (x = ±3 du renfoncement).
        brick = n.new('ShaderNodeTexBrick')
        brick.offset = 0.5
        for key, value in (('Scale', 1.0), ('Brick Width', 1.4), ('Row Height', 0.575), ('Mortar Size', 0.011),
                           ('Mortar Smooth', 0.3), ('Bias', 0.0)):
            brick.inputs[key].default_value = value
        # Les briques se posent dans le plan XY de la texture : on y couche le plan XZ du mur.
        n.tree.links.new(n.mapping(rotation=(math.pi / 2, 0, 0), vector=n.world), brick.inputs['Vector'])
        tone = n.math('MULTIPLY', tone, n.remap(brick.outputs['Fac'], 0.0, 1.0, 1.0, 0.7))
        height = n.math('SUBTRACT', height, brick.outputs['Fac'])
    n.put(n.bsdf.inputs['Base Color'], n.tint(color, tone))
    n.bump(height, relief, 0.008)
    return material


def wet(material, base, grain, puddle_scale=0.6, level=(0.56, 0.66), rough=(0.09, 0.26), dark=0.55,
        height=None, relief=0.3, mirror=0.03, grain_weight=0.4, film_scale=1.7, dry=0.0, puddle_zone=None):
    """Sol mouillé : un film d'eau à la rugosité basse et irrégulière, des flaques lisses.

    Le grain (`grain`, `grain_weight`) règle la netteté des reflets autant que la rugosité :
    trop fort, il les noie dans un voile uniforme ; nul, la chaussée devient un plan d'eau.
    Entre les deux, les lumières s'y étirent en traînées. `dry` est la part de granulat
    qui dépasse du film d'eau : hors des flaques, elle retire autant de reflet.
    `puddle_zone` (y lointain, y proche, dans le monde) garde les flaques près du caniveau.
    """
    n = Nodes(material)
    puddle = n.remap(n.noise(puddle_scale, 3.5, 0.55), level[0], level[1], 0.0, 1.0, smooth=True)
    if puddle_zone is not None:
        split = n.new('ShaderNodeSeparateXYZ')
        n.tree.links.new(n.world, split.inputs['Vector'])
        puddle = n.math('MULTIPLY', puddle, n.remap(split.outputs['Y'], puddle_zone[0], puddle_zone[1], 0.0, 1.0,
                                                    smooth=True))
    film = n.remap(n.noise(film_scale, 5.0, 0.6), 0.3, 0.7, rough[0], rough[1])
    n.put(n.bsdf.inputs['Roughness'], n.remap(puddle, 0.0, 1.0, film, mirror))
    color = n.tint(base, n.remap(puddle, 0.0, 1.0, 1.0, dark))
    n.put(n.bsdf.inputs['Base Color'], color)
    bumps = n.math('MULTIPLY', n.noise(grain, 6.0, 0.6), grain_weight)
    if height is not None:
        bumps = n.math('ADD', bumps, height)
    n.bump(n.math('MULTIPLY', bumps, n.remap(puddle, 0.0, 1.0, 1.0, 0.0)), relief, 0.012)
    if dry:
        matte = n.new('ShaderNodeBsdfDiffuse')
        n.put(matte.inputs['Color'], color)
        mix = n.new('ShaderNodeMixShader')
        n.put(mix.inputs[0], n.remap(puddle, 0.0, 1.0, dry, 0.0))
        n.tree.links.new(n.bsdf.outputs[0], mix.inputs[1])
        n.tree.links.new(matte.outputs[0], mix.inputs[2])
        n.tree.links.new(mix.outputs[0], n.out.inputs['Surface'])
    return material


def paving(name):
    """Dalles de trottoir mouillées."""
    material = kit.principled(name, (0.2, 0.2, 0.2), rough=0.3)
    n = Nodes(material)
    brick = n.new('ShaderNodeTexBrick')
    brick.offset = 0.5
    for key, value in (('Scale', 1.0), ('Brick Width', 0.9), ('Row Height', 0.6), ('Mortar Size', 0.008),
                       ('Mortar Smooth', 0.25), ('Bias', 0.0), ('Color1', (0.165, 0.165, 0.17, 1)),
                       ('Color2', (0.215, 0.212, 0.21, 1)), ('Mortar', (0.05, 0.05, 0.052, 1))):
        brick.inputs[key].default_value = value
    n.tree.links.new(n.coords, brick.inputs['Vector'])
    joints = n.math('MULTIPLY', brick.outputs['Fac'], -1.0)
    return wet(material, brick.outputs['Color'], 70.0, puddle_scale=0.6, level=(0.55, 0.64), rough=(0.07, 0.26),
               height=joints, mirror=0.02, grain_weight=0.08, dry=0.4)


def asphalt(name):
    """Chaussée mouillée : les enseignes s'y reflètent en longues traînées, nettes dans les flaques.

    L'eau s'accumule le long du caniveau : les flaques s'arrêtent à cinq mètres de la bordure du
    cinéma. Plus près de la caméra, dans la vue haute, un miroir net ne montrerait qu'un bout
    sombre de la marquise, une tache au milieu du reflet, là où le site pose le ticket.
    """
    color = (0.075, 0.075, 0.078)
    material = kit.principled(name, color, rough=0.3)
    return wet(material, color, 60.0, puddle_scale=0.4, level=(0.55, 0.63), rough=(0.12, 0.34), dark=0.6,
               relief=0.3, mirror=0.012, grain_weight=0.15, film_scale=0.8, dry=0.45,
               puddle_zone=(-WALK - 8.4, -WALK - 4.9))


def sign_glass(name):
    """Verre opalin du caisson : gris sombre éteint, blanc chaud uni allumé (passe lights)."""
    material = kit.principled(name, (0.30, 0.30, 0.31), rough=0.2, coat=0.35)
    n = Nodes(material)
    emit = n.new('ShaderNodeEmission')
    emit.inputs['Color'].default_value = (*SIGN_COLOR, 1)
    emit.inputs['Strength'].default_value = SIGN_STRENGTH
    switch = n.new('ShaderNodeValue')
    switch.name = 'facade_switch'
    switch.outputs[0].default_value = 0.0
    mix = n.new('ShaderNodeMixShader')
    n.tree.links.new(switch.outputs[0], mix.inputs[0])
    n.tree.links.new(n.bsdf.outputs[0], mix.inputs[1])
    n.tree.links.new(emit.outputs[0], mix.inputs[2])
    n.tree.links.new(mix.outputs[0], n.out.inputs['Surface'])
    return _emitter(material, 'lights', SIGN_STRENGTH)


def door_glass(name):
    """Vitrage des portes : on voit au travers, la lumière passe, un reflet s'y pose en biais."""
    material = kit.principled(name, (1.0, 1.0, 1.0), rough=0.03, metal=1.0)
    n = Nodes(material)
    clear = n.new('ShaderNodeBsdfTransparent')
    clear.inputs['Color'].default_value = (0.93, 0.95, 0.94, 1)
    weight = n.new('ShaderNodeLayerWeight')
    weight.inputs['Blend'].default_value = 0.15
    mix = n.new('ShaderNodeMixShader')
    n.tree.links.new(n.remap(weight.outputs['Fresnel'], 0.0, 1.0, 0.05, 0.9), mix.inputs[0])
    n.tree.links.new(clear.outputs[0], mix.inputs[1])
    n.tree.links.new(n.bsdf.outputs[0], mix.inputs[2])
    n.tree.links.new(mix.outputs[0], n.out.inputs['Surface'])
    return material


def night_world(name):
    """Ciel de nuit presque noir, un peu plus clair vers l'horizon."""
    world = bpy.data.worlds.new(name)
    tree = world.node_tree
    background = next(n for n in tree.nodes if n.type == 'BACKGROUND')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Generated'], split.inputs['Vector'])
    ramp = tree.nodes.new('ShaderNodeMapRange')          # 1 à l'horizon, 0 vers le zénith
    for key, value in (('From Min', 0.1), ('From Max', 0.8), ('To Min', 1.0), ('To Max', 0.0)):
        ramp.inputs[key].default_value = value
    tree.links.new(split.outputs['Z'], ramp.inputs['Value'])
    curve = tree.nodes.new('ShaderNodeMath')
    curve.operation = 'POWER'
    curve.inputs[1].default_value = 1.3
    tree.links.new(ramp.outputs['Result'], curve.inputs[0])
    mix = tree.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    sockets = {s.identifier: s for s in mix.inputs}
    sockets['A_Color'].default_value = (*SKY_ZENITH, 1)
    sockets['B_Color'].default_value = (*SKY_HORIZON, 1)
    tree.links.new(curve.outputs['Value'], sockets['Factor_Float'])
    result = next(s for s in mix.outputs if s.identifier == 'Result_Color')
    tree.links.new(result, background.inputs['Color'])
    background.inputs['Strength'].default_value = 1.0
    return world


def materials():
    """Toutes les matières, par rôle."""
    m = {}
    m['stone'] = stone('Facade_Stone', (0.55, 0.53, 0.49))
    m['trim'] = stone('Facade_Trim', (0.63, 0.61, 0.57), rough=0.7, courses=False, relief=0.2)
    m['granite'] = kit.principled('Facade_Granite', (0.06, 0.06, 0.065), rough=0.22, coat=0.3)
    m['brass'] = kit.principled('Facade_Brass', (0.80, 0.58, 0.30), rough=0.28, metal=1.0)
    # Laiton doré à la feuille, pour le soleil et les grilles des baies : un métal pur n'y renverrait
    # que le ciel noir, et resterait une silhouette sombre sous les projecteurs.
    m['gilt'] = kit.principled('Facade_Gilt', (0.85, 0.58, 0.18), rough=0.4, metal=0.45)
    m['chrome'] = kit.principled('Facade_Chrome', (0.74, 0.75, 0.77), rough=0.16, metal=1.0)
    m['enamel'] = kit.principled('Facade_Enamel', (0.034, 0.034, 0.038), rough=0.3, coat=0.4)
    m['soffit'] = kit.principled('Facade_Soffit', (0.56, 0.53, 0.47), rough=0.45)
    m['panel'] = kit.principled('Facade_BladePanel', (0.02, 0.02, 0.022), rough=0.42, coat=0.2)
    m['sign_glass'] = sign_glass('Facade_SignGlass')
    m['bulb_hour'] = kit.principled('Facade_HourBulb', (0.80, 0.80, 0.78), rough=0.3, coat=0.25)
    m['bulb_deco'] = glowing('Facade_DecoBulb', 'lights', BULB_COLOR, DECO_GLOW)
    m['bulb_soffit'] = glowing('Facade_SoffitBulb', 'lights', BULB_COLOR, SOFFIT_GLOW)
    m['tube'] = glowing('Facade_Tube', 'lights', (1.0, 0.55, 0.22), TUBE_GLOW, base=(0.7, 0.7, 0.7), rough=0.2)
    m['dark_glass'] = kit.principled('Facade_DarkGlass', (0.012, 0.013, 0.016), rough=0.06, coat=0.5)
    m['door_glass'] = door_glass('Facade_DoorGlass')
    m['door'] = kit.principled('Facade_Door', (0.085, 0.05, 0.036), rough=0.4, coat=0.3)
    # Hall : moquette rouge, murs crème, bois sombre.
    carpet = kit.principled('Facade_Carpet', (0.20, 0.02, 0.025), rough=1.0, sheen=0.4)
    m['carpet'] = kit.add_noise_bump(carpet, 240, 0.2)
    m['terrazzo'] = kit.add_color_variation(kit.principled('Facade_Terrazzo', (0.1, 0.1, 0.1), rough=0.12),
                                            (0.05, 0.05, 0.052), (0.2, 0.19, 0.18), 90)
    m['hall_wall'] = kit.principled('Facade_HallWall', (0.66, 0.56, 0.42), rough=0.7)
    m['wood'] = kit.add_color_variation(kit.principled('Facade_Wood', (0.07, 0.035, 0.018), rough=0.3, coat=0.4),
                                        (0.05, 0.026, 0.013), (0.09, 0.046, 0.022), 25)
    m['coffer'] = _emitter(kit.emissive('Facade_Coffer', (1.0, 0.74, 0.46), COFFER_GLOW), 'glow', COFFER_GLOW)
    m['niche'] = _emitter(kit.emissive('Facade_Niche', (1.0, 0.62, 0.30), NICHE_GLOW), 'glow', NICHE_GLOW)
    m['sconce'] = glowing('Facade_Sconce', 'glow', (1.0, 0.62, 0.30), SCONCE_GLOW)
    m['poster'] = kit.principled('Facade_Poster', (0.32, 0.32, 0.32), rough=0.9)
    m['strip'] = glowing('Facade_ShowcaseStrip', 'glow', (1.0, 0.72, 0.44), SHOWCASE_STRIP)
    m['rope'] = kit.principled('Facade_Rope', (0.22, 0.015, 0.02), rough=0.9, sheen=0.8)
    # Rue.
    m['paving'] = paving('Facade_Paving')
    m['asphalt'] = asphalt('Facade_Asphalt')
    m['curb'] = kit.add_noise_bump(kit.principled('Facade_Curb', (0.30, 0.30, 0.30), rough=0.35), 60, 0.2)
    for key, color in (('plaster_a', (0.40, 0.39, 0.37)), ('plaster_b', (0.30, 0.30, 0.31)),
                       ('plaster_c', (0.46, 0.44, 0.40))):
        m[key] = stone('Facade_' + key.title().replace('_', ''), color, rough=0.85, courses=False, relief=0.25)
    m['window_frame'] = kit.principled('Facade_WindowFrame', (0.50, 0.49, 0.46), rough=0.6)
    m['window_lit'] = _emitter(kit.emissive('Facade_WindowLit', (1.0, 0.86, 0.68), WINDOW_GLOW), 'night', WINDOW_GLOW)
    m['lantern'] = glowing('Facade_Lantern', 'night', (1.0, 0.97, 0.92), LANTERN_GLOW)
    m['iron'] = kit.principled('Facade_Iron', (0.02, 0.02, 0.022), rough=0.5, metal=0.6)
    return m


# ─── Construction ────────────────────────────────────────────────────────────

def _row_frame():
    """Repère de la rangée des voisins : sens des façades, sens « vers la rue »."""
    a = math.radians(BEND)
    return Vector((-math.cos(a), math.sin(a))), Vector((-math.sin(a), -math.cos(a)))


def _ground(m, coll):
    """Chaussée, trottoirs (devant le cinéma, puis le long des voisins) et bordure."""
    kit.box('Facade_Road', (420.0, 420.0, 0.3), (-60.0, 30.0, ROAD_Z - 0.15), m['asphalt'], collection=coll)
    along, out = _row_frame()
    start = Vector(ROW_START)
    edge = start + out * WALK2                        # bordure du trottoir des voisins
    corner = edge + along * ((-WALK - edge.y) / along.y)   # là où elle rejoint celle du cinéma
    far = 170.0
    walk = Batch()
    walk.slab([(60.0, 0.0), (60.0, -WALK), (corner.x, -WALK), (start.x, 0.0)], -0.4, 0.0)
    walk.slab([tuple(start), tuple(corner), tuple(edge + along * far), tuple(start + along * far)], -0.4, 0.0)
    walk.finish('Facade_Sidewalk', m['paving'], coll)
    curb = Batch()
    curb.span(corner.x, 60.0, -WALK, -WALK + 0.3, ROAD_Z - 0.05, 0.006)
    length = far - (corner - edge).dot(along)
    middle = corner + along * (length / 2) - out * 0.15
    curb.box((length, 0.3, 0.006 - ROAD_Z + 0.05), (middle.x, middle.y, (0.006 + ROAD_Z - 0.05) / 2),
             Matrix.Rotation(math.atan2(along.y, along.x), 4, 'Z'))
    curb.finish('Facade_Curb', m['curb'], coll)


def _cinema(m, coll):
    """Murs du cinéma : ailes, avant-corps central en gradins, baies, pilastres, soleil de laiton."""
    st = m['stone']
    _span('Facade_Upper', -HALF, HALF, 0.0, DEPTH, RECESS_H, WING_H, st, coll)
    for side in (-1, 1):
        x0, x1 = sorted((side * HALL_X, side * HALF))
        _span(f'Facade_Ground{side}', x0, x1, 0.0, DEPTH, 0.0, RECESS_H, st, coll)
        x0, x1 = sorted((side * DOOR_X, side * HALL_X))
        _span(f'Facade_Pier{side}', x0, x1, 0.0, RECESS, 0.0, RECESS_H, st, coll)
    _span('Facade_Back', -HALL_X, HALL_X, HALL_Y, DEPTH, 0.0, RECESS_H, st, coll)
    for i, (half, top) in enumerate(TIERS):
        base = TIERS[i - 1][1] if i else MQ_Z1 - 0.1
        _span(f'Facade_Tier{i}', -half, half, CENTER_Y, 3.0, base, top, st, coll)

    trim, brass, gilt, glass, granite = Batch(), Batch(), Batch(), Batch(), Batch()
    # Soubassement de granit poli, couronnements des ailes et des gradins.
    for x0, x1 in ((-HALF - 0.03, -8.26), (-6.74, -DOOR_X), (DOOR_X, HALF + 0.03)):   # coupé par la porte de sortie
        granite.span(x0, x1, -0.05, 0.02, 0.0, 0.45)
    for x0, x1 in ((-HALF - 0.08, -TIERS[0][0]), (TIERS[0][0], HALF + 0.08)):
        trim.span(x0, x1, -0.08, 0.6, WING_H, WING_H + 0.12)
    for half, top in TIERS:
        trim.span(-half - 0.07, half + 0.07, CENTER_Y - 0.07, 3.05, top, top + 0.11)
        brass.span(-half - 0.075, half + 0.075, CENTER_Y - 0.075, CENTER_Y - 0.05, top + 0.03, top + 0.07)
    # Bandeaux « paquebot » des ailes : trois filets, à trois hauteurs.
    for x0, x1 in ((-HALF, -MQ_X), (MQ_X, HALF)):
        for z in (3.52, 3.70, 3.88, 6.68, 6.86, 7.04):
            trim.span(x0 - 0.04, x1, -0.06, 0.02, z, z + 0.075)
    for x0, x1 in ((-HALF, -TIERS[0][0]), (TIERS[0][0], HALF)):
        for z in (10.5, 10.75, 11.0):
            trim.span(x0 - 0.04, x1, -0.06, 0.02, z, z + 0.075)
    # Aile gauche : hublot de laiton et porte de sortie.
    for target, radius, depth, y in ((brass, 0.64, 0.10, -0.04), (glass, 0.52, 0.14, -0.045)):
        target.cylinder(radius, depth, (-7.5, y, 9.35), axis='Y', segments=40)
    brass.span(-7.52, -7.48, -0.13, -0.08, 8.83, 9.87)
    brass.span(-8.02, -6.98, -0.13, -0.08, 9.33, 9.37)
    for k, (x0, x1) in enumerate(((-8.2, -7.506), (-7.494, -6.8))):   # deux vantaux
        _span(f'Facade_ExitDoor{k}', x0, x1, -0.03, 0.05, 0.0, 2.3, m['door'], coll, bevel=0.01)
        brass.span(x0 + 0.02, x1 - 0.02, -0.036, -0.03, 0.03, 0.3)                   # plinthe de laiton
        handle = x1 - 0.1 if k == 0 else x0 + 0.1
        brass.cylinder(0.016, 0.5, (handle, -0.075, 1.15), segments=12)             # poignée
        for z in (0.95, 1.35):
            brass.span(handle - 0.01, handle + 0.01, -0.075, -0.03, z - 0.01, z + 0.01)
    brass.span(-8.26, -6.74, -0.045, 0.0, 2.3, 2.38)
    for x in (-8.26, -6.8):
        brass.span(x, x + 0.06, -0.045, 0.0, 0.0, 2.3)

    # Cinq hautes baies : verre sombre, grille de laiton en chevrons.
    y = CENTER_Y
    for x in BAYS:
        glass.span(x - BAY_W / 2, x + BAY_W / 2, y - 0.02, y + 0.02, BAY_Z0, BAY_Z1)
        for sx in (-1, 1):                               # tableaux de pierre de chaque côté
            trim.span(x + sx * (BAY_W / 2 + 0.035) - 0.035, x + sx * (BAY_W / 2 + 0.035) + 0.035,
                      y - 0.12, y, BAY_Z0 - 0.1, BAY_Z1 + 0.1)
        trim.span(x - BAY_W / 2 - 0.07, x + BAY_W / 2 + 0.07, y - 0.14, y, BAY_Z0 - 0.18, BAY_Z0 - 0.1)
        for k, (w, h) in enumerate(((0.56, 0.12), (0.38, 0.12), (0.2, 0.14))):   # clef à gradins
            z = BAY_Z1 + 0.1 + 0.12 * k
            trim.span(x - w / 2, x + w / 2, y - 0.14 + 0.02 * k, y, z, z + h)
        gilt.span(x - 0.018, x + 0.018, y - 0.06, y - 0.03, BAY_Z0, BAY_Z1)
        slope = math.radians(38.0)
        arm = BAY_W / 2 / math.cos(slope)
        z = BAY_Z0 + 0.12
        while z + BAY_W / 2 * math.tan(slope) < BAY_Z1 - 0.05:
            for sx in (-1, 1):
                gilt.box((arm, 0.03, 0.034), (x + sx * BAY_W / 4, y - 0.045, z + BAY_W / 4 * math.tan(slope)),
                         Matrix.Rotation(-sx * slope, 4, 'Y'))
            z += 0.42
    # Pilastres cannelés entre les baies (cinq joncs chacun), base et chapiteau à gradins.
    for x in (-3.25, -1.95, -0.65, 0.65, 1.95, 3.25):
        trim.span(x - 0.25, x + 0.25, y - 0.16, y, MQ_Z1 - 0.1, BAY_Z1 + 0.32)
        for k in range(5):
            trim.cylinder(0.05, BAY_Z1 + 0.2 - MQ_Z1, (x - 0.19 + 0.095 * k, y - 0.16, (BAY_Z1 + 0.2 + MQ_Z1) / 2),
                          segments=12)
        for k, w in enumerate((0.62, 0.54)):
            trim.span(x - w / 2, x + w / 2, y - 0.24 + 0.03 * k, y, BAY_Z1 + 0.2 + 0.1 * k, BAY_Z1 + 0.3 + 0.1 * k)
    # Ailettes verticales sur les flancs de l'avant-corps.
    for x in (-4.6, -4.15, 4.15, 4.6):
        trim.span(x - 0.09, x + 0.09, y - 0.16, y, MQ_Z1 - 0.1, TIERS[0][1] + 0.45)
    # Soleil rayonnant de laiton doré, au-dessus des baies. Il passe devant les corniches des
    # gradins (7 cm de saillie) : les rayons les croisent sans être coupés.
    sun = TIERS[0][1] + 0.16
    disc = [(0.5 * math.cos(math.radians(a)), sun + 0.5 * math.sin(math.radians(a))) for a in range(0, 181, 12)]
    gilt.prism(disc, y - 0.13, y - 0.01)
    for k, angle in enumerate(range(15, 166, 15)):
        length = 1.72 if k % 2 == 0 else 1.2
        a = math.radians(angle)
        radial, side = Vector((math.cos(a), math.sin(a))), Vector((-math.sin(a), math.cos(a)))
        inner, outer = radial * 0.62, radial * length
        ray = [inner - side * 0.035, outer - side * 0.085, outer + side * 0.085, inner + side * 0.035]
        gilt.prism([(p.x, sun + p.y) for p in ray], y - 0.105, y - 0.01)
    trim.finish('Facade_TrimWork', m['trim'], coll)
    brass.finish('Facade_BrassWork', m['brass'], coll)
    gilt.finish('Facade_GiltWork', m['gilt'], coll)
    glass.finish('Facade_BayGlass', m['dark_glass'], coll)
    granite.finish('Facade_Plinth', m['granite'], coll)


def _lamp_data(name, kind, energy, color, radius):
    data = bpy.data.lights.new(kit.PREFIX + name, kind)
    data.energy = energy
    data.color = color
    data.shadow_soft_size = radius
    return data


def _lamp(obj, group, view=None):
    """Une lampe n'éclaire que dans sa passe, et ne se voit ni à l'image ni dans les reflets.
    Avec `view`, elle n'éclaire en plus que dans cette vue (voir apply_kind)."""
    obj['facade_group'] = group
    if view is not None:
        obj['facade_view'] = view
    obj.visible_camera = False
    obj.visible_glossy = False
    return obj


def _point(name, data, loc, group, coll, parent=None):
    obj = bpy.data.objects.new(kit.PREFIX + name, data)
    coll.objects.link(obj)
    obj.location = loc
    if parent is not None:
        obj.parent = parent
    return _lamp(obj, group)


def _globes(batch, name, material, coll):
    """Globes lumineux : ils se voient (image, reflets) mais n'éclairent pas eux-mêmes ;
    la lampe logée dans chacun le fait, et le globe ne lui fait pas d'ombre."""
    obj = batch.finish(name, material, coll, smooth=60.0)
    obj.visible_shadow = False
    obj.visible_diffuse = False
    return obj


def deco_bulbs():
    """Centres des ampoules décoratives, dans l'ordre du chenillard :
    rangée du haut de gauche à droite, montant droit de haut en bas, montant gauche de bas en haut."""
    count = round(2 * DECO_SIDE_X / DECO_STEP) + 1
    top = [(-DECO_SIDE_X + k * DECO_STEP, DECO_Y, DECO_TOP_Z) for k in range(count)]
    zs = [DECO_TOP_Z - (j + 1) * DECO_STEP for j in range(9)]
    right = [(DECO_SIDE_X, DECO_Y, z) for z in zs]
    left = [(-DECO_SIDE_X, DECO_Y, z) for z in reversed(zs)]
    return top + right + left


def hour_bulbs():
    """Centres des 24 ampoules des heures, de 0 h (à gauche) à 23 h."""
    step = (SIGN[1] - SIGN[0]) / HOURS
    return [(SIGN[0] + (i + 0.5) * step, HOUR_Y, HOUR_Z) for i in range(HOURS)]


def _marquee(m, coll, lamps):
    """Auvent en saillie : caisson lumineux vide, cadre à gradins, rangées d'ampoules, sous-face éclairée."""
    _span('Facade_Marquee', -MQ_X, MQ_X, MQ_Y, 0.0, MQ_Z0, MQ_Z1, m['enamel'], coll)
    _span('Facade_Soffit', -MQ_X + 0.05, MQ_X - 0.05, MQ_Y + 0.05, -0.02, MQ_Z0 - 0.012, MQ_Z0 + 0.01, m['soffit'], coll)
    x0, x1, z0, z1 = SIGN
    _span('Facade_SignGlass', x0, x1, SIGN_Y, SIGN_Y + 0.03, z0, z1, m['sign_glass'], coll)
    brass, chrome = Batch(), Batch()
    # Cadre à gradins autour du verre : un jonc de chrome, puis un de laiton, plus bas.
    for batch, inner, width, proud in ((chrome, 0.0, 0.05, 0.10), (brass, 0.05, 0.045, 0.06)):
        a, b = inner, inner + width
        batch.span(x0 - b, x1 + b, MQ_Y - proud, MQ_Y, z1 + a, z1 + b)
        batch.span(x0 - b, x1 + b, MQ_Y - proud, MQ_Y, z0 - b, z0 - a)
        batch.span(x0 - b, x0 - a, MQ_Y - proud, MQ_Y, z0 - a, z1 + a)
        batch.span(x1 + a, x1 + b, MQ_Y - proud, MQ_Y, z0 - a, z1 + a)
    # Rives de l'auvent : filet bas, corniche à deux gradins.
    for z, h, proud in ((MQ_Z0 - 0.02, 0.07, 0.035), (MQ_Z1 - 0.03, 0.06, 0.05), (MQ_Z1 + 0.03, 0.07, 0.09)):
        brass.span(-MQ_X - proud, MQ_X + proud, MQ_Y - proud, MQ_Y, z, z + h)
        for side in (-1, 1):
            xa, xb = sorted((side * MQ_X, side * (MQ_X + proud)))
            brass.span(xa, xb, MQ_Y - proud, 0.0, z, z + h)
    chrome.span(x0 - 0.2, x1 + 0.2, MQ_Y - 0.012, MQ_Y, HOUR_Z - 0.115, HOUR_Z + 0.115)   # rampe des heures

    deco, sockets, hours, soffit = Batch(), Batch(), Batch(), Batch()
    deco_light = _lamp_data('Facade_DecoLight', 'POINT', DECO_POWER, WARM, DECO_R)
    for k, (x, y, z) in enumerate(deco_bulbs()):
        deco.sphere(DECO_R, (x, y, z), 14, 8)
        sockets.cylinder(0.034, 0.05, (x, MQ_Y - 0.02, z), axis='Y', segments=12)
        _point(f'Facade_DecoLight{k}', deco_light, (x, y, z), 'lights', lamps)
    for x, y, z in hour_bulbs():
        hours.sphere(HOUR_R, (x, y, z), 20, 12)
        sockets.cylinder(0.052, 0.06, (x, MQ_Y - 0.03, z), axis='Y', segments=16)
    soffit_light = _lamp_data('Facade_SoffitLight', 'POINT', SOFFIT_POWER, WARM, SOFFIT_R)
    for i in range(SOFFIT_COLUMNS):
        for j in range(SOFFIT_ROWS):
            x = -5.7 + i * 11.4 / (SOFFIT_COLUMNS - 1)
            y = -3.1 + j * 2.75 / (SOFFIT_ROWS - 1)
            soffit.sphere(SOFFIT_R, (x, y, MQ_Z0 - 0.04), 12, 6)
            sockets.cylinder(0.03, 0.02, (x, y, MQ_Z0 - 0.01), segments=10)
            _point(f'Facade_SoffitLight{i}_{j}', soffit_light, (x, y, MQ_Z0 - 0.045), 'lights', lamps)
    _globes(deco, 'Facade_DecoBulbs', m['bulb_deco'], coll)
    _globes(soffit, 'Facade_SoffitBulbs', m['bulb_soffit'], coll)
    hours.finish('Facade_HourBulbs', m['bulb_hour'], coll, smooth=60.0)
    sockets.finish('Facade_Sockets', m['brass'], coll, smooth=50.0)
    brass.finish('Facade_MarqueeBrass', m['brass'], coll)
    chrome.finish('Facade_MarqueeChrome', m['chrome'], coll)
    # Projecteurs posés sur l'auvent : ils lèchent le haut de la façade. Chaque vue a les siens.
    # La vue haute montre tout l'avant-corps : faisceaux larges, et un projecteur pour le soleil
    # de laiton. La vue large coupe la façade vers 12,5 m : des faisceaux plus serrés, pointés
    # plus bas, pour que la lumière meure avant le bord haut de l'image (les barres du récit).
    for k in range(6):
        x = -4.5 + k * 1.8
        for view, aim, power, cone in (('tall', 10.2, WASH_POWER, 85), ('wide', WASH_LOW_AIM, WASH_LOW, 64)):
            spot = kit.spot_light(f'Facade_Wash{view.title()}{k}', (x, -2.2, MQ_Z1 + 0.15), (x * 0.8, CENTER_Y, aim),
                                  power, cone, 1.0, WARM, 0.08, collection=lamps)
            _lamp(spot, 'lights', view)
    spot = kit.spot_light('Facade_WashSun', (0.0, -2.6, MQ_Z1 + 0.15), (0.0, CENTER_Y, 13.1), WASH_SUN, 26, 1.0,
                          WARM, 0.08, collection=lamps)
    _lamp(spot, 'lights', 'tall')


def _pylon(m, coll, lamps):
    """Enseigne verticale à droite de la marquise : panneau sombre vide, bordé d'un filet lumineux."""
    st = m['stone']
    _span('Facade_Pylon', PY_X0, PY_X1, PY_Y, 0.4, 0.0, PY_H - 1.2, st, coll)
    _span('Facade_PylonStep1', PY_X0 + 0.2, PY_X1 - 0.2, PY_Y + 0.2, 0.4, PY_H - 1.2, PY_H - 0.6, st, coll)
    _span('Facade_PylonStep2', PY_X0 + 0.4, PY_X1 - 0.4, PY_Y + 0.4, 0.4, PY_H - 0.6, PY_H, st, coll)
    x0, x1, z0, z1 = BLADE
    _span('Facade_Blade', x0, x1, BLADE_Y, BLADE_Y + 0.02, z0, z1, m['panel'], coll)
    brass, trim, tube, granite = Batch(), Batch(), Batch(), Batch()
    granite.span(PY_X0 - 0.04, PY_X1 + 0.04, PY_Y - 0.04, 0.4, 0.0, 0.45)
    for k, inset in enumerate((0.0, 0.2, 0.4)):
        z = PY_H - 1.2 + 0.6 * k
        brass.span(PY_X0 + inset - 0.04, PY_X1 - inset + 0.04, PY_Y + inset - 0.04, 0.4, z, z + 0.06)
    for w, proud in ((0.11, 0.035),):                    # cadre de laiton du panneau
        brass.span(x0 - w, x1 + w, PY_Y - proud, PY_Y, z1, z1 + w)
        brass.span(x0 - w, x1 + w, PY_Y - proud, PY_Y, z0 - w, z0)
        brass.span(x0 - w, x0, PY_Y - proud, PY_Y, z0, z1)
        brass.span(x1, x1 + w, PY_Y - proud, PY_Y, z0, z1)
    for x in (6.6, 6.9, 7.2):                            # joncs verticaux, au-dessus et au-dessous
        trim.span(x - 0.07, x + 0.07, PY_Y - 0.07, PY_Y, z1 + 0.5, PY_H - 1.4)
        trim.span(x - 0.07, x + 0.07, PY_Y - 0.07, PY_Y, 0.6, z0 - 0.45)
    # Filet lumineux : un tube qui fait le tour du panneau, posé sur son cadre.
    r, off, y = 0.022, 0.055, PY_Y - 0.06
    tube.cylinder(r, x1 - x0 + 2 * off, ((x0 + x1) / 2, y, z1 + off), axis='X', segments=12)
    tube.cylinder(r, x1 - x0 + 2 * off, ((x0 + x1) / 2, y, z0 - off), axis='X', segments=12)
    tube.cylinder(r, z1 - z0 + 2 * off, (x0 - off, y, (z0 + z1) / 2), segments=12)
    tube.cylinder(r, z1 - z0 + 2 * off, (x1 + off, y, (z0 + z1) / 2), segments=12)
    brass.finish('Facade_PylonBrass', m['brass'], coll)
    trim.finish('Facade_PylonTrim', m['trim'], coll)
    tube.finish('Facade_BladeTube', m['tube'], coll, smooth=60.0)
    granite.finish('Facade_PylonPlinth', m['granite'], coll)
    # Deux lumières rasantes, logées dans le cadre du panneau : elles font vivre les joncs.
    # Celle du haut ne sert qu'à la vue haute : dans la vue large elle éclairerait le coin
    # haut-droit de l'image, là où le site pose ses boutons.
    for name, z, aim, power, view in (('Up', z1 + 0.3, PY_H, PYLON_UP, 'tall'), ('Down', z0 - 0.3, 0.2, PYLON_DOWN, None)):
        spot = kit.spot_light('Facade_Pylon' + name, (6.9, PY_Y - 0.22, z), (6.9, PY_Y, aim), power, 90, 1.0,
                              WARM, 0.05, collection=lamps)
        _lamp(spot, 'lights', view)


def _entrance(m, coll, lamps):
    """Renfoncement, trois doubles portes vitrées, hall éclairé, deux vitrines d'affiches."""
    _span('Facade_RecessFloor', -DOOR_X, DOOR_X, -0.01, RECESS, -0.3, 0.004, m['terrazzo'], coll)
    _span('Facade_HallFloor', -HALL_X, HALL_X, RECESS, HALL_Y, -0.3, 0.0, m['carpet'], coll)
    wall = m['hall_wall']
    _span('Facade_HallBack', -HALL_X, HALL_X, HALL_Y - 0.05, HALL_Y + 0.05, 0.0, RECESS_H, wall, coll)
    _span('Facade_HallCeiling', -HALL_X, HALL_X, RECESS, HALL_Y, RECESS_H - 0.02, RECESS_H + 0.02, wall, coll)
    for side in (-1, 1):
        x0, x1 = sorted((side * (HALL_X - 0.04), side * (HALL_X + 0.02)))
        _span(f'Facade_HallSide{side}', x0, x1, RECESS, HALL_Y, 0.0, RECESS_H, wall, coll)
        x0, x1 = sorted((side * DOOR_X, side * HALL_X))
        _span(f'Facade_HallFront{side}', x0, x1, RECESS - 0.02, RECESS + 0.04, 0.0, RECESS_H, wall, coll)

    brass, glass, beams, coffers, wood, sconces = Batch(), Batch(), Batch(), Batch(), Batch(), Batch()
    # Deux pilastres cannelés encadrent le renfoncement.
    trim = Batch()
    for side in (-1, 1):
        x = side * 3.32
        trim.span(x - 0.2, x + 0.2, -0.1, 0.0, 0.45, RECESS_H)
        for k in range(4):
            trim.cylinder(0.05, 2.55, (x - 0.15 + 0.1 * k, -0.1, 1.875), segments=12)
        for z in (0.45, 3.15):
            trim.span(x - 0.24, x + 0.24, -0.15, 0.0, z, z + 0.15)
    trim.finish('Facade_EntranceTrim', m['trim'], coll)
    # Plafond à caissons lumineux : 4 × 3 panneaux entre des poutres.
    cell_x, cell_y = 2 * HALL_X / 4, (HALL_Y - RECESS) / 3
    for i in range(5):
        x = -HALL_X + i * cell_x
        beams.span(x - 0.13, x + 0.13, RECESS, HALL_Y, RECESS_H - 0.2, RECESS_H - 0.02)
    for j in range(4):
        y = RECESS + j * cell_y
        beams.span(-HALL_X, HALL_X, y - 0.13, y + 0.13, RECESS_H - 0.2, RECESS_H - 0.02)
    for i in range(4):
        for j in range(3):
            x, y = -HALL_X + (i + 0.5) * cell_x, RECESS + (j + 0.5) * cell_y
            coffers.span(x - cell_x / 2 + 0.3, x + cell_x / 2 - 0.3, y - cell_y / 2 + 0.3, y + cell_y / 2 - 0.3,
                         RECESS_H - 0.05, RECESS_H - 0.03)
    # Comptoir au fond, niche lumineuse derrière lui, lambris, appliques.
    _span('Facade_Counter', -2.3, 2.3, 7.0, 7.7, 0.0, 1.08, m['wood'], coll, bevel=0.02)
    brass.span(-2.36, 2.36, 6.94, 7.76, 1.08, 1.12)
    brass.span(-2.3, 2.3, 6.97, 7.0, 0.12, 0.16)
    for k in range(12):
        wood.span(-2.2 + k * 0.4 - 0.03, -2.2 + k * 0.4 + 0.03, 6.96, 7.0, 0.2, 1.04)
    _span('Facade_Niche', -1.9, 1.9, HALL_Y - 0.09, HALL_Y - 0.05, 1.75, 2.75, m['niche'], coll)
    for x0, x1, z0, z1 in ((-2.0, 2.0, 2.75, 2.83), (-2.0, 2.0, 1.67, 1.75), (-2.0, -1.9, 1.75, 2.75), (1.9, 2.0, 1.75, 2.75)):
        brass.span(x0, x1, HALL_Y - 0.12, HALL_Y - 0.05, z0, z1)
    wood.span(-HALL_X, HALL_X, HALL_Y - 0.09, HALL_Y - 0.05, 0.0, 0.95)
    for side in (-1, 1):
        x = side * (HALL_X - 0.04)
        xa, xb = sorted((x, x - side * 0.04))
        wood.span(xa, xb, RECESS, HALL_Y, 0.0, 0.95)
        for y in (3.3, 5.6, 7.9):
            sconces.cylinder(0.085, 0.42, (x - side * 0.12, y, 2.15), segments=16)
            brass.span(min(x, x - side * 0.14), max(x, x - side * 0.14), y - 0.05, y + 0.05, 1.86, 1.92)
        sconces.cylinder(0.085, 0.42, (side * 3.2, HALL_Y - 0.17, 2.15), segments=16)
        brass.span(side * 3.2 - 0.05, side * 3.2 + 0.05, HALL_Y - 0.19, HALL_Y - 0.05, 1.86, 1.92)

    # Portes : quatre poteaux, trois travées de deux vantaux, impostes vitrées.
    y = RECESS
    for x in (-3.0, -1.0, 1.0, 3.0):
        brass.span(x - 0.07, x + 0.07, y - 0.08, y + 0.08, 0.0, RECESS_H)
    brass.span(-DOOR_X, DOOR_X, y - 0.07, y + 0.07, DOOR_H, DOOR_H + 0.1)
    brass.span(-DOOR_X, DOOR_X, y - 0.07, y + 0.07, RECESS_H - 0.1, RECESS_H)
    for bay in range(3):
        x0 = -3.0 + bay * 2.0 + 0.07
        x1 = x0 + 1.86
        mid = (x0 + x1) / 2
        for a, b in ((x0, mid - 0.004), (mid + 0.004, x1)):
            brass.span(a, a + 0.06, y - 0.025, y + 0.025, 0.02, DOOR_H)
            brass.span(b - 0.06, b, y - 0.025, y + 0.025, 0.02, DOOR_H)
            brass.span(a, b, y - 0.025, y + 0.025, DOOR_H - 0.07, DOOR_H)
            brass.span(a, b, y - 0.025, y + 0.025, 0.02, 0.26)
            glass.span(a + 0.06, b - 0.06, y - 0.006, y + 0.006, 0.26, DOOR_H - 0.07)
        for x in (mid - 0.14, mid + 0.14):                # barres de poussée
            brass.cylinder(0.018, 1.1, (x, y - 0.08, 1.25), segments=12)
            for z in (0.8, 1.7):
                brass.span(x - 0.012, x + 0.012, y - 0.08, y - 0.02, z - 0.012, z + 0.012)
        glass.span(x0, x1, y - 0.006, y + 0.006, DOOR_H + 0.1, RECESS_H - 0.1)
        for k in (1, 2):
            x = x0 + k * (x1 - x0) / 3
            brass.span(x - 0.015, x + 0.015, y - 0.02, y + 0.02, DOOR_H + 0.1, RECESS_H - 0.1)

    # Vitrines d'affiches : cadre de laiton, panneau gris mat (le site y pose l'affiche), rampe au-dessus.
    strip = Batch()
    posters = bpy.data.collections.new(NAME + '_Posters')   # seuls receveurs de l'appoint des vitrines
    for side in (-1, 1):
        x = side * SHOWCASE_X
        x0, x1, z0, z1 = x - SHOWCASE_W / 2, x + SHOWCASE_W / 2, SHOWCASE_Z, SHOWCASE_Z + SHOWCASE_H
        poster = _span(f'Facade_Poster{side}', x0, x1, SHOWCASE_Y, 0.0, z0, z1, m['poster'], coll)
        posters.objects.link(poster)
        for a, b, c, d in ((x0 - 0.09, x1 + 0.09, z1, z1 + 0.09), (x0 - 0.09, x1 + 0.09, z0 - 0.09, z0),
                           (x0 - 0.09, x0, z0, z1), (x1, x1 + 0.09, z0, z1)):
            brass.span(a, b, -0.075, 0.0, c, d)
        # La rampe : une casquette de laiton, un filet lumineux dessous. Une lampe y éclaire le haut
        # du panneau ; un appoint large, devant, n'éclaire que le panneau (sinon le bas reste noir).
        brass.span(x0 - 0.05, x1 + 0.05, -0.36, 0.0, z1 + 0.13, z1 + 0.18)
        strip.span(x0 + 0.03, x1 - 0.03, -0.34, -0.29, z1 + 0.115, z1 + 0.13)
        lamp = kit.area_light(f'Facade_ShowcaseLamp{side}', (x, -0.31, z1 + 0.1), (x, -0.02, z0 + 0.5),
                              SHOWCASE_POWER, (SHOWCASE_W - 0.1, 0.05), WARM, collection=lamps)
        _lamp(lamp, 'glow')
        fill = kit.area_light(f'Facade_ShowcaseFill{side}', (x, -1.3, z0 + SHOWCASE_H / 2), (x, 0.0, z0 + SHOWCASE_H / 2),
                              SHOWCASE_FILL, (SHOWCASE_W, SHOWCASE_H), WARM, collection=lamps)
        fill.light_linking.receiver_collection = posters
        _lamp(fill, 'glow')
    brass.finish('Facade_EntranceBrass', m['brass'], coll, smooth=50.0)
    glass.finish('Facade_DoorGlass', m['door_glass'], coll)
    beams.finish('Facade_HallBeams', m['hall_wall'], coll)
    coffers.finish('Facade_HallCoffers', m['coffer'], coll)
    wood.finish('Facade_HallWood', m['wood'], coll)
    sconces.finish('Facade_HallSconces', m['sconce'], coll, smooth=60.0)
    strip.finish('Facade_ShowcaseStrips', m['strip'], coll)


def _carpet(m, coll):
    """Tapis rouge des portes à la bordure, potelets de laiton et cordons."""
    _span('Facade_RedCarpet', -1.15, 1.15, -WALK + 0.5, RECESS - 0.1, 0.0, 0.014, m['carpet'], coll)
    brass, rope = Batch(), Batch()
    posts = (-0.5, -2.1, -3.7)
    for side in (-1, 1):
        x = side * 1.45
        for y in posts:
            brass.cylinder(0.16, 0.03, (x, y, 0.015), segments=24)
            brass.cylinder(0.024, 0.95, (x, y, 0.5), segments=12)
            brass.sphere(0.045, (x, y, 0.99), 12, 8)
        for y0, y1 in zip(posts, posts[1:]):                # cordon en chaînette, par petits tronçons
            points = [Vector((x, y0 + (y1 - y0) * t / 10, 0.93 - 0.22 * (1 - (2 * t / 10 - 1) ** 2))) for t in range(11)]
            for a, b in zip(points, points[1:]):
                seg = b - a
                rope.box((0.036, seg.length + 0.01, 0.036), (a + b) / 2,
                         Matrix.Rotation(math.atan2(seg.z, seg.y), 4, 'X'))
    brass.finish('Facade_Stanchions', m['brass'], coll, smooth=50.0)
    rope.finish('Facade_Ropes', m['rope'], coll)


def _neighbours(m, coll, lamps, rng):
    """Voisins : une rangée d'immeubles simples qui fuit à gauche, un immeuble à droite."""
    row = bpy.data.objects.new(NAME + '_Row', None)
    coll.objects.link(row)
    row.location = (ROW_START[0], ROW_START[1], 0.0)
    row.rotation_euler = (0.0, 0.0, math.pi - math.radians(BEND))
    # Repère de la rangée : u le long des façades (en s'éloignant du cinéma), v vers la rue.
    panes, lit, frames, iron, globes = Batch(), Batch(), Batch(), Batch(), Batch()
    plaster = (m['plaster_a'], m['plaster_b'], m['plaster_c'])

    def front(u0, width, height, index, allow_lit):
        frames.span(u0, u0 + width, 0.0, 0.14, height - 0.55, height - 0.33)
        frames.span(u0, u0 + width, 0.0, 0.08, 3.2, 3.36)
        panes.span(u0 + 0.9, u0 + width - 0.9, 0.0, 0.03, 0.55, 2.85)       # devanture fermée
        count = max(2, int((width - 1.4) // 2.4))
        gap = width / count
        z = 4.1
        while z + 1.7 < height - 0.8:
            for k in range(count):
                u = u0 + (k + 0.5) * gap
                target = lit if allow_lit and rng.random() < 0.14 else panes
                target.span(u - 0.5, u + 0.5, 0.0, 0.03, z, z + 1.65)
                frames.span(u - 0.6, u + 0.6, 0.0, 0.1, z - 0.09, z)
                frames.span(u - 0.03, u + 0.03, 0.03, 0.05, z, z + 1.65)
            z += 2.9

    u = 0.0
    for index, (width, height) in enumerate(ROW):
        body = kit.box(f'Facade_Row{index}', (width - 0.02, 12.0, height), (u + width / 2, -6.0, height / 2),
                       plaster[index % 3], collection=coll)
        body.parent = row
        front(u, width, height, index, index >= 2)
        u += width
    lantern = _lamp_data('Facade_LanternLight', 'POINT', LANTERN, (1.0, 0.97, 0.92), 0.17)
    for k, u in enumerate(LANTERNS):
        iron.span(u - 0.03, u + 0.03, 0.0, 0.85, 4.84, 4.9)
        iron.span(u - 0.03, u + 0.03, 0.82, 0.88, 4.68, 4.9)
        globes.sphere(0.17, (u, 0.85, 4.52), 16, 10)
        _point(f'Facade_Lantern{k}', lantern, (u, 0.85, 4.52), 'night', lamps, parent=row)
    for batch, name, material in ((panes, 'Facade_RowPanes', m['dark_glass']), (lit, 'Facade_RowLit', m['window_lit']),
                                  (frames, 'Facade_RowFrames', m['window_frame']), (iron, 'Facade_RowIron', m['iron'])):
        batch.finish(name, material, coll).parent = row
    globe = globes.finish('Facade_RowLanterns', m['lantern'], coll, smooth=60.0)
    globe.parent = row
    globe.visible_shadow = False
    globe.visible_diffuse = False

    # Le voisin de droite, dans le plan de la façade.
    _span('Facade_Right', HALF + 0.4, HALF + 17.0, 0.0, DEPTH, 0.0, 13.5, m['plaster_b'], coll)
    right_panes, right_frames = Batch(), Batch()
    right_frames.span(HALF + 0.4, HALF + 17.0, -0.14, 0.0, 12.95, 13.17)
    right_panes.span(HALF + 1.2, HALF + 16.2, -0.03, 0.0, 0.55, 2.85)
    for k in range(6):
        for z in (4.1, 7.0, 9.9):
            x = HALF + 1.9 + k * 2.6
            right_panes.span(x - 0.5, x + 0.5, -0.03, 0.0, z, z + 1.65)
            right_frames.span(x - 0.6, x + 0.6, -0.1, 0.0, z - 0.09, z)
    right_panes.finish('Facade_RightPanes', m['dark_glass'], coll)
    right_frames.finish('Facade_RightFrames', m['window_frame'], coll)


def _beams(volumes, lamps):
    """Deux faisceaux de projecteurs dans le ciel, derrière le toit (passe beams)."""
    for index, (x, aim) in enumerate(((-1.6, -11.0), (1.9, 9.5))):
        source, target = Vector((x, 8.0, 12.6)), Vector((aim, 6.0, 62.0))
        axis = (target - source).normalized()
        side = axis.cross(Vector((0.0, 1.0, 0.0))).normalized()
        up = side.cross(axis)

        def ring(center, half):
            return [tuple(center + side * sx * half + up * sy * half) for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1))]

        shaft = kit.light_shaft(f'Facade_Beam{index}', ring(source + axis * 0.4, 0.45), ring(source + axis * 62.0, 4.4),
                                BEAM_DENSITY, anisotropy=0.0, noise_scale=0.2, contrast=0.3)
        _adopt(shaft, volumes)
        shaft['facade_volume'] = True
        spot = kit.spot_light(f'Facade_BeamSpot{index}', tuple(source), tuple(target), BEAM_POWER, 7.4, 0.7,
                              (0.88, 0.92, 1.0), 0.3, collection=lamps)
        _lamp(spot, 'beams')


def camera(view):
    return bpy.data.objects[f'{NAME}_Cam{view.title()}']


def _cameras(root):
    for view, spec in VIEWS.items():
        data = bpy.data.cameras.new(f'{NAME}_Cam{view.title()}')
        data.sensor_fit = 'HORIZONTAL'
        data.sensor_width = 36.0
        data.lens = spec['lens']
        data.shift_x = 0.0
        data.shift_y = spec['shift_y']
        data.clip_start = 0.1
        data.clip_end = 800.0
        cam = bpy.data.objects.new(f'{NAME}_Cam{view.title()}', data)
        root.objects.link(cam)
        cam.location = spec['loc']
        cam.rotation_euler = (math.pi / 2 + math.radians(spec['pitch']), 0.0, math.radians(spec['yaw']))


def build(scene):
    """Construit toute la rue dans `scene` (supposée vide : appeler reset() avant)."""
    started = time.time()
    rng = random.Random(SEED)
    root = bpy.data.collections.new(NAME)
    scene.collection.children.link(root)
    arch = _collection(NAME + '_Architecture', root)
    street = _collection(NAME + '_Street', root)
    lamps = _collection(NAME + '_Lights', root)
    volumes = _collection(NAME + '_Volumes', root)
    m = materials()

    night_world(NAME + '_World')
    black = bpy.data.worlds.new(NAME + '_WorldBlack')
    background = next(n for n in black.node_tree.nodes if n.type == 'BACKGROUND')
    background.inputs['Color'].default_value = (0.0, 0.0, 0.0, 1.0)
    scene.world = bpy.data.worlds[NAME + '_World']

    _ground(m, street)
    _cinema(m, arch)
    _marquee(m, arch, lamps)
    _pylon(m, arch, lamps)
    _entrance(m, arch, lamps)
    _carpet(m, arch)
    _neighbours(m, street, lamps, rng)
    _beams(volumes, lamps)

    # La lune : douce, du haut-avant-gauche.
    moon = bpy.data.lights.new(NAME + '_Moon', 'SUN')
    moon.energy = MOON
    moon.color = (0.96, 0.98, 1.0)
    moon.angle = math.radians(6.0)
    sun = bpy.data.objects.new(NAME + '_Moon', moon)
    lamps.objects.link(sun)
    sun.rotation_euler = Vector((0.36, 0.60, -0.72)).to_track_quat('-Z', 'Y').to_euler()
    _lamp(sun, 'night')
    sun.visible_glossy = True                             # la lune pose ses reflets sur le laiton et le verre

    _cameras(root)
    scene.camera = camera('wide')
    apply_kind(scene, 'night')
    settings(scene, 'night', 'wide')
    print(f'BUILT {len(facade_objects(scene))} objets en {time.time() - started:.1f} s')
    return scene


# ─── Passes de rendu ─────────────────────────────────────────────────────────

def apply_kind(scene, kind, view=None):
    """Met la rue dans l'état d'une passe : lueurs des matières, lampes, faisceaux, monde.
    `view` éteint les lampes réservées à l'autre vue (sans elle, toutes celles de la passe brillent)."""
    if kind not in KINDS:
        raise ValueError(f'passe inconnue : {kind}')
    for material in bpy.data.materials:
        if not material.name.startswith(NAME) or 'facade_group' not in material:
            continue
        lit = material['facade_group'] == kind
        nodes = material.node_tree.nodes
        switch = nodes.get('facade_switch')
        if switch is not None:
            switch.outputs[0].default_value = 1.0 if lit else 0.0
            continue
        value = material['facade_strength'] if lit else 0.0
        for node in nodes:
            if node.type == 'BSDF_PRINCIPLED':
                node.inputs['Emission Strength'].default_value = value
            elif node.type == 'EMISSION':
                node.inputs['Strength'].default_value = value
    for obj in facade_objects(scene):
        if obj.type == 'LIGHT':
            only = obj.get('facade_view')
            obj.hide_render = obj.get('facade_group') != kind or (view is not None and only not in (None, view))
        elif obj.get('facade_volume'):
            obj.hide_render = kind != 'beams'
    scene.world = bpy.data.worlds[NAME + ('_World' if kind == 'night' else '_WorldBlack')]
    scene['facade_kind'] = kind


def settings(scene, kind, view='wide', width=None, samples=None):
    """Réglages de rendu d'une passe ; `width` et `samples` réduits pour les essais."""
    spec = VIEWS[view]
    full_w, full_h = spec['size']
    width = width or full_w
    kit.setup_render(scene, width, round(width * full_h / full_w), samples or spec['samples'], EXPOSURE)
    cycles = scene.cycles
    cycles.seed = SEED
    cycles.use_animated_seed = False
    cycles.volume_bounces = 0
    cycles.filter_width = 1.5
    cycles.adaptive_threshold = 0.01
    cycles.sample_clamp_indirect = 6.0
    cycles.caustics_reflective = False
    cycles.caustics_refractive = False
    cycles.blur_glossy = 0.6
    render = scene.render
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGB'
    render.image_settings.color_depth = '8'
    render.dither_intensity = 1.0
    render.use_border = False
    scene.view_settings.gamma = 1.0
    scene.view_settings.use_curve_mapping = False
    scene.camera = camera(view)


def _matrix(obj):
    """Matrice monde d'un objet sans parent, recalculée (matrix_world peut dater)."""
    return Matrix.LocRotScale(obj.location, obj.rotation_euler.to_quaternion(), obj.scale)


class _Projector:
    """Pixels (x, y depuis le haut) de points du monde dans l'image pleine taille d'une vue."""

    def __init__(self, scene, view):
        self.scene, self.cam = scene, camera(view)
        self.size = VIEWS[view]['size']
        self.cam.matrix_world = _matrix(self.cam)
        self.right = self.cam.matrix_world.to_3x3() @ Vector((1.0, 0.0, 0.0))

    def __call__(self, co):
        render = self.scene.render
        keep = (render.resolution_x, render.resolution_y)
        render.resolution_x, render.resolution_y = self.size
        ndc = world_to_camera_view(self.scene, self.cam, Vector(co))
        render.resolution_x, render.resolution_y = keep
        return [round(ndc.x * self.size[0], 1), round((1 - ndc.y) * self.size[1], 1)]

    def rect(self, x0, x1, z0, z1, y):
        """Coins d'un rectangle du plan y : haut-gauche, haut-droit, bas-droit, bas-gauche."""
        return [self((x0, y, z1)), self((x1, y, z1)), self((x1, y, z0)), self((x0, y, z0))]

    def disc(self, center, radius):
        """Centre et rayon apparent (pixels) d'un globe."""
        c = self(center)
        e = self(Vector(center) + self.right * radius)
        return [c[0], c[1], round(math.hypot(e[0] - c[0], e[1] - c[1]), 1)]


def geometry(scene, view):
    """Tout ce que le site doit savoir placer, en pixels de l'image pleine taille."""
    p = _Projector(scene, view)
    cases = []
    for side in (-1, 1):
        x = side * SHOWCASE_X
        cases.append(p.rect(x - SHOWCASE_W / 2, x + SHOWCASE_W / 2, SHOWCASE_Z, SHOWCASE_Z + SHOWCASE_H, SHOWCASE_Y))
    spec = VIEWS[view]
    return {
        'view': view,
        'size': list(spec['size']),
        'sign': p.rect(*SIGN, SIGN_Y),
        'signAspect': round((SIGN[1] - SIGN[0]) / (SIGN[3] - SIGN[2]), 3),
        'blade': p.rect(*BLADE, BLADE_Y),
        'bladeAspect': round((BLADE[1] - BLADE[0]) / (BLADE[3] - BLADE[2]), 4),
        'showcases': cases,
        'hours': [p.disc(c, HOUR_R) for c in hour_bulbs()],
        'bulbs': [p.disc(c, DECO_R) for c in deco_bulbs()],
        'marks': {
            'horizon': p((spec['loc'][0], 4000.0, spec['loc'][2]))[1],
            'foot': p((0.0, 0.0, 0.0)),
            'doors': p.rect(-DOOR_X, DOOR_X, 0.0, RECESS_H, RECESS),
            'curb': p((0.0, -WALK, 0.0)),
            'marquee': p.rect(-MQ_X, MQ_X, MQ_Z0, MQ_Z1, MQ_Y),
            'wing': p((-HALF, 0.0, WING_H)),
            'top': p((0.0, CENTER_Y, TIERS[-1][1])),
            'pylon': p.rect(PY_X0, PY_X1, 0.0, PY_H, PY_Y),
        },
        'camera': {'location': list(spec['loc']), 'yaw': spec['yaw'], 'pitch': spec['pitch'],
                   'lens': spec['lens'], 'shiftY': spec['shift_y']},
    }


def export(scene, out_dir, view):
    """facade-<vue>.json : la géométrie brute, qu'encode.py met au format du site."""
    os.makedirs(out_dir, exist_ok=True)
    path = os.path.join(out_dir, f'facade-{view}.json')
    with open(path, 'w', encoding='utf-8') as handle:
        json.dump(geometry(scene, view), handle, ensure_ascii=False, indent=1)
    return path


def render(scene, kind, out_dir, view='wide', width=None, samples=None, name=None, band=None):
    """Rend une passe d'une vue dans out_dir/facade-<vue>-<passe>.png, et écrit facade-<vue>.json.

    `width` et `samples` servent aux essais rapides, `name` change le nom du
    fichier. `band=(i, n)` ne rend que la bande i (comptée depuis le haut) d'un
    découpage en n bandes horizontales, avec un petit recouvrement : le fichier
    garde la taille de l'image, noir hors de la bande, et encode.py recolle.
    """
    os.makedirs(out_dir, exist_ok=True)
    apply_kind(scene, kind, view)
    settings(scene, kind, view, width, samples)
    stem = name or f'facade-{view}-{kind}'
    rd = scene.render
    if band:
        index, count = band
        pad = BAND_PAD / rd.resolution_y
        rd.use_border = True
        rd.use_crop_to_border = False
        rd.border_min_x, rd.border_max_x = 0.0, 1.0
        rd.border_max_y = min(1.0, 1.0 - index / count + pad)
        rd.border_min_y = max(0.0, 1.0 - (index + 1) / count - pad)
        stem += f'.band{index}of{count}'
    path = os.path.join(out_dir, stem + '.png')
    rd.filepath = path
    started = time.time()
    bpy.ops.render.render(write_still=True, scene=scene.name)
    elapsed = time.time() - started
    rd.use_border = False
    export(scene, out_dir, view)
    print(f'RENDERED {view} {kind} {rd.resolution_x}x{rd.resolution_y} {scene.cycles.samples} éch. '
          f'en {elapsed:.1f} s → {path}')
    return path


def report(scene, view):
    """Positions utiles en pourcentage de l'image, pour vérifier le cadrage."""
    data = geometry(scene, view)
    width, height = data['size']

    def pct(point):
        return f'({point[0] / width * 100:5.1f} %, {point[1] / height * 100:5.1f} %)'

    def quad(points):
        return ' '.join(pct(q) for q in points)

    sign = data['sign']
    left, right = sign[3][1] - sign[0][1], sign[2][1] - sign[1][1]
    lines = [f'── {view} {width}×{height}',
             f'caisson (HG HD BD BG) : {quad(sign)} ; côté droit / gauche = {right / left:.3f}',
             f'panneau du pylône     : {quad(data["blade"])}',
             f'vitrine gauche        : {quad(data["showcases"][0])}',
             f'vitrine droite        : {quad(data["showcases"][1])}',
             f'portes                : {quad(data["marks"]["doors"])}',
             f'marquise              : {quad(data["marks"]["marquee"])}',
             f'pylône                : {quad(data["marks"]["pylon"])}',
             f'pied de la façade {pct(data["marks"]["foot"])}, bordure {pct(data["marks"]["curb"])}, '
             f'horizon {data["marks"]["horizon"] / height * 100:.1f} %',
             f'haut de l’aile gauche {pct(data["marks"]["wing"])}, sommet {pct(data["marks"]["top"])}',
             f'ampoules des heures : 0 h {data["hours"][0]}, 23 h {data["hours"][-1]} ; '
             f'décoratives : {len(data["bulbs"])}, première {data["bulbs"][0]}']
    print('\n'.join(lines))
    return data
