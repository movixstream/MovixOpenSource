"""Salle « Un garage qui sent l'essence » (thème rush).

Garage-atelier de maison, la nuit : une voiture de collection sous sa housse,
l'établi et son panneau perforé couvert d'outils, des pneus empilés, des
jerrycans et la lumière orange des lampes au sodium. Le n°1 passe sur la
grande télé fixée au-dessus de l'établi ; les n°2 à n°5 sont des affiches
encadrées, chacune sous sa lampe col-de-cygne. À droite, la porte roulante
à moitié levée laisse voir la nuit.
"""
import bisect
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

from kit import *  # noqa: F401,F403


def lin(code):
    """Couleur sRGB « rrggbb » en RGB linéaire, l'espace des réglages Blender."""
    channels = []
    for k in (0, 2, 4):
        c = int(code[k:k + 2], 16) / 255
        channels.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(channels)


# Palette du thème rush.
INK, NIGHT = lin('0e0b08'), lin('1d1510')
PRIMARY, DEEP = lin('c2400b'), lin('6b2105')
LIGHT, HIGHLIGHT = lin('ffc58f'), lin('ffe08a')
SODIUM = (1.0, 0.34, 0.06)      # lampe au sodium haute pression
TUBE_WHITE = (1.0, 0.88, 0.72)  # tube fluorescent un peu jauni

# Repères : X gauche-droite, Y vers l'établi, Z en haut. Le spectateur est
# assis en (0, 0), les yeux à 1,22 m.
X_L, X_R, Y_BACK, Y_FRONT, H = -4.5, 4.1, -3.6, 4.8, 3.4
EYE = (0.0, 0.0, 1.22)
DOOR_Y, DOOR_TOP, DOOR_OPEN = (2.6, 4.5), 2.1, 1.4  # baie de droite, tablier levé à 1,4 m


# ─── Nœuds de matières ──────────────────────────────────────────────────────

