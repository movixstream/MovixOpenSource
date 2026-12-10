"""Scène de théâtre à trois rideaux : page « Devine ton numéro 1 » du Wrapped.

Le membre choisit un des trois rideaux ; celui-ci s'ouvre (24 images) sur le
vide ou sur son numéro 1 « en gloire ». Ce script tourne dans le Blender
ouvert de l'utilisateur, par le MCP « MCP for Blender ». Il construit la
scène dans `WR_Curtains` (toutes ses données sont préfixées `WR_Curtains`,
rien d'autre n'est touché) et la rend en couches, même caméra :

- `stage` : le cadre de scène (piliers laqués, plancher, rampe, galons et
  franges d'or), sur fond transparent ; le velours y est un trou ;
- `pelmet` : le lambrequin de velours seul, sur fond transparent ;
- `frame` : une paire de rideaux (travée du milieu, cadrage serré), fermée,
  ouverte, ou une des 24 images de l'ouverture ; la même image sert aux
  trois travées, décalée par le site ;
- `glory` : la lumière seule du projecteur du gagnant (tout le reste éteint),
  que le site ajoute par-dessus en mode « écran », teintée à l'or du n°1 ;
- `all` : tout ensemble, pour les aperçus.

Le velours est rendu gris clair : le site le multiplie par la couleur de
l'ambiance (`background-blend-mode: multiply`). L'or des franges reste or.

Deux mises en page : `lg` (paysage, ordinateur) et `sm` (portrait,
téléphone : trois rideaux étroits et hauts, grand plancher pour les
boutons). Chacune a une zone utile (`safe`) que le site fait tenir entre
ses barres ; le reste de l'image est de la marge.

Dans Blender (chaque appel du MCP repart de zéro côté Python) :

    import sys, importlib
    sys.path.insert(0, r'<dépôt movix>\\brand\\wrapped-curtains')
    import curtains; importlib.reload(curtains)
    scene = curtains.reset()          # seules les données WR_Curtains sont effacées
    curtains.build(scene, 'lg')
    curtains.render(scene, 'all', r'<dépôt movix>\\work\\wrapped-curtains', scale=0.5, samples=48)
    curtains.queue_motion(r'<dépôt movix>\\work\\wrapped-curtains')   # vidéo de l'ouverture, en file

Repères : X vers la droite de l'image, Y vers le fond de scène (la caméra
regarde vers +Y, à l'horizontale ; l'objectif est décentré pour garder les
verticales droites), Z en haut. Le plancher est à z = 0, la face avant des
piliers vers y = 0. Les positions données au site sont celles du « plan du
cadre » (y = 0) : 1 m y vaut `px_m` pixels.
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

import kit  # noqa: E402  (outils communs des salles : matières, boîtes, lumières)

NAME = 'WR_Curtains'             # préfixe de toutes nos données, et nom de la scène
SEED = 11
FRAMES = 24                      # images de l'ouverture d'un rideau
SAMPLES = 256
EXPOSURE = 0.0

LAYOUTS = {
    # `top` : hauteur (m, au plan du cadre) du bord haut de l'image ; `edge` : distance
    # (m, au plan du cadre) entre le pied des rideaux et le bord de scène dans l'image.
    # L'image déborde largement de la zone utile : sur un écran plus large ou plus haut que prévu
    # (21:9, téléphone très allongé, fenêtre presque carrée), c'est encore de la scène qu'on voit.
    # `light_half` : demi-largeur pour laquelle les lumières en nappe ont été réglées ; leur puissance
    # suit la largeur de l'image, pour que la zone utile garde le même éclairage.
    'lg': {'size': (2800, 1650), 'px_m': 192.0, 'top': 6.2, 'bay_w': 2.8, 'bay_h': 3.25, 'pillar': 0.5,
           'title_h': 1.05, 'floor_h': 0.79, 'margin': 0.5, 'distance': 12.0, 'apron': 3.6, 'edge': 0.66,
           'scallops': 6, 'folds': 7, 'lamp_gap': 0.5, 'glory_floor': 0.6, 'light_half': 6.25},
    'sm': {'size': (1152, 1872), 'px_m': 144.0, 'top': 8.6, 'bay_w': 1.6, 'bay_h': 4.6, 'pillar': 0.24,
           'title_h': 1.9, 'floor_h': 2.6, 'margin': 0.1, 'distance': 16.0, 'apron': 6.5, 'edge': 2.75,
           'scallops': 4, 'folds': 4, 'lamp_gap': 0.4, 'glory_floor': 1.0, 'light_half': 4.0},
}

# Profondeurs (y) : lambrequin devant, piliers, plan du trou, rideaux, fond de scène.
Y_PELMET, PILLAR_Y0, PILLAR_Y1, Y_MASK, Y_DRAPE, Y_BACK = -0.12, -0.08, 0.30, 0.40, 0.56, 6.5
RAIL_INSET = 0.03                # la tringle s'arrête un peu avant l'axe du pilier
OVERLAP = 0.05                   # chaque pan dépasse le milieu : fermés, ils se croisent
FOLD_CLOSED, FOLD_OPEN = 1.2, 2.0   # balancement (rad) de la tangente d'un pli, fermé puis replié
SPREAD = 0.7                     # les plis proches du bord menant se serrent d'abord
LAG = 0.07                       # le bas du rideau suit le haut avec ce retard (part de la durée)
SCALLOP_DEPTH = 0.16

# Lumières (W).
KEY_POWER, POOL_POWER, FOOT_POWER, BULB_GLOW, VOID_POWER, WASH_POWER = 300.0, 1500.0, 240.0, 1.2, 1700.0, 520.0
GLORY_SPOT, GLORY_RIM, HAZE = 12000.0, 2500.0, 0.012


class Geo:
    """Toutes les mesures d'une mise en page."""

    def __init__(self, layout):
        cfg = LAYOUTS[layout]
        self.layout = layout
        self.cfg = cfg
        self.width, self.height = cfg['size']
        self.px_m = cfg['px_m']
        self.half = self.width / self.px_m / 2          # demi-largeur visible au plan du cadre
        self.top = cfg['top']
        self.bottom = self.top - self.height / self.px_m
        self.bay_w, self.bay_h, self.pillar = cfg['bay_w'], cfg['bay_h'], cfg['pillar']
        self.pitch = self.bay_w + self.pillar
        self.centers = (-self.pitch, 0.0, self.pitch)
        self.span = 3 * self.bay_w + 2 * self.pillar    # largeur des trois travées
        self.distance = cfg['distance']
        self.apron = cfg['apron']
        # Hauteur de l'œil : le bord de scène tombe à `edge` sous le pied des rideaux.
        self.eye = cfg['edge'] * (self.distance - self.apron) / self.apron
        self.scallop = self.pitch / cfg['scallops']
        self.notch = self.bay_h + 0.13                  # pointes hautes des festons
        self.tip = self.notch - SCALLOP_DEPTH           # creux des festons
        self.drape_top = self.bay_h + 0.38
        self.safe_top = self.bay_h + 0.10 + cfg['title_h']

    def project(self, x, y, z):
        """Point du monde → (x, z) au plan du cadre, en mètres."""
        k = self.distance / (self.distance + y)
        return x * k, self.eye + (z - self.eye) * k

    def px(self, x, y, z):
        """Point du monde → pixel (x, y depuis le haut) de l'image pleine taille."""
        px, pz = self.project(x, y, z)
        return self.width / 2 + px * self.px_m, (self.top - pz) * self.px_m

    def box(self, x0, z0, x1, z1):
        """Rectangle du plan du cadre (m) → [x, y, largeur, hauteur] en pixels entiers."""
        left, right = sorted((self.width / 2 + x0 * self.px_m, self.width / 2 + x1 * self.px_m))
        up, down = sorted(((self.top - z0) * self.px_m, (self.top - z1) * self.px_m))
        left, up = math.floor(left), math.floor(up)
        return [left, up, math.ceil(right) - left, math.ceil(down) - up]

    def edge_z(self, x):
        """Bord bas du lambrequin : des festons, pointes aux axes des piliers."""
        u = ((x + self.pitch / 2) / self.scallop) % 1.0
        return self.notch - SCALLOP_DEPTH * math.sin(math.pi * u)

    # ── Boîtes données au site (pixels de l'image pleine taille).

    def bay_boxes(self):
        """Ouverture visible de chaque travée, entre les silhouettes des piliers."""
        out = []
        for cx in self.centers:
            x0, x1 = cx - self.bay_w / 2, cx + self.bay_w / 2
            left = max(self.project(x0, y, 0)[0] for y in (PILLAR_Y0, PILLAR_Y1))
            right = min(self.project(x1, y, 0)[0] for y in (PILLAR_Y0, PILLAR_Y1))
            high = self.project(0, Y_PELMET, self.tip - 0.07)[1]   # sous la frange
            out.append(self.box(left, self.project(0, Y_MASK, 0)[1], right, high))
        return out

    def frame_box(self):
        """Cadrage d'une paire de rideaux (travée du milieu)."""
        half = self.project(self.pitch / 2, Y_DRAPE, 0)[0]
        high = self.project(0, Y_PELMET, self.notch)[1] + 6 / self.px_m
        low = self.project(0, Y_MASK, 0)[1] - 4 / self.px_m
        return self.box(-half, low, half, high)

    def frame_shift(self):
        """Décalage (px) du cadrage d'une travée de côté : un pas, vu à la profondeur des rideaux."""
        return round(self.project(self.pitch, Y_DRAPE, 0)[0] * self.px_m, 2)

    def glory_box(self):
        x, y, w, h = self.frame_box()
        return [x, y, w, h + round(self.cfg['glory_floor'] * self.px_m)]

    def pelmet_box(self):
        low = self.project(0, Y_PELMET, self.tip)[1] - 5 / self.px_m
        return self.box(-self.half, low, self.half, self.top)

    def zones(self):
        half = self.span / 2
        return {
            'safe': self.box(-half - self.cfg['margin'], -self.cfg['floor_h'], half + self.cfg['margin'], self.safe_top),
            'title': self.box(-half, self.bay_h + 0.26, half, self.safe_top - 0.04),
            # Jusqu'au bord de scène, sans sortir de la zone utile (la barre du bas du récit passe dessous).
            'floor': self.box(-half, max(-self.cfg['edge'] + 0.08, -self.cfg['floor_h']), half, -0.08),
        }


