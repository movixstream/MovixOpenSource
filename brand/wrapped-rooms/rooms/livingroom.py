"""Salle « Un salon où on rit fort » (thème sun).

Grand salon familial en fin d'après-midi : le soleil entre par deux
portes-fenêtres de part et d'autre du mur télé bleu canard, un gros canapé
moutarde plein de coussins, la table basse et son saladier de pop-corn. Le
n°1 passe à la télé, les n°2 à n°5 sont encadrés sur les murs latéraux.
"""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

from kit import *  # noqa: F401,F403

# Repères : X gauche-droite, Y vers la télé, Z en haut ; le spectateur est
# assis en (0, 0), les yeux à 1,15 m.
W2, Y_BACK, Y_FRONT, H = 3.4, -1.6, 4.6, 3.1
WALL_T = 0.25
WINDOWS = ((-2.8, -1.65), (1.65, 2.8))   # portes-fenêtres du mur du fond
ZW = 2.65                                 # haut des portes-fenêtres
# Soleil de fin d'après-midi : de face, un peu de la gauche, à 31° au-dessus de l'horizon.
SUN_DIR = Vector((0.0598, -0.855, -0.515)).normalized()


# ─── Petits outils ───────────────────────────────────────────────────────────

def frame_matrix(loc, x_axis, y_axis):
    """Matrice de placement : X et Y locaux donnés, Z = X × Y."""
    x = Vector(x_axis).normalized()
    y = Vector(y_axis).normalized()
    z = x.cross(y).normalized()
    y = z.cross(x).normalized()
    m = Matrix((x, y, z)).transposed().to_4x4()
    m.translation = Vector(loc)
    return m


def mesh_object(name, bm, material, smooth=35.0, collection=None):
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm.to_mesh(mesh)
    bm.free()
    finish_mesh(mesh, smooth)
    obj = link(bpy.data.objects.new(PREFIX + name, mesh), collection)
    if material:
        obj.data.materials.append(material)
    return obj


def instance(name, mesh, matrix, collection=None):
    obj = link(bpy.data.objects.new(PREFIX + name, mesh), collection)
    obj.matrix_world = matrix
    return obj


def lathe(name, profile, loc, material, segments=40, collection=None):
    """Objet de révolution (bol, pot, vase, pied de lampe) : profil (rayon, z) tourné autour de Z."""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        if r < 1e-6:
            rings.append([bm.verts.new((0.0, 0.0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * k / segments),
                                        r * math.sin(2 * math.pi * k / segments), z)) for k in range(segments)])
    for a, b in zip(rings, rings[1:]):
        for k in range(segments):
            k2 = (k + 1) % segments
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                bm.faces.new((a[0], b[k2], b[k]))
            elif len(b) == 1:
                bm.faces.new((a[k], a[k2], b[0]))
            else:
                bm.faces.new((a[k], a[k2], b[k2], b[k]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = mesh_object(name, bm, material, 50, collection)
    obj.location = loc
    return obj


def pillow_bm(w, h, d, sharp=2.6, soft=0.55, pinch=0.07, n=14):
    """Coussin : deux faces bombées cousues sur leur bord, coins un peu pincés.

    À plat dans le plan XY, épaisseur selon Z. `sharp` grand = dessus plat et
    bords francs (assise) ; petit = coussin bien gonflé.
    """
    bm = bmesh.new()
    grids = []
    for side in (1, -1):
        grid = []
        for i in range(n + 1):
            s = -1 + 2 * i / n
            row = []
            for j in range(n + 1):
                t = -1 + 2 * j / n
                x = s * w / 2 * (1 - pinch * (1 - t * t))
                y = t * h / 2 * (1 - pinch * (1 - s * s))
                bulge = max(0.0, (1 - abs(s) ** sharp) * (1 - abs(t) ** sharp)) ** soft
                row.append(bm.verts.new((x, y, side * d / 2 * bulge)))
            grid.append(row)
        grids.append(grid)
    for g, grid in enumerate(grids):
        for i in range(n):
            for j in range(n):
                face = (grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1])
                bm.faces.new(face if g == 0 else face[::-1])
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def pillow(name, size, matrix, material, **shape):
    obj = mesh_object(name, pillow_bm(*size, **shape), material, 60)
    obj.matrix_world = matrix
    return obj


def leaf_mesh(name, length, width, fold=0.3, curl=0.12, n=10):
    """Feuille : limbe pointu plié le long de la nervure et courbé ; base à l'origine, pointe vers +Y."""
    bm = bmesh.new()
    rows = []
    for i in range(n + 1):
        u = i / n
        half = width / 2 * max(0.0, math.sin(math.pi * u ** 0.8)) ** 0.9
        row = []
        for v in (-1.0, -0.5, 0.0, 0.5, 1.0):
            row.append(bm.verts.new((v * half, u * length, abs(v) * half * fold - curl * length * u * u)))
        rows.append(row)
    for a, b in zip(rows, rows[1:]):
        for k in range(4):
            bm.faces.new((a[k], a[k + 1], b[k + 1], b[k]))
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-7)
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    return mesh


def leaf_matrix(base, direction, roll=0.0):
    """Place une feuille : base en `base`, pointe vers `direction`, face plutôt vers le haut."""
    d = Vector(direction).normalized()
    side = d.cross(Vector((0, 0, 1)))
    if side.length < 1e-4:
        side = Vector((1, 0, 0))
    side.normalize()
    rot = Matrix.Rotation(roll, 4, d)
    m = frame_matrix(base, (rot @ side.to_4d()).to_3d(), d)
    return m


# ─── Matières ────────────────────────────────────────────────────────────────

def mix_color(tree, fac, a, b):
    """Nœud Mix (couleur) : renvoie la sortie, `a` et `b` étant des sockets ou des couleurs."""
    mix = tree.nodes.new('ShaderNodeMix')
    mix.data_type = 'RGBA'
    sockets = {s.identifier: s for s in mix.inputs}
    tree.links.new(fac, sockets['Factor_Float'])
    for key, value in (('A_Color', a), ('B_Color', b)):
        if isinstance(value, bpy.types.NodeSocket):
            tree.links.new(value, sockets[key])
        else:
            sockets[key].default_value = (*value, 1)
    return next(s for s in mix.outputs if s.identifier == 'Result_Color')


def math_node(tree, op, a, b=None, clamp=False):
    node = tree.nodes.new('ShaderNodeMath')
    node.operation = op
    node.use_clamp = clamp
    for index, value in ((0, a), (1, b)):
        if value is None:
            continue
        if isinstance(value, bpy.types.NodeSocket):
            tree.links.new(value, node.inputs[index])
        else:
            node.inputs[index].default_value = value
    return node.outputs[0]


def wood(name, light, dark, axis='X', rough=0.42, coat=0.0, scale=5.0):
    """Bois clair : veinage étiré le long des fibres (axe local donné)."""
    material = principled(name, light, rough=rough, coat=coat)
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    mapping = tree.nodes.new('ShaderNodeMapping')
    mapping.inputs['Scale'].default_value = {'X': (0.06, 1, 1), 'Y': (1, 0.06, 1), 'Z': (1, 1, 0.06)}[axis]
    noise = tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = scale
    noise.inputs['Detail'].default_value = 7.0
    noise.inputs['Distortion'].default_value = 1.2
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = (*dark, 1)
    ramp.color_ramp.elements[1].color = (*light, 1)
    ramp.color_ramp.elements[0].position = 0.32
    ramp.color_ramp.elements[1].position = 0.68
    tree.links.new(coords.outputs['Object'], mapping.inputs['Vector'])
    tree.links.new(mapping.outputs['Vector'], noise.inputs['Vector'])
    tree.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
    tree.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    return material