def _bsdf(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def _feed(tree, socket, value):
    """Branche une sortie de nœud sur une entrée, ou y pose une valeur fixe."""
    if isinstance(value, (int, float)):
        socket.default_value = value
    elif isinstance(value, tuple):
        socket.default_value = value if len(value) == len(socket.default_value) else (*value, 1.0)
    else:
        tree.links.new(value, socket)


def _math(tree, op, a, b=None):
    node = tree.nodes.new('ShaderNodeMath')
    node.operation = op
    _feed(tree, node.inputs[0], a)
    if b is not None:
        _feed(tree, node.inputs[1], b)
    return node.outputs[0]


def _remap(tree, value, lo, hi, to_lo=0.0, to_hi=1.0):
    node = tree.nodes.new('ShaderNodeMapRange')
    _feed(tree, node.inputs['Value'], value)
    node.inputs['From Min'].default_value = lo
    node.inputs['From Max'].default_value = hi
    node.inputs['To Min'].default_value = to_lo
    node.inputs['To Max'].default_value = to_hi
    return node.outputs['Result']


def _mix(tree, fac, a, b, blend='MIX'):
    node = tree.nodes.new('ShaderNodeMix')
    node.data_type = 'RGBA'
    node.blend_type = blend
    fac_in = next(s for s in node.inputs if s.name == 'Factor' and s.type == 'VALUE')
    a_in, b_in = [s for s in node.inputs if s.type == 'RGBA'][:2]
    _feed(tree, fac_in, fac)
    _feed(tree, a_in, a)
    _feed(tree, b_in, b)
    return next(s for s in node.outputs if s.type == 'RGBA')


def _ramp(tree, fac, color_a, color_b, lo=0.0, hi=1.0):
    node = tree.nodes.new('ShaderNodeValToRGB')
    node.color_ramp.elements[0].color = (*color_a, 1)
    node.color_ramp.elements[1].color = (*color_b, 1)
    node.color_ramp.elements[0].position = lo
    node.color_ramp.elements[1].position = hi
    _feed(tree, node.inputs['Fac'], fac)
    return node.outputs['Color']


def _bands(tree, value, stops):
    """Rampe en paliers nets : stops = [(position, couleur), …], value entre 0 et 1."""
    node = tree.nodes.new('ShaderNodeValToRGB')
    ramp = node.color_ramp
    ramp.interpolation = 'CONSTANT'
    for element, (position, color) in zip(ramp.elements, stops[:2]):
        element.position = position
        element.color = (*color, 1)
    for position, color in stops[2:]:
        ramp.elements.new(position).color = (*color, 1)
    _feed(tree, node.inputs['Fac'], value)
    return node.outputs['Color']


def _noise(tree, vector, scale, detail=4.0, roughness=0.5):
    node = tree.nodes.new('ShaderNodeTexNoise')
    _feed(tree, node.inputs['Vector'], vector)
    node.inputs['Scale'].default_value = scale
    node.inputs['Detail'].default_value = detail
    node.inputs['Roughness'].default_value = roughness
    return node.outputs['Fac']


def _split(tree, vector):
    node = tree.nodes.new('ShaderNodeSeparateXYZ')
    _feed(tree, node.inputs['Vector'], vector)
    return node.outputs


def _combine(tree, x, y, z=0.0):
    node = tree.nodes.new('ShaderNodeCombineXYZ')
    for socket, value in zip(node.inputs, (x, y, z)):
        _feed(tree, socket, value)
    return node.outputs['Vector']


def _distance(tree, vector, point):
    node = tree.nodes.new('ShaderNodeVectorMath')
    node.operation = 'DISTANCE'
    _feed(tree, node.inputs[0], vector)
    node.inputs[1].default_value = point
    return node.outputs['Value']


def _bump(tree, bsdf, height, strength, distance=0.01):
    node = tree.nodes.new('ShaderNodeBump')
    node.inputs['Strength'].default_value = strength
    node.inputs['Distance'].default_value = distance
    _feed(tree, node.inputs['Height'], height)
    tree.links.new(node.outputs['Normal'], bsdf.inputs['Normal'])


def _world_pos(tree):
    return tree.nodes.new('ShaderNodeNewGeometry').outputs['Position']


def _object_pos(tree):
    return tree.nodes.new('ShaderNodeTexCoord').outputs['Object']


def _emission_only(name):
    material = bpy.data.materials.new(PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    emit = tree.nodes.new('ShaderNodeEmission')
    tree.links.new(emit.outputs['Emission'], output.inputs['Surface'])
    return material, tree, emit


# ─── Matières du garage ─────────────────────────────────────────────────────

OIL_STAINS = ((0.55, 2.75, 0.7), (-1.15, 3.3, 0.55), (2.2, 3.7, 0.45), (-2.8, 3.1, 0.9), (-1.0, 0.2, 0.5))
BAY_LINE_X = -1.62  # ligne jaune entre la travée de la voiture et l'atelier


def concrete_floor():
    """Dalle de béton : marbrures, flaques d'huile plus lisses, joints sciés."""
    material = principled('Concrete', (0.2, 0.19, 0.18), rough=0.8)
    tree, bsdf = material.node_tree, _bsdf(material)
    pos = _world_pos(tree)
    split = _split(tree, pos)
    mottle = _noise(tree, pos, 1.3, 8.0, 0.62)
    base = _ramp(tree, mottle, (0.045, 0.042, 0.038), (0.13, 0.12, 0.108), 0.3, 0.72)
    # Flaques placées à la main, aux bords déchiquetés par un bruit.
    ragged = _noise(tree, pos, 2.6, 6.0, 0.65)
    stains = None
    for cx, cy, radius in OIL_STAINS:
        dist = _math(tree, 'DIVIDE', _distance(tree, pos, (cx, cy, 0.0)), radius)
        edge = _math(tree, 'ADD', dist, _math(tree, 'MULTIPLY', _math(tree, 'SUBTRACT', ragged, 0.5), 0.9))
        spot = _remap(tree, edge, 0.35, 1.0, 1.0, 0.0)
        stains = spot if stains is None else _math(tree, 'MAXIMUM', stains, spot)
    grime = _remap(tree, _noise(tree, pos, 0.32, 5.0), 0.56, 0.72, 0.0, 0.5)
    stains = _math(tree, 'MULTIPLY', _math(tree, 'MAXIMUM', stains, grime), 0.62)
    # Joints sciés tous les 3 m.
    joints = None
    for axis in ('X', 'Y'):
        frac = _math(tree, 'FRACT', _math(tree, 'ADD', _math(tree, 'DIVIDE', split[axis], 3.0), 0.5))
        line = _remap(tree, _math(tree, 'ABSOLUTE', _math(tree, 'SUBTRACT', frac, 0.5)), 0.0012, 0.0022, 1.0, 0.0)
        joints = line if joints is None else _math(tree, 'MAXIMUM', joints, line)
    color = _mix(tree, stains, base, (0.016, 0.013, 0.01))
    # Ligne de travée peinte en jaune, usée par les pneus.
    wear = _remap(tree, _noise(tree, pos, 9.0, 6.0, 0.7), 0.42, 0.6)
    line = _math(tree, 'MULTIPLY', _remap(tree, _math(tree, 'ABSOLUTE', _math(tree, 'SUBTRACT', split['X'], BAY_LINE_X)),
                                          0.045, 0.05, 1.0, 0.0), wear)
    color = _mix(tree, _math(tree, 'MULTIPLY', line, 0.85), color, (0.36, 0.2, 0.03))
    color = _mix(tree, joints, color, (0.02, 0.018, 0.016))
    tree.links.new(color, bsdf.inputs['Base Color'])
    tree.links.new(_remap(tree, stains, 0.0, 0.62, 0.62, 0.22), bsdf.inputs['Roughness'])
    # L'huile bouche les pores du béton : pas de grain dans les flaques.
    grain = _math(tree, 'MULTIPLY', _noise(tree, pos, 55.0, 8.0), _remap(tree, stains, 0.0, 0.5, 1.0, 0.0))
    height = _math(tree, 'SUBTRACT', grain, _math(tree, 'MULTIPLY', joints, 0.6))
    _bump(tree, bsdf, height, 0.14)
    return material


def block_wall(name, along):
    """Parpaings peints : joints creux, soubassement orange brûlé et filet jaune."""
    material = principled(name, (0.1, 0.09, 0.08), rough=0.9)
    tree, bsdf = material.node_tree, _bsdf(material)
    pos = _world_pos(tree)
    split = _split(tree, pos)
    brick = tree.nodes.new('ShaderNodeTexBrick')
    brick.offset = 0.5
    tree.links.new(_combine(tree, split[along], split['Z']), brick.inputs['Vector'])
    for key, value in (('Scale', 1.0), ('Brick Width', 0.5), ('Row Height', 0.2), ('Mortar Size', 0.009),
                       ('Mortar Smooth', 0.35), ('Bias', 0.0)):
        brick.inputs[key].default_value = value
    brick.inputs['Color1'].default_value = (1.0, 1.0, 1.0, 1)
    brick.inputs['Color2'].default_value = (0.84, 0.84, 0.84, 1)
    brick.inputs['Mortar'].default_value = (0.55, 0.55, 0.55, 1)
    paint = _bands(tree, _math(tree, 'DIVIDE', split['Z'], H), [
        (0.0, (0.12, 0.026, 0.006)),
        (1.02 / H, HIGHLIGHT_PAINT),
        (1.09 / H, (0.055, 0.048, 0.042)),
    ])
    dirt = _ramp(tree, _noise(tree, pos, 0.9, 6.0), (0.62, 0.6, 0.58), (1.0, 1.0, 1.0), 0.25, 0.7)
    color = _mix(tree, 1.0, paint, brick.outputs['Color'], 'MULTIPLY')
    color = _mix(tree, 1.0, color, dirt, 'MULTIPLY')
    tree.links.new(color, bsdf.inputs['Base Color'])
    _bump(tree, bsdf, _math(tree, 'SUBTRACT', 1.0, brick.outputs['Fac']), 0.45, 0.006)
    return material


HIGHLIGHT_PAINT = (0.42, 0.26, 0.05)


def osb(name):
    """Panneaux d'OSB du plafond : copeaux clairs et foncés."""
    material = principled(name, (0.16, 0.1, 0.05), rough=0.88)
    tree, bsdf = material.node_tree, _bsdf(material)
    pos = _world_pos(tree)
    flakes = tree.nodes.new('ShaderNodeTexVoronoi')
    tree.links.new(pos, flakes.inputs['Vector'])
    flakes.inputs['Scale'].default_value = 38.0
    tone = _math(tree, 'ADD', _math(tree, 'MULTIPLY', flakes.outputs['Distance'], 0.5),
                 _math(tree, 'MULTIPLY', _noise(tree, pos, 60.0), 0.5))
    tree.links.new(_ramp(tree, tone, (0.03, 0.019, 0.009), (0.075, 0.048, 0.024), 0.25, 0.75), bsdf.inputs['Base Color'])
    return material


def wood(name, dark, light, scale=4.0, direction='X', rough=0.6, coat=0.0):
    """Bois : veines en bandes tordues par un bruit."""
    material = principled(name, dark, rough=rough, coat=coat)
    tree, bsdf = material.node_tree, _bsdf(material)
    wave = tree.nodes.new('ShaderNodeTexWave')
    wave.wave_type = 'BANDS'
    wave.bands_direction = direction
    tree.links.new(_object_pos(tree), wave.inputs['Vector'])
    wave.inputs['Scale'].default_value = scale
    wave.inputs['Distortion'].default_value = 7.0
    wave.inputs['Detail'].default_value = 3.0
    tree.links.new(_ramp(tree, wave.outputs['Fac'], dark, light, 0.15, 0.85), bsdf.inputs['Base Color'])
    return material


def pegboard(name):
    """Panneau perforé brun : un trou tous les 25 mm."""
    material = principled(name, (0.16, 0.085, 0.04), rough=0.8)
    tree, bsdf = material.node_tree, _bsdf(material)
    split = _split(tree, _world_pos(tree))
    grid = tree.nodes.new('ShaderNodeTexVoronoi')
    grid.voronoi_dimensions = '2D'
    tree.links.new(_combine(tree, split['X'], split['Z']), grid.inputs['Vector'])
    grid.inputs['Scale'].default_value = 1 / 0.0254
    grid.inputs['Randomness'].default_value = 0.0
    hole = _remap(tree, grid.outputs['Distance'], 0.11, 0.17, 1.0, 0.0)
    board = _ramp(tree, _noise(tree, _world_pos(tree), 3.0, 4.0), (0.05, 0.027, 0.012), (0.085, 0.048, 0.022), 0.3, 0.7)
    tree.links.new(_mix(tree, hole, board, (0.006, 0.004, 0.003)), bsdf.inputs['Base Color'])
    _bump(tree, bsdf, _math(tree, 'SUBTRACT', 1.0, hole), 0.3, 0.003)
    return material


def rubber(name, stripe=None, radius=0.33):
    """Gomme de pneu : pavés de la bande de roulement, filet coloré sur le flanc."""
    material = principled(name, (0.016, 0.015, 0.014), rough=0.7)
    tree, bsdf = material.node_tree, _bsdf(material)
    split = _split(tree, _object_pos(tree))
    angle = _math(tree, 'ARCTAN2', split['Y'], split['X'])
    blocks = _math(tree, 'FRACT', _math(tree, 'MULTIPLY', angle, 56 / (2 * math.pi)))
    ribs = _math(tree, 'FRACT', _math(tree, 'MULTIPLY', split['Z'], 16.0))
    groove = _math(tree, 'MAXIMUM', _remap(tree, _math(tree, 'ABSOLUTE', _math(tree, 'SUBTRACT', blocks, 0.5)), 0.38, 0.44),
                   _remap(tree, _math(tree, 'ABSOLUTE', _math(tree, 'SUBTRACT', ribs, 0.5)), 0.38, 0.45))
    r = _math(tree, 'SQRT', _math(tree, 'ADD', _math(tree, 'MULTIPLY', split['X'], split['X']),
                                  _math(tree, 'MULTIPLY', split['Y'], split['Y'])))
    tread = _remap(tree, r, radius - 0.02, radius - 0.008)
    _bump(tree, bsdf, _math(tree, 'MULTIPLY', _math(tree, 'SUBTRACT', 1.0, groove), tread), 0.7, 0.006)
    if stripe:
        band = _math(tree, 'MULTIPLY', _remap(tree, r, radius - 0.075, radius - 0.07),
                     _remap(tree, r, radius - 0.055, radius - 0.06))
        tree.links.new(_mix(tree, band, (0.016, 0.015, 0.014), stripe), bsdf.inputs['Base Color'])
    return material


def striped(name, color_a, color_b, count=12, rough=0.5):
    """Rayures verticales tout autour (seau à pop-corn)."""
    material = principled(name, color_a, rough=rough)
    tree, bsdf = material.node_tree, _bsdf(material)
    split = _split(tree, _object_pos(tree))
    turn = _math(tree, 'FRACT', _math(tree, 'MULTIPLY', _math(tree, 'ARCTAN2', split['Y'], split['X']), count / (2 * math.pi)))
    tree.links.new(_bands(tree, turn, [(0.0, color_a), (0.5, color_b)]), bsdf.inputs['Base Color'])
    return material


def poster_light(name, bottom, top):
    """Affiche rendue en lumière blanche, un peu plus vive en haut, sous sa lampe."""
    material, tree, emit = _emission_only(name)
    emit.inputs['Color'].default_value = (1.0, 0.95, 0.88, 1)
    uv = tree.nodes.new('ShaderNodeTexCoord').outputs['UV']
    tree.links.new(_remap(tree, _split(tree, uv)['Y'], 0.0, 1.0, bottom, top), emit.inputs['Strength'])
    return material


def night_sky(name):
    """Ciel de nuit : bleu profond, plus clair vers l'horizon."""
    material, tree, emit = _emission_only(name)
    split = _split(tree, _world_pos(tree))
    color = _ramp(tree, _remap(tree, split['Z'], 0.0, 30.0), (0.03, 0.05, 0.11), (0.003, 0.006, 0.018))
    tree.links.new(color, emit.inputs['Color'])
    emit.inputs['Strength'].default_value = 1.0
    return material


# ─── Modelage ───────────────────────────────────────────────────────────────

def group(name, loc, rot_z=0.0):
    """Repère vide : ses enfants se placent dans son espace."""
    empty = bpy.data.objects.new(PREFIX + name, None)
    bpy.context.scene.collection.objects.link(empty)
    empty.location = loc
    empty.rotation_euler = (0, 0, math.radians(rot_z))
    return empty


def adopt(parent, *objects):
    for obj in objects:
        obj.parent = parent
    return objects


def lathe(name, profile, loc, material, segments=48, rot=(0, 0, 0), closed=False, caps=True,
          scale=(1, 1, 1), thickness=0.0):
    """Solide de révolution autour de Z local, profil [(rayon, hauteur), …].

    Un profil `closed` se referme sur lui-même (pneu) ; sinon, les bouts de
    rayon non nul reçoivent un couvercle si `caps`.
    """
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r <= 1e-6:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * k / segments),
                                        r * math.sin(2 * math.pi * k / segments), z)) for k in range(segments)])

    def bridge(a, b):
        if len(a) == 1 and len(b) == 1:
            return
        for k in range(segments):
            k2 = (k + 1) % segments
            if len(a) == 1:
                bm.faces.new((a[0], b[k], b[k2]))
            elif len(b) == 1:
                bm.faces.new((a[k], a[k2], b[0]))
            else:
                bm.faces.new((a[k], a[k2], b[k2], b[k]))

    for a, b in zip(rings, rings[1:]):
        bridge(a, b)
    if closed:
        bridge(rings[-1], rings[0])
    elif caps:
        for ring in (rings[0], rings[-1]):
            if len(ring) > 1:
                bm.faces.new(ring)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    finish_mesh(mesh, 40)
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    obj.scale = scale
    obj.data.materials.append(material)
    if thickness:
        solid = obj.modifiers.new('Solid', 'SOLIDIFY')
        solid.thickness = thickness
    return obj