def lin(value):
    """Couleur sRGB (« #rrggbb ») en valeurs linéaires (celles de Blender)."""
    value = value.lstrip('#')
    out = []
    for i in (0, 2, 4):
        c = int(value[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def open_ease(t):
    """Allure de l'ouverture : le rideau part tout de suite (on vient de le toucher) et se pose
    doucement. Pas d'élan au départ : sur 24 images, chaque image immobile est une image perdue."""
    t = min(1.0, max(0.0, t))
    return 1.0 - (1.0 - t) ** 2.2


# ─── Scène ───────────────────────────────────────────────────────────────────

def reset():
    """Scène `WR_Curtains` vide. N'efface que les données dont le nom commence par WR_Curtains."""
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


def _walk(coll):
    for obj in coll.objects:
        yield obj
    for child in coll.children:
        yield from _walk(child)


def scene_objects():
    root = bpy.data.collections.get(NAME)
    return list(_walk(root)) if root else []


def _role(obj, role):
    obj['wrc'] = role
    return obj


# ─── Matières ────────────────────────────────────────────────────────────────

def _bsdf(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def velvet(name, color, uv=False):
    """Velours gris clair : lustre sur les arrondis, fin relief, et le « poil »
    (vu de face on regarde dans le poil, plus sombre ; en biais on voit le
    flanc des fibres, plus clair). Avec `uv`, les textures suivent le tissu
    (ses UV sont en mètres) : elles ne glissent pas quand le rideau se plisse."""
    material = kit.principled(name, color, rough=0.82, sheen=1.0, sheen_tint=(1, 1, 1))
    kit.add_noise_bump(material, 320, 0.07)
    tree = material.node_tree
    bsdf = _bsdf(material)
    bsdf.inputs['Sheen Roughness'].default_value = 0.3
    bsdf.inputs['Specular IOR Level'].default_value = 0.2

    weight = tree.nodes.new('ShaderNodeLayerWeight')
    weight.inputs['Blend'].default_value = 0.4
    pile = tree.nodes.new('ShaderNodeMapRange')
    pile.inputs['To Min'].default_value = 0.6
    pile.inputs['To Max'].default_value = 1.55
    tree.links.new(weight.outputs['Facing'], pile.inputs['Value'])
    coords = tree.nodes.new('ShaderNodeTexCoord')
    marble = tree.nodes.new('ShaderNodeTexNoise')
    marble.inputs['Scale'].default_value = 9.0
    marble.inputs['Detail'].default_value = 3.0
    marble.inputs['Roughness'].default_value = 0.6
    tree.links.new(coords.outputs['Object'], marble.inputs['Vector'])
    crush = tree.nodes.new('ShaderNodeMapRange')
    crush.inputs['From Min'].default_value = 0.35
    crush.inputs['From Max'].default_value = 0.65
    crush.inputs['To Min'].default_value = 0.92
    crush.inputs['To Max'].default_value = 1.07
    tree.links.new(marble.outputs['Fac'], crush.inputs['Value'])
    factor = tree.nodes.new('ShaderNodeMath')
    factor.operation = 'MULTIPLY'
    tree.links.new(pile.outputs['Result'], factor.inputs[0])
    tree.links.new(crush.outputs['Result'], factor.inputs[1])
    tint = tree.nodes.new('ShaderNodeVectorMath')
    tint.operation = 'SCALE'
    tint.inputs[0].default_value = color
    tree.links.new(factor.outputs['Value'], tint.inputs['Scale'])
    tree.links.new(tint.outputs['Vector'], bsdf.inputs['Base Color'])
    if uv:
        for link in list(tree.links):
            if link.from_node.type == 'TEX_COORD' and link.from_socket.name == 'Object':
                target = link.to_socket
                source = link.from_node.outputs['UV']
                tree.links.remove(link)
                tree.links.new(source, target)
    return material


def stage_planks(name):
    """Plancher de scène : lames de bois sombre satiné, dans l'axe de la salle."""
    material = kit.principled(name, (0.07, 0.04, 0.022), rough=0.42, coat=0.25)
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
    brick.inputs['Brick Width'].default_value = 2.6
    brick.inputs['Row Height'].default_value = 0.14
    brick.inputs['Mortar Size'].default_value = 0.004
    brick.inputs['Mortar Smooth'].default_value = 0.3
    brick.inputs['Bias'].default_value = 0.0
    brick.inputs['Color1'].default_value = (0.105, 0.058, 0.03, 1)
    brick.inputs['Color2'].default_value = (0.07, 0.04, 0.021, 1)
    brick.inputs['Mortar'].default_value = (0.006, 0.004, 0.003, 1)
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
    rough.inputs['To Min'].default_value = 0.52
    rough.inputs['To Max'].default_value = 0.36
    tree.links.new(grain.outputs['Fac'], rough.inputs['Value'])
    tree.links.new(rough.outputs['Result'], bsdf.inputs['Roughness'])
    return material


def fringe_gold(name):
    """Frange : fils d'or serrés, verticaux."""
    material = kit.principled(name, (0.83, 0.58, 0.24), rough=0.38, metal=1.0)
    tree = material.node_tree
    bsdf = _bsdf(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    wave = tree.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'BANDS'
    wave.bands_direction = 'X'
    wave.inputs['Scale'].default_value = 60.0
    wave.inputs['Distortion'].default_value = 0.6
    tree.links.new(coords.outputs['Object'], wave.inputs['Vector'])
    bump = tree.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.9
    bump.inputs['Distance'].default_value = 0.004
    tree.links.new(wave.outputs['Fac'], bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    ramp = tree.nodes.new('ShaderNodeMapRange')
    ramp.inputs['To Min'].default_value = 0.55
    ramp.inputs['To Max'].default_value = 1.15
    tree.links.new(wave.outputs['Fac'], ramp.inputs['Value'])
    shade = tree.nodes.new('ShaderNodeVectorMath')
    shade.operation = 'SCALE'
    shade.inputs[0].default_value = (0.83, 0.58, 0.24)
    tree.links.new(ramp.outputs['Result'], shade.inputs['Scale'])
    tree.links.new(shade.outputs['Vector'], bsdf.inputs['Base Color'])
    return material


def haze_material(name, density):
    material = bpy.data.materials.new(kit.PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    volume = tree.nodes.new('ShaderNodeVolumePrincipled')
    volume.inputs['Density'].default_value = density
    volume.inputs['Anisotropy'].default_value = 0.3
    tree.links.new(volume.outputs['Volume'], output.inputs['Volume'])
    return material


def materials():
    m = {}
    m['velvet'] = velvet('Curtains_Velvet', (0.6, 0.6, 0.6), uv=True)
    m['pelmet'] = velvet('Curtains_PelmetVelvet', (0.6, 0.6, 0.6))
    m['planks'] = stage_planks('Curtains_Planks')
    m['lacquer'] = kit.principled('Curtains_Lacquer', (0.014, 0.010, 0.009), rough=0.3, coat=0.4)
    m['gold'] = kit.principled('Curtains_Gold', (0.85, 0.60, 0.26), rough=0.32, metal=1.0)
    m['fringe'] = fringe_gold('Curtains_Fringe')
    m['bulb'] = kit.emissive('Curtains_Bulb', (1.0, 0.62, 0.3), 5.0)
    m['black'] = kit.principled('Curtains_Black', (0.004, 0.004, 0.005), rough=1.0, spec=0.0)
    m['back_floor'] = kit.principled('Curtains_BackFloor', (0.03, 0.03, 0.032), rough=0.45, coat=0.2)
    m['base'] = kit.principled('Curtains_Base', (0.008, 0.006, 0.005), rough=0.7, spec=0.2)
    m['haze'] = haze_material('Curtains_Haze', HAZE)
    return m


# ─── Géométrie ───────────────────────────────────────────────────────────────

def strip(name, xs, low, high, y, material, collection):
    """Bande face à la salle : pour chaque x, un sommet bas et un sommet haut, au plan y(x)."""
    verts, faces = [], []
    for x in xs:
        depth = y(x) if callable(y) else y
        verts.append((x, depth, low(x)))
        verts.append((x, depth, high(x)))
    for i in range(len(xs) - 1):
        a = 2 * i
        faces.append((a, a + 2, a + 3, a + 1))
    mesh = bpy.data.meshes.new(kit.PREFIX + name)
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = bpy.data.objects.new(kit.PREFIX + name, mesh)
    collection.objects.link(obj)
    mesh.materials.append(material)
    return obj


def cone(name, r_low, r_high, depth, loc, material, collection):
    mesh = bpy.data.meshes.new(kit.PREFIX + name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=14, radius1=r_low, radius2=r_high, depth=depth)
    for face in bm.faces:
        face.smooth = True
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(kit.PREFIX + name, mesh)
    collection.objects.link(obj)
    obj.location = loc
    mesh.materials.append(material)
    return obj


def ball(name, radii, loc, material, collection):
    mesh = bpy.data.meshes.new(kit.PREFIX + name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0)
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


def pane_data(geo, bay, side, opening):
    """Sommets, faces et UV d'un pan de rideau (side −1 : pan de gauche).

    Le tissu ne s'étire pas : sa coupe est une courbe dont la tangente se
    balance d'un angle A le long du tissu (la forme d'un méandre). A petit :
    plis doux du rideau fermé ; A grand : plis serrés du rideau replié. La
    largeur occupée découle de A ; le bord menant avance donc tout seul.
    Les plis proches du bord menant se serrent les premiers, et le bas du
    rideau suit le haut avec un peu de retard.
    """
    cfg = geo.cfg
    rng = random.Random(f'{SEED}:{bay}:{side}')
    folds, per, rows = cfg['folds'], 14, 12
    lengths = [rng.uniform(0.9, 1.1) for _ in range(folds)]
    swings = [rng.uniform(0.95, 1.05) for _ in range(folds)]
    total = sum(lengths)
    segments = []          # (part du tissu, phase dans le pli, balancement du pli, position 0-1 de son milieu)
    done = 0.0
    for k in range(folds):
        for j in range(per):
            part = lengths[k] / total / per
            segments.append((part, 2 * math.pi * (j + 0.5) / per, swings[k], done + part / 2))
            done += part
    closed_span = geo.pitch / 2 - RAIL_INSET + OVERLAP
    fabric = closed_span / sum(part * math.cos(FOLD_CLOSED * swing * math.sin(phase))
                               for part, phase, swing, _ in segments)
    x_out = -(geo.pitch / 2 - RAIL_INSET)
    cx = geo.centers[bay]
    y0 = Y_DRAPE + side * 0.022      # le pan de gauche passe devant celui de droite
    hem = 0.012

    def profile(progress):
        """Coupe du pan (x, y, abscisse le long du tissu) quand les plis sont serrés à `progress`."""
        x, y, s = 0.0, 0.0, 0.0
        column = [(x, y, s)]
        for part, phase, swing, middle in segments:
            local = min(1.0, max(0.0, progress * (1 + SPREAD) - (1 - middle) * SPREAD))
            local = 0.5 * local + 0.5 * local * local * (3 - 2 * local)
            angle = (FOLD_CLOSED + (FOLD_OPEN - FOLD_CLOSED) * local) * swing * math.sin(phase)
            ds = part * fabric
            x += ds * math.cos(angle)
            y += ds * math.sin(angle)
            s += ds
            column.append((x, y, s))
        return column

    # C'est le bord menant qui suit l'allure voulue : on cherche le serrage des plis qui l'amène où il faut.
    span_closed, span_open = profile(0.0)[-1][0], profile(1.0)[-1][0]

    def tighten(travel):
        low, high = 0.0, 1.0
        for _ in range(26):
            middle = (low + high) / 2
            if span_closed - profile(middle)[-1][0] < travel * (span_closed - span_open):
                low = middle
            else:
                high = middle
        return (low + high) / 2

    time_all = opening * (1 + LAG)
    verts, uvs = [], []
    for r in range(rows + 1):
        v = r / rows
        z = geo.drape_top - v * (geo.drape_top - hem)
        for x, y, s in profile(tighten(open_ease(time_all - LAG * v ** 1.6))):
            # Plis un peu plus profonds en bas, où le tissu tombe librement.
            verts.append((cx - side * (x_out + x), y0 + y * (1 + 0.25 * v), z))
            uvs.append((s + (3.0 if side > 0 else 0.0) + bay * 7.0, z))
    cols = len(segments) + 1
    faces = []
    for r in range(rows):
        for c in range(cols - 1):
            a = r * cols + c
            faces.append((a, a + 1, a + cols + 1, a + cols))
    return verts, faces, uvs


def fill_pane(mesh, geo, bay, side, opening):
    verts, faces, uvs = pane_data(geo, bay, side, opening)
    mesh.clear_geometry()
    while mesh.uv_layers:
        mesh.uv_layers.remove(mesh.uv_layers[0])
    mesh.from_pydata(verts, [], faces)
    layer = mesh.uv_layers.new(name='UVMap')
    for loop in mesh.loops:
        layer.data[loop.index].uv = uvs[loop.vertex_index]
    for poly in mesh.polygons:
        poly.use_smooth = True
    mesh.update()


def set_opening(scene, opening):
    """Ouvre la paire de rideaux du milieu : 0 fermée, 1 ouverte."""
    geo = Geo(scene['wrc_layout'])
    for side, tag in ((-1, 'L'), (1, 'R')):
        fill_pane(bpy.data.objects[f'{NAME}_Drape1{tag}'].data, geo, 1, side, opening)
    scene['wrc_opening'] = opening


# ─── Construction ────────────────────────────────────────────────────────────

def build(scene, layout='lg', opening=0.0):
    """Construit la scène dans `scene` (supposée vide : appeler reset() avant)."""
    started = time.time()
    geo = Geo(layout)
    cfg = geo.cfg
    root = bpy.data.collections.new(NAME)
    scene.collection.children.link(root)
    stage = _collection(NAME + '_Stage', root)
    drapes = _collection(NAME + '_Drapes', root)
    back = _collection(NAME + '_Back', root)
    lights = _collection(NAME + '_Lights', root)
    glory = _collection(NAME + '_Glory', root)
    m = materials()
    wide = geo.half + 0.4            # un peu plus large que l'image
    wall_h = geo.bay_h + 0.5

    world = bpy.data.worlds.new(NAME + '_World')
    background = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    background.inputs['Color'].default_value = (0.0005, 0.0005, 0.0006, 1)
    background.inputs['Strength'].default_value = 1.0
    scene.world = world

    # ── Plancher (devant et derrière les rideaux), nez et face de scène.
    floor = kit.box('Curtains_Floor', (2 * wide, geo.apron + Y_MASK, 0.3), (0, (Y_MASK - geo.apron) / 2, -0.15),
                    m['planks'], collection=stage)
    _role(floor, 'floor')
    # Derrière les rideaux, un plancher noir : le site multiplie cette image par la couleur du velours,
    # des lames claires y deviendraient un tapis de couleur.
    _role(kit.box('Curtains_BackFloor', (2 * wide, Y_BACK - Y_MASK, 0.3), (0, (Y_BACK + Y_MASK) / 2, -0.15),
                  m['back_floor'], collection=back), 'back')
    _role(kit.cylinder('Curtains_Lip', 0.04, 2 * wide, (0, -geo.apron, -0.03), m['lacquer'], rot=(0, 90, 0),
                       verts=32, collection=stage), 'stage')
    _role(kit.box('Curtains_Face', (2 * wide, 0.1, 6.0), (0, -geo.apron - 0.04, -3.06), m['black'], collection=stage),
          'stage')
    # Seuil de laiton sur la ligne des rideaux : il cache le raccord entre les deux couches du plancher.
    _role(kit.box('Curtains_Sill', (2 * wide, 0.05, 0.012), (0, Y_MASK - 0.035, 0.006), m['gold'], collection=stage),
          'stage')

    # ── Piliers laqués, socle, filets de laiton.
    def pillar(name, x0, x1, fillets):
        w = x1 - x0
        mid = (x0 + x1) / 2
        depth = PILLAR_Y1 - PILLAR_Y0
        y = (PILLAR_Y0 + PILLAR_Y1) / 2
        _role(kit.box(f'Curtains_{name}', (w, depth, wall_h), (mid, y, wall_h / 2), m['lacquer'], bevel=0.015,
                      collection=stage), 'stage')
        _role(kit.box(f'Curtains_{name}Base', (w + 0.06, depth + 0.06, 0.3), (mid, y, 0.15), m['base'], bevel=0.012,
                      collection=stage), 'stage')
        _role(kit.box(f'Curtains_{name}Band', (w + 0.03, depth + 0.03, 0.03), (mid, y, 0.315), m['gold'], bevel=0.004,
                      collection=stage), 'stage')
        for k, x in enumerate(fillets):
            _role(kit.box(f'Curtains_{name}Fillet{k}', (0.014, 0.012, wall_h - 0.42), (x, PILLAR_Y0 - 0.004,
                                                                                         0.36 + (wall_h - 0.42) / 2),
                          m['gold'], collection=stage), 'stage')

    inset = min(0.09, geo.pillar * 0.28)
    for k, x in enumerate((-geo.pitch / 2, geo.pitch / 2)):
        pillar(f'Pillar{k}', x - geo.pillar / 2, x + geo.pillar / 2,
               (x - geo.pillar / 2 + inset, x + geo.pillar / 2 - inset))
    outer = geo.span / 2
    pillar('WallL', -wide, -outer, (-outer - inset,))
    pillar('WallR', outer, wide, (outer + inset,))

    # ── Lambrequin de velours (festons), galon, frange et glands d'or.
    step = geo.scallop / 24
    count = math.ceil(wide / step)
    xs = [k * step for k in range(-count, count + 1)]

    def ripple(x):
        # Chaque feston bombe un peu vers la salle en son milieu.
        return Y_PELMET - 0.03 * math.sin(math.pi * (((x + geo.pitch / 2) / geo.scallop) % 1.0))

    pelmet = strip('Curtains_Pelmet', xs, geo.edge_z, lambda x: geo.top + 0.4, ripple, m['pelmet'], stage)
    _role(pelmet, 'pelmet')
    _role(strip('Curtains_Braid', xs, lambda x: geo.edge_z(x) + 0.055, lambda x: geo.edge_z(x) + 0.09,
                lambda x: ripple(x) - 0.006, m['gold'], stage), 'stage')
    _role(strip('Curtains_Fringe', xs, lambda x: geo.edge_z(x) - 0.07, lambda x: geo.edge_z(x) + 0.012,
                lambda x: ripple(x) - 0.004, m['fringe'], stage), 'stage')
    k = -math.floor((wide - geo.pitch / 2) / geo.scallop)
    while -geo.pitch / 2 + k * geo.scallop <= wide:
        x = -geo.pitch / 2 + k * geo.scallop
        _role(ball(f'Curtains_TasselHead{k}', (0.03, 0.03, 0.03), (x, Y_PELMET - 0.03, geo.notch - 0.045), m['gold'], stage),
              'stage')
        _role(cone(f'Curtains_Tassel{k}', 0.04, 0.012, 0.11, (x, Y_PELMET - 0.03, geo.notch - 0.125), m['fringe'], stage),
              'stage')
        k += 1

    # ── Rideaux : une paire par travée ; seule celle du milieu s'ouvre.
    for bay in range(3):
        for side, tag in ((-1, 'L'), (1, 'R')):
            mesh = bpy.data.meshes.new(f'{NAME}_Drape{bay}{tag}')
            fill_pane(mesh, geo, bay, side, opening if bay == 1 else 0.0)
            mesh.materials.append(m['velvet'])
            obj = bpy.data.objects.new(f'{NAME}_Drape{bay}{tag}', mesh)
            drapes.objects.link(obj)
            solid = obj.modifiers.new('Solid', 'SOLIDIFY')
            solid.thickness = 0.012
            solid.offset = 0.0
            _role(obj, 'drape')

    # ── Plan du trou : dans la passe `stage`, tout ce qui est derrière lui est transparent.
    mask = kit.quad('Curtains_Mask', [(-wide, Y_MASK, geo.top + 0.4), (wide, Y_MASK, geo.top + 0.4),
                                      (wide, Y_MASK, 0.0), (-wide, Y_MASK, 0.0)], m['black'], collection=stage)
    _role(mask, 'mask')

    # ── Fond de scène : noir, cloisonné entre les travées.
    room_h = geo.bay_h + 1.7
    _role(kit.box('Curtains_BackWall', (2 * wide, 0.1, room_h), (0, Y_BACK, room_h / 2), m['black'], collection=back), 'back')
    _role(kit.box('Curtains_BackCeil', (2 * wide, Y_BACK - 0.74, 0.1), (0, (Y_BACK + 0.74) / 2, room_h), m['black'],
                  collection=back), 'back')
    for k in range(4):
        x = (k - 1.5) * geo.pitch
        _role(kit.box(f'Curtains_Wing{k}', (0.06, Y_BACK - 0.86, room_h), (x, (Y_BACK + 0.86) / 2, room_h / 2), m['black'],
                      collection=back), 'back')
    haze = kit.box('Curtains_HazeBox', (geo.pitch - 0.16, Y_BACK - 1.0, room_h - 0.2),
                   (0, (Y_BACK + 0.82) / 2, room_h / 2), m['haze'], collection=back)
    _role(haze, 'haze')

    # ── Rampe : coupelles de laiton, globes dépolis, une lueur sur les lames.
    lamp_y = -geo.apron + 0.14
    n = math.floor(wide / cfg['lamp_gap'])
    for k in range(-n, n + 1):
        x = k * cfg['lamp_gap']
        _role(kit.cylinder(f'Curtains_Cup{k}', 0.034, 0.016, (x, lamp_y, 0.008), m['gold'], verts=24, collection=stage),
              'stage')
        bulb = ball(f'Curtains_Bulb{k}', (0.026, 0.026, 0.018), (x, lamp_y, 0.022), m['bulb'], stage)
        bulb.visible_shadow = False
        _role(bulb, 'bulb')
        _role(kit.point_light(f'Curtains_BulbGlow{k}', (x, lamp_y, 0.03), BULB_GLOW, (1.0, 0.62, 0.32), 0.014,
                              collection=lights), 'light')

    # ── Lumières de la scène : un peu de face depuis la salle, la rampe par en dessous, et pour chaque
    # travée une douche qui vient du haut à gauche : en rasant les plis, elle leur donne leur relief. Chaque
    # travée a la même (même place par rapport à elle) : l'image d'une paire de rideaux vaut pour les trois.
    # Les douches n'éclairent pas le lambrequin (elles y feraient trois taches sous le titre), mais il
    # garde son ombre sur le haut des rideaux.
    no_pool = bpy.data.collections.new(NAME + '_NoPool')
    for obj in stage.objects:
        if obj.name.startswith((NAME + '_Pelmet', NAME + '_Braid', NAME + '_Fringe', NAME + '_Tassel')):
            no_pool.objects.link(obj)
    for entry in no_pool.collection_objects:
        entry.light_linking.link_state = 'EXCLUDE'
    aim_z = geo.bay_h * 0.5
    spread = geo.half / cfg['light_half']      # une nappe plus large garde la même lumière par mètre
    _role(kit.area_light('Curtains_Key', (0, -geo.distance * 0.7, geo.bay_h + 4.5), (0, Y_DRAPE, aim_z), KEY_POWER * spread,
                         (2 * geo.half, 2.0), (1.0, 0.95, 0.88), collection=lights), 'light')
    for bay, cx in enumerate(geo.centers):
        loc = Vector((cx - geo.bay_w * 0.95, -3.4, geo.bay_h + 2.4))
        reach = (Vector((cx, Y_DRAPE, aim_z)) - loc).length
        angle = 2 * math.degrees(math.atan(geo.bay_h * 0.68 / reach))
        pool = kit.spot_light(f'Curtains_Pool{bay}', loc, (cx, Y_DRAPE, aim_z), POOL_POWER, angle, 0.85,
                              (1.0, 0.96, 0.9), 0.25, collection=lights)
        pool.scale = (min(1.0, geo.bay_w * 0.8 / (geo.bay_h * 0.68)), 1.0, 1.0)
        pool.light_linking.receiver_collection = no_pool
        _role(pool, 'light')
    foot = kit.area_light('Curtains_Foot', (0, lamp_y + 0.12, 0.09), (0, Y_DRAPE, geo.bay_h * 0.42), FOOT_POWER * spread,
                          (2 * geo.half, 0.07), (1.0, 0.8, 0.56), collection=lights)
    _role(foot, 'light')
    # Les murs de côté ne reçoivent pas la rampe : leur laque en renvoyait une longue barre blanche,
    # qui s'arrêtait net en pleine image sur un écran très large.
    no_foot = bpy.data.collections.new(NAME + '_NoFoot')
    for obj in stage.objects:
        if obj.name.startswith(NAME + '_Wall'):
            no_foot.objects.link(obj)
    for entry in no_foot.collection_objects:
        entry.light_linking.link_state = 'EXCLUDE'
    foot.light_linking.receiver_collection = no_foot
    # Le lambrequin : une nappe douce derrière le titre, qui s'éteint vers les bords et vers le haut.
    title_z = geo.bay_h + 0.1 + cfg['title_h'] * 0.5
    wash_loc = Vector((0, -7.0, geo.bay_h + 0.4))
    wash = kit.spot_light('Curtains_Wash', wash_loc, (0, Y_PELMET, title_z), WASH_POWER,
                          2 * math.degrees(math.atan(geo.span * 0.62 / 7.0)), 1.0, (1.0, 0.96, 0.9), 0.4, collection=lights)
    wash.scale = (1.0, min(1.0, cfg['title_h'] * 1.5 / (geo.span * 0.62)), 1.0)
    only_pelmet = bpy.data.collections.new(NAME + '_OnlyPelmet')
    for obj in no_pool.objects:
        only_pelmet.objects.link(obj)
    wash.light_linking.receiver_collection = only_pelmet
    _role(wash, 'light')
    # Le « vide » : une douche froide et faible sur le plancher nu, derrière le rideau du milieu.
    _role(kit.spot_light('Curtains_Void', (0, 2.9, room_h - 0.3), (0, 2.5, 0.0), VOID_POWER, 34, 0.7,
                         (0.78, 0.86, 1.0), 0.1, collection=lights), 'light')

    # ── La gloire (passe `glory` seulement), en lumière blanche : un projecteur en contre-jour, dont on
    # voit le cône dans la brume, et un second, plus bas, qui borde de lumière les rideaux repliés.
    spot = kit.spot_light('Curtains_GlorySpot', (0, 2.6, room_h - 0.25), (0, 1.15, 0.0), GLORY_SPOT, 30, 0.35,
                          (1, 1, 1), 0.05, collection=glory)
    spot.scale = (min(1.0, geo.bay_w / 2.4), 1.0, 1.0)
    _role(spot, 'glory')
    rim = kit.spot_light('Curtains_GloryRim', (0, 3.4, geo.bay_h * 0.55), (0, Y_DRAPE, geo.bay_h * 0.5), GLORY_RIM, 70, 0.8,
                         (1, 1, 1), 0.3, collection=glory)
    rim.scale = (1.0, max(1.0, geo.bay_h / geo.bay_w), 1.0)
    _role(rim, 'glory')

    # ── Caméra : à l'horizontale, objectif décentré (les verticales restent droites).
    cam_data = bpy.data.cameras.new(NAME + '_Cam')
    cam_data.clip_start = 0.5
    cam_data.clip_end = 200.0
    cam_data.sensor_fit = 'HORIZONTAL'
    cam_data.sensor_width = 36.0
    cam_data.lens = 36.0 * geo.distance / (2 * geo.half)
    cam_data.shift_x = 0.0
    cam_data.shift_y = ((geo.top + geo.bottom) / 2 - geo.eye) / (2 * geo.half)
    cam = bpy.data.objects.new(NAME + '_Cam', cam_data)
    root.objects.link(cam)
    cam.location = (0.0, -geo.distance, geo.eye)
    cam.rotation_euler = (math.pi / 2, 0.0, 0.0)
    scene.camera = cam

    scene['wrc_layout'] = layout
    scene['wrc_opening'] = opening
    settings(scene, 'all')
    print(f'BUILT {layout} : {len(scene_objects())} objets en {time.time() - started:.1f} s ; œil à {geo.eye:.2f} m, '
          f'focale {cam_data.lens:.1f} mm, décentrement {cam_data.shift_y:.4f}')
    return scene


# ─── Passes de rendu ─────────────────────────────────────────────────────────

KINDS = ('all', 'stage', 'pelmet', 'frame', 'glory')


def apply_kind(scene, kind):
    """Met la scène dans l'état d'une passe : ce que voit la caméra, les trous, les lumières."""
    if kind not in KINDS:
        raise ValueError(f'passe inconnue : {kind}')
    for obj in scene_objects():
        role = obj.get('wrc')
        if obj.type == 'LIGHT':
            obj.hide_render = (role != 'glory') if kind == 'glory' else (role == 'glory')
            continue
        if obj.type != 'MESH':
            continue
        hidden, camera, holdout = False, True, False
        if role == 'mask':
            hidden = kind != 'stage'
            holdout = True
        elif role == 'haze':
            hidden = kind in ('stage', 'pelmet')
        elif role == 'bulb':
            hidden = kind == 'glory'
            camera = kind not in ('frame', 'pelmet')
        elif role == 'pelmet':
            holdout = kind == 'stage'
            camera = kind != 'frame'
        elif role == 'stage':
            camera = kind not in ('frame', 'pelmet')
        elif role in ('floor', 'back', 'drape'):
            camera = kind != 'pelmet'
        obj.hide_render = hidden
        obj.visible_camera = camera
        obj.is_holdout = holdout
    scene['wrc_kind'] = kind


def settings(scene, kind, scale=1.0, samples=SAMPLES):
    """Réglages de rendu d'une passe ; `scale` et `samples` réduits pour les essais."""
    geo = Geo(scene['wrc_layout'])
    kit.setup_render(scene, round(geo.width * scale), round(geo.height * scale), samples, EXPOSURE)
    cycles = scene.cycles
    cycles.seed = SEED
    cycles.use_animated_seed = False
    cycles.volume_bounces = 0
    cycles.filter_width = 1.5
    cycles.adaptive_threshold = 0.01
    render = scene.render
    transparent = kind in ('stage', 'pelmet')
    render.film_transparent = transparent
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGBA' if transparent else 'RGB'
    render.image_settings.color_depth = '8'
    render.dither_intensity = 1.0
    scene.view_settings.gamma = 1.0
    scene.view_settings.use_curve_mapping = False
    box = {'frame': geo.frame_box(), 'glory': geo.glory_box(), 'pelmet': geo.pelmet_box()}.get(kind)
    render.use_border = box is not None
    render.use_crop_to_border = box is not None
    if box:
        # Blender garde ces bornes en simple précision puis les tronque en pixels : un demi-pixel de marge,
        # sinon un bord tombe parfois un pixel trop tôt et l'image ne fait plus la taille annoncée.
        x, y, w, h = box
        half_x, half_y = 0.5 / round(geo.width * scale), 0.5 / round(geo.height * scale)
        render.border_min_x = x / geo.width + half_x
        render.border_max_x = (x + w) / geo.width + half_x
        render.border_max_y = 1 - y / geo.height + half_y
        render.border_min_y = 1 - (y + h) / geo.height + half_y


def meta(scene):
    geo = Geo(scene['wrc_layout'])
    out = {'layout': geo.layout, 'size': [geo.width, geo.height], 'pxPerMetre': geo.px_m, 'frames': FRAMES,
           'bays': geo.bay_boxes(), 'frame': geo.frame_box(), 'frameShift': geo.frame_shift(),
           'glory': geo.glory_box(), 'pelmet': geo.pelmet_box()}
    out.update(geo.zones())
    return out


def write_meta(scene, out_dir):
    path = os.path.join(out_dir, f'curtains-{scene["wrc_layout"]}-meta.json')
    with open(path, 'w', encoding='utf-8') as handle:
        json.dump(meta(scene), handle, ensure_ascii=False, indent=1)
    return path


def render(scene, kind, out_dir, scale=1.0, samples=SAMPLES, name=None, opening=None):
    """Rend une passe dans out_dir/curtains-<mise en page>-<nom>.png et écrit le fichier de mesures.

    `opening` (0 à 1) règle d'abord la paire de rideaux du milieu. `scale` et
    `samples` servent aux essais ; `name` change le nom du fichier.
    """
    os.makedirs(out_dir, exist_ok=True)
    if opening is not None:
        set_opening(scene, opening)
    apply_kind(scene, kind)
    settings(scene, kind, scale, samples)
    path = os.path.join(out_dir, f'curtains-{scene["wrc_layout"]}-{name or kind}.png')
    scene.render.filepath = path
    started = time.time()
    bpy.ops.render.render(write_still=True, scene=scene.name)
    write_meta(scene, out_dir)
    print(f'RENDERED {kind} ({scene["wrc_layout"]}, ouverture {scene["wrc_opening"]:.3f}) {scene.cycles.samples} éch. '
          f'en {time.time() - started:.1f} s → {path}')
    return path


def render_frames(scene, out_dir, indices, scale=0.5, samples=96):
    """Images de l'ouverture (0 = fermé, FRAMES − 1 = ouvert), une par indice."""
    for index in indices:
        render(scene, 'frame', out_dir, scale, samples, name=f'frame-{index:02d}', opening=index / (FRAMES - 1))


# ─── Vidéo de l'ouverture ────────────────────────────────────────────────────
# Le site joue l'ouverture en vidéo, à 60 images par seconde : 24 poses fondues l'une dans l'autre
# saccadaient. La durée est celle de la page (WRAPPED_CURTAINS_OPEN_MS = 1 100 ms) : 66 intervalles,
# donc 67 images, la première fermée, la dernière ouverte (les mêmes que `closed` et `open`).
# 67 rendus d'une à deux secondes bloqueraient Blender (et le MCP) : une file en rend un par
# battement de minuterie ; Blender reste joignable entre deux.

MOTION_FPS = 60
MOTION_FRAMES = 67


def _motion():
    return bpy.app.driver_namespace.setdefault('wr_curtains_motion', {'jobs': [], 'done': 0, 'total': 0, 'failed': [], 'out': None, 'started': 0.0})


def motion_state():
    state = _motion()
    return {'done': state['done'], 'total': state['total'], 'left': len(state['jobs']), 'failed': state['failed'][-5:],
            'seconds': round(time.time() - state['started'], 1) if state['started'] else 0}


def _motion_tick():
    state = _motion()
    if not state['jobs']:
        return None
    layout, index = state['jobs'].pop(0)
    scene = bpy.data.scenes.get(NAME)
    try:
        if scene is None or scene.get('wrc_layout') != layout:
            scene = reset()
            build(scene, layout)
        render(scene, 'frame', state['out'], 1.0, SAMPLES, name=f'motion-{index:03d}', opening=index / (MOTION_FRAMES - 1))
    except Exception as error:      # noqa: BLE001  (une image ratée est notée, la file continue)
        state['failed'].append(f'{layout} {index:03d} : {error}')
    state['done'] += 1
    with open(os.path.join(state['out'], 'motion.json'), 'w', encoding='utf-8') as handle:
        json.dump(motion_state(), handle)
    return 0.02 if state['jobs'] else None


def queue_motion(out_dir, layouts=('lg', 'sm'), missing_only=False):
    """Met en file les images de la vidéo d'ouverture (`curtains-<mp>-motion-000.png`…), mise en page
    par mise en page. Suivre avec motion_state() ou out_dir/motion.json."""
    state = _motion()
    jobs = [(layout, index) for layout in layouts for index in range(MOTION_FRAMES)
            if not (missing_only and os.path.exists(os.path.join(out_dir, f'curtains-{layout}-motion-{index:03d}.png')))]
    idle = not state['jobs']
    state['jobs'] += jobs
    state['out'] = out_dir
    if idle:
        state.update(done=0, total=len(jobs), failed=[], started=time.time())
        os.makedirs(out_dir, exist_ok=True)
        bpy.app.timers.register(_motion_tick, first_interval=0.1)
    else:
        state['total'] += len(jobs)
    return motion_state()


def report(scene):
    """Compare nos projections à celles de Blender, et liste les boîtes données au site."""
    geo = Geo(scene['wrc_layout'])
    cam = scene.camera
    # La scène n'est pas celle de la fenêtre : sa matrice peut dater, on la recalcule.
    cam.matrix_world = Matrix.LocRotScale(cam.location, cam.rotation_euler.to_quaternion(), cam.scale)
    lines = []
    for label, co in (('pied du pilier', (geo.pitch / 2, PILLAR_Y0, 0.0)), ('haut de travée', (0.0, Y_PELMET, geo.tip)),
                      ('bord de scène', (0.0, -geo.apron, 0.0)), ('fond', (geo.pitch / 2, Y_BACK, 1.0))):
        ndc = world_to_camera_view(scene, cam, Vector(co))
        ours = geo.px(*co)
        lines.append(f'{label} : Blender ({ndc.x * geo.width:.1f}, {(1 - ndc.y) * geo.height:.1f}) ; '
                     f'nous ({ours[0]:.1f}, {ours[1]:.1f})')
    lines.append(json.dumps(meta(scene)))
    print('\n'.join(lines))