def oak_floor(name):
    """Parquet de chêne clair : lames le long de Y, joints fins, veinage."""
    material = principled(name, (0.5, 0.3, 0.15), rough=0.46, coat=0.12)
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    swap = tree.nodes.new('ShaderNodeCombineXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    tree.links.new(split.outputs['Y'], swap.inputs['X'])
    tree.links.new(split.outputs['X'], swap.inputs['Y'])
    brick = tree.nodes.new('ShaderNodeTexBrick')
    brick.offset = 0.37
    brick.offset_frequency = 3
    brick.inputs['Scale'].default_value = 1.0
    brick.inputs['Mortar Size'].default_value = 0.0035
    brick.inputs['Mortar Smooth'].default_value = 0.3
    brick.inputs['Brick Width'].default_value = 1.45
    brick.inputs['Row Height'].default_value = 0.19
    brick.inputs['Bias'].default_value = 0.0
    brick.inputs['Color1'].default_value = (0.56, 0.34, 0.17, 1)
    brick.inputs['Color2'].default_value = (0.42, 0.24, 0.11, 1)
    brick.inputs['Mortar'].default_value = (0.12, 0.07, 0.04, 1)
    tree.links.new(swap.outputs['Vector'], brick.inputs['Vector'])
    # Veinage : bruit très étiré le long des lames.
    mapping = tree.nodes.new('ShaderNodeMapping')
    mapping.inputs['Scale'].default_value = (30.0, 1.2, 30.0)
    grain = tree.nodes.new('ShaderNodeTexNoise')
    grain.inputs['Scale'].default_value = 3.0
    grain.inputs['Detail'].default_value = 8.0
    tree.links.new(coords.outputs['Object'], mapping.inputs['Vector'])
    tree.links.new(mapping.outputs['Vector'], grain.inputs['Vector'])
    shade = math_node(tree, 'MULTIPLY_ADD', grain.outputs['Fac'], 0.45)
    shade.node.inputs[2].default_value = 0.78
    mult = tree.nodes.new('ShaderNodeMix')
    mult.data_type = 'RGBA'
    mult.blend_type = 'MULTIPLY'
    sockets = {s.identifier: s for s in mult.inputs}
    sockets['Factor_Float'].default_value = 1.0
    tree.links.new(brick.outputs['Color'], sockets['A_Color'])
    tree.links.new(shade, sockets['B_Color'])
    tree.links.new(next(s for s in mult.outputs if s.identifier == 'Result_Color'), bsdf.inputs['Base Color'])
    bump = tree.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.35
    bump.inputs['Distance'].default_value = 0.002
    tree.links.new(brick.outputs['Fac'], bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return material


def rug_material(name, hw, hh):
    """Tapis : champ crème à losanges moutarde, liseré orange, large bordure bleu canard."""
    material = add_noise_bump(principled(name, (0.8, 0.7, 0.52), rough=0.95, sheen=0.6,
                                         sheen_tint=(1.0, 0.92, 0.8)), 400, 0.25)
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    ax = math_node(tree, 'ABSOLUTE', split.outputs['X'])
    ay = math_node(tree, 'ABSOLUTE', split.outputs['Y'])
    # Distance au bord en mètres : bandes de largeur égale tout autour.
    edge = math_node(tree, 'MINIMUM', math_node(tree, 'SUBTRACT', hw, ax), math_node(tree, 'SUBTRACT', hh, ay))
    bands = tree.nodes.new('ShaderNodeValToRGB')
    bands.color_ramp.interpolation = 'CONSTANT'
    els = bands.color_ramp.elements
    els[0].position, els[0].color = 0.0, (0.012, 0.15, 0.17, 1)
    els[1].position, els[1].color = 0.05, (0.78, 0.68, 0.5, 1)
    for pos, col in ((0.075, (0.012, 0.15, 0.17, 1)), (0.2, (0.85, 0.36, 0.06, 1)),
                     (0.225, (0.8, 0.7, 0.52, 1))):
        e = els.new(pos)
        e.color = col
    tree.links.new(edge, bands.inputs['Fac'])
    # Losanges du champ.
    kx = math_node(tree, 'MULTIPLY', split.outputs['X'], 3.2)
    ky = math_node(tree, 'MULTIPLY', split.outputs['Y'], 2.4)
    dx = math_node(tree, 'ABSOLUTE', math_node(tree, 'SUBTRACT', math_node(tree, 'FRACT', kx), 0.5))
    dy = math_node(tree, 'ABSOLUTE', math_node(tree, 'SUBTRACT', math_node(tree, 'FRACT', ky), 0.5))
    diamond = math_node(tree, 'ADD', dx, dy)
    field = tree.nodes.new('ShaderNodeValToRGB')
    field.color_ramp.interpolation = 'CONSTANT'
    fe = field.color_ramp.elements
    fe[0].position, fe[0].color = 0.0, (0.72, 0.46, 0.08, 1)
    fe[1].position, fe[1].color = 0.17, (0.8, 0.7, 0.52, 1)
    e = fe.new(0.44)
    e.color = (0.68, 0.58, 0.42, 1)
    e = fe.new(0.5)
    e.color = (0.8, 0.7, 0.52, 1)
    tree.links.new(diamond, field.inputs['Fac'])
    inside = math_node(tree, 'GREATER_THAN', edge, 0.225)
    color = mix_color(tree, inside, bands.outputs['Color'], field.outputs['Color'])
    tree.links.new(color, bsdf.inputs['Base Color'])
    return material


def stripes(name, color_a, color_b, count=12, rough=0.35, coat=0.4):
    """Rayures verticales autour de l'axe Z de l'objet (bol à pop-corn)."""
    material = principled(name, color_a, rough=rough, coat=coat)
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    angle = math_node(tree, 'ARCTAN2', split.outputs['Y'], split.outputs['X'])
    turns = math_node(tree, 'MULTIPLY', angle, count / (2 * math.pi))
    band = math_node(tree, 'GREATER_THAN', math_node(tree, 'FRACT', turns), 0.5)
    tree.links.new(mix_color(tree, band, color_a, color_b), bsdf.inputs['Base Color'])
    return material


def knit(name, color, scale=55.0, strength=0.5):
    """Grosse maille : côtes verticales en relief (plaid, pouf)."""
    material = principled(name, color, rough=0.95, sheen=0.7, sheen_tint=(1, 0.9, 0.8))
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    wave = tree.nodes.new('ShaderNodeTexWave')
    wave.inputs['Scale'].default_value = scale
    wave.inputs['Distortion'].default_value = 2.0
    wave.inputs['Detail'].default_value = 1.0
    bump = tree.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = strength
    tree.links.new(coords.outputs['Object'], wave.inputs['Vector'])
    tree.links.new(wave.outputs['Fac'], bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return material


def rattan(name):
    """Cannage : petit quadrillage tressé, couleur paille."""
    material = principled(name, (0.62, 0.42, 0.2), rough=0.6)
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    checker = tree.nodes.new('ShaderNodeTexChecker')
    checker.inputs['Scale'].default_value = 90.0
    checker.inputs['Color1'].default_value = (0.66, 0.46, 0.22, 1)
    checker.inputs['Color2'].default_value = (0.28, 0.16, 0.07, 1)
    tree.links.new(coords.outputs['Object'], checker.inputs['Vector'])
    tree.links.new(checker.outputs['Color'], bsdf.inputs['Base Color'])
    bump = tree.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.4
    tree.links.new(checker.outputs['Fac'], bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return material


def leaf_material(name, color, variation, rough=0.45):
    material = principled(name, color, rough=rough, coat=0.25)
    add_color_variation(material, color, variation, 9.0)
    node = next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    node.inputs['Subsurface Weight'].default_value = 0.15
    return material


def sheer(name, color):
    """Voilage : tissu clair qui laisse passer un peu de jour."""
    material = bpy.data.materials.new(PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    cloth = tree.nodes.new('ShaderNodeBsdfPrincipled')
    cloth.inputs['Base Color'].default_value = (*color, 1)
    cloth.inputs['Roughness'].default_value = 0.9
    cloth.inputs['Sheen Weight'].default_value = 0.5
    through = tree.nodes.new('ShaderNodeBsdfTranslucent')
    through.inputs['Color'].default_value = (*color, 1)
    mix = tree.nodes.new('ShaderNodeMixShader')
    mix.inputs['Factor'].default_value = 0.4
    tree.links.new(cloth.outputs['BSDF'], mix.inputs[1])
    tree.links.new(through.outputs['BSDF'], mix.inputs[2])
    tree.links.new(mix.outputs['Shader'], output.inputs['Surface'])
    return material


def camera_glow(name, color, strength, room_strength):
    """Surface lumineuse pour l'œil seulement (écran, affiches).

    Pleine force pour les rayons de la caméra, faible pour le reste : en plein
    jour, l'écran doit sortir blanc sans éclairer la pièce comme un projecteur
    ni s'y refléter fort.
    """
    material = bpy.data.materials.new(PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    emit = tree.nodes.new('ShaderNodeEmission')
    emit.inputs['Color'].default_value = (*color, 1)
    path = tree.nodes.new('ShaderNodeLightPath')
    power = math_node(tree, 'MULTIPLY_ADD', path.outputs['Is Camera Ray'], strength - room_strength)
    power.node.inputs[2].default_value = room_strength
    tree.links.new(power, emit.inputs['Strength'])
    tree.links.new(emit.outputs['Emission'], output.inputs['Surface'])
    return material


def make_materials():
    m = {}
    m['floor'] = oak_floor('OakFloor')
    m['plaster'] = add_noise_bump(principled('Plaster', (0.78, 0.7, 0.58), rough=0.92), 30, 0.06)
    add_color_variation(m['plaster'], (0.77, 0.69, 0.57), (0.81, 0.73, 0.61), 1.5)
    m['ceiling'] = add_noise_bump(principled('Ceiling', (0.86, 0.84, 0.79), rough=0.95), 25, 0.05)
    # Bleu canard du thème (#0f7a8a), un peu adouci pour une peinture mate.
    m['teal'] = add_noise_bump(principled('TealPaint', (0.012, 0.17, 0.2), rough=0.88), 30, 0.05)
    m['teal_deep'] = principled('TealDeep', (0.003, 0.055, 0.07), rough=0.4, coat=0.3)
    m['trim'] = principled('Trim', (0.82, 0.8, 0.74), rough=0.35)
    m['oak'] = wood('Oak', (0.6, 0.38, 0.19), (0.42, 0.25, 0.11), 'X')
    m['oak_y'] = wood('OakY', (0.6, 0.38, 0.19), (0.42, 0.25, 0.11), 'Y')
    m['oak_z'] = wood('OakZ', (0.55, 0.34, 0.16), (0.38, 0.22, 0.1), 'Z')
    m['mustard'] = add_noise_bump(principled('Mustard', (0.62, 0.34, 0.03), rough=0.82, sheen=1.0,
                                             sheen_tint=(1.0, 0.85, 0.55)), 260, 0.06)
    m['teal_velvet'] = add_noise_bump(principled('TealVelvet', (0.008, 0.16, 0.19), rough=0.8, sheen=1.0,
                                                 sheen_tint=(0.6, 1.0, 1.0)), 260, 0.06)
    m['orange'] = add_noise_bump(principled('OrangeCushion', (0.88, 0.3, 0.05), rough=0.85, sheen=0.8,
                                            sheen_tint=(1.0, 0.8, 0.6)), 200, 0.05)
    m['cream'] = knit('CreamKnit', (0.8, 0.72, 0.56), 70.0, 0.35)
    m['sunny'] = add_noise_bump(principled('SunCushion', (0.95, 0.6, 0.1), rough=0.85, sheen=0.8), 200, 0.05)
    m['deep_cushion'] = add_noise_bump(principled('DeepCushion', (0.004, 0.06, 0.075), rough=0.85, sheen=1.0,
                                                  sheen_tint=(0.5, 1, 1)), 200, 0.05)
    m['blanket'] = knit('Blanket', (0.85, 0.34, 0.08), 45.0, 0.6)
    m['pouf'] = knit('Pouf', (0.72, 0.42, 0.06), 38.0, 0.8)
    m['rattan'] = rattan('Rattan')
    m['brass'] = principled('Brass', (0.85, 0.62, 0.3), rough=0.3, metal=1.0)
    m['plate'] = principled('Plate', (0.82, 0.6, 0.3), rough=0.38, metal=1.0)
    m['black'] = principled('Black', (0.015, 0.015, 0.017), rough=0.35)
    m['bezel'] = principled('Bezel', (0.008, 0.008, 0.01), rough=0.22, coat=0.5)
    m['fabric_dark'] = principled('SpeakerCloth', (0.03, 0.03, 0.035), rough=0.9)
    m['white_ceramic'] = principled('WhiteCeramic', (0.85, 0.82, 0.76), rough=0.25, coat=0.4)
    m['teal_ceramic'] = principled('TealCeramic', (0.01, 0.2, 0.22), rough=0.25, coat=0.5)
    m['orange_ceramic'] = principled('OrangeCeramic', (0.85, 0.32, 0.06), rough=0.25, coat=0.5)
    m['yellow_ceramic'] = principled('YellowCeramic', (0.95, 0.62, 0.12), rough=0.25, coat=0.5)
    m['terracotta'] = add_noise_bump(principled('Terracotta', (0.5, 0.2, 0.09), rough=0.8), 80, 0.1)
    m['soil'] = add_noise_bump(principled('Soil', (0.05, 0.03, 0.02), rough=1.0), 120, 0.4)
    m['leaf'] = leaf_material('Leaf', (0.05, 0.17, 0.035), (0.09, 0.25, 0.05))
    m['leaf_dark'] = leaf_material('LeafDark', (0.02, 0.09, 0.025), (0.04, 0.14, 0.03))
    m['snake_leaf'] = leaf_material('SnakeLeaf', (0.025, 0.1, 0.035), (0.11, 0.2, 0.06), 0.4)
    m['trunk'] = principled('Trunk', (0.12, 0.08, 0.05), rough=0.8)
    m['popcorn'] = add_noise_bump(principled('Popcorn', (0.9, 0.75, 0.45), rough=0.7), 120, 0.3)
    node = next(n for n in m['popcorn'].node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    node.inputs['Subsurface Weight'].default_value = 0.3
    m['bowl'] = stripes('PopcornBowl', (0.85, 0.82, 0.74), (0.9, 0.3, 0.05), 16)
    m['chips'] = principled('Chips', (0.9, 0.5, 0.12), rough=0.5)
    m['glass'] = principled('Glass', (0.95, 0.95, 0.95), rough=0.05)
    gl = next(n for n in m['glass'].node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    gl.inputs['Transmission Weight'].default_value = 1.0
    m['lemonade'] = principled('Lemonade', (1.0, 0.75, 0.2), rough=0.1)
    lm = next(n for n in m['lemonade'].node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    lm.inputs['Transmission Weight'].default_value = 0.7
    m['straw'] = stripes('Straw', (0.9, 0.88, 0.85), (0.01, 0.22, 0.26), 6, 0.4, 0.0)
    m['linen'] = principled('LinenShade', (0.9, 0.82, 0.68), rough=0.9)
    m['lamp_glow'] = emissive('LampGlow', (1.0, 0.72, 0.42), 6.0)
    m['curtain'] = sheer('Sheer', (0.86, 0.8, 0.68))
    m['grass'] = add_color_variation(principled('Grass', (0.12, 0.26, 0.04), rough=0.9), (0.1, 0.22, 0.035),
                                     (0.2, 0.32, 0.06), 0.4)
    # Feuillage : relief serré et taches claires, pour que les boules lisent comme des touffes.
    m['foliage'] = add_noise_bump(principled('Foliage', (0.05, 0.14, 0.03), rough=0.8), 16, 0.9)
    add_color_variation(m['foliage'], (0.035, 0.11, 0.022), (0.13, 0.24, 0.05), 3.0)
    m['hedge'] = add_noise_bump(principled('Hedge', (0.04, 0.11, 0.025), rough=0.9), 14, 0.8)
    m['stone'] = add_color_variation(principled('Terrace', (0.6, 0.54, 0.45), rough=0.8), (0.55, 0.5, 0.42),
                                     (0.66, 0.6, 0.5), 2.0)
    # Cadres : l'écran et les affiches sont rendus en blanc, le site y multiplie les images.
    m['screen'] = camera_glow('Screen', (1.0, 1.0, 1.0), 7.0, 0.5)
    m['poster'] = camera_glow('PosterPaper', (1.0, 0.97, 0.92), 1.5, 0.15)
    m['mat'] = principled('Mat', (0.85, 0.83, 0.78), rough=0.9)
    books = [(0.01, 0.2, 0.25), (0.004, 0.06, 0.08), (0.7, 0.42, 0.04), (0.95, 0.66, 0.15), (0.9, 0.36, 0.06),
             (0.85, 0.25, 0.17), (0.8, 0.72, 0.55), (0.25, 0.35, 0.22), (0.02, 0.04, 0.12), (0.25, 0.03, 0.04),
             (0.85, 0.83, 0.78), (0.3, 0.55, 0.75), (0.03, 0.03, 0.03)]
    m['books'] = [principled(f'Book{k}', c, rough=0.55, coat=0.15) for k, c in enumerate(books)]
    return m


# ─── Meubles et objets ───────────────────────────────────────────────────────

def book_row(name, start, axis, normal, length, rng, mats, band, h_range=(0.18, 0.29), depth=(0.15, 0.21),
             lean_end=True):
    """Rangée de livres debout, dos vers `normal` ; `start` = coin avant-gauche du rayon, au niveau de la planche."""
    axis, normal, up = Vector(axis).normalized(), Vector(normal).normalized(), Vector((0, 0, 1))
    pos = 0.0
    k = 0
    while True:
        t = rng.uniform(0.022, 0.05)
        h = rng.uniform(*h_range)
        d = rng.uniform(*depth)
        if pos + t > length - (0.1 if lean_end else 0.0):
            break
        center = Vector(start) + axis * (pos + t / 2) - normal * (d / 2 + 0.01) + up * (h / 2)
        mat = rng.choice(mats)
        obj = box(f'{name}{k}', (t, d, h), (0, 0, 0), mat, bevel=0.002)
        obj.matrix_world = frame_matrix(center, axis, -normal)
        # Un liseré clair sur certains dos, en guise de titre sans texte.
        if rng.random() < 0.55:
            for zf in (0.8, 0.16):
                stripe = box(f'{name}{k}b{zf}', (t * 0.86, 0.004, h * 0.05), (0, 0, 0), band)
                stripe.matrix_world = frame_matrix(center + normal * (d / 2 + 0.001) + up * (h * (zf - 0.5)), axis,
                                                   -normal)
        pos += t + rng.uniform(0.0, 0.004)
        k += 1
    if lean_end and length - pos > 0.06:
        # Le dernier livre penche contre les autres.
        h = rng.uniform(*h_range)
        t = 0.03
        tilt = math.radians(rng.uniform(12, 20))
        center = Vector(start) + axis * (pos + math.sin(tilt) * h / 2 + t / 2) - normal * 0.1 + up * (
            math.cos(tilt) * h / 2)
        obj = box(f'{name}Lean', (t, 0.18, h), (0, 0, 0), rng.choice(mats), bevel=0.002)
        rot = Matrix.Rotation(-tilt, 4, normal)
        obj.matrix_world = Matrix.Translation(center) @ rot @ frame_matrix((0, 0, 0), axis, -normal)
    return pos


def book_stack(name, base, axis, normal, count, rng, mats):
    """Pile de livres couchés."""
    axis, normal = Vector(axis).normalized(), Vector(normal).normalized()
    z = 0.0
    for k in range(count):
        t = rng.uniform(0.025, 0.045)
        w = rng.uniform(0.2, 0.27)
        d = rng.uniform(0.15, 0.19)
        center = Vector(base) + Vector((0, 0, z + t / 2)) + axis * rng.uniform(-0.01, 0.01)
        obj = box(f'{name}{k}', (w, d, t), (0, 0, 0), rng.choice(mats), bevel=0.002)
        turn = Matrix.Rotation(math.radians(rng.uniform(-6, 6)), 4, 'Z')
        obj.matrix_world = Matrix.Translation(center) @ turn @ frame_matrix((0, 0, 0), axis, -normal)
        z += t
    return z


def pot_profile(r_top, r_bottom, height, lip=0.012, wall=0.01):
    return [(0.0, 0.0), (r_bottom, 0.0), (r_top, height), (r_top + lip, height), (r_top + lip, height + 0.012),
            (r_top - wall, height + 0.012), (r_top - wall, height - 0.03), (0.0, height - 0.03)]


def snake_plant(name, loc, m, rng, pot_mat, height=0.75, spread=0.08, count=11, lean=(0, 0), pot=(0.1, 0.08, 0.2)):
    """Sansevière : lames dressées dans un pot (penchées vers `lean` si besoin)."""
    r_top, r_bottom, ph = pot
    lathe(f'{name}Pot', pot_profile(r_top, r_bottom, ph), loc, pot_mat)
    cylinder(f'{name}Soil', r_top - 0.012, 0.01, Vector(loc) + Vector((0, 0, ph - 0.035)), m['soil'])
    for k in range(count):
        ang = rng.uniform(0, 2 * math.pi)
        r = rng.uniform(0, spread)
        base = Vector(loc) + Vector((math.cos(ang) * r, math.sin(ang) * r, ph - 0.04))
        tilt = Vector((math.cos(ang) * rng.uniform(0.05, 0.25) + lean[0], math.sin(ang) * rng.uniform(0.05, 0.25)
                       + lean[1], 1.0))
        mesh = leaf_mesh(f'{name}Blade{k}', height * rng.uniform(0.6, 1.0), rng.uniform(0.05, 0.085), 0.18, 0.015, 12)
        obj = instance(f'{name}Blade{k}', mesh, leaf_matrix(base, tilt, rng.uniform(-1.2, 1.2)))
        obj.data.materials.append(m['snake_leaf'])


def leafy_plant(name, loc, m, rng, pot_mat, stems, pot=(0.17, 0.13, 0.32), leaf=(0.34, 0.27), height=(0.5, 1.2),
                reach=0.35, arc=(0.0, 360.0), leaf_mat=None):
    """Plante à grandes feuilles (monstera) : tiges en éventail depuis le pot.

    `arc` (degrés, 0 = +X) borne l'éventail, pour garder les feuilles loin d'un cadre.
    """
    r_top, r_bottom, ph = pot
    lathe(f'{name}Pot', pot_profile(r_top, r_bottom, ph), loc, pot_mat)
    cylinder(f'{name}Soil', r_top - 0.015, 0.01, Vector(loc) + Vector((0, 0, ph - 0.035)), m['soil'])
    stem_mat = m['leaf_dark']
    for k in range(stems):
        ang = math.radians(arc[0] + (arc[1] - arc[0]) * (k + rng.uniform(0.1, 0.9)) / stems)
        top_h = rng.uniform(*height)
        r = reach * rng.uniform(0.4, 1.0)
        base = Vector(loc) + Vector((0, 0, ph - 0.03))
        tip = base + Vector((math.cos(ang) * r, math.sin(ang) * r, top_h))
        direction = tip - base
        stem = cylinder(f'{name}Stem{k}', 0.007, direction.length, (base + tip) / 2, stem_mat, verts=8)
        stem.rotation_euler = direction.to_track_quat('Z', 'Y').to_euler()
        size = rng.uniform(0.75, 1.0)
        out = Vector((math.cos(ang), math.sin(ang), rng.uniform(0.5, 1.3)))
        mesh = leaf_mesh(f'{name}Leaf{k}', leaf[0] * size, leaf[1] * size, 0.18, 0.3, 10)
        obj = instance(f'{name}Leaf{k}', mesh, leaf_matrix(tip, out, rng.uniform(-0.4, 0.4)))
        obj.data.materials.append(leaf_mat or m['leaf'])


def fig_tree(name, loc, m, rng, pot_mat, height=1.75, crown=0.32, aim=(0.0, 0.0)):
    """Figuier lyre : tronc fin, grandes feuilles rondes en haut. `aim` décale la couronne."""
    lathe(f'{name}Pot', pot_profile(0.2, 0.16, 0.36), loc, pot_mat)
    cylinder(f'{name}Soil', 0.185, 0.01, Vector(loc) + Vector((0, 0, 0.325)), m['soil'])
    base = Vector(loc) + Vector((0, 0, 0.33))
    top = Vector(loc) + Vector((aim[0], aim[1], height))
    trunk = top - base
    stem = cylinder(f'{name}Trunk', 0.018, trunk.length, (base + top) / 2, m['trunk'], verts=10)
    stem.rotation_euler = trunk.to_track_quat('Z', 'Y').to_euler()
    count = 26
    for k in range(count):
        f = k / count
        z = 0.95 + (height - 0.95) * f ** 0.8
        point = base + trunk * ((z - 0.33) / (height - 0.33))
        ang = k * 2.4 + rng.uniform(-0.3, 0.3)
        out = Vector((math.cos(ang), math.sin(ang), rng.uniform(0.3, 1.0)))
        size = rng.uniform(0.8, 1.05) * (1.0 - 0.25 * f)
        mesh = leaf_mesh(f'{name}Leaf{k}', 0.3 * size, 0.22 * size, 0.12, 0.08, 10)
        hold = point + Vector((math.cos(ang), math.sin(ang), 0)) * crown * 0.25
        obj = instance(f'{name}Leaf{k}', mesh, leaf_matrix(hold, out, rng.uniform(-0.5, 0.5)))
        obj.data.materials.append(m['leaf'] if k % 3 else m['leaf_dark'])


def trailing_plant(name, loc, m, rng, pot_mat, vines=5, drop=0.35, side=(0.0, -1.0)):
    """Pothos en pot : lianes qui retombent par-dessus le bord, vers `side`."""
    lathe(f'{name}Pot', pot_profile(0.07, 0.055, 0.11), loc, pot_mat)
    leaf = leaf_mesh(f'{name}LeafMesh', 0.07, 0.055, 0.2, 0.05, 6)
    base = Vector(loc) + Vector((0, 0, 0.1))
    for v in range(vines):
        ang = math.atan2(side[1], side[0]) + rng.uniform(-0.9, 0.9)
        out = Vector((math.cos(ang), math.sin(ang), 0))
        length = drop * rng.uniform(0.45, 1.0)
        steps = 9
        for s in range(steps):
            f = s / (steps - 1)
            point = base + out * (0.07 + 0.06 * min(1.0, f * 3)) + Vector((0, 0, 0.03 - length * f ** 1.4))
            direction = out + Vector((rng.uniform(-0.6, 0.6), rng.uniform(-0.6, 0.6), rng.uniform(-0.4, 0.3)))
            obj = instance(f'{name}V{v}L{s}', leaf, leaf_matrix(point, direction, rng.uniform(-1, 1)))
            if not obj.data.materials:
                obj.data.materials.append(m['leaf'])
    # Quelques feuilles dressées sur le pot.
    for k in range(7):
        ang = rng.uniform(0, 2 * math.pi)
        direction = Vector((math.cos(ang), math.sin(ang), rng.uniform(0.3, 1.0)))
        instance(f'{name}Top{k}', leaf, leaf_matrix(base + Vector((0, 0, 0.01)), direction, rng.uniform(-1, 1)))


def sofa(m, rng):
    """Gros canapé moutarde contre le mur de gauche, tourné vers la pièce (+X)."""
    x_back, x_front = -W2 + 0.03, -W2 + 1.03
    y0, y1 = 0.95, 3.95
    depth = x_front - x_back
    mid_x, mid_y = (x_back + x_front) / 2, (y0 + y1) / 2
    length = y1 - y0
    arm_w = 0.22
    for k, ly in enumerate((y0 + 0.12, mid_y, y1 - 0.12)):
        for lx in (x_back + 0.1, x_front - 0.1):
            lathe(f'SofaLeg{k}{lx:.1f}', [(0.0, 0.0), (0.016, 0.0), (0.024, 0.1), (0.0, 0.1)],
                  (lx, ly, 0.0), m['oak_z'], 16)
    box('SofaBase', (depth, length, 0.24), (mid_x, mid_y, 0.22), m['mustard'], bevel=0.035)
    box('SofaBack', (0.22, length, 0.56), (x_back + 0.11, mid_y, 0.58), m['mustard'], bevel=0.07)
    for k, ay in enumerate((y0 + arm_w / 2, y1 - arm_w / 2)):
        box(f'SofaArm{k}', (depth, arm_w, 0.52), (mid_x, ay, 0.36), m['mustard'], bevel=0.085)
    inner = length - 2 * arm_w
    seat_w = inner / 3
    seat_d = depth - 0.24
    for k in range(3):
        cy = y0 + arm_w + seat_w * (k + 0.5)
        pillow(f'SeatCushion{k}', (seat_d, seat_w - 0.01, 0.17),
               Matrix.Translation((x_front - seat_d / 2 - 0.005, cy, 0.425)) @ Matrix.Rotation(
                   math.radians(rng.uniform(-1, 1)), 4, 'Z'),
               m['mustard'], sharp=6.0, soft=0.28, pinch=0.02)
        # Dossier : coussin posé contre le cadre, un peu renversé.
        tilt = Matrix.Rotation(math.radians(-12), 4, 'Y')
        pillow(f'BackCushion{k}', (0.52, seat_w - 0.02, 0.2),
               Matrix.Translation((x_back + 0.33, cy, 0.74)) @ tilt @ Matrix.Rotation(math.radians(90), 4, 'Y'),
               m['mustard'], sharp=4.0, soft=0.35, pinch=0.04)
    # Coussins déco, posés en biais contre le dossier.
    cushions = (('teal_velvet', 1.42, 0.0), ('orange', 1.95, 8.0), ('cream', 2.5, -6.0), ('sunny', 3.0, 5.0),
                ('deep_cushion', 3.45, -10.0))
    for k, (mat, cy, yaw) in enumerate(cushions):
        size = 0.46 if mat != 'sunny' else 0.4
        rot = (Matrix.Rotation(math.radians(yaw), 4, 'Z') @ Matrix.Rotation(math.radians(-22), 4, 'Y')
               @ Matrix.Rotation(math.radians(90), 4, 'Y') @ Matrix.Rotation(math.radians(rng.uniform(-8, 8)), 4, 'Z'))
        pillow(f'Throw{k}', (size, size, 0.17), Matrix.Translation((x_back + 0.5, cy, 0.72)) @ rot, m[mat])
    # Plaid orange jeté sur l'accoudoir côté spectateur.
    bm = bmesh.new()
    pts = []
    width = 0.55
    path = [(y0 + 0.2, 0.64), (y0 + 0.12, 0.665), (y0 + 0.04, 0.655), (y0 - 0.01, 0.62), (y0 - 0.025, 0.52),
            (y0 - 0.03, 0.4), (y0 - 0.026, 0.27)]
    for i, (py, z) in enumerate(path):
        row = []
        for j in range(7):
            s = -0.5 + j / 6
            wob = 0.01 * math.sin(j * 1.7 + i)
            row.append(bm.verts.new((mid_x + 0.1 + s * width, py + wob, z)))
        pts.append(row)
    for a, b in zip(pts, pts[1:]):
        for j in range(6):
            bm.faces.new((a[j], a[j + 1], b[j + 1], b[j]))
    plaid = mesh_object('Plaid', bm, m['blanket'], 60)
    mod = plaid.modifiers.new('Solid', 'SOLIDIFY')
    mod.thickness = 0.03
    sub = plaid.modifiers.new('Sub', 'SUBSURF')
    sub.levels = 2
    sub.render_levels = 2


def armchair(name, center, facing_deg, m, rng):
    """Fauteuil club en velours bleu canard ; `facing_deg` = direction regardée (0 = +Y)."""
    rot = Matrix.Rotation(math.radians(facing_deg), 4, 'Z')
    origin = Matrix.Translation(center) @ rot

    def part(pname, size, local, material, bevel):
        obj = box(f'{name}{pname}', size, (0, 0, 0), material, bevel=bevel)
        obj.matrix_world = origin @ Matrix.Translation(local)
        return obj

    for k, (lx, ly) in enumerate(((-0.32, -0.3), (0.32, -0.3), (-0.32, 0.3), (0.32, 0.3))):
        leg = lathe(f'{name}Leg{k}', [(0.0, 0.0), (0.014, 0.0), (0.022, 0.12), (0.0, 0.12)], (0, 0, 0), m['oak_z'], 12)
        leg.matrix_world = origin @ Matrix.Translation((lx, ly, 0))
    part('Base', (0.84, 0.78, 0.24), (0, 0, 0.24), m['teal_velvet'], 0.05)
    part('Back', (0.84, 0.2, 0.55), (0, -0.3, 0.6), m['teal_velvet'], 0.08)
    for k, sx in enumerate((-1, 1)):
        part(f'Arm{k}', (0.17, 0.76, 0.42), (sx * 0.335, 0.0, 0.43), m['teal_velvet'], 0.075)
    pillow(f'{name}Seat', (0.52, 0.56, 0.14), origin @ Matrix.Translation((0, 0.06, 0.42)), m['teal_velvet'],
           sharp=6.0, soft=0.3, pinch=0.02)
    pillow(f'{name}Pillow', (0.4, 0.4, 0.15),
           origin @ Matrix.Translation((0.05, -0.12, 0.66)) @ Matrix.Rotation(math.radians(-70), 4, 'X')
           @ Matrix.Rotation(math.radians(rng.uniform(-10, 10)), 4, 'Z'), m['orange'])


def coffee_table(m, rng):
    """Table basse ovale en chêne, et tout ce qu'il faut pour un soir de film."""
    cx, cy, top_z = 0.0, 1.55, 0.42
    top = cylinder('TableTop', 0.5, 0.045, (cx, cy, top_z - 0.0225), m['oak'], verts=64)
    top.scale = (1.5, 0.9, 1.0)
    add_bevel(top, 0.015, 3)
    for k, (sx, sy) in enumerate(((-1, -1), (1, -1), (1, 1), (-1, 1))):
        foot = Vector((cx + sx * 0.53, cy + sy * 0.27, 0.0))
        head = Vector((cx + sx * 0.5, cy + sy * 0.25, top_z - 0.045))
        leg = lathe(f'TableLeg{k}', [(0.0, 0.0), (0.012, 0.0), (0.022, (head - foot).length), (0.0, (head - foot).length)],
                    (0, 0, 0), m['oak_z'], 14)
        leg.matrix_world = Matrix.Translation(foot) @ (head - foot).to_track_quat('Z', 'Y').to_matrix().to_4x4()
    # Saladier de pop-corn qui déborde.
    bowl_c = Vector((cx + 0.02, cy + 0.02, top_z))
    lathe('PopcornBowl', [(0.0, 0.0), (0.07, 0.0), (0.075, 0.012), (0.16, 0.08), (0.195, 0.15), (0.2, 0.155),
                          (0.19, 0.155), (0.15, 0.085), (0.065, 0.02), (0.0, 0.02)], bowl_c, m['bowl'], 64)
    kernels = []
    for k in range(4):
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
        krng = random.Random(100 + k)
        lumps = [Vector((krng.uniform(-1, 1), krng.uniform(-1, 1), krng.uniform(-1, 1))).normalized() for _ in range(5)]
        for v in bm.verts:
            n = v.co.normalized()
            push = sum(max(0.0, n.dot(l)) ** 4 for l in lumps)
            v.co = n * (0.75 + 0.45 * push)
        mesh = bpy.data.meshes.new(PREFIX + f'Kernel{k}')
        bm.to_mesh(mesh)
        bm.free()
        for poly in mesh.polygons:
            poly.use_smooth = True
        mesh.materials.append(m['popcorn'])
        kernels.append(mesh)
    count = 0
    for k in range(230):
        r = 0.172 * math.sqrt(rng.random())
        a = rng.uniform(0, 2 * math.pi)
        dome = 0.065 * (1 - (r / 0.18) ** 2)
        z = 0.135 + dome * rng.uniform(0.3, 1.0) + rng.uniform(0, 0.015)
        s = rng.uniform(0.014, 0.02)
        loc = bowl_c + Vector((math.cos(a) * r, math.sin(a) * r, z))
        mat = Matrix.Translation(loc) @ Matrix.Rotation(rng.uniform(0, 6.3), 4, Vector(
            (rng.random(), rng.random(), rng.random())).normalized()) @ Matrix.Scale(s, 4)
        instance(f'Popcorn{count}', kernels[count % 4], mat)
        count += 1
    for k in range(9):
        a = rng.uniform(0, 2 * math.pi)
        r = rng.uniform(0.24, 0.42)
        loc = bowl_c + Vector((math.cos(a) * r * 1.4, math.sin(a) * r * 0.7, 0.012))
        mat = Matrix.Translation(loc) @ Matrix.Rotation(rng.uniform(0, 6.3), 4, 'Z') @ Matrix.Scale(0.017, 4)
        instance(f'Spilled{k}', kernels[k % 4], mat)
    # Bol de chips bleu canard.
    chips_c = Vector((cx - 0.48, cy - 0.12, top_z))
    lathe('ChipsBowl', [(0.0, 0.0), (0.05, 0.0), (0.11, 0.06), (0.12, 0.065), (0.112, 0.065), (0.045, 0.01),
                        (0.0, 0.01)], chips_c, m['teal_ceramic'], 48)
    chip = bpy.data.meshes.new(PREFIX + 'ChipMesh')
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, cap_tris=True, segments=12, radius=1.0)
    for v in bm.verts:
        v.co.z = 0.25 * (v.co.x ** 2 - v.co.y ** 2)
    bm.to_mesh(chip)
    bm.free()
    chip.materials.append(m['chips'])
    for k in range(34):
        r = 0.09 * math.sqrt(rng.random())
        a = rng.uniform(0, 2 * math.pi)
        loc = chips_c + Vector((math.cos(a) * r, math.sin(a) * r, 0.045 + rng.uniform(0, 0.035)))
        axis = Vector((rng.uniform(-1, 1), rng.uniform(-1, 1), 2.0)).normalized()
        instance(f'Chip{k}', chip, Matrix.Translation(loc) @ axis.to_track_quat('Z', 'Y').to_matrix().to_4x4()
                 @ Matrix.Scale(0.024, 4))
    # Deux verres de citronnade avec paille.
    for k, (gx, gy) in enumerate(((0.46, -0.16), (0.58, 0.12))):
        base = Vector((cx + gx, cy + gy, top_z))
        lathe(f'Glass{k}', [(0.0, 0.0), (0.035, 0.0), (0.04, 0.14), (0.036, 0.14), (0.031, 0.008), (0.0, 0.008)],
              base, m['glass'], 32)
        lathe(f'Lemonade{k}', [(0.0, 0.0), (0.03, 0.0), (0.034, 0.1), (0.0, 0.1)], base + Vector((0, 0, 0.009)),
              m['lemonade'], 32)
        straw = cylinder(f'Straw{k}', 0.004, 0.2, base + Vector((0.01, 0.0, 0.12)), m['straw'], verts=10)
        straw.rotation_euler = (math.radians(10), math.radians(14), 0)
    # Télécommande et bonbons.
    box('Remote', (0.045, 0.17, 0.018), (cx - 0.12, cy - 0.28, top_z + 0.009), m['black'], bevel=0.006,
        rot=(0, 0, 18))
    lathe('CandyDish', [(0.0, 0.0), (0.04, 0.0), (0.085, 0.035), (0.08, 0.036), (0.036, 0.006), (0.0, 0.006)],
          (cx - 0.32, cy + 0.27, top_z), m['yellow_ceramic'], 40)
    candy_mats = [m['orange_ceramic'], m['teal_ceramic'], m['white_ceramic'], m['books'][5]]
    for k in range(16):
        r = 0.05 * math.sqrt(rng.random())
        a = rng.uniform(0, 2 * math.pi)
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=10, v_segments=6, radius=0.013)
        candy = mesh_object(f'Candy{k}', bm, candy_mats[k % 4], 60)
        candy.location = (cx - 0.32 + math.cos(a) * r, cy + 0.27 + math.sin(a) * r, top_z + 0.02 + rng.uniform(0, 0.015))
    # Une boîte de jeu de société (couvercle à motifs, sans texte).
    box('GameBox', (0.3, 0.3, 0.06), (cx + 0.36, cy + 0.27, top_z + 0.03), m['books'][3], bevel=0.004,
        rot=(0, 0, -12))
    box('GameLid', (0.22, 0.22, 0.003), (cx + 0.36, cy + 0.27, top_z + 0.061), m['teal_ceramic'], rot=(0, 0, 33))


def console_and_shelf(m, rng, frames):
    """Mur télé : grande télé, meuble bas en chêne et cannage, étagère de livres au-dessus."""
    # Écran 16:9 vu de face (le site y pose l'image du n°1).
    tv_w, tv_z, tv_y = 2.1, 1.5, Y_FRONT - 0.065
    tv_h = tv_w * 9 / 16
    screen = facing_rect((0, tv_y, tv_z), (0, 1, 0), tv_w, tv_h)
    quad('Screen', screen, m['screen'])
    frames['screen'] = screen
    box('TvBezel', (tv_w + 0.03, 0.03, tv_h + 0.03), (0, tv_y + 0.017, tv_z), m['bezel'], bevel=0.004)
    box('TvBody', (tv_w - 0.3, 0.035, tv_h - 0.2), (0, tv_y + 0.045, tv_z), m['black'])

    # Meuble bas : caisson de chêne, trois portes cannées, pieds fuselés.
    cw, cd, ch, cz = 2.7, 0.42, 0.38, 0.13
    cyc = Y_FRONT - cd / 2 - 0.02
    box('Console', (cw, cd, ch), (0, cyc, cz + ch / 2), m['oak'], bevel=0.01)
    door_w = (cw - 0.08) / 3
    for k in range(3):
        dx = -cw / 2 + 0.04 + door_w * (k + 0.5)
        box(f'ConsoleDoor{k}', (door_w - 0.03, 0.012, ch - 0.07), (dx, cyc - cd / 2 - 0.004, cz + ch / 2),
            m['rattan'], bevel=0.003)
        cylinder(f'ConsoleKnob{k}', 0.012, 0.025, (dx + (door_w / 2 - 0.07) * (1 if k < 2 else -1),
                                                    cyc - cd / 2 - 0.02, cz + ch / 2), m['brass'],
                 rot=(90, 0, 0), verts=16)
    for k, (sx, sy) in enumerate(((-1, -1), (1, -1), (1, 1), (-1, 1))):
        lathe(f'ConsoleLeg{k}', [(0.0, 0.0), (0.014, 0.0), (0.022, cz), (0.0, cz)],
              (sx * (cw / 2 - 0.12), cyc + sy * (cd / 2 - 0.08), 0.0), m['oak_z'], 14)
    top = cz + ch
    box('Soundbar', (1.0, 0.09, 0.065), (0, Y_FRONT - 0.12, top + 0.0325), m['fabric_dark'], bevel=0.015)
    # À gauche : sansevière dans un pot bleu canard (lames penchées loin de l'écran).
    snake_plant('ConsolePlant', (-1.22, cyc + 0.02, top), m, rng, m['teal_ceramic'], height=0.62, spread=0.05,
                lean=(-0.25, 0.0), pot=(0.095, 0.075, 0.19))
    book_stack('ConsoleBooks', (-0.82, cyc - 0.02, top), (1, 0, 0), (0, -1, 0), 3, rng, m['books'])
    lathe('ConsoleVase', [(0.0, 0.0), (0.04, 0.0), (0.06, 0.06), (0.05, 0.13), (0.025, 0.16), (0.03, 0.18),
                          (0.0, 0.18)], (-0.82, cyc - 0.02, top + 0.1), m['yellow_ceramic'], 32)
    # À droite : lampe allumée (pied orange, abat-jour en lin).
    lamp_c = Vector((1.2, cyc + 0.03, top))
    lathe('LampBase', [(0.0, 0.0), (0.06, 0.0), (0.085, 0.08), (0.08, 0.17), (0.035, 0.24), (0.018, 0.26),
                       (0.0, 0.26)], lamp_c, m['orange_ceramic'], 40)
    cylinder('LampStem', 0.008, 0.1, lamp_c + Vector((0, 0, 0.3)), m['brass'], verts=12)
    shade_z = top + 0.33
    lathe('LampShade', [(0.12, 0.0), (0.095, 0.2), (0.092, 0.2), (0.117, 0.0)], lamp_c + Vector((0, 0, shade_z - top)),
          m['linen'], 48)
    lathe('LampInner', [(0.112, 0.004), (0.088, 0.196), (0.0, 0.196)], lamp_c + Vector((0, 0, shade_z - top)),
          m['lamp_glow'], 48)
    bulb = point_light('LampBulb', lamp_c + Vector((0, 0, shade_z - top + 0.08)), 18, (1.0, 0.7, 0.42), 0.04)
    bulb.visible_volume_scatter = False
    # Petits objets à droite.
    book_stack('ConsoleBooksR', (0.78, cyc - 0.02, top), (1, 0, 0), (0, -1, 0), 2, rng, m['books'])

    # Étagère flottante au-dessus de l'écran : livres, plantes, objets.
    shelf_z, shelf_y = 2.4, Y_FRONT - 0.12
    box('Shelf', (2.6, 0.22, 0.04), (0, shelf_y, shelf_z), m['oak'], bevel=0.005)
    surface = shelf_z + 0.02
    front = shelf_y - 0.11
    band = m['brass']
    book_row('ShelfBooksL', (-1.25, front + 0.005, surface), (1, 0, 0), (0, -1, 0), 0.62, rng, m['books'], band)
    book_stack('ShelfStackL', (-0.42, shelf_y, surface), (1, 0, 0), (0, -1, 0), 4, rng, m['books'])
    lathe('ShelfVase', [(0.0, 0.0), (0.05, 0.0), (0.08, 0.08), (0.05, 0.2), (0.035, 0.24), (0.0, 0.24)],
          (-0.42, shelf_y, surface + 0.14), m['white_ceramic'], 32)
    trailing_plant('ShelfPothos', (0.05, shelf_y, surface), m, rng, m['terracotta'], vines=4, drop=0.3,
                   side=(0.0, -1.0))
    book_row('ShelfBooksR', (0.32, front + 0.005, surface), (1, 0, 0), (0, -1, 0), 0.55, rng, m['books'], band)
    snake_plant('ShelfCactus', (1.08, shelf_y, surface), m, rng, m['terracotta'], height=0.22, spread=0.03,
                count=6, pot=(0.065, 0.05, 0.11))


def window(k, x0, x1, m):
    """Porte-fenêtre à deux battants et imposte, menuiserie blanche, voilages repoussés."""
    mid = (x0 + x1) / 2
    w = x1 - x0
    yw = Y_FRONT + WALL_T / 2
    # Tableau (embrasure) et chambranle blancs.
    for side, x in (('L', x0 + 0.015), ('R', x1 - 0.015)):
        box(f'Reveal{k}{side}', (0.03, WALL_T, ZW), (x, yw, ZW / 2), m['trim'])
    box(f'Reveal{k}T', (w, WALL_T, 0.03), (mid, yw, ZW - 0.015), m['trim'])
    for side, x in (('L', x0 - 0.04), ('R', x1 + 0.04)):
        box(f'Casing{k}{side}', (0.08, 0.025, ZW + 0.08), (x, Y_FRONT - 0.0125, (ZW + 0.08) / 2), m['trim'], bevel=0.004)
    box(f'Casing{k}T', (w + 0.16, 0.025, 0.08), (mid, Y_FRONT - 0.0125, ZW + 0.04), m['trim'], bevel=0.004)
    # Menuiserie : dormant, battants, imposte, petits bois.
    fy, depth = Y_FRONT + 0.09, 0.06
    bars = [((0.06, depth, ZW), (x0 + 0.03 + 0.03, fy, ZW / 2)),
            ((0.06, depth, ZW), (x1 - 0.06, fy, ZW / 2)),
            ((w, depth, 0.06), (mid, fy, ZW - 0.06)),
            ((w, depth, 0.12), (mid, fy, 0.08)),
            ((0.07, depth, ZW), (mid, fy, ZW / 2)),
            ((w, depth, 0.06), (mid, fy, 2.17))]
    leaf_w = (w - 0.19) / 2
    for side in (-1, 1):
        cx = mid + side * (0.035 + leaf_w / 2)
        for z in (0.85, 1.5):
            bars.append(((leaf_w, 0.035, 0.03), (cx, fy - 0.01, z)))
        bars.append(((0.03, 0.035, 0.42), (cx, fy - 0.01, 2.41)))
    for j, (size, loc) in enumerate(bars):
        box(f'Sash{k}_{j}', size, loc, m['trim'], bevel=0.004)
    box(f'Handle{k}', (0.02, 0.05, 0.13), (mid + 0.05, fy - 0.06, 1.05), m['brass'], bevel=0.005)
    box(f'Threshold{k}', (w, WALL_T + 0.04, 0.02), (mid, yw - 0.02, 0.01), m['oak'])
    # Voilages repoussés de part et d'autre, tringle noire.
    outer = (x0 - 0.52, x0 - 0.04) if x0 < 0 else (x1 + 0.04, x1 + 0.52)
    inner = (x1 + 0.03, x1 + 0.25) if x0 < 0 else (x0 - 0.25, x0 - 0.03)
    for side, (a, b) in (('O', outer), ('I', inner)):
        folded_curtain(f'Curtain{k}{side}', a, b, Y_FRONT - 0.12, 0.02, 2.88, m['curtain'], wave=0.11, depth=0.045)
    rod_x0, rod_x1 = min(outer + inner), max(outer + inner)
    rod = cylinder(f'Rod{k}', 0.012, rod_x1 - rod_x0 + 0.1, ((rod_x0 + rod_x1) / 2, Y_FRONT - 0.12, 2.92), m['black'],
                   rot=(0, 90, 0), verts=12)
    rod.name = PREFIX + f'Rod{k}'
    for x in (rod_x0 - 0.06, rod_x1 + 0.06):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=0.025)
        knob = mesh_object(f'Finial{k}{x:.1f}', bm, m['black'], 60)
        knob.location = (x, Y_FRONT - 0.12, 2.92)


def walls(m):
    """Sol, plafond blanc, murs crème avec soubassement bleu canard, mur télé bleu canard."""
    depth = Y_FRONT - Y_BACK
    mid_y = (Y_FRONT + Y_BACK) / 2
    floor_y0, floor_y1 = Y_BACK - 0.3, Y_FRONT + WALL_T
    box('Floor', (2 * W2 + 0.4, floor_y1 - floor_y0, 0.1), (0, (floor_y0 + floor_y1) / 2, -0.05), m['floor'])
    box('Ceiling', (2 * W2 + 0.4, depth + 0.6, 0.1), (0, mid_y, H + 0.05), m['ceiling'])
    box('BackWall', (2 * W2, 0.2, H), (0, Y_BACK - 0.1, H / 2), m['plaster'])
    for side, wall in ((-1, 'left'), (1, 'right')):
        wx = side * W2
        box(f'Wall_{wall}', (0.2, depth, H), (wx + side * 0.1, mid_y, H / 2), m['plaster'])
        # Soubassement bleu canard à lattes, cimaise et plinthe blanches.
        box(f'Wainscot_{wall}', (0.02, depth, 1.0), (wx - side * 0.01, mid_y, 0.5), m['teal'])
        y = Y_BACK + 0.2
        while y < Y_FRONT - 0.1:
            box(f'Batten_{wall}{y:.2f}', (0.018, 0.045, 0.86), (wx - side * 0.029, y, 0.55), m['teal'], bevel=0.004)
            y += 0.42
        box(f'Rail_{wall}', (0.045, depth, 0.05), (wx - side * 0.0225, mid_y, 1.0), m['trim'], bevel=0.008)
        box(f'Skirting_{wall}', (0.025, depth, 0.12), (wx - side * 0.03, mid_y, 0.06), m['trim'], bevel=0.004)
        box(f'Crown_{wall}', (0.07, depth, 0.07), (wx - side * 0.035, mid_y, H - 0.035), m['trim'], bevel=0.01)
    # Mur télé : trumeau central et retours, découpés autour des portes-fenêtres.
    wy = Y_FRONT + WALL_T / 2
    (l0, l1), (r0, r1) = WINDOWS
    pieces = [((-W2, l0), (0, H)), ((l1, r0), (0, H)), ((r1, W2), (0, H)), ((l0, l1), (ZW, H)), ((r0, r1), (ZW, H))]
    for k, ((a, b), (z0, z1)) in enumerate(pieces):
        box(f'FrontWall{k}', (b - a, WALL_T, z1 - z0), ((a + b) / 2, wy, (z0 + z1) / 2), m['teal'])
    box('FrontSkirting', (2 * W2, 0.025, 0.12), (0, Y_FRONT - 0.0125, 0.06), m['trim'])
    box('FrontCrown', (2 * W2, 0.07, 0.07), (0, Y_FRONT - 0.035, H - 0.035), m['trim'], bevel=0.01)
    for k, (x0, x1) in enumerate(WINDOWS):
        window(k, x0, x1, m)


def posters(m, frames):
    """Les quatre affiches (n°2 à n°5) : tirages sous cadre bleu nuit, passe-partout et plaque de laiton."""
    pw, ph, pz = 0.72, 1.08, 1.92
    ys = {'near': 1.7, 'far': 3.25}
    ranks = {'left-near': 2, 'left-far': 3, 'right-far': 4, 'right-near': 5}
    mat_b, frame_b, frame_d = 0.07, 0.045, 0.04
    for side, wall in ((-1, 'left'), (1, 'right')):
        for place, cy in ys.items():
            slot = f'{wall}-{place}'
            rank = ranks[slot]
            corners = side_wall_rect(side, side * (W2 - frame_d - 0.002), cy, pz, pw, ph)
            quad(f'Poster_{slot}', corners, m['poster'])
            frames[f'poster{rank}'] = corners
            box(f'PosterMat_{slot}', (0.01, pw + 2 * mat_b, ph + 2 * mat_b), (side * (W2 - frame_d + 0.005), cy, pz),
                m['mat'])
            outer_w, outer_h = pw + 2 * mat_b, ph + 2 * mat_b
            fx = side * (W2 - frame_d / 2)
            for name, size, off in (('Top', (frame_d, outer_w + 2 * frame_b, frame_b), (0, outer_h / 2 + frame_b / 2)),
                                    ('Bottom', (frame_d, outer_w + 2 * frame_b, frame_b),
                                     (0, -outer_h / 2 - frame_b / 2)),
                                    ('A', (frame_d, frame_b, outer_h), (outer_w / 2 + frame_b / 2, 0)),
                                    ('B', (frame_d, frame_b, outer_h), (-outer_w / 2 - frame_b / 2, 0))):
                box(f'PosterFrame_{slot}{name}', size, (fx, cy + off[0], pz + off[1]), m['teal_deep'], bevel=0.006)
            # Plaque de laiton sous le cadre : le site y grave le rang.
            plate_w, plate_h = 0.46, 0.12
            plate_z = pz - outer_h / 2 - frame_b - 0.08
            box(f'Plate_{slot}', (0.02, plate_w, plate_h), (side * (W2 - 0.01), cy, plate_z), m['plate'], bevel=0.004)
            frames[f'plate{rank}'] = side_wall_rect(side, side * (W2 - 0.021), cy, plate_z, plate_w - 0.03,
                                                    plate_h - 0.03)


def bookcase(m, rng):
    """Bibliothèque basse en chêne sous les affiches de droite : casiers de livres, paniers, tourne-disque."""
    x_wall = W2 - 0.03
    depth, height = 0.36, 0.8
    y0, y1 = 0.85, 3.95
    xc = x_wall - depth / 2
    box('BookcaseTop', (depth, y1 - y0, 0.03), (xc, (y0 + y1) / 2, height - 0.015), m['oak_y'], bevel=0.004)
    box('BookcaseBottom', (depth, y1 - y0, 0.06), (xc, (y0 + y1) / 2, 0.06), m['oak_y'])
    box('BookcaseShelf', (depth, y1 - y0, 0.025), (xc, (y0 + y1) / 2, 0.42), m['oak_y'])
    box('BookcaseBack', (0.015, y1 - y0, height), (x_wall - 0.0075, (y0 + y1) / 2, height / 2), m['oak_y'])
    cols = 6
    cell = (y1 - y0) / cols
    for k in range(cols + 1):
        box(f'BookcaseSide{k}', (depth, 0.025, height), (xc, y0 + k * cell, height / 2), m['oak_y'], bevel=0.003)
    front = x_wall - depth
    for row, (z0, z1) in enumerate(((0.09, 0.405), (0.4325, 0.785))):
        for c in range(cols):
            a, b = y0 + c * cell + 0.0125, y0 + (c + 1) * cell - 0.0125
            kind = (row * 3 + c * 2) % 5
            if kind == 4:
                # Panier en osier.
                box(f'Basket{row}{c}', (depth - 0.06, b - a - 0.04, z1 - z0 - 0.06), (xc + 0.01, (a + b) / 2,
                                                                                       z0 + (z1 - z0 - 0.06) / 2),
                    m['rattan'], bevel=0.02)
            elif kind == 2 and row == 0:
                # Disques vinyles serrés.
                for d in range(14):
                    box(f'Vinyl{row}{c}{d}', (0.31, 0.006, 0.31), (xc + 0.02, b - 0.02 - d * 0.012, z0 + 0.155),
                        m['books'][[0, 4, 12, 3, 8][d % 5]], rot=(0, 0, 0))
            else:
                book_row(f'Case{row}{c}', (front + 0.005, b, z0), (0, -1, 0), (-1, 0, 0), b - a, rng, m['books'],
                         m['brass'], h_range=(0.2, min(0.3, z1 - z0 - 0.02)), depth=(0.15, 0.22))
    top = height
    # Tourne-disque.
    box('TurntableBase', (0.34, 0.42, 0.08), (xc + 0.02, 1.35, top + 0.04), m['oak'], bevel=0.008)
    cylinder('Platter', 0.15, 0.012, (xc + 0.02, 1.32, top + 0.086), m['black'], verts=48)
    cylinder('Record', 0.148, 0.004, (xc + 0.02, 1.32, top + 0.094), m['bezel'], verts=48)
    cylinder('Label', 0.045, 0.005, (xc + 0.02, 1.32, top + 0.095), m['orange_ceramic'], verts=24)
    box('Tonearm', (0.012, 0.2, 0.012), (xc - 0.08, 1.4, top + 0.11), m['brass'], rot=(0, 0, 25))
    # Tournesols dans un vase, entre les deux affiches (fins, pour rester hors des cadres).
    vase_c = Vector((xc + 0.03, 2.4, top))
    lathe('SunflowerVase', [(0.0, 0.0), (0.05, 0.0), (0.065, 0.1), (0.045, 0.24), (0.04, 0.27), (0.0, 0.27)],
          vase_c, m['teal_ceramic'], 32)
    petal = leaf_mesh('PetalMesh', 0.055, 0.022, 0.1, 0.02, 5)
    disc_mat = principled('SunflowerHeart', (0.08, 0.04, 0.015), rough=0.9)
    petal_mat = principled('SunflowerPetal', (0.98, 0.62, 0.05), rough=0.6)
    petal.materials.append(petal_mat)
    for k, (dx, dy, hgt) in enumerate(((0.0, 0.0, 0.5), (0.03, -0.05, 0.44), (-0.02, 0.05, 0.4))):
        head = vase_c + Vector((dx, dy, 0.27 + hgt))
        stem_v = head - (vase_c + Vector((0, 0, 0.2)))
        stem = cylinder(f'SunStem{k}', 0.005, stem_v.length, vase_c + Vector((0, 0, 0.2)) + stem_v / 2, m['leaf_dark'],
                        verts=8)
        stem.rotation_euler = stem_v.to_track_quat('Z', 'Y').to_euler()
        face = Vector((-1, rng.uniform(-0.3, 0.3), 0.25)).normalized()
        disc = cylinder(f'SunDisc{k}', 0.032, 0.02, head, disc_mat, verts=24)
        disc.rotation_euler = face.to_track_quat('Z', 'Y').to_euler()
        basis = face.to_track_quat('Z', 'Y').to_matrix()
        for p in range(16):
            ang = p / 16 * 2 * math.pi
            out = basis @ Vector((math.cos(ang), math.sin(ang), 0.15))
            instance(f'Petal{k}_{p}', petal, leaf_matrix(head + out.normalized() * 0.03, out, 0.0))
    trailing_plant('CasePothos', (xc + 0.02, 3.55, top), m, rng, m['white_ceramic'], vines=5, drop=0.32,
                   side=(-1.0, 0.0))
    book_stack('CaseGames', (xc + 0.02, 2.95, top), (0, -1, 0), (-1, 0, 0), 3, rng, m['books'])


def outside(m, rng):
    """Jardin derrière les portes-fenêtres : terrasse, pelouse, haie et arbres au soleil."""
    box('Terrace', (2 * W2 + 2, 2.4, 0.12), (0, Y_FRONT + WALL_T + 1.2, -0.06), m['stone'])
    box('Lawn', (80, 60, 0.1), (0, Y_FRONT + WALL_T + 32.4, -0.17), m['grass'])
    box('Hedge', (60, 1.0, 1.4), (0, 12.5, 0.55), m['hedge'], bevel=0.3)
    blob_mesh = bpy.data.meshes.new(PREFIX + 'FoliageBlob')
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1.0)
    bm.to_mesh(blob_mesh)
    bm.free()
    finish_mesh(blob_mesh, 60)
    blob_mesh.materials.append(m['foliage'])

    def crown(name, cx, cy, cz, spread, size, count):
        """Houppier : grappe de boules de feuillage, silhouette bosselée."""
        for b in range(count):
            r = size * rng.uniform(0.45, 0.8)
            loc = (cx + rng.uniform(-spread, spread), cy + rng.uniform(-spread, spread) * 0.6,
                   cz + rng.uniform(-0.5, 0.7) * spread)
            instance(f'{name}_{b}', blob_mesh, Matrix.Translation(loc) @ Matrix.Diagonal(
                (r, r, r * rng.uniform(0.8, 1.0), 1.0)))

    # Rideau d'arbres au loin, sous le ciel doré ; deux arbres plus proches
    # n'entrent que par le bord extérieur des fenêtres.
    x = -34.0
    k = 0
    while x < 34.0:
        ty = rng.uniform(27.0, 33.0)
        th = rng.uniform(5.0, 7.5)
        crown(f'FarTree{k}', x, ty, th * 0.55, 1.8, 2.4, 6)   # le bas des houppiers passe sous la haie
        x += rng.uniform(3.0, 4.2)
        k += 1
    for k, (tx, ty, th) in enumerate(((-10.0, 13.5, 6.0), (10.2, 14.0, 6.5))):
        cylinder(f'TreeTrunk{k}', 0.18, th * 0.6, (tx, ty, th * 0.3), m['trunk'], verts=12)
        crown(f'Tree{k}', tx, ty, th * 0.7, 1.5, 2.0, 12)


def sky(scene, horizon, zenith, ground, strength):
    """Ciel de fin d'après-midi : horizon doré, haut bleu tendre, lueur du côté du soleil."""
    world = scene.world
    tree = world.node_tree
    background = next(n for n in tree.nodes if n.type == 'BACKGROUND')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Generated'], split.inputs['Vector'])
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = 0.45, (*ground, 1)
    els[1].position, els[1].color = 0.85, (*zenith, 1)
    e = els.new(0.5)
    e.color = (*horizon, 1)
    remap = tree.nodes.new('ShaderNodeMapRange')
    remap.inputs['From Min'].default_value = -1.0
    remap.inputs['From Max'].default_value = 1.0
    tree.links.new(split.outputs['Z'], remap.inputs['Value'])
    tree.links.new(remap.outputs['Result'], ramp.inputs['Fac'])
    # Lueur vers le soleil.
    dot = tree.nodes.new('ShaderNodeVectorMath')
    dot.operation = 'DOT_PRODUCT'
    dot.inputs[1].default_value = tuple(-SUN_DIR)
    tree.links.new(coords.outputs['Generated'], dot.inputs[0])
    glow = math_node(tree, 'POWER', math_node(tree, 'MAXIMUM', dot.outputs['Value'], 0.0), 6.0)
    glow_amt = math_node(tree, 'MULTIPLY', glow, 1.6)
    sky_col = mix_color(tree, glow_amt, ramp.outputs['Color'], (1.0, 0.78, 0.45))
    tree.links.new(sky_col, background.inputs['Color'])
    # Vu à travers la vitre, le ciel est moins fort qu'il n'éclaire la pièce :
    # il garde sa couleur au lieu de sortir blanc.
    path = tree.nodes.new('ShaderNodeLightPath')
    power = math_node(tree, 'MULTIPLY_ADD', path.outputs['Is Camera Ray'], -strength * 0.5)
    power.node.inputs[2].default_value = strength
    tree.links.new(power, background.inputs['Strength'])


def lights(scene):
    """Soleil bas et chaud, portails sur les fenêtres, lumière renvoyée par la pièce."""
    data = bpy.data.lights.new(PREFIX + 'Sun', 'SUN')
    data.energy = 16.0
    data.angle = math.radians(0.6)
    data.color = (1.0, 0.8, 0.55)
    sun = link(bpy.data.objects.new(PREFIX + 'Sun', data))
    sun.rotation_euler = SUN_DIR.to_track_quat('-Z', 'Y').to_euler()
    for k, (x0, x1) in enumerate(WINDOWS):
        mid = (x0 + x1) / 2
        portal = area_light(f'Portal{k}', (mid, Y_FRONT + WALL_T + 0.01, ZW / 2), (mid, 0.0, ZW / 2), 1.0,
                            (x1 - x0, ZW))
        portal.data.cycles.is_portal = True
    # La pièce renvoie le soleil : grande lumière douce derrière le spectateur et au plafond.
    fills = (area_light('BackFill', (0.0, Y_BACK + 0.15, 1.7), (0.0, 3.0, 1.3), 45, (6.0, 2.6), (1.0, 0.9, 0.8)),
             area_light('CeilingFill', (0.0, 1.6, H - 0.25), (0.0, 1.6, 0.0), 25, (5.5, 4.5), (1.0, 0.92, 0.82)),
             area_light('FloorBounce', (0.0, 2.6, 0.05), (0.0, 2.6, 3.0), 55, (5.0, 3.0), (1.0, 0.75, 0.45)))
    for light in fills:
        light.visible_volume_scatter = False
        light.visible_camera = False


def window_panes(x0, x1):
    """Vitres d'une porte-fenêtre (x0, x1, z0, z1), entre les bois posés par `window`.

    Trois carreaux par battant, puis quatre à l'imposte (coupés à 2,5 m).
    """
    mid = (x0 + x1) / 2
    out = []
    for a, b in ((x0 + 0.09, mid - 0.035), (mid + 0.035, x1 - 0.09)):
        for z0, z1 in ((0.14, 0.835), (0.865, 1.485), (1.515, 2.14)):
            out.append((a, b, z0, z1))
    for a, b in ((x0 + 0.09, mid - 0.29), (mid - 0.26, mid - 0.035), (mid + 0.035, mid + 0.26),
                 (mid + 0.29, x1 - 0.09)):
        out.append((a, b, 2.2, 2.5))
    return out


def sun_dust(name, near, far, strength, ramps, noise_scale=2.2, contrast=0.55):
    """Poussière dorée dans un rayon, de `near` à `far` (4 coins chacun).

    Une vraie brume voile autant le plancher ensoleillé derrière elle
    qu'elle ajoute de lumière : vue d'en haut, le rayon disparaît. Celle-ci
    ne fait que briller, pour l'œil seulement, avec des nappes de poussière.
    Chaque rampe (y0, y1, v0, v1) multiplie l'éclat, comme kit.light_shaft.
    """
    mesh = bpy.data.meshes.new(PREFIX + name)
    mesh.from_pydata([Vector(c) for c in list(near) + list(far)], [],
                     [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)])
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    material = bpy.data.materials.new(PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    glow = tree.nodes.new('ShaderNodeEmission')
    glow.inputs['Color'].default_value = (1.0, 0.8, 0.55, 1)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    noise = tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = noise_scale
    noise.inputs['Detail'].default_value = 3.0
    tree.links.new(coords.outputs['Object'], noise.inputs['Vector'])
    remap = tree.nodes.new('ShaderNodeMapRange')
    remap.inputs['From Min'].default_value = 0.3
    remap.inputs['From Max'].default_value = 0.7
    remap.inputs['To Min'].default_value = strength * (1 - contrast)
    remap.inputs['To Max'].default_value = strength * (1 + contrast)
    tree.links.new(noise.outputs['Fac'], remap.inputs['Value'])
    result = remap.outputs['Result']
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    for y0, y1, v0, v1 in ramps:
        ramp = tree.nodes.new('ShaderNodeMapRange')
        ramp.inputs['From Min'].default_value = y0
        ramp.inputs['From Max'].default_value = y1
        ramp.inputs['To Min'].default_value = v0
        ramp.inputs['To Max'].default_value = v1
        tree.links.new(split.outputs['Y'], ramp.inputs['Value'])
        result = math_node(tree, 'MULTIPLY', result, ramp.outputs['Result'])
    path = tree.nodes.new('ShaderNodeLightPath')
    result = math_node(tree, 'MULTIPLY', result, path.outputs['Is Camera Ray'])
    tree.links.new(result, glow.inputs['Strength'])
    tree.links.new(glow.outputs['Emission'], output.inputs['Volume'])
    obj.data.materials.append(material)
    return obj


def sunbeams():
    """Rayons de soleil : un faisceau de poussière par vitre, du carreau jusqu'au sol.

    Les bois des fenêtres découpent donc de vrais rayons. Plus légers contre
    la vitre, pour ne pas voiler le jardin, et effacés près du spectateur.
    Aucun ne passe entre l'œil et un cadre (vérifié par calcul) : seuls les
    rayons de l'imposte descendent assez près des affiches, ils s'éteignent
    avant le milieu de la pièce.
    """
    y = Y_FRONT - 0.005
    reach = ZW / -SUN_DIR.z + 0.2
    glass = (3.3, 4.6, 1.0, 0.3)           # moins d'éclat contre la vitre
    floor = (0.5, 2.2, 0.0, 1.0)           # s'efface en arrivant près du spectateur
    for k, (x0, x1) in enumerate(WINDOWS):
        for j, (a, b, z0, z1) in enumerate(window_panes(x0, x1)):
            ramps = (floor, glass) if z1 < 2.2 else ((3.2, 3.9, 0.0, 1.0), glass)
            near = [(a, y, z0), (b, y, z0), (b, y, z1), (a, y, z1)]
            far = [tuple(Vector(c) + SUN_DIR * reach) for c in near]
            sun_dust(f'Sunbeam{k}_{j}', near, far, 0.6, ramps, noise_scale=3.0, contrast=0.35)


def extras(m, rng):
    """Ce qui fait vivre la pièce : pouf, plantes, lampadaire, ventilateur, chaussons."""
    # Pouf tricoté entre le canapé et la table.
    pouf = cylinder('Pouf', 0.27, 0.36, (-1.5, 1.0, 0.18), m['pouf'], verts=48)
    add_bevel(pouf, 0.09, 5)
    # Pile de bandes dessinées posée dessus.
    book_stack('Comics', (-1.48, 1.02, 0.36), (1, 0.3, 0), (-0.3, 1, 0), 3, rng, m['books'])
    # Chaussons sur le tapis.
    for k, (sx, sy, yaw) in enumerate(((-0.95, 0.55, 20), (-0.8, 0.5, 35))):
        slipper = pillow(f'Slipper{k}', (0.11, 0.27, 0.07), Matrix.Translation((sx, sy, 0.05)) @ Matrix.Rotation(
            math.radians(yaw), 4, 'Z'), m['cream'], sharp=3.0, soft=0.5, pinch=0.15)
        slipper.scale = (1, 1, 0.8)
    # Plantes : figuier lyre devant le voilage de gauche, monstera au fond à droite,
    # grande sansevière à droite de la fenêtre.
    fig_tree('Fig', (-3.0, 4.2, 0.0), m, rng, m['terracotta'], height=1.85, crown=0.3, aim=(0.12, 0.05))
    leafy_plant('Monstera', (3.0, 0.45, 0.0), m, rng, m['rattan'], 11, pot=(0.2, 0.16, 0.3), leaf=(0.42, 0.36),
                height=(0.5, 1.15), reach=0.45, arc=(170.0, 290.0))
    snake_plant('BigSnake', (3.05, 4.22, 0.0), m, rng, m['yellow_ceramic'], height=1.05, spread=0.1, count=14,
                pot=(0.17, 0.13, 0.34))
    # Lampadaire trépied au fond à gauche (éteint, c'est le jour).
    base = Vector((-3.05, 0.5, 0.0))
    for k in range(3):
        a = k * 2 * math.pi / 3 + 0.4
        foot = base + Vector((math.cos(a) * 0.28, math.sin(a) * 0.28, 0.0))
        head = base + Vector((0, 0, 1.35))
        leg = cylinder(f'FloorLampLeg{k}', 0.013, (head - foot).length, (foot + head) / 2, m['oak_z'], verts=10)
        leg.rotation_euler = (head - foot).to_track_quat('Z', 'Y').to_euler()
    lathe('FloorLampShade', [(0.22, 0.0), (0.2, 0.32), (0.197, 0.32), (0.217, 0.0)], base + Vector((0, 0, 1.3)),
          m['linen'], 48)
    # Ventilateur de plafond aux pales de cannage.
    fan_c = Vector((0.0, 2.35, H - 0.02))
    lathe('CeilingRose', [(0.0, 0.0), (0.26, 0.0), (0.26, -0.008), (0.22, -0.014), (0.2, -0.024), (0.15, -0.028),
                          (0.12, -0.04), (0.0, -0.04)], (0.0, 2.35, H), m['trim'], 64)
    cylinder('FanRod', 0.012, 0.3, fan_c - Vector((0, 0, 0.15)), m['brass'], verts=12)
    lathe('FanMotor', [(0.0, 0.0), (0.06, 0.0), (0.11, 0.04), (0.11, 0.09), (0.05, 0.13), (0.0, 0.13)],
          fan_c - Vector((0, 0, 0.42)), m['brass'], 40)
    for k in range(5):
        a = k * 2 * math.pi / 5 + 0.3
        out = Vector((math.cos(a), math.sin(a), 0))
        blade = box(f'FanBlade{k}', (0.62, 0.14, 0.008), (0, 0, 0), m['rattan'], bevel=0.003)
        blade.matrix_world = (Matrix.Translation(fan_c - Vector((0, 0, 0.36)) + out * 0.42)
                              @ Matrix.Rotation(a, 4, 'Z') @ Matrix.Rotation(math.radians(10), 4, 'X'))


def viewer_sofa(m):
    """Le canapé du spectateur : seuls ses accoudoirs entrent dans l'image, aux coins du bas."""
    x_in, x_out, top, r = 0.84, 1.1, 0.6, 0.1
    for k, side in enumerate((-1, 1)):
        box(f'ViewerArm{k}', (x_out - x_in, 1.1, top), (side * (x_in + x_out) / 2, -0.25, top / 2), m['teal_velvet'],
            bevel=r)
    box('ViewerSeat', (1.68, 1.0, 0.18), (0.0, -0.25, 0.33), m['teal_velvet'], bevel=0.06)
    # Plaid crème jeté en travers de l'accoudoir droit, qui retombe des deux côtés.
    gap = 0.03
    section = [(x_in - gap, 0.24), (x_in - gap, top - r)]
    for k in range(1, 7):
        a = math.pi - k * math.pi / 12
        section.append((x_in + r + (r + gap) * math.cos(a), top - r + (r + gap) * math.sin(a)))
    for k in range(7):
        a = math.pi / 2 - k * math.pi / 12
        section.append((x_out - r + (r + gap) * math.cos(a), top - r + (r + gap) * math.sin(a)))
    section.append((x_out + gap, 0.3))
    bm = bmesh.new()
    rows = []
    # Posé un peu en arrière : seul son bord entre dans l'image, le velours reste devant.
    ys = [-0.3 + 0.44 * j / 10 for j in range(11)]
    for i, (x, z) in enumerate(section):
        hang = 1.0 if i in (0, 1, len(section) - 1) else 0.3
        rows.append([bm.verts.new((x - 0.014 * hang * math.sin(j * 1.7 + i), y, z + 0.006 * math.sin(j * 2.1)))
                     for j, y in enumerate(ys)])
    for a, b in zip(rows, rows[1:]):
        for j in range(len(ys) - 1):
            bm.faces.new((a[j], a[j + 1], b[j + 1], b[j]))
    throw = mesh_object('ViewerThrow', bm, m['cream'], 60)
    mod = throw.modifiers.new('Solid', 'SOLIDIFY')
    mod.thickness = 0.022
    mod.offset = 0.0
    sub = throw.modifiers.new('Sub', 'SUBSURF')
    sub.levels = 2
    sub.render_levels = 2


def toys(m, rng):
    """Jouets de la famille : cubes peints près du fauteuil, ballon de plage au soleil."""
    paints = [m['teal_ceramic'], m['orange_ceramic'], m['yellow_ceramic'], m['white_ceramic']]
    edge = 0.08
    z = 0.012
    for k in range(3):
        box(f'BlockStack{k}', (edge, edge, edge), (1.02 + rng.uniform(-0.008, 0.008), 2.42, z + edge / 2),
            paints[k % 4], bevel=0.007, rot=(0, 0, rng.uniform(-14, 14)))
        z += edge
    for k, (bx, by) in enumerate(((1.2, 2.25), (0.9, 2.6), (1.15, 2.62))):
        box(f'Block{k}', (edge, edge, edge), (bx, by, 0.012 + edge / 2), paints[(k + 3) % 4], bevel=0.007,
            rot=(0, 0, rng.uniform(0, 90)))
    # Ballon de plage : quartiers orange, crème et bleu canard.
    ball = bpy.data.materials.new(PREFIX + 'BeachBall')
    tree = ball.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Roughness'].default_value = 0.3
    bsdf.inputs['Coat Weight'].default_value = 0.4
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    turns = math_node(tree, 'FRACT', math_node(tree, 'MULTIPLY', math_node(
        tree, 'ARCTAN2', split.outputs['Y'], split.outputs['X']), 2 / (2 * math.pi)))
    wedges = tree.nodes.new('ShaderNodeValToRGB')
    wedges.color_ramp.interpolation = 'CONSTANT'
    els = wedges.color_ramp.elements
    els[0].position, els[0].color = 0.0, (0.9, 0.3, 0.05, 1)
    els[1].position, els[1].color = 0.333, (0.86, 0.82, 0.74, 1)
    e = els.new(0.667)
    e.color = (0.01, 0.2, 0.24, 1)
    tree.links.new(turns, wedges.inputs['Fac'])
    tree.links.new(wedges.outputs['Color'], bsdf.inputs['Base Color'])
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=24, radius=0.13)
    obj = mesh_object('BeachBall', bm, ball, 80)
    obj.location = (-1.85, 2.85, 0.142)
    obj.rotation_euler = (math.radians(35), math.radians(-20), math.radians(40))


def build(scene):
    """Salon familial en fin d'après-midi : le n°1 à la télé, les affiches aux murs.

    La pièce va de x = -3,4 à 3,4, y = -1,6 à 4,6, z = 0 à 3,1 ; le spectateur
    est assis au fond, face au mur télé.
    """
    rng = random.Random(23)
    m = make_materials()
    frames = {}
    walls(m)
    console_and_shelf(m, rng, frames)
    posters(m, frames)
    sofa(m, rng)
    armchair('Armchair', (1.75, 2.45, 0.0), 125, m, rng)
    coffee_table(m, rng)
    box('Rug', (4.0, 3.1, 0.012), (-0.2, 2.1, 0.006), rug_material('RugWeave', 2.0, 1.55), bevel=0.003)
    bookcase(m, rng)
    extras(m, rng)
    viewer_sofa(m)
    toys(m, rng)
    outside(m, rng)
    sky(scene, (1.0, 0.82, 0.6), (0.42, 0.6, 0.9), (0.25, 0.3, 0.12), 4.5)
    lights(scene)
    sunbeams()
    return frames


SPEC = {
    'theme': 'sun',
    'build': build,
    'camera': (0.0, 0.0, 1.15),
    'yaw': 0.0,
    'u_range': (-85.0, 85.0),
    'v_range': (-0.9, 1.0),
    'world': (1.0, 0.82, 0.6),
    'exposure': 0.0,
}