def tube(name, points, material, radius, closed=False, resolution=3):
    """Tube rond qui suit une ligne brisée (néon, bras de lampe, tuyau)."""
    curve = bpy.data.curves.new(PREFIX + name, 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = radius
    curve.bevel_resolution = resolution
    curve.use_fill_caps = True
    spline = curve.splines.new('POLY')
    spline.points.add(len(points) - 1)
    for point, co in zip(spline.points, points):
        point.co = (*co, 1.0)
    spline.use_cyclic_u = closed
    obj = link(bpy.data.objects.new(PREFIX + name, curve))
    obj.data.materials.append(material)
    return obj


def bezier_points(p0, p1, p2, count=14):
    """Points d'une courbe de Bézier quadratique, pour des bras bien galbés."""
    p0, p1, p2 = Vector(p0), Vector(p1), Vector(p2)
    return [tuple((1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t ** 2 * p2)
            for t in (k / (count - 1) for k in range(count))]


def tyre_profile(r_in, r_out, half_w):
    """Section d'un pneu (rayon, hauteur) : flancs bombés, épaules arrondies."""
    shoulder = 0.045
    pts = []
    for k in range(7):
        t = k / 6
        pts.append((r_in + (r_out - shoulder - r_in) * t, -half_w - 0.012 * math.sin(math.pi * t)))
    for k in range(1, 7):
        a = -math.pi / 2 + math.pi / 2 * k / 6
        pts.append((r_out - shoulder + shoulder * math.cos(a), -half_w + shoulder + shoulder * math.sin(a)))
    for k in range(0, 6):
        a = math.pi / 2 * k / 6
        pts.append((r_out - shoulder + shoulder * math.cos(a), half_w - shoulder + shoulder * math.sin(a)))
    for k in range(7):
        t = k / 6
        pts.append((r_out - shoulder - (r_out - shoulder - r_in) * t, half_w + 0.012 * math.sin(math.pi * (1 - t))))
    pts += [(r_in - 0.014, half_w - 0.025), (r_in - 0.018, 0.0), (r_in - 0.014, -half_w + 0.025)]
    return pts


def tyre(name, loc, material, rot=(0, 0, 0), r_in=0.2, r_out=0.33, half_w=0.105):
    return lathe(name, tyre_profile(r_in, r_out, half_w), loc, material, segments=64, rot=rot, closed=True)


def rim(name, loc, material, rot=(0, 0, 0), radius=0.2, half_w=0.09):
    """Jante pleine : voile creusé, rebord, moyeu."""
    profile = [(0.0, half_w - 0.02), (0.045, half_w - 0.018), (0.06, half_w - 0.04), (0.15, half_w - 0.05),
               (radius - 0.012, half_w - 0.01), (radius, half_w), (radius, -half_w), (0.0, -half_w)]
    return lathe(name, profile, loc, material, segments=48, rot=rot)


# ─── Voiture sous sa housse ─────────────────────────────────────────────────

def _pchip(points):
    """Interpolation cubique monotone (pas de bosse parasite) d'un profil [(s, v), …]."""
    xs = [p[0] for p in points]
    ys = [p[1] for p in points]
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [d[0]] + [0.0] * (n - 2) + [d[-1]]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] > 0:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def f(x):
        x = min(max(x, xs[0]), xs[-1])
        i = min(max(bisect.bisect_right(xs, x) - 1, 0), n - 2)
        t = (x - xs[i]) / h[i]
        t2, t3 = t * t, t * t * t
        return ((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
                + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1])
    return f


def _smin(a, b, k):
    h = max(k - abs(a - b), 0.0) / k
    return min(a, b) - h * h * k * 0.25


def _round_box(px, pz, cz, hw, hh, r):
    r = min(r, hw * 0.95, hh * 0.95)
    qx = abs(px) - hw + r
    qz = abs(pz - cz) - hh + r
    return math.hypot(max(qx, 0.0), max(qz, 0.0)) + min(max(qx, qz), 0.0) - r


# Profil d'un coupé GT bas, « fastback » (s = 0 à l'arrière, 1 au nez) :
# hauteur du dessus et de la ligne de caisse, en mètres.
CAR_TOP = [(0.0, 0.58), (0.025, 0.82), (0.07, 0.9), (0.16, 0.93), (0.27, 1.01), (0.38, 1.18), (0.46, 1.24),
           (0.55, 1.24), (0.61, 1.19), (0.665, 1.02), (0.7, 0.94), (0.84, 0.9), (0.95, 0.86), (0.985, 0.78),
           (1.0, 0.56)]
CAR_BELT = [(0.0, 0.58), (0.04, 0.81), (0.5, 0.85), (0.96, 0.83), (1.0, 0.56)]


def _cover_section(w, zt, zb, zh, wc, count, mirror=0.0):
    """Coupe de la housse à une station : de l'ourlet gauche à l'ourlet droit.

    La forme est l'union douce d'une caisse et d'un habitacle qui se resserre
    vers le toit ; on la suit par des rayons tirés depuis le bas. `mirror`
    (0 à 1) ajoute la bosse des rétroviseurs sur les portières.
    """
    lo = zb - 0.25

    def dist(x, z):
        body = _round_box(x, z, (zb + zh - 0.5) / 2, w, (zb - zh + 0.5) / 2, 0.11)
        squeeze = 1.0 + 0.25 * max(0.0, z - zb) / max(zt - zb, 0.06)
        cabin = _round_box(x * squeeze, z, (lo + zt) / 2, wc, (zt - lo) / 2, 0.22)
        shape = _smin(body, cabin, 0.25)
        if mirror > 0.02:
            bump = _round_box(abs(x) - (w + 0.01), z, zb + 0.08, 0.065 * mirror, 0.045 * mirror, 0.04)
            shape = _smin(shape, bump, 0.07)
        return shape

    cz = zh + 0.03
    dense = [(-w * 0.94, zh - 0.025)]
    for k in range(121):
        theta = math.pi * (1 - k / 120)
        dx, dz = math.cos(theta), math.sin(theta)
        near, far = 0.0, 3.0
        for _ in range(26):
            mid = (near + far) / 2
            if dist(dx * mid, cz + dz * mid) < 0:
                near = mid
            else:
                far = mid
        dense.append((dx * near, cz + dz * near))
    dense.append((w * 0.94, zh - 0.025))
    # Rééchantillonnage à pas constant le long du contour.
    lengths = [0.0]
    for a, b in zip(dense, dense[1:]):
        lengths.append(lengths[-1] + math.hypot(b[0] - a[0], b[1] - a[1]))
    total = lengths[-1]
    out = []
    for j in range(count + 1):
        target = total * j / count
        i = min(max(bisect.bisect_right(lengths, target) - 1, 0), len(dense) - 2)
        t = (target - lengths[i]) / max(lengths[i + 1] - lengths[i], 1e-9)
        out.append((dense[i][0] + (dense[i + 1][0] - dense[i][0]) * t, dense[i][1] + (dense[i + 1][1] - dense[i][1]) * t))
    return out


def car_cover(name, loc, length, width, material, seed=5):
    """Housse ajustée sur un coupé : plis qui tombent sur les flancs, ourlet rentré."""
    top, belt = _pchip(CAR_TOP), _pchip(CAR_BELT)
    rng = random.Random(seed)
    ns, nt = 76, 44
    phases = [rng.uniform(0, 2 * math.pi) for _ in range(5)]
    axles = (0.5 - 1.38 / length, 0.5 + 1.38 / length)
    verts, faces = [], []
    for i in range(ns + 1):
        s = 0.5 - 0.5 * math.cos(math.pi * i / ns)
        e = abs(2 * s - 1)
        w = max(0.3, width / 2 * (1 - e ** 6) ** (1 / 6))
        # Ailes bombées au-dessus des roues, hanches plus fortes à l'arrière.
        w += 0.04 * math.exp(-((s - axles[0]) / 0.075) ** 2) + 0.022 * math.exp(-((s - axles[1]) / 0.06) ** 2)
        zt = top(s)
        zb = min(belt(s), zt - 0.02)
        # L'élastique de l'ourlet remonte en arche sur chaque roue.
        zh = 0.24 + sum(0.19 * math.exp(-((s - a) / 0.055) ** 2) for a in axles)
        y = (s - 0.5) * length
        section = _cover_section(w, zt, zb, zh, 0.7, nt, math.exp(-((s - 0.655) / 0.028) ** 2))
        for x, z in section:
            # Plis verticaux sur les flancs, de plus en plus marqués vers l'ourlet,
            # et fronces serrées le long de l'élastique.
            side = abs(x) > w * 0.75
            fade = max(0.0, min(1.0, (zb - 0.05 - z) / (zb - zh))) ** 1.2 if side else 0.0
            hem = max(0.0, 1.0 - (z - zh) / 0.14) if side else 0.0
            fold = (0.6 * math.sin(2 * math.pi * y / 0.52 + phases[0] + 0.8 * math.sin(y * 1.7 + phases[1]))
                    + 0.4 * math.sin(2 * math.pi * y / 0.21 + phases[2]))
            pleat = math.sin(2 * math.pi * y / 0.085 + phases[3] + 0.6 * math.sin(y * 9.0))
            x += math.copysign(0.045 * fold * fade + 0.014 * pleat * hem, x)
            verts.append(Vector((x, y, z)))
    row = nt + 1
    for i in range(ns):
        for j in range(nt):
            a = i * row + j
            faces.append((a, a + 1, a + row + 1, a + row))
    # Bouts avant et arrière fermés en éventail.
    for i, flip in ((0, True), (ns, False)):
        ring = list(range(i * row, i * row + row))
        cx = sum(verts[k].x for k in ring) / row
        cz = sum(verts[k].z for k in ring) / row
        verts.append(Vector((cx, verts[ring[0]].y, cz)))
        center = len(verts) - 1
        for a, b in zip(ring, ring[1:]):
            faces.append((center, b, a) if flip else (center, a, b))
    # Faux plis : petites bosses de tissu, plus fortes sur les flancs.
    for v in verts:
        lump = noise.noise(Vector((v.x * 2.2, v.y * 1.6, v.z * 2.2)) + Vector((seed, 0, 0)))
        v.z += 0.008 * lump
        v.x += 0.01 * noise.noise(Vector((v.x * 3.0, v.y * 2.4, v.z * 3.0)) + Vector((0, seed, 0)))
    mesh = bpy.data.meshes.new(PREFIX + name)
    mesh.from_pydata(verts, [], faces)
    mesh.validate()
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.data.materials.append(material)
    sub = obj.modifiers.new('Subsurf', 'SUBSURF')
    sub.levels, sub.render_levels = 1, 2
    return obj


# ─── Accessoires ────────────────────────────────────────────────────────────

def jerrycan(name, loc, rot_z, paint, steel):
    """Jerrycan de 20 L : croix embouties, collerette soudée, trois poignées."""
    root = group(name, loc, rot_z)
    parts = [box(f'{name}Body', (0.165, 0.345, 0.47), (0, 0, 0.235), paint, bevel=0.02),
             box(f'{name}Seam', (0.012, 0.358, 0.482), (0, 0, 0.235), paint, bevel=0.004)]
    for side in (-1, 1):
        for sign in (-1, 1):
            parts.append(box(f'{name}X{side}{sign}', (0.01, 0.5, 0.032), (side * 0.083, 0, 0.235), paint,
                             rot=(sign * 54, 0, 0), bevel=0.004))
    for k, dy in enumerate((-0.085, 0.0, 0.085)):
        parts.append(box(f'{name}Grip{k}', (0.13, 0.018, 0.018), (0, dy, 0.52), paint, bevel=0.006))
        for dx in (-0.055, 0.055):
            parts.append(box(f'{name}Post{k}{dx}', (0.016, 0.016, 0.05), (dx, dy, 0.495), paint))
    parts.append(cylinder(f'{name}Spout', 0.024, 0.06, (0, 0.145, 0.5), steel, rot=(-30, 0, 0), verts=20))
    adopt(root, *parts)
    return root


def tool_chest(name, loc, rot_z, paint, steel, dark):
    """Servante d'atelier sur roulettes : tiroirs à poignées alu, tapis sur le dessus."""
    root = group(name, loc, rot_z)
    w, d, h, lift = 0.76, 0.46, 0.9, 0.11
    parts = [box(f'{name}Body', (w, d, h), (0, 0, lift + h / 2), paint, bevel=0.012),
             box(f'{name}Mat', (w - 0.02, d - 0.02, 0.012), (0, 0, lift + h + 0.006), dark, bevel=0.004)]
    z = lift + h - 0.02
    for k, dh in enumerate((0.09, 0.09, 0.11, 0.13, 0.19, 0.24)):
        zc = z - dh / 2
        parts.append(box(f'{name}Drawer{k}', (w - 0.05, 0.012, dh - 0.014), (0, -d / 2 - 0.004, zc), paint, bevel=0.003))
        parts.append(box(f'{name}Pull{k}', (w - 0.16, 0.022, 0.014), (0, -d / 2 - 0.02, zc + dh / 2 - 0.03), steel, bevel=0.004))
        z -= dh
    for sx in (-1, 1):
        for sy in (-1, 1):
            parts.append(box(f'{name}Fork{sx}{sy}', (0.05, 0.05, 0.05),
                             (sx * (w / 2 - 0.06), sy * (d / 2 - 0.06), lift - 0.03), dark))
            parts.append(cylinder(f'{name}Wheel{sx}{sy}', 0.045, 0.032, (sx * (w / 2 - 0.06), sy * (d / 2 - 0.06), 0.045),
                                  dark, rot=(0, 90, 0), verts=20))
    parts.append(box(f'{name}Handle', (0.02, 0.36, 0.02), (w / 2 + 0.05, 0, lift + h - 0.12), steel, bevel=0.006))
    for sy in (-1, 1):
        parts.append(box(f'{name}HandleArm{sy}', (0.05, 0.02, 0.02), (w / 2 + 0.025, sy * 0.17, lift + h - 0.12), steel))
    adopt(root, *parts)
    return root


def floor_jack(name, loc, rot_z, paint, steel, dark):
    """Cric rouleur : châssis bas, bras de levage, longue poignée relevée."""
    root = group(name, loc, rot_z)
    parts = [box(f'{name}Frame', (0.3, 0.72, 0.12), (0, 0, 0.11), paint, bevel=0.015),
             box(f'{name}Arm', (0.12, 0.46, 0.06), (0, 0.3, 0.2), paint, rot=(14, 0, 0), bevel=0.01),
             cylinder(f'{name}Saddle', 0.065, 0.03, (0, 0.54, 0.27), steel, verts=20),
             cylinder(f'{name}Pump', 0.035, 0.2, (0, -0.16, 0.26), steel, verts=16),
             tube(f'{name}Handle', [(0, -0.3, 0.22), (0, -0.82, 0.55)], steel, 0.014),
             cylinder(f'{name}Grip', 0.022, 0.14, (0, -0.86, 0.58), dark, rot=(-57, 0, 0), verts=12)]
    for sx in (-1, 1):
        parts.append(cylinder(f'{name}Wheel{sx}', 0.055, 0.03, (sx * 0.17, 0.26, 0.055), dark, rot=(0, 90, 0), verts=20))
        parts.append(cylinder(f'{name}Caster{sx}', 0.035, 0.025, (sx * 0.12, -0.31, 0.035), dark, rot=(0, 90, 0), verts=16))
    adopt(root, *parts)
    return root


def creeper(name, loc, rot_z, pad, frame_mat, dark):
    """Chariot de visite du mécano : planche rembourrée sur six roulettes."""
    root = group(name, loc, rot_z)
    parts = [box(f'{name}Frame', (0.47, 0.98, 0.025), (0, 0, 0.075), frame_mat, bevel=0.006),
             box(f'{name}Pad', (0.42, 0.78, 0.04), (0, -0.08, 0.107), pad, bevel=0.015),
             box(f'{name}Head', (0.3, 0.15, 0.05), (0, 0.38, 0.112), pad, bevel=0.018)]
    for cx, cy in ((-0.19, -0.42), (0.19, -0.42), (-0.19, 0.0), (0.19, 0.0), (-0.19, 0.42), (0.19, 0.42)):
        parts.append(cylinder(f'{name}Wheel{cx}{cy}', 0.03, 0.022, (cx, cy, 0.031), dark, rot=(0, 90, 0), verts=14))
    adopt(root, *parts)
    return root


def trouble_light(name, loc, rot_z, handle_mat, metal, bulb_mat, power):
    """Baladeuse posée au sol, ampoule vers +Y local : poignée, ampoule, cage de fil."""
    root = group(name, loc, rot_z)
    h = 0.05  # hauteur de l'axe : la cage touche le sol
    parts = [cylinder(f'{name}Handle', 0.021, 0.16, (0, -0.165, h), handle_mat, rot=(90, 0, 0), verts=16),
             cylinder(f'{name}Collar', 0.03, 0.03, (0, -0.07, h), metal, rot=(90, 0, 0), verts=20)]
    bulb = lathe(f'{name}Bulb', [(0.0, 0.0), (0.014, 0.004), (0.026, 0.03), (0.029, 0.055), (0.02, 0.085), (0.0, 0.095)],
                 (0, -0.06, h), bulb_mat, segments=20, rot=(-90, 0, 0))
    bulb.visible_shadow = False
    parts.append(bulb)
    for k in range(6):
        c, sn = math.cos(2 * math.pi * k / 6 + 0.3), math.sin(2 * math.pi * k / 6 + 0.3)
        wire = [(r * c, wy, h + r * sn) for r, wy in ((0.03, -0.055), (0.046, -0.02), (0.046, 0.05), (0.03, 0.075),
                                                     (0.004, 0.082))]
        parts.append(tube(f'{name}Wire{k}', wire, metal, 0.0022))
    parts.append(point_light(f'{name}Light', (0, -0.01, h), power, (1.0, 0.7, 0.4), 0.025))
    adopt(root, *parts)
    return root


def checker(name, color_a, color_b, square=0.1):
    """Damier de drapeau de course, en coordonnées de l'objet."""
    material = principled(name, color_a, rough=0.8, sheen=0.4)
    tree, bsdf = material.node_tree, _bsdf(material)
    split = _split(tree, _object_pos(tree))
    node = tree.nodes.new('ShaderNodeTexChecker')
    tree.links.new(_combine(tree, split['X'], split['Z']), node.inputs['Vector'])
    node.inputs['Color1'].default_value = (*color_a, 1)
    node.inputs['Color2'].default_value = (*color_b, 1)
    node.inputs['Scale'].default_value = 1 / square
    tree.links.new(node.outputs['Color'], bsdf.inputs['Base Color'])
    return material


def popcorn(name, loc, radius, material, seed=3):
    """Petit tas de pop-corn : des grains bosselés empilés en dôme."""
    rng = random.Random(seed)
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    for _ in range(90):
        a = rng.uniform(0, 2 * math.pi)
        r = radius * math.sqrt(rng.random())
        z = 0.06 * (1 - (r / radius) ** 2) + rng.uniform(0, 0.02)
        size = rng.uniform(0.011, 0.017)
        scale = Matrix.Diagonal((size * rng.uniform(0.8, 1.3), size * rng.uniform(0.8, 1.3), size, 1.0))
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0,
                                   matrix=Matrix.Translation((r * math.cos(a), r * math.sin(a), z)) @ scale)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.data.materials.append(material)
    return obj


def framed(name, center, normal, width, height, art, frame_mat, border, depth=0.03):
    """Cadre plat collé au mur ; l'image est 1 mm devant, le bord tout autour.

    Renvoie les coins de l'image (haut-gauche, haut-droit, bas-droit, bas-gauche).
    """
    n = Vector(normal).normalized()
    c = Vector(center)
    outer_w, outer_h = width + 2 * border, height + 2 * border
    size = (depth, outer_w, outer_h) if abs(n.x) > 0.5 else (outer_w, depth, outer_h)
    box(f'{name}Frame', size, tuple(c + n * depth / 2), frame_mat, bevel=min(0.006, border / 3))
    corners = facing_rect(tuple(c + n * (depth + 0.001)), tuple(-n), width, height)
    quad(f'{name}Art', corners, art)
    return corners


def gooseneck(name, wall_point, normal, target, metal, shade_mat, bulb_mat, power):
    """Lampe col-de-cygne d'enseigne : bras galbé, abat-jour tourné vers l'affiche."""
    n = Vector(normal).normalized()
    p0 = Vector(wall_point)
    shade = p0 + n * 0.44 + Vector((0, 0, 0.02))
    arm = bezier_points(p0, p0 + n * 0.12 + Vector((0, 0, 0.24)), shade + Vector((0, 0, 0.06)))
    tube(f'{name}Arm', arm, metal, 0.011)
    plate = cylinder(f'{name}Plate', 0.055, 0.02, tuple(p0 + n * 0.01), metal, verts=24)
    plate.rotation_euler = n.to_track_quat('Z', 'Y').to_euler()
    aim = (Vector(target) - shade).normalized()
    dish = lathe(f'{name}Shade', [(0.025, 0.075), (0.06, 0.07), (0.11, 0.04), (0.16, 0.0)], tuple(shade),
                 shade_mat, segments=36, caps=False, thickness=0.004)
    dish.rotation_euler = aim.to_track_quat('-Z', 'Y').to_euler()
    bulb = lathe(f'{name}Bulb', [(0.0, 0.05), (0.03, 0.04), (0.035, 0.02), (0.0, 0.0)], tuple(shade), bulb_mat, segments=16)
    bulb.rotation_euler = dish.rotation_euler
    bulb.visible_shadow = False
    spot_light(f'{name}Light', tuple(shade - aim * 0.02), target, power, 105, 0.6, (1.0, 0.78, 0.55), 0.05)


def sodium_pendant(name, loc, power, shade_mat, inner_mat, bulb_mat, cord_mat):
    """Suspension d'atelier en tôle émaillée (verte dehors, blanche dedans), ampoule au sodium."""
    x, y, z = loc
    cylinder(f'{name}Cord', 0.006, H - z - 0.2, (x, y, (H + z + 0.2) / 2), cord_mat, verts=8)
    profile = [(0.03, 0.22), (0.045, 0.2), (0.06, 0.15), (0.13, 0.07), (0.22, 0.0), (0.25, -0.03)]
    lathe(f'{name}Shade', profile, (x, y, z), shade_mat, segments=40, caps=False, thickness=0.004)
    lathe(f'{name}Inner', [(r * 0.95, h * 0.97) for r, h in profile], (x, y, z), inner_mat, segments=40, caps=False)
    lathe(f'{name}Cap', [(0.0, 0.26), (0.035, 0.255), (0.035, 0.2), (0.0, 0.2)], (x, y, z), cord_mat, segments=20)
    bulb = lathe(f'{name}Bulb', [(0.0, 0.14), (0.04, 0.12), (0.055, 0.07), (0.045, 0.02), (0.0, 0.0)], (x, y, z),
                 bulb_mat, segments=24)
    bulb.visible_shadow = False  # la lampe loge dans l'ampoule : sa lumière doit la traverser
    spot_light(f'{name}Light', (x, y, z + 0.03), (x, y, 0.0), power, 110, 0.7, SODIUM, 0.06)


def tube_fixture(name, center, length, tube_mat, body_mat, chain_mat, power):
    """Réglette à deux tubes fluorescents, suspendue par deux chaînettes."""
    x, y, z = center
    box(f'{name}Body', (length + 0.05, 0.15, 0.05), (x, y, z + 0.045), body_mat, bevel=0.008)
    for k, dy in enumerate((-0.035, 0.035)):
        cylinder(f'{name}Tube{k}', 0.0135, length, (x, y + dy, z), tube_mat, rot=(0, 90, 0), verts=16)
    for k, dx in enumerate((-length / 2 + 0.12, length / 2 - 0.12)):
        cylinder(f'{name}Chain{k}', 0.004, H - 0.2 - z - 0.07, (x + dx, y, (H - 0.2 + z + 0.07) / 2), chain_mat, verts=6)
    area_light(f'{name}Light', (x, y, z - 0.02), (x, y, 0.0), power, (length, 0.1), TUBE_WHITE)


# ─── Outils du panneau perforé (posés à plat, côté -Y) ──────────────────────

def wrench(name, x, z, length, y, chrome):
    head = 0.022 + length * 0.07
    box(f'{name}Shank', (0.014 + length * 0.04, 0.006, length), (x, y, z), chrome, bevel=0.002)
    cylinder(f'{name}Ring', head, 0.008, (x, y, z - length / 2), chrome, rot=(90, 0, 0), verts=24)
    cylinder(f'{name}Jaw', head * 0.95, 0.008, (x, y, z + length / 2), chrome, rot=(90, 0, 0), verts=24)


def screwdriver(name, x, z, length, y, handle_mat, chrome):
    cylinder(f'{name}Handle', 0.016, 0.1, (x, y - 0.01, z + 0.05), handle_mat, verts=12)
    cylinder(f'{name}Shaft', 0.0035, length, (x, y - 0.01, z - length / 2), chrome, verts=8)


def hammer(name, x, z, y, wood_mat, steel):
    box(f'{name}Handle', (0.03, 0.022, 0.32), (x, y - 0.012, z - 0.16), wood_mat, bevel=0.008)
    box(f'{name}Head', (0.13, 0.032, 0.032), (x + 0.015, y - 0.016, z + 0.01), steel, bevel=0.006)


def pliers(name, x, z, y, grip_mat, steel):
    for sign in (-1, 1):
        box(f'{name}Grip{sign}', (0.018, 0.012, 0.13), (x + sign * 0.016, y - 0.008, z - 0.07), grip_mat,
            rot=(0, sign * 7, 0), bevel=0.005)
    box(f'{name}Jaw', (0.028, 0.012, 0.07), (x, y - 0.008, z + 0.03), steel, bevel=0.004)


# ─── Construction de la salle ───────────────────────────────────────────────

def build(scene):
    """Garage-atelier la nuit ; renvoie les coins de l'écran et des affiches.

    Repères : X gauche-droite, Y vers l'établi, Z en haut. Le garage va de
    x = -4,5 à 4,1, y = -3,6 à 4,8, z = 0 à 3,4.
    """
    rng = random.Random(11)

    # Matières.
    floor = concrete_floor()
    wall_x = block_wall('WallFront', 'X')
    wall_y = block_wall('WallSide', 'Y')
    ceiling = osb('Ceiling')
    joist_wood = wood('Joist', (0.05, 0.028, 0.012), (0.11, 0.065, 0.03), 3.0, 'Z', rough=0.75)
    bench_wood = wood('BenchTop', (0.16, 0.075, 0.03), (0.32, 0.17, 0.07), 9.0, 'Y', rough=0.5, coat=0.2)
    handle_wood = wood('HandleWood', (0.22, 0.1, 0.04), (0.4, 0.22, 0.09), 30.0, 'Z', rough=0.45)
    board = pegboard('Pegboard')
    orange_paint = principled('OrangePaint', PRIMARY, rough=0.38, coat=0.35)
    deep_paint = principled('DeepPaint', DEEP, rough=0.45, coat=0.2)
    yellow_paint = principled('YellowPaint', HIGHLIGHT, rough=0.45, coat=0.2)
    black_paint = principled('BlackPaint', (0.012, 0.011, 0.01), rough=0.5, coat=0.2)
    dark_metal = principled('DarkMetal', (0.03, 0.03, 0.032), rough=0.45, metal=0.8)
    steel = principled('Steel', (0.55, 0.55, 0.56), rough=0.32, metal=1.0)
    chrome = principled('Chrome', (0.82, 0.82, 0.84), rough=0.24, metal=1.0)
    rim_steel = principled('RimSteel', (0.5, 0.5, 0.52), rough=0.42, metal=1.0)
    galvanized = add_noise_bump(principled('Galvanized', (0.35, 0.35, 0.36), rough=0.5, metal=0.9), 40, 0.05)
    tyre_rubber = rubber('Tyre')
    tyre_racing = rubber('TyreRacing', stripe=HIGHLIGHT)
    cover = add_noise_bump(principled('CarCover', (0.042, 0.041, 0.043), rough=0.5, sheen=0.7,
                                      sheen_tint=(1.0, 0.8, 0.65), spec=0.45), 140, 0.08)
    # La poussière se dépose sur le dessus de la housse, pas sur les flancs.
    tree = cover.node_tree
    facing_up = _remap(tree, _split(tree, tree.nodes.new('ShaderNodeNewGeometry').outputs['Normal'])['Z'], 0.35, 0.95)
    dust = _math(tree, 'MULTIPLY', facing_up, _remap(tree, _noise(tree, _world_pos(tree), 2.5, 6.0, 0.6), 0.3, 0.7, 0.5, 1.0))
    _feed(tree, _bsdf(cover).inputs['Base Color'], _mix(tree, dust, (0.042, 0.041, 0.043), (0.088, 0.082, 0.075)))
    cardboard = add_color_variation(principled('Cardboard', (0.3, 0.17, 0.08), rough=0.85),
                                    (0.26, 0.14, 0.065), (0.34, 0.2, 0.1), 6)
    tv_black = principled('TVBlack', (0.006, 0.006, 0.007), rough=0.3, coat=0.5)
    poster_frame = principled('PosterFrame', (0.012, 0.012, 0.013), rough=0.35, metal=0.6)
    # Écran et affiches en lumière blanche : le site y multiplie les images.
    screen_light = emissive('Screen', (0.9, 0.94, 1.0), 3.0)
    poster_glow = poster_light('PosterGlow', 1.45, 1.75)
    plate_paint = principled('PlatePaint', HIGHLIGHT, rough=0.5, emission=HIGHLIGHT, strength=0.55)
    sodium_bulb = emissive('SodiumBulb', (1.0, 0.45, 0.12), 40.0)
    warm_bulb = emissive('WarmBulb', (1.0, 0.78, 0.5), 25.0)
    trouble_bulb = emissive('TroubleBulb', (1.0, 0.6, 0.28), 10.0)
    tube_glow = emissive('TubeGlow', TUBE_WHITE, 14.0)
    neon_orange = emissive('NeonOrange', (1.0, 0.22, 0.03), 30.0)
    neon_yellow = emissive('NeonYellow', (1.0, 0.72, 0.22), 30.0)
    sky = night_sky('NightSky')
    asphalt = add_noise_bump(principled('Asphalt', (0.028, 0.027, 0.026), rough=0.38), 70, 0.2)
    hedge = add_noise_bump(principled('Hedge', (0.03, 0.05, 0.022), rough=0.9), 12, 0.6)
    house_glow = emissive('HouseWindow', (1.0, 0.62, 0.3), 4.0)

    # Sol, murs, plafond.
    box('Floor', (X_R - X_L + 0.4, Y_FRONT - Y_BACK + 0.4, 0.1), ((X_L + X_R) / 2, (Y_FRONT + Y_BACK) / 2, -0.05), floor)
    width, depth = X_R - X_L, Y_FRONT - Y_BACK
    box('WallFront', (width + 0.4, 0.2, H + 0.2), ((X_L + X_R) / 2, Y_FRONT + 0.1, H / 2), wall_x)
    box('WallBack', (width + 0.4, 0.2, H + 0.2), ((X_L + X_R) / 2, Y_BACK - 0.1, H / 2), wall_x)
    box('WallLeft', (0.2, depth + 0.4, H + 0.2), (X_L - 0.1, (Y_FRONT + Y_BACK) / 2, H / 2), wall_y)
    # Mur de droite percé par la baie de la porte roulante.
    d0, d1 = DOOR_Y
    box('WallRightA', (0.2, d0 - Y_BACK + 0.2, H + 0.2), (X_R + 0.1, (d0 + Y_BACK - 0.2) / 2, H / 2), wall_y)
    box('WallRightB', (0.2, Y_FRONT - d1 + 0.2, H + 0.2), (X_R + 0.1, (Y_FRONT + d1 + 0.2) / 2, H / 2), wall_y)
    box('WallRightLintel', (0.2, d1 - d0, H - DOOR_TOP + 0.1), (X_R + 0.1, (d0 + d1) / 2, (H + DOOR_TOP + 0.1) / 2), wall_y)
    box('Ceiling', (width + 0.4, depth + 0.4, 0.04), ((X_L + X_R) / 2, (Y_FRONT + Y_BACK) / 2, H + 0.02), ceiling)
    # Solives apparentes, dans l'axe de l'établi.
    x = X_L + 0.3
    while x < X_R - 0.1:
        box(f'Joist{x:.1f}', (0.065, depth, 0.2), (x, (Y_FRONT + Y_BACK) / 2, H - 0.1), joist_wood, bevel=0.006)
        x += 0.6

    # Établi, panneau perforé, télé et étagère, sur le mur du fond.
    bench_x0, bench_x1, bench_d, bench_z = -2.4, 2.35, 0.72, 0.92
    bench_y = Y_FRONT - bench_d / 2
    box('BenchTop', (bench_x1 - bench_x0, bench_d, 0.06), ((bench_x0 + bench_x1) / 2, bench_y, bench_z - 0.03),
        bench_wood, bevel=0.006)
    for k, (cx0, cx1) in enumerate(((bench_x0 + 0.03, bench_x0 + 0.83), (bench_x1 - 0.83, bench_x1 - 0.03))):
        cxm = (cx0 + cx1) / 2
        box(f'BenchCab{k}', (cx1 - cx0, bench_d - 0.06, bench_z - 0.08), (cxm, bench_y + 0.02, (bench_z - 0.08) / 2 + 0.02),
            orange_paint, bevel=0.006)
        face_y = bench_y + 0.02 - (bench_d - 0.06) / 2
        z = bench_z - 0.1
        for j, dh in enumerate((0.16, 0.2, 0.42)):
            zc = z - dh / 2
            box(f'BenchDrawer{k}{j}', (cx1 - cx0 - 0.04, 0.012, dh - 0.016), (cxm, face_y - 0.005, zc), orange_paint, bevel=0.003)
            box(f'BenchPull{k}{j}', (cx1 - cx0 - 0.22, 0.02, 0.014), (cxm, face_y - 0.022, zc + dh / 2 - 0.035), steel,
                bevel=0.004)
            z -= dh
    box('BenchBack', (bench_x1 - bench_x0 - 1.7, 0.02, bench_z - 0.1), ((bench_x0 + bench_x1) / 2, Y_FRONT - 0.02,
                                                                       (bench_z - 0.1) / 2), black_paint)
    box('BenchShelf', (bench_x1 - bench_x0 - 1.7, bench_d - 0.1, 0.03), ((bench_x0 + bench_x1) / 2, bench_y + 0.03, 0.16),
        bench_wood)
    # Sous l'établi : bacs, cartons, un bidon.
    for k, (bx, size, mat) in enumerate(((-1.3, (0.5, 0.4, 0.3), orange_paint), (-0.7, (0.45, 0.4, 0.26), cardboard),
                                         (0.0, (0.55, 0.42, 0.34), black_paint), (0.75, (0.5, 0.38, 0.28), cardboard))):
        box(f'UnderBin{k}', size, (bx, bench_y + 0.06, 0.175 + size[2] / 2), mat, bevel=0.01)
    # Étau à l'angle gauche de l'établi.
    vx, vy = bench_x0 + 0.28, Y_FRONT - bench_d + 0.1
    box('ViceBase', (0.16, 0.24, 0.07), (vx, vy + 0.06, bench_z + 0.035), deep_paint, bevel=0.01)
    box('ViceBody', (0.13, 0.2, 0.09), (vx, vy + 0.04, bench_z + 0.115), deep_paint, bevel=0.01)
    for k, jy in enumerate((-0.07, -0.02)):
        box(f'ViceJaw{k}', (0.17, 0.03, 0.08), (vx, vy + jy, bench_z + 0.17), deep_paint, bevel=0.006)
    cylinder('ViceScrew', 0.012, 0.18, (vx, vy - 0.15, bench_z + 0.15), steel, rot=(90, 0, 0), verts=12)
    cylinder('ViceBar', 0.008, 0.24, (vx, vy - 0.23, bench_z + 0.15), steel, verts=10, rot=(0, 90, 0))

    # Panneau perforé derrière l'établi.
    peg_y = Y_FRONT - 0.03
    box('Pegboard', (bench_x1 - bench_x0, 0.012, 1.8), ((bench_x0 + bench_x1) / 2, peg_y, 1.0 + 0.9), board)
    tool_y = peg_y - 0.012
    # Gauche : jeu de clés plates, tournevis, marteau, pinces.
    for k in range(9):
        length = 0.14 + 0.022 * k
        wrench(f'Wrench{k}', -2.28 + k * 0.105, 2.42, length, tool_y, chrome)
    for k, mat in enumerate((orange_paint, yellow_paint, black_paint, orange_paint, yellow_paint, black_paint)):
        screwdriver(f'Driver{k}', -2.25 + k * 0.1, 1.86, 0.11 + 0.025 * (k % 3), tool_y, mat, chrome)
    hammer('Hammer', -1.55, 1.98, tool_y, handle_wood, steel)
    pliers('PliersA', -1.36, 1.62, tool_y, orange_paint, steel)
    pliers('PliersB', -1.26, 1.62, tool_y, black_paint, steel)
    box('TapeMeasure', (0.075, 0.045, 0.075), (-2.2, tool_y - 0.025, 1.42), yellow_paint, bevel=0.012)
    # Droite : scie, niveau, tuyau d'air enroulé, maillet, serre-joints.
    box('SawBlade', (0.48, 0.003, 0.11), (1.7, tool_y - 0.004, 2.5), steel, rot=(0, 4, 0))
    box('SawHandle', (0.12, 0.028, 0.11), (1.96, tool_y - 0.016, 2.5), orange_paint, bevel=0.01)
    box('Level', (0.62, 0.028, 0.06), (1.72, tool_y - 0.016, 2.66), yellow_paint, bevel=0.005)
    for k in range(3):
        coil = lathe(f'HoseCoil{k}', [(0.16 + 0.012 * math.cos(a), 0.012 * math.sin(a))
                                       for a in (2 * math.pi * j / 10 for j in range(10))],
                     (2.02 + 0.01 * k, tool_y - 0.03 - 0.022 * k, 1.85 - 0.012 * k), orange_paint, segments=40,
                     rot=(90, 0, 0), closed=True)
    hammer('Mallet', 1.38, 1.95, tool_y, handle_wood, black_paint)
    for k in range(3):
        cx = 1.42 + k * 0.12
        box(f'ClampBar{k}', (0.018, 0.01, 0.3), (cx, tool_y - 0.01, 1.52), steel)
        box(f'ClampJaw{k}', (0.07, 0.02, 0.025), (cx + 0.025, tool_y - 0.015, 1.66), deep_paint, bevel=0.005)
        cylinder(f'ClampGrip{k}', 0.014, 0.08, (cx + 0.025, tool_y - 0.015, 1.36), black_paint, verts=10)

    # Télé (98 pouces, 16:9) fixée sur le panneau, au centre.
    tv_w, tv_h, tv_z = 2.17, 2.17 * 9 / 16, 2.03
    screen_y = peg_y - 0.075
    screen_corners = facing_rect((0.0, screen_y, tv_z), (0, 1, 0), tv_w, tv_h)
    quad('Screen', screen_corners, screen_light)
    box('TVBody', (tv_w + 0.026, 0.045, tv_h + 0.026), (0.0, screen_y + 0.003 + 0.0225, tv_z), tv_black, bevel=0.004)
    box('Soundbar', (0.95, 0.08, 0.06), (0.0, screen_y + 0.02, tv_z - tv_h / 2 - 0.1), tv_black, bevel=0.012)

    # Étagère au-dessus du panneau : pots de peinture, bidons d'huile, casque, cartons.
    shelf_z = 2.92
    box('Shelf', (bench_x1 - bench_x0, 0.3, 0.03), ((bench_x0 + bench_x1) / 2, Y_FRONT - 0.15, shelf_z), bench_wood,
        bevel=0.004)
    for k, bx in enumerate((bench_x0 + 0.3, 0.0, bench_x1 - 0.3)):
        box(f'ShelfBracket{k}', (0.03, 0.26, 0.2), (bx, Y_FRONT - 0.13, shelf_z - 0.11), dark_metal)
    top_z = shelf_z + 0.015
    for k, (bx, mat) in enumerate(((-2.25, orange_paint), (-2.06, galvanized), (-1.87, deep_paint))):
        cylinder(f'PaintCan{k}', 0.085, 0.19, (bx, Y_FRONT - 0.15, top_z + 0.095), galvanized, verts=24)
        cylinder(f'PaintLabel{k}', 0.0865, 0.1, (bx, Y_FRONT - 0.15, top_z + 0.09), mat, verts=24)
    for k in range(5):
        bx = -1.55 + k * 0.1
        mat = (black_paint, orange_paint, yellow_paint, black_paint, orange_paint)[k]
        box(f'OilBottle{k}', (0.075, 0.12, 0.25), (bx, Y_FRONT - 0.15, top_z + 0.125), mat, bevel=0.015)
        cylinder(f'OilCap{k}', 0.016, 0.03, (bx, Y_FRONT - 0.18, top_z + 0.26), black_paint, verts=10)
    # Casque de moto orange, visière fumée.
    helmet = lathe('Helmet', [(0.0, -0.13)] + [(0.15 * math.cos(a), 0.15 * math.sin(a))
                                               for a in (math.radians(d) for d in range(-60, 91, 10))],
                   (-0.25, Y_FRONT - 0.16, top_z + 0.135), orange_paint, segments=40)
    helmet.scale = (0.95, 1.08, 1.0)
    lathe('HelmetVisor', [(0.0, -0.1)] + [(0.13 * math.cos(a), 0.13 * math.sin(a))
                                          for a in (math.radians(d) for d in range(-60, 91, 15))],
          (-0.25, Y_FRONT - 0.235, top_z + 0.14), tv_black, segments=32, scale=(1.0, 0.8, 0.55))
    for k, (bx, size) in enumerate(((0.45, (0.42, 0.28, 0.26)), (0.88, (0.36, 0.26, 0.2)), (0.86, (0.3, 0.22, 0.14)))):
        bz = top_z + size[2] / 2 + (0.2 if k == 2 else 0.0)
        box(f'ShelfBox{k}', size, (bx, Y_FRONT - 0.15, bz), cardboard, bevel=0.006)
    for k in range(4):
        bx = 1.32 + k * 0.075
        cylinder(f'Spray{k}', 0.032, 0.2, (bx, Y_FRONT - 0.14, top_z + 0.1), (orange_paint, black_paint, yellow_paint,
                                                                                deep_paint)[k], verts=16)
        cylinder(f'SprayCap{k}', 0.026, 0.04, (bx, Y_FRONT - 0.14, top_z + 0.22), chrome, verts=12)
    box('ShelfToolbox', (0.42, 0.2, 0.18), (1.95, Y_FRONT - 0.15, top_z + 0.09), deep_paint, bevel=0.01)

    # Sur l'établi : caisse à outils, perceuse, burette, tasse, radio de chantier.
    box('Toolbox', (0.46, 0.22, 0.2), (-1.3, Y_FRONT - 0.25, bench_z + 0.1), orange_paint, bevel=0.012)
    box('ToolboxLid', (0.47, 0.225, 0.02), (-1.3, Y_FRONT - 0.25, bench_z + 0.19), deep_paint, bevel=0.005)
    box('ToolboxHandle', (0.2, 0.025, 0.03), (-1.3, Y_FRONT - 0.25, bench_z + 0.225), black_paint, bevel=0.008)
    box('SocketCase', (0.4, 0.22, 0.07), (-0.35, Y_FRONT - 0.3, bench_z + 0.035), black_paint, bevel=0.01)
    cylinder('DrillBody', 0.032, 0.2, (0.85, Y_FRONT - 0.45, bench_z + 0.16), orange_paint, rot=(0, 90, 0), verts=16)
    box('DrillGrip', (0.05, 0.045, 0.13), (0.88, Y_FRONT - 0.45, bench_z + 0.08), black_paint, bevel=0.01)
    box('DrillBattery', (0.09, 0.08, 0.05), (0.88, Y_FRONT - 0.45, bench_z + 0.025), black_paint, bevel=0.008)
    cylinder('DrillChuck', 0.016, 0.06, (0.73, Y_FRONT - 0.45, bench_z + 0.16), steel, rot=(0, 90, 0), verts=12)
    lathe('OilCan', [(0.0, 0.0), (0.07, 0.0), (0.07, 0.05), (0.03, 0.1), (0.012, 0.12), (0.0, 0.12)],
          (0.35, Y_FRONT - 0.5, bench_z), deep_paint, segments=24)
    cylinder('OilCanSpout', 0.005, 0.2, (0.42, Y_FRONT - 0.5, bench_z + 0.16), steel, rot=(0, 55, 0), verts=8)
    lathe('Mug', [(0.0, 0.0), (0.042, 0.0), (0.045, 0.1), (0.04, 0.1), (0.037, 0.01), (0.0, 0.01)],
          (1.42, Y_FRONT - 0.48, bench_z), principled('Mug', LIGHT, rough=0.35, coat=0.5), segments=24)
    box('Radio', (0.3, 0.16, 0.19), (1.95, Y_FRONT - 0.3, bench_z + 0.115), black_paint, bevel=0.015)
    for sx in (-1, 1):
        tube(f'RadioCage{sx}', [(1.95 + sx * 0.17, Y_FRONT - 0.3, bench_z), (1.95 + sx * 0.17, Y_FRONT - 0.3, bench_z + 0.24),
                                (1.95 + sx * 0.12, Y_FRONT - 0.3, bench_z + 0.27)], orange_paint, 0.012)
    tube('RadioCageTop', [(1.83, Y_FRONT - 0.3, bench_z + 0.27), (2.07, Y_FRONT - 0.3, bench_z + 0.27)], orange_paint, 0.012)
    cylinder('RadioSpeaker', 0.055, 0.01, (1.95, Y_FRONT - 0.385, bench_z + 0.11), dark_metal, rot=(90, 0, 0), verts=24)
    # Lampe articulée en bout d'établi.
    lathe('WorkLampShade', [(0.0, 0.1), (0.04, 0.09), (0.08, 0.0)], (2.2, Y_FRONT - 0.35, bench_z + 0.42), orange_paint,
          segments=24, rot=(25, 0, 0), caps=False, thickness=0.003)
    tube('WorkLampArm', [(2.2, Y_FRONT - 0.2, bench_z), (2.2, Y_FRONT - 0.22, bench_z + 0.3), (2.2, Y_FRONT - 0.33, bench_z + 0.5)],
         dark_metal, 0.01)
    lathe('WorkLampBulb', [(0.0, 0.05), (0.03, 0.03), (0.0, 0.0)], (2.2, Y_FRONT - 0.36, bench_z + 0.41), warm_bulb,
          segments=16)
    point_light('WorkLamp', (2.2, Y_FRONT - 0.4, bench_z + 0.36), 10, (1.0, 0.75, 0.48), 0.03)

    # Réglettes fluo au-dessus de l'établi.
    for k, fx in enumerate((-0.8, 0.8)):
        tube_fixture(f'Fluo{k}', (fx, Y_FRONT - 0.75, 3.0), 1.22, tube_glow, galvanized, dark_metal, 35)

    # Tapis caoutchouc devant l'établi.
    mat_rubber = add_noise_bump(principled('BenchMat', (0.014, 0.013, 0.012), rough=0.8), 300, 0.35)
    box('BenchMatte', (2.6, 0.75, 0.012), (0.15, Y_FRONT - bench_d - 0.48, 0.006), mat_rubber, bevel=0.004)

    # Servante à droite de l'établi.
    tool_chest('Chest', (2.98, Y_FRONT - 0.3, 0.0), 0, orange_paint, chrome, black_paint)

    # Voiture sous sa housse, garée nez vers l'établi.
    car_x, car_y, car_len = -2.8, 1.25, 4.6
    car_cover('CarCover', (car_x, car_y, 0.0), car_len, 1.86, cover)
    for sx in (-1, 1):
        for sy in (-1, 1):
            wx, wy = car_x + sx * 0.77, car_y + sy * 1.38
            tyre(f'CarTyre{sx}{sy}', (wx, wy, 0.33), tyre_rubber, rot=(0, 90, 0), half_w=0.11)
            rim(f'CarRim{sx}{sy}', (wx + sx * 0.005, wy, 0.33), rim_steel, rot=(0, 90 * sx, 0))

    # Pneus empilés sous l'affiche de droite et près de la porte.
    for k in range(4):
        tyre(f'StackA{k}', (3.62 + rng.uniform(-0.02, 0.02), 1.72 + rng.uniform(-0.02, 0.02), 0.115 + k * 0.215),
             tyre_racing if k % 2 else tyre_rubber, rot=(0, 0, rng.uniform(0, 360)), half_w=0.1)
    for k in range(2):
        tyre(f'StackB{k}', (3.55, 0.85, 0.115 + k * 0.215), tyre_rubber, rot=(0, 0, rng.uniform(0, 360)), half_w=0.1)
    tyre('Leaning', (3.86, 1.08, 0.36), tyre_rubber, rot=(0, 72, 18), half_w=0.1)

    # Jerrycans près de la porte, bidon de 200 L dans l'angle.
    jerrycan('JerryA', (3.72, 2.32, 0.0), 6, orange_paint, steel)
    jerrycan('JerryB', (3.42, 2.42, 0.0), -14, deep_paint, steel)
    jerrycan('JerryC', (-3.3, 4.55, 0.0), 80, orange_paint, steel)
    drum_profile = [(0.0, 0.0), (0.285, 0.0), (0.293, 0.01), (0.293, 0.02), (0.285, 0.03), (0.285, 0.28),
                    (0.298, 0.295), (0.285, 0.31), (0.285, 0.57), (0.298, 0.585), (0.285, 0.6), (0.285, 0.85),
                    (0.293, 0.86), (0.293, 0.875), (0.0, 0.875)]
    lathe('Drum', drum_profile, (-4.08, 4.25, 0.0), orange_paint, segments=48)

    # Le cric devant le nez de la voiture, le chariot de visite à côté d'elle.
    floor_jack('Jack', (-1.5, 2.95, 0.0), 40, orange_paint, steel, black_paint)
    creeper('Creeper', (-1.75, 1.55, 0.0), 82, black_paint, orange_paint, black_paint)
    # Baladeuse allumée par terre, tournée vers la roue ; son fil rejoint l'établi.
    trouble_light('Trouble', (-1.42, 2.22, 0.0), 56, black_paint, steel, trouble_bulb, 3)
    tube('TroubleCord', [(-1.217, 2.083, 0.05), (-1.17, 2.03, 0.02), (-1.1, 2.0, 0.006), (-1.06, 2.12, 0.006),
                         (-1.2, 2.6, 0.006), (-1.3, 3.1, 0.006), (-1.32, 3.6, 0.006), (-1.3, 4.3, 0.006)],
         black_paint, 0.0045)

    # Banderole à damier au-dessus de la porte roulante.
    flag = folded_curtain('Flag', -0.85, 0.85, 0.0, 2.56, 3.04, checker('Flag', (0.012, 0.011, 0.01), (0.7, 0.62, 0.5), 0.1),
                          wave=0.42, depth=0.035)
    flag.rotation_euler = (0, 0, math.radians(90))
    flag.location = (X_R - 0.05, (d0 + d1) / 2, 0.0)

    # Table basse du spectateur : deux pneus, un plateau, pop-corn et soda.
    tx, ty = 0.88, 1.78
    for k in range(2):
        tyre(f'TableTyre{k}', (tx, ty, 0.115 + k * 0.215), tyre_racing, rot=(0, 0, 30 + k * 40), half_w=0.1)
    cylinder('TableTop', 0.4, 0.035, (tx, ty, 0.465), bench_wood, verts=48)
    lathe('PopcornBucket', [(0.0, 0.0), (0.085, 0.0), (0.12, 0.2), (0.125, 0.205), (0.0, 0.205)], (tx - 0.05, ty + 0.05, 0.483),
          striped('Bucket', PRIMARY, LIGHT, 14), segments=48)
    popcorn('Popcorn', (tx - 0.05, ty + 0.05, 0.668), 0.11, principled('Popcorn', (0.95, 0.75, 0.42), rough=0.65))
    cylinder('SodaCan', 0.033, 0.122, (tx + 0.17, ty - 0.12, 0.544), deep_paint, verts=24)
    cylinder('SodaTop', 0.03, 0.004, (tx + 0.17, ty - 0.12, 0.607), steel, verts=24)

    # Porte roulante de droite, à moitié levée : lames, coulisses, caisson.
    door_x = X_R + 0.04
    slat_h = 0.085
    z = DOOR_OPEN
    k = 0
    while z < DOOR_TOP - 0.01:
        box(f'DoorSlat{k}', (0.03, d1 - d0 - 0.02, slat_h - 0.008), (door_x, (d0 + d1) / 2, z + slat_h / 2), deep_paint,
            bevel=0.008)
        z += slat_h
        k += 1
    box('DoorBottomBar', (0.05, d1 - d0 - 0.02, 0.04), (door_x - 0.01, (d0 + d1) / 2, DOOR_OPEN - 0.01), galvanized, bevel=0.006)
    box('DoorHandle', (0.05, 0.14, 0.025), (door_x - 0.04, (d0 + d1) / 2, DOOR_OPEN + 0.08), dark_metal, bevel=0.006)
    for gy in DOOR_Y:
        box(f'DoorRail{gy}', (0.08, 0.06, DOOR_TOP), (X_R - 0.02, gy, DOOR_TOP / 2), galvanized)
    box('DoorCoil', (0.36, d1 - d0 + 0.16, 0.36), (X_R - 0.16, (d0 + d1) / 2, DOOR_TOP + 0.2), dark_metal, bevel=0.02)

    # Dehors : allée mouillée, haie, réverbère à LED, maisons au loin.
    box('Driveway', (40.0, 40.0, 0.1), (X_R + 20.2, 2.0, -0.07), asphalt)
    box('Hedge', (1.0, 30.0, 1.1), (12.5, 3.0, 0.55), hedge)
    house = principled('FarHouse', (0.025, 0.026, 0.032), rough=0.9)
    hrng = random.Random(4)
    hy = 18.0
    while hy < 75.0:
        hw, hh = hrng.uniform(7.0, 11.0), hrng.uniform(2.6, 3.4)
        box(f'FarHouse{hy:.0f}', (6.0, hw - 0.8, hh), (58.0, hy + hw / 2, hh / 2), house)
        for k in range(hrng.randint(1, 3)):
            if hrng.random() < 0.75:
                box(f'FarWindow{hy:.0f}_{k}', (0.05, 1.3, 0.9), (54.97, hy + 1.5 + k * 2.6, 1.3), house_glow)
        hy += hw
    quad('Sky', [(160, -60, 60), (160, 160, 60), (160, 160, -1), (160, -60, -1)], sky)
    cylinder('StreetPole', 0.07, 6.0, (8.6, 8.2, 3.0), dark_metal, verts=12)
    box('StreetArm', (0.9, 0.06, 0.05), (8.2, 8.2, 5.95), dark_metal)
    box('StreetHead', (0.4, 0.18, 0.06), (7.75, 8.2, 5.9), dark_metal)
    spot_light('StreetLamp', (7.75, 8.2, 5.8), (7.2, 6.0, 0.0), 300, 110, 0.7, (0.6, 0.75, 1.0), 0.05)
    moon = bpy.data.lights.new(PREFIX + 'Moon', 'SUN')
    moon.energy = 0.6
    moon.color = (0.42, 0.58, 1.0)
    moon.angle = math.radians(1.0)
    moon_obj = link(bpy.data.objects.new(PREFIX + 'Moon', moon))
    moon_obj.rotation_euler = Vector((-0.75, -0.2, -0.55)).to_track_quat('-Z', 'Y').to_euler()

    # Éclairage : suspensions au sodium, dont une derrière le spectateur.
    shade_enamel = principled('ShadeEnamel', (0.018, 0.05, 0.03), rough=0.35, coat=0.6)
    shade_inside = principled('ShadeInside', (0.78, 0.75, 0.68), rough=0.3)
    for k, (loc, power) in enumerate((((-2.5, 2.5, 2.72), 22), ((2.3, 2.6, 2.72), 20), ((0.5, -1.8, 2.8), 5))):
        sodium_pendant(f'Sodium{k}', loc, power, shade_enamel, shade_inside, sodium_bulb, black_paint)

    # Un peu de poussière dans l'air : les cônes des lampes se devinent.
    haze_box('Haze', (X_L + 0.05, Y_BACK + 0.05, 0.02), (X_R - 0.05, Y_FRONT - 0.05, H - 0.22), 0.006, noise_scale=0.6,
             anisotropy=0.35)

    # Tubes néon orange tout le long des murs latéraux, sous les solives.
    neon_strip = emissive('NeonStrip', (1.0, 0.3, 0.05), 14.0)
    for side, wx in ((-1, X_L), (1, X_R)):
        for k, (y0, y1) in enumerate(((Y_BACK + 0.3, 0.9), (0.95, Y_FRONT - 0.15))):
            cylinder(f'NeonStrip{side}{k}', 0.012, y1 - y0, (wx - side * 0.07, (y0 + y1) / 2, 3.1), neon_strip, rot=(90, 0, 0),
                     verts=12)
            for cy in (y0 + 0.1, y1 - 0.1):
                box(f'NeonClip{side}{k}{cy:.1f}', (0.06, 0.02, 0.03), (wx - side * 0.035, cy, 3.1), dark_metal)
        area_light(f'NeonWash{side}', (wx - side * 0.12, (Y_BACK + Y_FRONT) / 2 + 0.6, 3.08),
                   (wx - side * 0.12, (Y_BACK + Y_FRONT) / 2 + 0.6, 0.0), 60, (0.05, Y_FRONT - Y_BACK - 1.0), (1.0, 0.3, 0.05))

    # Néon au mur de gauche : un éclair dans un cercle, logo inventé.
    nx, ny, nz = X_L + 0.05, 3.95, 2.3
    box('NeonBack', (0.02, 0.7, 0.7), (X_L + 0.012, ny, nz), principled('NeonBack', (0.01, 0.01, 0.012), rough=0.2, coat=0.8),
        bevel=0.01)
    ring = [(nx, ny + 0.28 * math.cos(a), nz + 0.28 * math.sin(a)) for a in (2 * math.pi * k / 48 for k in range(48))]
    tube('NeonRing', ring, neon_orange, 0.008, closed=True)
    bolt = [(0.06, 0.2), (-0.08, -0.02), (0.0, -0.02), (-0.06, -0.2), (0.09, 0.04), (0.01, 0.04), (0.06, 0.2)]
    tube('NeonBolt', [(nx + 0.01, ny + by, nz + bz) for by, bz in bolt], neon_yellow, 0.008, closed=True)
    point_light('NeonGlow', (X_L + 0.25, ny, nz), 25, (1.0, 0.35, 0.08), 0.2)

    # Échelle rangée à l'horizontale sur le mur de gauche.
    for rz in (2.92, 3.22):
        box(f'LadderRail{rz}', (0.035, 3.0, 0.065), (X_L + 0.06, 0.1, rz), galvanized, bevel=0.004)
    for k in range(10):
        cylinder(f'LadderRung{k}', 0.014, 0.3, (X_L + 0.06, -1.3 + k * 0.3, 3.07), galvanized, verts=10)

    # Les quatre affiches (n°2 à n°5), chacune sous sa lampe, plaque jaune dessous.
    poster_w, poster_h = 0.82, 0.82 * 1.5
    slots = (
        ('poster2', (X_L, 2.3, 2.22), (1, 0, 0)),
        ('poster3', (-3.15, Y_FRONT, 2.17), (0, -1, 0)),
        ('poster4', (3.0, Y_FRONT, 2.17), (0, -1, 0)),
        ('poster5', (X_R, 1.75, 2.22), (-1, 0, 0)),
    )
    frames = {'screen': screen_corners}
    lamp_shade = principled('LampShade', PRIMARY, rough=0.4, coat=0.5)
    for slot, center, normal in slots:
        rank = slot[-1]
        n = Vector(normal)
        c = Vector(center)
        frames[slot] = framed(f'Poster{rank}', tuple(c), normal, poster_w, poster_h, poster_glow, poster_frame, 0.035)
        lamp_wall = c + Vector((0, 0, poster_h / 2 + 0.2))
        gooseneck(f'Lamp{rank}', tuple(lamp_wall), normal, tuple(c + n * 0.03 + Vector((0, 0, 0.1))), dark_metal,
                  lamp_shade, warm_bulb, 5)
        plate_c = c + Vector((0, 0, -poster_h / 2 - 0.16))
        frames[f'plate{rank}'] = framed(f'Plate{rank}', tuple(plate_c), normal, 0.6, 0.13, plate_paint, black_paint, 0.022,
                                        depth=0.012)

    return frames


SPEC = {
    'theme': 'rush',
    'build': build,
    'camera': EYE,
    'yaw': 0.0,
    'u_range': (-85.0, 85.0),
    'v_range': (-0.9, 1.0),
    'world': (0.003, 0.0045, 0.01),
    'exposure': 0.45,
}
