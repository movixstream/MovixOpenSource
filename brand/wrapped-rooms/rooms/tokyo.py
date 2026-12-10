"""Salle « Une chambre à Tokyo, la nuit » (thème neon).

Petit appartement au 10e étage, pour les fans d'anime : tatamis, kotatsu et
coussins, baie vitrée sur une ville de néons sous la pluie, étagère de
figurines et enseigne au néon « もう一話 » (« encore un épisode »). Le n°1
passe sur la télé, les n°2 à n°5 sont encadrés sur les murs latéraux, avec
une plaquette en hinoki dessous pour le rang.
"""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

from kit import *  # noqa: F401,F403

FONT_DIR = 'C:/Windows/Fonts/'

# Repères : X gauche-droite, Y vers la télé, Z en haut. La pièce va de
# x = -2,88 à 2,88, y = -1,6 à 3,2 (mur de la télé), z = 0 à 2,45.
W, F, B, H = 2.88, 3.2, -1.6, 2.45
T = 0.18                                   # épaisseur du mur de façade
CAM = (0.0, 0.0, 0.8)                      # assis sur un coussin, à la kotatsu
X0, X1, Z0, Z1 = -2.72, -1.12, 0.04, 2.2   # ouverture de la baie
STREET = -31.0                             # la rue, dix étages plus bas
PW, PH, PZ = 0.6, 0.9, 1.42                # affiches 2:3 et hauteur de leur centre


def lin(hex_color, k=1.0):
    """Couleur « #rrggbb » (sRGB) en valeurs linéaires de Blender, multipliées par k."""
    value = hex_color.lstrip('#')
    out = []
    for i in (0, 2, 4):
        c = int(value[i:i + 2], 16) / 255
        c = c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
        out.append(c * k)
    return tuple(out)


def vivid(color, k=1.0):
    """Même teinte, canal le plus fort ramené à k : pour les lumières et les néons."""
    top = max(color)
    return tuple(c / top * k for c in color)


# Palette du thème neon.
INK = lin('#0e0912')
NIGHT = lin('#1d1029')
MAGENTA = lin('#c3177e')
DEEP = lin('#56128a')
MINT = lin('#7ef9d8')
YELLOW = lin('#ffe45c')
PINK_LIGHT = vivid(MAGENTA)
MINT_LIGHT = vivid(MINT)
YELLOW_LIGHT = vivid(YELLOW)
DEEP_LIGHT = vivid(DEEP)
WARM = (1.0, 0.68, 0.38)
COOL = (0.78, 0.88, 1.0)
TUBE = (0.86, 1.0, 0.96)
FOG = (0.034, 0.009, 0.06)                 # lueur de la pluie au loin (émission)


def rad(rot):
    return [math.radians(a) for a in rot]


# ─── Nœuds de matière ────────────────────────────────────────────────────────

def bsdf_of(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def node_math(tree, op, a, b=None):
    node = tree.nodes.new('ShaderNodeMath')
    node.operation = op
    for socket, value in zip(node.inputs, (a, b)):
        if value is None:
            continue
        if isinstance(value, (int, float)):
            socket.default_value = value
        else:
            tree.links.new(value, socket)
    return node.outputs[0]


def mix_color(tree, fac, a, b):
    node = tree.nodes.new('ShaderNodeMix')
    node.data_type = 'RGBA'
    sockets = {s.identifier: s for s in node.inputs}
    for key, value in (('Factor_Float', fac), ('A_Color', a), ('B_Color', b)):
        if isinstance(value, (int, float)):
            sockets[key].default_value = value
        elif isinstance(value, tuple):
            sockets[key].default_value = (*value[:3], 1)
        else:
            tree.links.new(value, sockets[key])
    return next(s for s in node.outputs if s.identifier == 'Result_Color')


def scale_color(tree, color, factor):
    node = tree.nodes.new('ShaderNodeVectorMath')
    node.operation = 'SCALE'
    tree.links.new(color, node.inputs[0])
    if isinstance(factor, (int, float)):
        node.inputs['Scale'].default_value = factor
    else:
        tree.links.new(factor, node.inputs['Scale'])
    return node.outputs['Vector']


def ramp_node(tree, fac, stops, constant=False):
    node = tree.nodes.new('ShaderNodeValToRGB')
    if constant:
        node.color_ramp.interpolation = 'CONSTANT'
    elements = node.color_ramp.elements
    for k, (pos, color) in enumerate(stops):
        element = elements[k] if k < 2 else elements.new(pos)
        element.position = pos
        element.color = (*color[:3], 1)
    tree.links.new(fac, node.inputs['Fac'])
    return node.outputs['Color']


def add_fog(material, distance=320.0, cap=0.9):
    """Voile violet de la pluie : plus l'objet est loin, plus il se fond dans le ciel."""
    tree = material.node_tree
    out = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    surface = out.inputs['Surface'].links[0].from_socket
    cam = tree.nodes.new('ShaderNodeCameraData')
    keep = node_math(tree, 'EXPONENT', node_math(tree, 'DIVIDE', cam.outputs['View Distance'], -distance))
    fac = node_math(tree, 'MULTIPLY', node_math(tree, 'SUBTRACT', 1.0, keep), cap)
    glow = tree.nodes.new('ShaderNodeEmission')
    glow.inputs['Color'].default_value = (*FOG, 1)
    glow.inputs['Strength'].default_value = 1.0
    mix = tree.nodes.new('ShaderNodeMixShader')
    tree.links.new(fac, mix.inputs[0])
    tree.links.new(surface, mix.inputs[1])
    tree.links.new(glow.outputs[0], mix.inputs[2])
    tree.links.new(mix.outputs[0], out.inputs['Surface'])
    return material


_GLOWS = {}


def glow(color, strength, fog=True):
    """Matière émissive de la ville (enseignes, voyants), partagée par couleur."""
    key = (tuple(round(c, 3) for c in color), round(strength, 2), fog)
    if key not in _GLOWS:
        material = emissive(f'Glow{len(_GLOWS)}', color, strength)
        _GLOWS[key] = add_fog(material) if fog else material
    return _GLOWS[key]


def facade(name, wall, bay, storey, lit, strength, palette, win=(0.15, 0.85, 0.3, 0.84)):
    """Façade d'immeuble : une grille de fenêtres, allumées au hasard, de teintes variées.

    `win` place la fenêtre dans sa travée (gauche, droite, bas, haut, de 0 à 1) ;
    la lumière est plus forte en haut de la fenêtre, comme sous un plafonnier.
    """
    material = principled(name, wall, rough=0.8)
    tree = material.node_tree
    bsdf = bsdf_of(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    across = node_math(tree, 'DIVIDE', node_math(tree, 'ADD', split.outputs['X'], split.outputs['Y']), bay)
    up = node_math(tree, 'DIVIDE', split.outputs['Z'], storey)
    fx, fz = node_math(tree, 'FRACT', across), node_math(tree, 'FRACT', up)
    left, right, low, high = win
    mask = node_math(tree, 'MULTIPLY',
                     node_math(tree, 'MULTIPLY', node_math(tree, 'GREATER_THAN', fx, left),
                               node_math(tree, 'LESS_THAN', fx, right)),
                     node_math(tree, 'MULTIPLY', node_math(tree, 'GREATER_THAN', fz, low),
                               node_math(tree, 'LESS_THAN', fz, high)))
    mask = node_math(tree, 'MULTIPLY', mask, node_math(tree, 'ADD', node_math(tree, 'MULTIPLY', fz, 0.8), 0.35))
    # Seulement sur les faces verticales (pas de fenêtres sur les toits).
    geo = tree.nodes.new('ShaderNodeNewGeometry')
    normal = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(geo.outputs['Normal'], normal.inputs['Vector'])
    mask = node_math(tree, 'MULTIPLY', mask,
                     node_math(tree, 'LESS_THAN', node_math(tree, 'ABSOLUTE', normal.outputs['Z']), 0.5))
    info = tree.nodes.new('ShaderNodeObjectInfo')
    cell = tree.nodes.new('ShaderNodeCombineXYZ')
    tree.links.new(node_math(tree, 'FLOOR', across), cell.inputs['X'])
    tree.links.new(node_math(tree, 'FLOOR', up), cell.inputs['Y'])
    tree.links.new(node_math(tree, 'MULTIPLY', info.outputs['Random'], 977.0), cell.inputs['Z'])
    noise = tree.nodes.new('ShaderNodeTexWhiteNoise')
    noise.noise_dimensions = '3D'
    tree.links.new(cell.outputs['Vector'], noise.inputs['Vector'])
    on = node_math(tree, 'LESS_THAN', noise.outputs['Value'], lit)
    rgb = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(noise.outputs['Color'], rgb.inputs['Vector'])
    tint = ramp_node(tree, rgb.outputs['X'], palette, constant=True)
    dim = node_math(tree, 'ADD', node_math(tree, 'MULTIPLY', rgb.outputs['Y'], 0.75), 0.25)
    level = node_math(tree, 'MULTIPLY', node_math(tree, 'MULTIPLY', mask, on), dim)
    tree.links.new(scale_color(tree, tint, level), bsdf.inputs['Emission Color'])
    bsdf.inputs['Emission Strength'].default_value = strength
    return add_fog(material)


def gradient_glow(name, stops, strength, axis='Z'):
    """Panneau lumineux en dégradé (écran publicitaire), voilé au loin."""
    material = emissive(name, (1, 1, 1), strength)
    tree = material.node_tree
    emit = next(n for n in tree.nodes if n.type == 'EMISSION')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Generated'], split.inputs['Vector'])
    tree.links.new(ramp_node(tree, split.outputs[axis], stops), emit.inputs['Color'])
    return add_fog(material)


def tatami_material():
    """Tatami : jonc tressé en rangs serrés, teinte paille qui varie un peu."""
    material = principled('Tatami', (0.3, 0.26, 0.12), rough=0.62, sheen=0.25)
    tree = material.node_tree
    bsdf = bsdf_of(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    weave = tree.nodes.new('ShaderNodeTexWave')
    weave.wave_type = 'BANDS'
    weave.bands_direction = 'X'
    weave.inputs['Scale'].default_value = 16.0
    weave.inputs['Distortion'].default_value = 0.4
    tree.links.new(coords.outputs['Object'], weave.inputs['Vector'])
    patches = tree.nodes.new('ShaderNodeTexNoise')
    patches.inputs['Scale'].default_value = 1.6
    tree.links.new(coords.outputs['Object'], patches.inputs['Vector'])
    straw = mix_color(tree, patches.outputs['Fac'], (0.15, 0.15, 0.056), (0.25, 0.19, 0.08))
    shade = node_math(tree, 'ADD', node_math(tree, 'MULTIPLY', weave.outputs['Fac'], 0.3), 0.72)
    tree.links.new(scale_color(tree, straw, shade), bsdf.inputs['Base Color'])
    bump = tree.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.12
    tree.links.new(weave.outputs['Fac'], bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return material


def ceiling_wood():
    """Plafond de chambre japonaise : planches de cèdre (sugi), veinage en long, joints fins."""
    material = principled('CeilingWood', (0.2, 0.13, 0.08), rough=0.72)
    tree = material.node_tree
    bsdf = bsdf_of(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    # Une teinte par planche (40 cm de large, dans le sens de la profondeur).
    board = node_math(tree, 'FLOOR', node_math(tree, 'DIVIDE', split.outputs['X'], 0.4))
    pick = tree.nodes.new('ShaderNodeTexWhiteNoise')
    pick.noise_dimensions = '1D'
    tree.links.new(board, pick.inputs['W'])
    tone = mix_color(tree, pick.outputs['Value'], (0.11, 0.068, 0.04), (0.145, 0.09, 0.055))
    grain = tree.nodes.new('ShaderNodeTexWave')
    grain.wave_type = 'BANDS'
    grain.bands_direction = 'X'
    grain.inputs['Scale'].default_value = 11.0
    grain.inputs['Distortion'].default_value = 2.5
    grain.inputs['Detail'].default_value = 2.0
    grain.inputs['Detail Scale'].default_value = 1.5
    tree.links.new(coords.outputs['Object'], grain.inputs['Vector'])
    # Joint sombre entre deux planches.
    seam = tree.nodes.new('ShaderNodeMapRange')
    seam.inputs['From Min'].default_value = 0.0
    seam.inputs['From Max'].default_value = 0.025
    seam.inputs['To Min'].default_value = 0.75
    seam.inputs['To Max'].default_value = 1.0
    tree.links.new(node_math(tree, 'PINGPONG', split.outputs['X'], 0.2), seam.inputs['Value'])
    shade = node_math(tree, 'MULTIPLY', node_math(tree, 'ADD', node_math(tree, 'MULTIPLY', grain.outputs['Fac'], 0.14),
                                                  0.86), seam.outputs['Result'])
    tree.links.new(scale_color(tree, tone, shade), bsdf.inputs['Base Color'])
    return material


def plaid_material(name, base, band, line, period=0.34):
    """Tissu écossais de la couette : larges bandes et fins filets croisés."""
    material = principled(name, base, rough=0.92, sheen=0.9, sheen_tint=(1.0, 0.8, 1.0))
    tree = material.node_tree
    bsdf = bsdf_of(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    color = None
    for axis in ('X', 'Y'):
        for kind, (lo, hi, share, tone) in (('band', (0.6, 0.68, 0.55, band)), ('line', (0.965, 0.985, 0.85, line))):
            wave = tree.nodes.new('ShaderNodeTexWave')
            wave.wave_type = 'BANDS'
            wave.bands_direction = axis
            wave.inputs['Scale'].default_value = 1.0 / (3.18 * period) * (1.0 if kind == 'band' else 2.0)
            wave.inputs['Phase Offset'].default_value = 0.0 if kind == 'band' else 1.3
            tree.links.new(coords.outputs['Object'], wave.inputs['Vector'])
            stripe = tree.nodes.new('ShaderNodeMapRange')
            stripe.inputs['From Min'].default_value = lo
            stripe.inputs['From Max'].default_value = hi
            tree.links.new(wave.outputs['Fac'], stripe.inputs['Value'])
            fac = node_math(tree, 'MULTIPLY', stripe.outputs['Result'], share)
            color = mix_color(tree, fac, base if color is None else color, tone)
    tree.links.new(color, bsdf.inputs['Base Color'])
    return material


def wood(name, light, dark, rough=0.5, scale=9.0):
    """Bois veiné : fil dans la longueur (axe Y), lignes plus sombres et sinueuses."""
    material = principled(name, light, rough=rough)
    tree = material.node_tree
    coords = tree.nodes.new('ShaderNodeTexCoord')
    grain = tree.nodes.new('ShaderNodeTexWave')
    grain.wave_type = 'BANDS'
    grain.bands_direction = 'X'
    grain.inputs['Scale'].default_value = scale
    grain.inputs['Distortion'].default_value = 3.0
    grain.inputs['Detail'].default_value = 2.0
    tree.links.new(coords.outputs['Object'], grain.inputs['Vector'])
    lines = tree.nodes.new('ShaderNodeMapRange')
    lines.inputs['From Min'].default_value = 0.45
    lines.inputs['To Max'].default_value = 0.85
    tree.links.new(grain.outputs['Fac'], lines.inputs['Value'])
    tree.links.new(mix_color(tree, lines.outputs['Result'], light, dark), bsdf_of(material).inputs['Base Color'])
    return material


def tabby():
    """Pelage de chat roux tigré."""
    material = principled('Tabby', (0.4, 0.16, 0.055), rough=0.85, sheen=1.0, sheen_tint=(1.0, 0.8, 0.6))
    tree = material.node_tree
    coords = tree.nodes.new('ShaderNodeTexCoord')
    stripes = tree.nodes.new('ShaderNodeTexWave')
    stripes.wave_type = 'BANDS'
    stripes.bands_direction = 'X'
    stripes.inputs['Scale'].default_value = 9.0
    stripes.inputs['Distortion'].default_value = 3.0
    tree.links.new(coords.outputs['Object'], stripes.inputs['Vector'])
    band = tree.nodes.new('ShaderNodeMapRange')
    band.inputs['From Min'].default_value = 0.55
    band.inputs['From Max'].default_value = 0.8
    tree.links.new(stripes.outputs['Fac'], band.inputs['Value'])
    tree.links.new(mix_color(tree, band.outputs['Result'], (0.42, 0.17, 0.06), (0.24, 0.085, 0.03)),
                   bsdf_of(material).inputs['Base Color'])
    return add_noise_bump(material, 320, 0.12)


def rain_glass(name):
    """Vitre sans reflet : la ville se voit à travers, rayée de filets d'eau qui coulent."""
    material = bpy.data.materials.new(PREFIX + name)
    tree = material.node_tree
    nodes, links = tree.nodes, tree.links
    for node in list(nodes):
        if node.type != 'OUTPUT_MATERIAL':
            nodes.remove(node)
    out = next(n for n in nodes if n.type == 'OUTPUT_MATERIAL')
    clear = nodes.new('ShaderNodeBsdfTransparent')
    coords = nodes.new('ShaderNodeTexCoord')
    # Filets : bandes verticales fines et sinueuses, coupées par un bruit étiré.
    runs = nodes.new('ShaderNodeTexWave')
    runs.wave_type = 'BANDS'
    runs.bands_direction = 'X'
    runs.inputs['Scale'].default_value = 3.0
    runs.inputs['Distortion'].default_value = 1.6
    runs.inputs['Detail Scale'].default_value = 0.6
    links.new(coords.outputs['Object'], runs.inputs['Vector'])
    thin = nodes.new('ShaderNodeMapRange')
    thin.inputs['From Min'].default_value = 0.86
    thin.inputs['From Max'].default_value = 0.98
    links.new(runs.outputs['Fac'], thin.inputs['Value'])
    stretch = nodes.new('ShaderNodeMapping')
    stretch.inputs['Scale'].default_value = (14.0, 14.0, 1.2)
    links.new(coords.outputs['Object'], stretch.inputs['Vector'])
    breaks = nodes.new('ShaderNodeTexNoise')
    breaks.inputs['Scale'].default_value = 1.0
    links.new(stretch.outputs['Vector'], breaks.inputs['Vector'])
    cut = nodes.new('ShaderNodeMapRange')
    cut.inputs['From Min'].default_value = 0.45
    cut.inputs['From Max'].default_value = 0.6
    links.new(breaks.outputs['Fac'], cut.inputs['Value'])
    wet = node_math(tree, 'MULTIPLY', thin.outputs['Result'], cut.outputs['Result'])
    links.new(mix_color(tree, wet, (0.9, 0.88, 0.95), (0.62, 0.58, 0.72)), clear.inputs['Color'])
    links.new(clear.outputs[0], out.inputs['Surface'])
    return material


def night_sky(scene):
    """Ciel bas de Tokyo sous la pluie : violet sombre, lueur rose de la ville sur les nuages."""
    tree = scene.world.node_tree
    background = next(n for n in tree.nodes if n.type == 'BACKGROUND')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Generated'], split.inputs['Vector'])
    sky = ramp_node(tree, split.outputs['Z'], ((0.0, (0.15, 0.032, 0.13)), (0.08, (0.065, 0.015, 0.085)),
                                               (0.25, (0.014, 0.006, 0.028)), (0.5, (0.004, 0.002, 0.008))))
    stretch = tree.nodes.new('ShaderNodeMapping')
    stretch.inputs['Scale'].default_value = (1.6, 1.6, 9.0)
    tree.links.new(coords.outputs['Generated'], stretch.inputs['Vector'])
    clouds = tree.nodes.new('ShaderNodeTexNoise')
    clouds.inputs['Scale'].default_value = 2.2
    clouds.inputs['Detail'].default_value = 6.0
    tree.links.new(stretch.outputs['Vector'], clouds.inputs['Vector'])
    shape = tree.nodes.new('ShaderNodeMapRange')
    shape.inputs['From Min'].default_value = 0.48
    shape.inputs['From Max'].default_value = 0.72
    tree.links.new(clouds.outputs['Fac'], shape.inputs['Value'])
    # Les nuages s'éteignent en montant : la lueur vient d'en bas.
    fade = tree.nodes.new('ShaderNodeMapRange')
    fade.inputs['From Min'].default_value = 0.35
    fade.inputs['From Max'].default_value = 0.0
    tree.links.new(split.outputs['Z'], fade.inputs['Value'])
    fac = node_math(tree, 'MULTIPLY', shape.outputs['Result'], fade.outputs['Result'])
    color = mix_color(tree, node_math(tree, 'MULTIPLY', fac, 0.7), sky, (0.2, 0.045, 0.16))
    tree.links.new(color, background.inputs['Color'])


# ─── Géométrie ───────────────────────────────────────────────────────────────

def ellipsoid(name, radii, loc, material, rot=(0, 0, 0), seg=24, rings=12):
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=rings, radius=1.0)
    bmesh.ops.scale(bm, vec=Vector(radii), verts=bm.verts)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.rotation_euler = rad(rot)
    obj.data.materials.append(material)
    return obj


def cone(name, r1, r2, depth, loc, material, rot=(0, 0, 0), verts=32):
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=verts, radius1=r1, radius2=r2, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    finish_mesh(mesh, 50)
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.rotation_euler = rad(rot)
    obj.data.materials.append(material)
    return obj


def torus(name, major, minor, loc, material, rot=(0, 0, 0), seg=40, ring=10):
    verts, faces = [], []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        for j in range(ring):
            b = 2 * math.pi * j / ring
            r = major + minor * math.cos(b)
            verts.append((r * math.cos(a), r * math.sin(a), minor * math.sin(b)))
    for i in range(seg):
        for j in range(ring):
            i2, j2 = (i + 1) % seg, (j + 1) % ring
            faces.append((i * ring + j, i2 * ring + j, i2 * ring + j2, i * ring + j2))
    mesh = bpy.data.meshes.new(PREFIX + name)
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.rotation_euler = rad(rot)
    obj.data.materials.append(material)
    return obj


def cushion(name, size, thick, loc, material, rot_z=0.0, seed=0, n=28):
    """Zabuton : dessus bombé, bords arrondis, petit creux du capiton au milieu."""
    rng = random.Random(seed)
    sx, sy = size[0] / 2, size[1] / 2
    ph = [rng.uniform(0, 6.28) for _ in range(2)]
    verts, faces = [], []
    for j in range(n + 1):
        for i in range(n + 1):
            u, v = -1 + 2 * i / n, -1 + 2 * j / n
            d = min((abs(u) ** 6 + abs(v) ** 6) ** (1 / 6), 1.0)
            z = thick * (1 - d ** 10) ** 0.5 * (1 - 0.12 * d * d)
            z -= thick * 0.3 * math.exp(-(u * u + v * v) / 0.025)
            z += thick * 0.05 * math.sin(u * 5 + ph[0]) * math.sin(v * 4 + ph[1]) * (1 - d)
            verts.append((u * sx, v * sy, max(z, 0.0)))
    for j in range(n):
        for i in range(n):
            a = j * (n + 1) + i
            faces.append((a, a + 1, a + n + 2, a + n + 1))
    mesh = bpy.data.meshes.new(PREFIX + name)
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.rotation_euler = (0, 0, math.radians(rot_z))
    obj.data.materials.append(material)
    sub = obj.modifiers.new('Smooth', 'SUBSURF')
    sub.levels = sub.render_levels = 1
    return obj


def tube(name, points, radius, material, poly=False):
    """Câble ou tige : un tube qui suit des points (lissé, sauf `poly`)."""
    curve = bpy.data.curves.new(PREFIX + name, 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = radius
    curve.bevel_resolution = 2
    curve.resolution_u = 8
    curve.use_fill_caps = True
    if poly:
        spline = curve.splines.new('POLY')
        spline.points.add(len(points) - 1)
        for point, co in zip(spline.points, points):
            point.co = (*co, 1)
    else:
        spline = curve.splines.new('BEZIER')
        spline.bezier_points.add(len(points) - 1)
        for point, co in zip(spline.bezier_points, points):
            point.co = co
            point.handle_left_type = point.handle_right_type = 'AUTO'
    obj = link(bpy.data.objects.new(PREFIX + name, curve))
    obj.data.materials.append(material)
    return obj


_FONTS = {}


def jp_text(name, body, loc, rot, size, material, face='YuGothB.ttc', extrude=0.0, bevel=0.0, fit=None):
    """Texte japonais (décor) ; `fit` = (largeur, hauteur) max en mètres."""
    if face not in _FONTS:
        _FONTS[face] = bpy.data.fonts.load(FONT_DIR + face, check_existing=True)
    curve = bpy.data.curves.new(PREFIX + name, type='FONT')
    curve.font = _FONTS[face]
    curve.body = body
    curve.size = size
    curve.extrude = extrude
    curve.bevel_depth = bevel
    curve.align_x = 'CENTER'
    curve.align_y = 'CENTER'
    obj = link(bpy.data.objects.new(PREFIX + name, curve))
    obj.location = loc
    obj.rotation_euler = rad(rot)
    obj.data.materials.append(material)
    if fit:
        bpy.context.view_layer.update()
        dx, dy = obj.dimensions.x, obj.dimensions.y
        if dx > 0 and dy > 0:
            curve.size = size * min(fit[0] / dx, fit[1] / dy)
    return obj


def group(name, loc, rot_z=0.0):
    """Repère vide : les pièces d'un objet composé y sont placées en coordonnées locales."""
    empty = link(bpy.data.objects.new(PREFIX + name, None))
    empty.location = loc
    empty.rotation_euler = (0, 0, math.radians(rot_z))
    return empty


def attach(parent, objects):
    for obj in objects:
        obj.parent = parent
    return parent


def resample(points, step):
    """Points régulièrement espacés le long d'une ligne brisée, avec la direction locale."""
    pts = [Vector(p) for p in points]
    out, carry = [], 0.0
    for a, b in zip(pts[:-1], pts[1:]):
        seg = (b - a).length
        if seg == 0:
            continue
        d = carry
        while d < seg:
            out.append((a.lerp(b, d / seg), (b - a).normalized()))
            d += step
        carry = d - seg
    return out


def catenary(points, sag, per_meter=24):
    """Fil qui pend entre des crochets successifs."""
    path = []
    for a, b in zip(points[:-1], points[1:]):
        a, b = Vector(a), Vector(b)
        n = max(4, int((b - a).length * per_meter))
        for k in range(n):
            t = k / n
            p = a.lerp(b, t)
            p.z -= sag * 4 * t * (1 - t)
            path.append(p)
    path.append(Vector(points[-1]))
    return [tuple(p) for p in path]


def beads(name, centers, radius, material):
    """Petites perles (ampoules, voyants) réunies dans un seul objet."""
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    for c in centers:
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=radius, matrix=Matrix.Translation(Vector(c)))
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.data.materials.append(material)
    return obj


def leaf_mesh(name, length, width, cup=0.6, droop=0.35):
    """Feuille en cœur, pointe vers +Y, à plat : modèle partagé par les lianes."""
    rows = 9
    verts, faces = [], []
    for k in range(rows + 1):
        t = k / rows
        half = width / 2 * math.sin(math.pi * min(t, 0.999) ** 0.72) if t < 1 else 0.0
        z = -droop * length * t * t
        for side in (-1, 0, 1):
            x = side * half
            verts.append((x, length * t, z + cup * abs(x) * (1.1 - t)))
    for k in range(rows):
        for c in range(2):
            a = k * 3 + c
            faces.append((a, a + 1, a + 4, a + 3))
    mesh = bpy.data.meshes.new(PREFIX + name)
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    return mesh


def vine(name, path, leaf, stem_mat, rng, step=0.065, scale=1.0):
    """Liane de pothos : tige le long de `path`, feuilles alternées qui retombent."""
    tube(f'{name}Stem', path, 0.0028, stem_mat)
    for i, (p, tangent) in enumerate(resample(path, step)):
        side = 1 if i % 2 else -1
        across = tangent.cross(Vector((0, 0, 1)))
        if across.length < 1e-3:
            across = Vector((1, 0, 0))
        direction = (across.normalized() * side * 0.9 + Vector((0, 0, -0.25)) +
                     Vector((rng.uniform(-0.3, 0.3), rng.uniform(-0.3, 0.3), rng.uniform(-0.2, 0.2)))).normalized()
        obj = link(bpy.data.objects.new(f'{PREFIX}{name}Leaf{i}', leaf))
        obj.location = p
        obj.rotation_euler = direction.to_track_quat('Y', 'Z').to_euler()
        s = scale * rng.uniform(0.75, 1.15)
        obj.scale = (s, s, s)


def blade_plant(name, loc, pot_mat, soil_mat, leaf_mat, rng, height=0.62, blades=9, pot_r=0.1):
    """Sansevière : lames dressées, un peu vrillées, dans un pot conique."""
    x, y, z = loc
    cone(f'{name}Pot', pot_r * 0.82, pot_r, pot_r * 2.0, (x, y, z + pot_r), pot_mat)
    cylinder(f'{name}Soil', pot_r * 0.94, 0.01, (x, y, z + pot_r * 1.95), soil_mat, verts=24)
    for k in range(blades):
        h = height * rng.uniform(0.55, 1.0)
        w0 = rng.uniform(0.032, 0.05)
        twist = rng.uniform(-0.9, 0.9)
        lean = rng.uniform(0.04, 0.14)
        verts, faces = [], []
        rows = 8
        for r in range(rows + 1):
            t = r / rows
            half = w0 / 2 * (1 - t ** 2.6)
            a = twist * t
            ca, sa = math.cos(a), math.sin(a)
            for side in (-1, 0, 1):
                px, py = side * half, (0.006 if side == 0 else 0.0)
                verts.append((px * ca - py * sa, lean * t * t + px * sa + py * ca, h * t))
        for r in range(rows):
            for c in range(2):
                i = r * 3 + c
                faces.append((i, i + 1, i + 4, i + 3))
        mesh = bpy.data.meshes.new(f'{PREFIX}{name}Blade{k}')
        mesh.from_pydata(verts, [], faces)
        for poly in mesh.polygons:
            poly.use_smooth = True
        obj = link(bpy.data.objects.new(f'{PREFIX}{name}Blade{k}', mesh))
        obj.data.materials.append(leaf_mat)
        obj.location = (x + rng.uniform(-0.03, 0.03), y + rng.uniform(-0.03, 0.03), z + pot_r * 1.9)
        obj.rotation_euler = (0, 0, rng.uniform(0, 2 * math.pi))
        solid = obj.modifiers.new('Solid', 'SOLIDIFY')
        solid.thickness = 0.003


# ─── Petits objets ───────────────────────────────────────────────────────────

def chibi(name, loc, hair, outfit, skin, base, rot_z=0.0, s=1.0, twin=False):
    """Figurine « chibi » : socle, robe, grosse tête et cheveux de couleur."""
    root = group(name, loc, rot_z)
    parts = [
        cylinder(f'{name}Base', 0.042 * s, 0.008 * s, (0, 0, 0.004 * s), base, verts=24),
        cone(f'{name}Dress', 0.036 * s, 0.015 * s, 0.07 * s, (0, 0, 0.043 * s), outfit, verts=20),
        ellipsoid(f'{name}Head', (0.031 * s,) * 3, (0, 0, 0.108 * s), skin, seg=18, rings=10),
        ellipsoid(f'{name}Hair', (0.035 * s, 0.034 * s, 0.032 * s), (0, 0.007 * s, 0.115 * s), hair, seg=18, rings=10),
    ]
    if twin:
        for side in (-1, 1):
            parts.append(ellipsoid(f'{name}Tail{side}', (0.012 * s, 0.012 * s, 0.042 * s),
                                   (side * 0.038 * s, 0.012 * s, 0.088 * s), hair, rot=(0, side * 16, 0), seg=12, rings=8))
    return attach(root, parts)


def mecha(name, loc, white, accent, dark, gold, rot_z=0.0, s=1.0):
    """Maquette de robot : jambes, buste, épaules, tête à antenne en V."""
    root = group(name, loc, rot_z)
    parts = []
    for side in (-1, 1):
        parts += [
            box(f'{name}Leg{side}', (0.026 * s, 0.03 * s, 0.085 * s), (side * 0.02 * s, 0, 0.05 * s), white, bevel=0.002),
            box(f'{name}Foot{side}', (0.03 * s, 0.046 * s, 0.014 * s), (side * 0.02 * s, -0.006 * s, 0.007 * s), accent,
                bevel=0.002),
            box(f'{name}Shoulder{side}', (0.032 * s, 0.036 * s, 0.03 * s), (side * 0.05 * s, 0, 0.152 * s), white,
                bevel=0.003),
            box(f'{name}Arm{side}', (0.02 * s, 0.022 * s, 0.07 * s), (side * 0.056 * s, 0, 0.108 * s), dark, bevel=0.002),
            box(f'{name}Fin{side}', (0.03 * s, 0.004 * s, 0.006 * s), (side * 0.013 * s, -0.013 * s, 0.194 * s), gold,
                rot=(0, -side * 35, 0)),
        ]
    parts += [
        box(f'{name}Waist', (0.05 * s, 0.03 * s, 0.025 * s), (0, 0, 0.1 * s), accent, bevel=0.002),
        box(f'{name}Torso', (0.066 * s, 0.04 * s, 0.05 * s), (0, 0, 0.138 * s), white, bevel=0.003),
        box(f'{name}Chest', (0.04 * s, 0.01 * s, 0.02 * s), (0, -0.021 * s, 0.142 * s), accent, bevel=0.002),
        box(f'{name}Head', (0.022 * s, 0.024 * s, 0.024 * s), (0, 0, 0.177 * s), white, bevel=0.003),
    ]
    return attach(root, parts)


def daruma(name, loc, red, white, black, rot_z=0.0, s=1.0):
    """Daruma rouge, un seul œil peint (le vœu n'est pas encore exaucé)."""
    root = group(name, loc, rot_z)
    return attach(root, [
        ellipsoid(f'{name}Body', (0.045 * s, 0.042 * s, 0.05 * s), (0, 0, 0.048 * s), red),
        ellipsoid(f'{name}Face', (0.028 * s, 0.012 * s, 0.022 * s), (0, -0.033 * s, 0.06 * s), white),
        ellipsoid(f'{name}Eye', (0.006 * s, 0.004 * s, 0.006 * s), (-0.01 * s, -0.044 * s, 0.064 * s), black, seg=10, rings=6),
    ])


def maneki(name, loc, white, red, gold, rot_z=0.0, s=1.0):
    """Maneki-neko, patte levée."""
    root = group(name, loc, rot_z)
    parts = [
        ellipsoid(f'{name}Body', (0.036 * s, 0.03 * s, 0.042 * s), (0, 0, 0.042 * s), white),
        ellipsoid(f'{name}Head', (0.034 * s, 0.03 * s, 0.03 * s), (0, -0.002 * s, 0.1 * s), white),
        cylinder(f'{name}Collar', 0.027 * s, 0.007 * s, (0, 0, 0.074 * s), red, verts=24),
        ellipsoid(f'{name}Bell', (0.008 * s,) * 3, (0, -0.027 * s, 0.069 * s), gold, seg=10, rings=6),
        ellipsoid(f'{name}Paw', (0.012 * s, 0.012 * s, 0.022 * s), (0.034 * s, -0.008 * s, 0.108 * s), white, rot=(0, -15, 0)),
    ]
    for side in (-1, 1):
        parts.append(cone(f'{name}Ear{side}', 0.012 * s, 0.001, 0.02 * s, (side * 0.02 * s, 0, 0.13 * s), white,
                          rot=(0, side * 20, 0), verts=12))
    return attach(root, parts)


def kokeshi(name, loc, body, wood, black, rot_z=0.0, s=1.0):
    root = group(name, loc, rot_z)
    return attach(root, [
        cylinder(f'{name}Body', 0.02 * s, 0.1 * s, (0, 0, 0.05 * s), body, verts=20),
        ellipsoid(f'{name}Head', (0.026 * s,) * 3, (0, 0, 0.124 * s), wood, seg=16, rings=8),
        ellipsoid(f'{name}Hair', (0.027 * s, 0.027 * s, 0.02 * s), (0, 0.004 * s, 0.133 * s), black, seg=16, rings=8),
    ])


def plush(name, loc, color, dark, rot_z=0.0, s=1.0):
    """Peluche ronde à oreilles."""
    root = group(name, loc, rot_z)
    parts = [
        ellipsoid(f'{name}Body', (0.06 * s, 0.05 * s, 0.05 * s), (0, 0, 0.048 * s), color),
        ellipsoid(f'{name}Head', (0.048 * s, 0.042 * s, 0.042 * s), (0, -0.006 * s, 0.112 * s), color),
    ]
    for side in (-1, 1):
        parts.append(ellipsoid(f'{name}Ear{side}', (0.014 * s, 0.01 * s, 0.03 * s),
                               (side * 0.03 * s, 0, 0.155 * s), color, rot=(0, side * 25, 0), seg=12, rings=8))
        parts.append(ellipsoid(f'{name}Eye{side}', (0.006 * s,) * 3, (side * 0.016 * s, -0.045 * s, 0.118 * s), dark,
                               seg=8, rings=6))
    return attach(root, parts)


def sleeping_cat(name, loc, rot_z, fur, pale):
    """Chat roulé en boule qui dort, la queue ramenée devant le nez."""
    root = group(name, loc, rot_z)
    parts = [
        ellipsoid(f'{name}Body', (0.16, 0.115, 0.07), (0.0, 0.0, 0.065), fur),
        ellipsoid(f'{name}Haunch', (0.085, 0.095, 0.072), (0.085, 0.02, 0.07), fur),
        ellipsoid(f'{name}Head', (0.06, 0.056, 0.048), (-0.12, -0.055, 0.075), fur, rot=(0, 0, -25)),
        ellipsoid(f'{name}Muzzle', (0.024, 0.02, 0.016), (-0.15, -0.095, 0.06), pale, rot=(0, 0, -25)),
        tube(f'{name}Tail', [(0.15, 0.05, 0.05), (0.15, -0.07, 0.04), (0.04, -0.13, 0.035), (-0.08, -0.12, 0.03)],
             0.019, fur),
    ]
    for side in (-1, 1):
        parts.append(cone(f'{name}Ear{side}', 0.021, 0.002, 0.036, (-0.12 + side * 0.026, -0.04 + side * 0.012, 0.128),
                          fur, rot=(-12, side * 18, 0), verts=12))
    return attach(root, parts)


def manga_row(name, x0, x1, y, z, mats, rng, height=0.18, depth=0.13):
    """Rangée de mangas debout, tranches de couleurs."""
    x, k = x0, 0
    while x < x1 - 0.022:
        w = rng.uniform(0.015, 0.021)
        h = height * rng.uniform(0.97, 1.0)
        box(f'{name}{k}', (w, depth, h), (x + w / 2, y, z + h / 2), rng.choice(mats), bevel=0.0015)
        x += w + 0.0012
        k += 1


def manga_stack(name, x, y, z, mats, rng, count=5, rot_z=0.0):
    """Pile de mangas couchés."""
    for k in range(count):
        box(f'{name}{k}', (0.13, 0.18, 0.018), (x + rng.uniform(-0.006, 0.006), y + rng.uniform(-0.006, 0.006),
                                                 z + 0.009 + k * 0.019),
            rng.choice(mats), bevel=0.0015, rot=(0, 0, rot_z + rng.uniform(-6, 6)))


# ─── La pièce ────────────────────────────────────────────────────────────────

def room_materials():
    m = {}
    m['wall'] = add_noise_bump(principled('Wall', (0.235, 0.22, 0.26), rough=0.92), 140, 0.08)
    m['ceiling'] = ceiling_wood()
    m['tatami'] = tatami_material()
    m['heri'] = add_noise_bump(principled('Heri', (0.01, 0.008, 0.024), rough=0.6, sheen=0.6,
                                          sheen_tint=(0.6, 0.4, 1.0)), 420, 0.12)
    m['walnut'] = add_color_variation(principled('Walnut', (0.05, 0.026, 0.014), rough=0.4, coat=0.2),
                                      (0.04, 0.02, 0.011), (0.065, 0.034, 0.018), 9)
    m['oak'] = add_color_variation(principled('Oak', (0.26, 0.17, 0.095), rough=0.55),
                                   (0.22, 0.14, 0.08), (0.3, 0.2, 0.11), 7)
    m['keyaki'] = add_color_variation(principled('Keyaki', (0.16, 0.07, 0.03), rough=0.42, coat=0.3),
                                      (0.12, 0.05, 0.022), (0.2, 0.09, 0.04), 12)
    m['hinoki'] = principled('Hinoki', (0.66, 0.48, 0.28), rough=0.62)
    m['black'] = principled('Black', (0.008, 0.008, 0.01), rough=0.3)
    m['matte_black'] = principled('MatteBlack', (0.012, 0.011, 0.014), rough=0.7)
    m['iron'] = principled('Iron', (0.05, 0.05, 0.055), rough=0.45, metal=1.0)
    m['alu'] = principled('Alu', (0.5, 0.51, 0.53), rough=0.35, metal=1.0)
    m['dark_alu'] = principled('DarkAlu', (0.06, 0.055, 0.05), rough=0.4, metal=1.0)
    m['white'] = principled('White', (0.62, 0.62, 0.62), rough=0.4)
    m['plastic_white'] = principled('PlasticWhite', (0.7, 0.7, 0.7), rough=0.3, coat=0.3)
    m['gold'] = principled('Gold', (0.85, 0.6, 0.25), rough=0.3, metal=1.0)
    m['red'] = principled('Lacquer', (0.5, 0.02, 0.02), rough=0.3, coat=0.6)
    m['skin'] = principled('Skin', (0.75, 0.52, 0.42), rough=0.45)
    m['pot'] = principled('Pot', (0.06, 0.05, 0.06), rough=0.5)
    m['terracotta'] = principled('Terracotta', (0.32, 0.12, 0.06), rough=0.8)
    m['soil'] = principled('Soil', (0.02, 0.014, 0.01), rough=1.0)
    m['leaf'] = add_color_variation(principled('Leaf', (0.03, 0.12, 0.03), rough=0.45, coat=0.2),
                                    (0.02, 0.09, 0.025), (0.06, 0.16, 0.03), 18)
    m['blade'] = add_color_variation(principled('Blade', (0.02, 0.08, 0.035), rough=0.4, coat=0.3),
                                     (0.012, 0.05, 0.02), (0.07, 0.13, 0.05), 30)
    m['stem'] = principled('Stem', (0.04, 0.1, 0.03), rough=0.5)
    m['cable'] = principled('Cable', (0.01, 0.01, 0.012), rough=0.4)
    m['fabric_deep'] = add_noise_bump(principled('FabricDeep', (0.035, 0.02, 0.075), rough=0.95, sheen=0.9,
                                                 sheen_tint=(0.8, 0.6, 1.0)), 300, 0.08)
    m['fabric_pink'] = add_noise_bump(principled('FabricPink', (0.13, 0.022, 0.06), rough=0.95, sheen=0.9,
                                                 sheen_tint=(1.0, 0.7, 0.85)), 300, 0.08)
    m['fabric_mint'] = add_noise_bump(principled('FabricMint', (0.025, 0.11, 0.09), rough=0.95, sheen=0.8), 300, 0.08)
    m['curtain'] = add_noise_bump(principled('Curtain', (0.03, 0.008, 0.07), rough=0.9, sheen=0.8,
                                             sheen_tint=(0.7, 0.5, 1.0)), 160, 0.05)
    m['sheet'] = add_noise_bump(principled('Sheet', (0.3, 0.3, 0.33), rough=0.9, sheen=0.5), 200, 0.05)
    m['bin'] = add_noise_bump(principled('Bin', (0.2, 0.18, 0.16), rough=0.95, sheen=0.4), 250, 0.08)
    manga_tones = ((0.6, 0.58, 0.55), (0.55, 0.5, 0.42), vivid(MAGENTA, 0.35), vivid(MINT, 0.3), vivid(YELLOW, 0.45),
                   vivid(DEEP, 0.25), (0.03, 0.03, 0.04), (0.45, 0.08, 0.04), (0.06, 0.15, 0.4))
    m['manga'] = [principled(f'Manga{k}', c, rough=0.45) for k, c in enumerate(manga_tones)]
    m['hair'] = [principled(f'Hair{k}', c, rough=0.35, coat=0.4) for k, c in enumerate(
        (vivid(MAGENTA, 0.55), vivid(MINT, 0.5), vivid(YELLOW, 0.6), vivid(DEEP, 0.4), (0.6, 0.6, 0.65), (0.02, 0.02, 0.05)))]
    m['outfit'] = [principled(f'Outfit{k}', c, rough=0.4, coat=0.3) for k, c in enumerate(
        ((0.03, 0.03, 0.06), (0.6, 0.6, 0.62), vivid(DEEP, 0.3), vivid(MAGENTA, 0.4), (0.05, 0.12, 0.35)))]
    m['acrylic'] = principled('AcrylicBase', (0.02, 0.02, 0.03), rough=0.15, coat=1.0)
    # Voyants et sources visibles.
    m['led_warm'] = emissive('LedWarm', (1.0, 0.72, 0.42), 4.5)
    m['led_mint'] = emissive('LedMint', MINT_LIGHT, 3.5)
    m['led_pink'] = emissive('LedPink', PINK_LIGHT, 6.0)
    m['led_green'] = emissive('LedGreen', (0.2, 1.0, 0.35), 8.0)
    m['led_blue'] = emissive('LedBlue', (0.2, 0.45, 1.0), 8.0)
    m['bulb'] = emissive('FairyBulb', YELLOW_LIGHT, 7.0)
    return m


def floor_and_walls(m):
    """Coque de la pièce : tatamis bordés de heri, murs tapissés, plafond, plinthes."""
    box('Slab', (2 * W + 0.4, F - B + 0.4, 0.2), (0, (F + B) / 2, -0.155), m['matte_black'])
    rows, short = 5, (F - B) / 5
    long_ = 2 * short
    k = 0
    for r in range(rows):
        y = B + short * (r + 0.5)
        if r % 2 == 0:
            spans = [(-W + long_ * i, long_) for i in range(3)]
        else:
            spans = [(-W, short), (-W + short, long_), (-W + short + long_, long_), (W - short, short)]
        for x_start, length in spans:
            x = x_start + length / 2
            box(f'Tatami{k}', (length - 0.004, short - 0.004, 0.05), (x, y, -0.025), m['tatami'], bevel=0.006)
            # Les heri bordent les grands côtés.
            for side in (-1, 1):
                box(f'Heri{k}_{side}', (length - 0.006, 0.028, 0.004), (x, y + side * (short / 2 - 0.016), 0.001),
                    m['heri'])
            k += 1

    wall = m['wall']
    box('WallLeft', (0.2, F - B + 0.4, H + 0.4), (-W - 0.1, (F + B) / 2, H / 2), wall)
    box('WallRight', (0.2, F - B + 0.4, H + 0.4), (W + 0.1, (F + B) / 2, H / 2), wall)
    box('WallBack', (2 * W + 0.4, 0.2, H + 0.4), (0, B - 0.1, H / 2), wall)
    box('FrontWallL', (X0 + W + 0.2, T, H + 0.4), ((X0 - W - 0.2) / 2, F + T / 2, H / 2), wall)
    box('FrontWallR', (W + 0.2 - X1, T, H + 0.4), ((X1 + W + 0.2) / 2, F + T / 2, H / 2), wall)
    box('FrontWallTop', (X1 - X0, T, H + 0.2 - Z1), ((X0 + X1) / 2, F + T / 2, (Z1 + H + 0.2) / 2), wall)
    box('FrontWallLow', (X1 - X0, T, Z0 + 0.2), ((X0 + X1) / 2, F + T / 2, (Z0 - 0.2) / 2), wall)
    box('Ceiling', (2 * W + 0.4, F - B + 0.4, 0.1), (0, (F + B) / 2, H + 0.05), m['ceiling'])
    # Baguettes (saobuchi) en travers, tous les 45 cm.
    batten = principled('Saobuchi', (0.05, 0.028, 0.016), rough=0.6)
    y = B + 0.35
    while y < F - 0.1:
        box(f'Saobuchi{y:.2f}', (2 * W, 0.024, 0.022), (0, y, H - 0.011), batten)
        y += 0.45

    # Plinthes (habaki) et corniche fine (mawaribuchi) en bois sombre.
    for name, size, loc in (('L', (0.012, F - B, 0.06), (-W + 0.006, (F + B) / 2, 0.03)),
                            ('R', (0.012, F - B, 0.06), (W - 0.006, (F + B) / 2, 0.03)),
                            ('FL', (X0 + W, 0.012, 0.06), ((X0 - W) / 2, F - 0.006, 0.03)),
                            ('FR', (W - X1, 0.012, 0.06), ((X1 + W) / 2, F - 0.006, 0.03))):
        box(f'Habaki{name}', size, loc, m['walnut'])
    for name, size, loc in (('L', (0.025, F - B, 0.035), (-W + 0.0125, (F + B) / 2, H - 0.0175)),
                            ('R', (0.025, F - B, 0.035), (W - 0.0125, (F + B) / 2, H - 0.0175)),
                            ('F', (2 * W, 0.025, 0.035), (0, F - 0.0125, H - 0.0175))):
        box(f'Mawaribuchi{name}', size, loc, m['walnut'])

    # Plafonnier rond en veilleuse (le petit point orange des chambres japonaises), au-dessus du spectateur.
    cylinder('CeilingLamp', 0.3, 0.07, (0, 0.55, H - 0.035), m['plastic_white'], verts=48)
    cylinder('NightLight', 0.035, 0.004, (0, 0.55, H - 0.071), emissive('NightLight', (1.0, 0.42, 0.08), 6.0), verts=24)


def window_and_balcony(m):
    """Baie coulissante en aluminium, rideaux tirés, guirlande, balcon mouillé."""
    alu, glass = m['alu'], rain_glass('RainGlass')
    fw, yc = 0.045, F + T / 2
    box('WinFrameTop', (X1 - X0, T, fw), ((X0 + X1) / 2, yc, Z1 - fw / 2), alu)
    box('WinFrameSill', (X1 - X0, T, fw), ((X0 + X1) / 2, yc, Z0 + fw / 2), alu)
    box('WinFrameL', (fw, T, Z1 - Z0), (X0 + fw / 2, yc, (Z0 + Z1) / 2), alu)
    box('WinFrameR', (fw, T, Z1 - Z0), (X1 - fw / 2, yc, (Z0 + Z1) / 2), alu)
    xm = (X0 + X1) / 2
    for name, xa, xb, y in (('SashL', X0 + fw, xm + 0.02, F + 0.12), ('SashR', xm - 0.02, X1 - fw, F + 0.07)):
        s = 0.035
        box(f'{name}T', (xb - xa, 0.03, s), ((xa + xb) / 2, y, Z1 - fw - s / 2), alu)
        box(f'{name}B', (xb - xa, 0.03, s + 0.015), ((xa + xb) / 2, y, Z0 + fw + (s + 0.015) / 2), alu)
        box(f'{name}L', (s, 0.03, Z1 - Z0 - 2 * fw), (xa + s / 2, y, (Z0 + Z1) / 2), alu)
        box(f'{name}R', (s, 0.03, Z1 - Z0 - 2 * fw), (xb - s / 2, y, (Z0 + Z1) / 2), alu)
        gx0, gx1, gz0, gz1 = xa + s, xb - s, Z0 + fw + s + 0.015, Z1 - fw - s
        quad(f'{name}Glass', [(gx0, y, gz1), (gx1, y, gz1), (gx1, y, gz0), (gx0, y, gz0)], glass)
    box('WinLock', (0.02, 0.025, 0.05), (xm + 0.005, F + 0.045, 1.0), alu, bevel=0.004)

    # Rideaux tirés de chaque côté, sur une tringle.
    folded_curtain('CurtainL', -W + 0.03, X0 + 0.1, F - 0.11, 0.03, 2.33, m['curtain'], wave=0.075, depth=0.05)
    folded_curtain('CurtainR', X1 - 0.08, X1 + 0.2, F - 0.11, 0.03, 2.33, m['curtain'], wave=0.075, depth=0.05)
    box('CurtainRail', (X1 + 0.32 + W, 0.03, 0.028), ((X1 + 0.3 - W) / 2, F - 0.11, 2.36), m['white'], bevel=0.004)
    # Teru teru bōzu suspendu à la tringle : on espère que la pluie s'arrête.
    doll = principled('TeruTeru', (0.55, 0.55, 0.58), rough=0.9, sheen=0.5)
    tx, ty = X1 - 0.42, F - 0.11
    tube('TeruString', [(tx, ty, 2.345), (tx, ty, 2.02)], 0.0015, m['cable'], poly=True)
    ellipsoid('TeruHead', (0.045, 0.045, 0.045), (tx, ty, 1.985), doll, seg=20, rings=10)
    cone('TeruCloth', 0.075, 0.03, 0.11, (tx, ty, 1.905), doll, verts=24)
    torus('TeruTie', 0.031, 0.004, (tx, ty, 1.948), m['red'], seg=24, ring=6)
    hooks = [(-W + 0.05, F - 0.08, 2.34), (-2.0, F - 0.08, 2.34), (-1.3, F - 0.08, 2.34), (-0.6, F - 0.03, 2.36),
             (0.25, F - 0.03, 2.36), (1.05, F - 0.03, 2.36)]
    path = catenary(hooks, 0.13)
    tube('FairyWire', path, 0.0012, m['cable'], poly=True)
    beads('FairyBulbs', [tuple(p - Vector((0, 0, 0.012))) for p, _ in resample(path, 0.085)], 0.008, m['bulb'])

    # Balcon : dalle mouillée (flaques qui reflètent les néons), garde-corps à barreaux.
    yb0, yb1 = F + T, F + T + 1.3
    wet = principled('WetConcrete', (0.05, 0.047, 0.052), rough=0.4)
    tree = wet.node_tree
    puddles = tree.nodes.new('ShaderNodeTexNoise')
    puddles.inputs['Scale'].default_value = 2.5
    remap = tree.nodes.new('ShaderNodeMapRange')
    remap.inputs['From Min'].default_value = 0.5
    remap.inputs['From Max'].default_value = 0.56
    remap.inputs['To Min'].default_value = 0.45
    remap.inputs['To Max'].default_value = 0.04
    tree.links.new(puddles.outputs['Fac'], remap.inputs['Value'])
    tree.links.new(remap.outputs['Result'], bsdf_of(wet).inputs['Roughness'])
    box('Balcony', (X1 - X0 + 5.0, yb1 - yb0, 0.2), ((X0 + X1) / 2, (yb0 + yb1) / 2, -0.22), wet)
    rail_y = yb1 - 0.06
    rail_x0, rail_x1 = X0 - 2.5, X1 + 2.5
    box('RailTop', (rail_x1 - rail_x0, 0.05, 0.04), ((rail_x0 + rail_x1) / 2, rail_y, 1.0), m['dark_alu'], bevel=0.008)
    box('RailLow', (rail_x1 - rail_x0, 0.03, 0.03), ((rail_x0 + rail_x1) / 2, rail_y, 0.0), m['dark_alu'])
    x = rail_x0
    while x <= rail_x1:
        cylinder(f'RailBar{x:.2f}', 0.009, 1.12, (x, rail_y, 0.44), m['dark_alu'], verts=10)
        x += 0.12
    # Cloison de secours entre balcons, unité extérieure de clim, pot.
    box('BalconyPanel', (0.03, yb1 - yb0, 1.9), (-3.75, (yb0 + yb1) / 2, 0.83), principled(
        'Panel', (0.22, 0.21, 0.22), rough=0.6))
    unit = principled('AcUnit', (0.42, 0.42, 0.4), rough=0.5)
    box('AcOutdoor', (0.78, 0.29, 0.56), (-2.35, yb0 + 0.3, 0.16), unit, bevel=0.015)
    cylinder('AcFan', 0.2, 0.02, (-2.48, yb0 + 0.15, 0.17), m['matte_black'], rot=(90, 0, 0), verts=32)
    torus('AcGrille', 0.2, 0.01, (-2.48, yb0 + 0.14, 0.17), m['dark_alu'], rot=(90, 0, 0))


def city():
    """Ville de néons vue par la baie : quatre plans d'immeubles, enseignes, ligne d'horizon.

    La baie ne montre qu'une vingtaine de degrés (de -39° à -21° vers la gauche) :
    tout est placé dans ce cône, du plus proche (l'autre côté de la rue, ~20 m) au
    plus loin (~600 m), de plus en plus voilé. Les toits restent assez bas pour
    laisser voir le ciel rose au-dessus de la ligne d'horizon.
    """
    rng = random.Random(23)
    warm_d, pinkish, mintish = (1.0, 0.5, 0.2), (1.0, 0.36, 0.7), (0.45, 1.0, 0.82)
    near = facade('FacadeNear', (0.014, 0.011, 0.017), 1.45, 3.3, 0.55, 1.5,
                  ((0.0, warm_d), (0.38, WARM), (0.62, COOL), (0.86, pinkish), (0.95, mintish)),
                  win=(0.24, 0.76, 0.32, 0.8))
    offices = facade('FacadeOffice', (0.015, 0.013, 0.02), 1.4, 3.8, 0.68, 1.9,
                     ((0.0, COOL), (0.58, TUBE), (0.88, WARM)), win=(0.1, 0.9, 0.26, 0.84))
    homes = facade('FacadeHomes', (0.016, 0.012, 0.016), 1.8, 2.9, 0.45, 1.3,
                   ((0.0, warm_d), (0.5, WARM), (0.82, COOL)), win=(0.25, 0.75, 0.34, 0.8))
    far = facade('FacadeFar', (0.012, 0.01, 0.018), 1.8, 4.0, 0.45, 2.2, ((0.0, COOL), (0.55, WARM)),
                 win=(0.15, 0.85, 0.3, 0.8))

    def building(name, x0, x1, y0, y1, top, material):
        return box(name, (x1 - x0, y1 - y0, top - STREET), ((x0 + x1) / 2, (y0 + y1) / 2, (top + STREET) / 2),
                   material)

    blocks = [
        # De l'autre côté de la rue (~20 m) : toits à hauteur d'œil.
        ('A', -16.5, -10.9, 16.5, 23.5, 4.0, near), ('B', -10.6, -7.6, 17.0, 24.0, -3.0, homes),
        ('C', -7.3, -2.8, 16.8, 24.0, 0.5, near),
        # Deuxième rang (~40 m).
        ('D', -27.5, -22.0, 33.0, 44.0, 9.0, offices), ('E', -21.5, -17.0, 34.0, 42.0, 5.0, homes),
        ('F', -16.5, -12.5, 33.0, 41.0, 8.0, near), ('G', -12.0, -8.0, 35.0, 43.0, 3.0, offices),
        # Troisième rang (~75 m).
        ('H', -52.0, -42.0, 62.0, 80.0, 13.0, offices), ('I', -41.0, -34.0, 66.0, 78.0, 12.0, near),
        ('J', -33.0, -26.0, 60.0, 74.0, 14.0, offices), ('K', -25.0, -19.0, 64.0, 76.0, 10.0, near),
    ]
    for name, x0, x1, y0, y1, top, material in blocks:
        building(f'Bldg{name}', x0, x1, y0, y1, top, material)
    red = glow((1.0, 0.04, 0.02), 30.0)
    # Tours au loin, puis silhouettes de la ligne d'horizon.
    for layer, (y0, x_from, x_to, w_rng, top_rng, tall, depth, gaps) in enumerate((
            (150.0, -125.0, -48.0, (10, 22), (15, 40), (55, 80), 22.0, (1.0, 8.0)),
            (430.0, -360.0, -140.0, (22, 50), (25, 70), (110, 170), 50.0, (4.0, 28.0)))):
        x = x_from
        while x < x_to:
            w = rng.uniform(*w_rng)
            # Surtout des toits bas, et de loin en loin une tour qui dépasse dans le ciel.
            top = rng.uniform(*(tall if rng.random() < 0.28 else top_rng))
            y = y0 + rng.uniform(0, 60 if layer == 0 else 160)
            building(f'Tower{layer}_{x:.0f}', x, x + w, y, y + depth, top, far if layer else offices)
            if top > tall[0] - 1:
                # Feux d'obstacle rouges en haut des tours.
                beads(f'Aviation{layer}_{x:.0f}', [(x + 1, y + 1, top + 0.6), (x + w - 1, y + 1, top + 0.6)],
                      0.5 if layer == 0 else 1.3, red)
            x += w + rng.uniform(*gaps)

    # Sol de la ville : un tapis de petites lumières, noyé dans le voile.
    ground = principled('CityGround', (0.01, 0.008, 0.012), rough=0.9)
    tree = ground.node_tree
    coords = tree.nodes.new('ShaderNodeTexCoord')
    dots = tree.nodes.new('ShaderNodeTexVoronoi')
    dots.inputs['Scale'].default_value = 0.08
    tree.links.new(coords.outputs['Object'], dots.inputs['Vector'])
    spark = node_math(tree, 'LESS_THAN', dots.outputs['Distance'], 0.08)
    tree.links.new(scale_color(tree, dots.outputs['Color'], spark), bsdf_of(ground).inputs['Emission Color'])
    bsdf_of(ground).inputs['Emission Strength'].default_value = 3.0
    add_fog(ground)
    box('CityGround', (1400, 1400, 0.5), (-200, 600, STREET - 0.25), ground)

    ink = add_fog(principled('SignInk', (0.008, 0.006, 0.012), rough=0.5))
    dark_text = add_fog(principled('SignText', (0.01, 0.008, 0.012), rough=0.6))
    # A : grande enseigne verticale « 映画館 » (cinéma) qui dépasse du toit, néon rose cerclé de menthe.
    sx, sy, s_lo, s_hi = -11.2, 16.32, -5.0, 9.5
    box('SignA', (1.7, 0.3, s_hi - s_lo), (sx, sy, (s_lo + s_hi) / 2), ink)
    for k, ch in enumerate('映画館'):
        jp_text(f'SignA{k}', ch, (sx, sy - 0.17, s_hi - 2.3 - k * 3.6), (90, 0, 0), 2.6, glow(PINK_LIGHT, 6.0),
                fit=(1.35, 3.1))
    for name, size, loc in (('L', (0.09, 0.1, s_hi - s_lo), (sx - 0.8, sy - 0.17, (s_lo + s_hi) / 2)),
                            ('R', (0.09, 0.1, s_hi - s_lo), (sx + 0.8, sy - 0.17, (s_lo + s_hi) / 2)),
                            ('T', (1.7, 0.1, 0.09), (sx, sy - 0.17, s_hi - 0.05)),
                            ('B', (1.7, 0.1, 0.09), (sx, sy - 0.17, s_lo + 0.05))):
        box(f'SignAFrame{name}', size, loc, glow(MINT_LIGHT, 4.5))
    # Petites enseignes empilées au coin de A, tournées de biais vers la rue (et vers nous).
    words = ('カラオケ', 'ラーメン', '居酒屋', 'マンガ', '24時')
    styles = ((COOL, 3.6, dark_text), (YELLOW_LIGHT, 3.2, dark_text), (PINK_LIGHT, 3.6, None),
              (MINT_LIGHT, 3.2, dark_text), ((1.0, 0.95, 0.9), 3.6, dark_text))
    turn = Matrix.Rotation(math.radians(-30), 3, 'Z')
    facing = turn @ Vector((0, -1, 0))
    for k, word in enumerate(words):
        z = -2.4 + k * 1.3
        bg, strength, text_mat = styles[k]
        center = Vector((-10.75, 17.3, z))
        box(f'Kanban{k}', (1.15, 0.2, 1.1), center, glow(bg, strength), rot=(0, 0, -30))
        jp_text(f'KanbanText{k}', word, center + facing * 0.11, (90, 0, -30), 0.5,
                text_mat or glow((1.0, 0.95, 0.98), 6.0), fit=(1.0, 0.9))
    # B : panneau publicitaire sur le toit, dégradé violet → rose → jaune, texte « 夜更かし ».
    box('BillboardB', (3.0, 0.2, 2.1), (-9.1, 17.5, -1.3), gradient_glow(
        'BillboardB', ((0.0, vivid(DEEP)), (0.6, PINK_LIGHT), (1.0, YELLOW_LIGHT)), 2.6))
    jp_text('BillboardBText', '夜更かし', (-9.1, 17.37, -1.15), (90, 0, 0), 0.6, glow((1.0, 1.0, 1.0), 6.0),
            fit=(2.5, 0.85))
    for k, x in enumerate((-10.3, -7.9)):
        box(f'BillboardLeg{k}', (0.1, 0.1, 1.0), (x, 17.6, -2.8), ink)
    # C : lettres sur le toit et bandeau jaune.
    jp_text('RoofC', 'ゲーム', (-5.9, 17.3, 1.45), (90, 0, 0), 1.0, glow(MINT_LIGHT, 5.0), extrude=0.1,
            fit=(2.6, 1.0))
    box('BandC', (4.2, 0.2, 0.8), (-5.05, 16.7, -1.0), glow(YELLOW_LIGHT, 3.0))
    jp_text('BandCText', '焼鳥', (-6.2, 16.58, -1.0), (90, 0, 0), 0.6, dark_text, fit=(1.6, 0.65))
    # Deuxième rang : écran géant, enseigne d'hôtel, bandeau rose.
    box('ScreenD', (4.6, 0.3, 4.2), (-24.8, 32.8, 6.2), gradient_glow(
        'ScreenD', ((0.0, vivid(DEEP)), (0.5, MINT_LIGHT), (1.0, COOL)), 2.4, axis='X'))
    jp_text('ScreenDText', '新作', (-24.8, 32.62, 6.3), (90, 0, 0), 1.2, glow(PINK_LIGHT, 7.0), fit=(3.4, 2.2))
    box('SignF', (1.0, 0.3, 5.2), (-13.2, 32.8, 6.0), glow(YELLOW_LIGHT, 3.4))
    for k, ch in enumerate('ホテル'):
        jp_text(f'SignF{k}', ch, (-13.2, 32.62, 7.6 - k * 1.6), (90, 0, 0), 0.8, dark_text, fit=(0.8, 1.4))
    box('BandG', (3.6, 0.3, 0.8), (-10.0, 34.8, 1.8), glow(PINK_LIGHT, 3.4))
    # Bordures lumineuses sur quelques toits.
    for name, x0, x1, y, z, color in (('E', -21.5, -17.0, 33.95, 5.1, MINT_LIGHT), ('I', -41.0, -34.0, 65.9, 12.1, PINK_LIGHT),
                                      ('K', -25.0, -19.0, 63.9, 10.1, MINT_LIGHT), ('G', -12.0, -8.0, 34.9, 3.1, PINK_LIGHT),
                                      ('D', -27.5, -22.0, 32.95, 9.1, PINK_LIGHT)):
        box(f'Edge{name}', (x1 - x0, 0.15, 0.2), ((x0 + x1) / 2, y, z), glow(color, 5.0))
    # Château d'eau et clims sur le toit de C, en silhouette.
    cylinder('TankC', 0.9, 1.6, (-3.6, 19.5, 1.3), ink, verts=24)
    for k in range(3):
        box(f'RoofUnitC{k}', (0.9, 0.7, 0.7), (-4.4 + k * 1.1, 21.0, 0.85), ink)


def tv_wall(m, frames):
    """Meuble bas en noyer, télé de 70 pouces sur pied, barre de son, console, rétroéclairage rose."""
    wood, black = m['walnut'], m['black']
    y0, y1, legs, top = 2.76, 3.18, 0.06, 0.42
    yc, t = (y0 + y1) / 2, 0.025
    box('CabTop', (1.8, y1 - y0, t), (0, yc, top - t / 2), wood, bevel=0.004)
    box('CabBottom', (1.8, y1 - y0, t), (0, yc, legs + t / 2), wood, bevel=0.003)
    for x in (-0.9 + t / 2, 0.9 - t / 2, -0.3, 0.3):
        box(f'CabSide{x:.2f}', (t, y1 - y0, top - legs), (x, yc, (top + legs) / 2), wood, bevel=0.003)
    box('CabBack', (1.8, 0.012, top - legs), (0, y1 - 0.006, (top + legs) / 2), wood)
    for side in (-1, 1):
        xa, xb = (-0.9 + t, -0.3 - t / 2) if side < 0 else (0.3 + t / 2, 0.9 - t)
        box(f'CabDoor{side}', (xb - xa - 0.006, 0.02, top - legs - 2 * t - 0.006),
            ((xa + xb) / 2, y0 + 0.01, (top + legs) / 2), wood, bevel=0.003)
        box(f'CabGroove{side}', (xb - xa - 0.06, 0.004, 0.012), ((xa + xb) / 2, y0 - 0.001, top - t - 0.03), black)
        for k, y in enumerate((y0 + 0.06, y1 - 0.06)):
            cylinder(f'CabLeg{side}{k}', 0.018, legs, (side * 0.8, y, legs / 2), black, verts=16)
    # Compartiment ouvert : console et box internet aux voyants.
    box('Console', (0.36, 0.24, 0.085), (-0.05, yc + 0.02, legs + t + 0.0425), m['plastic_white'], bevel=0.02)
    box('ConsoleBand', (0.362, 0.08, 0.02), (-0.05, yc + 0.02, legs + t + 0.045), black)
    box('Router', (0.16, 0.12, 0.035), (0.17, yc + 0.03, legs + t + 0.0175), black, bevel=0.006)
    beads('RouterLeds', [(0.12 + k * 0.022, yc - 0.031, legs + t + 0.026) for k in range(4)], 0.003, m['led_green'])
    beads('ConsoleLed', [(-0.2, yc - 0.101, legs + t + 0.03)], 0.003, m['led_blue'])

    # La télé : l'écran est une surface blanche lumineuse, le site y pose l'image du n°1.
    screen_w = 1.55
    screen_h = screen_w * 9 / 16
    zc, sy = 0.97, 2.99
    corners = [(-screen_w / 2, sy, zc + screen_h / 2), (screen_w / 2, sy, zc + screen_h / 2),
               (screen_w / 2, sy, zc - screen_h / 2), (-screen_w / 2, sy, zc - screen_h / 2)]
    quad('Screen', corners, emissive('Screen', (0.86, 0.9, 1.0), 2.8))
    frames['screen'] = corners
    box('TvBody', (screen_w + 0.026, 0.045, screen_h + 0.026), (0, sy + 0.0235, zc), black, bevel=0.004)
    box('TvStandFoot', (0.42, 0.24, 0.012), (0, 3.03, top + 0.006), black, bevel=0.003)
    box('TvStandNeck', (0.08, 0.03, 0.12), (0, 3.04, top + 0.06), black)
    # Rétroéclairage rose : bande lumineuse au dos, cachée par la télé.
    box('TvBias', (1.3, 0.004, 0.62), (0, sy + 0.05, zc), emissive('TvBias', PINK_LIGHT, 14.0))
    box('Soundbar', (0.95, 0.09, 0.065), (0, 2.85, top + 0.0325), m['matte_black'], bevel=0.01)


def kotatsu(m, rng):
    """Kotatsu : couette écossaise, plateau en bois clair (mandarines, thé, ramen, chips, manette), coussins, chat."""
    cx, cy, top = 0.0, 1.08, 0.4
    quilt = plaid_material('Quilt', (0.025, 0.01, 0.05), (0.085, 0.016, 0.055), (0.05, 0.11, 0.095))
    n, half, plateau, qz = 72, 1.0, 0.44, 0.382
    phase = [rng.uniform(0, 6.28) for _ in range(3)]
    verts, faces = [], []
    for j in range(n + 1):
        for i in range(n + 1):
            x = -half + 2 * half * i / n
            y = -half + 2 * half * j / n
            d = math.hypot(max(abs(x) - plateau, 0.0), max(abs(y) - plateau, 0.0))
            k = min(d / 0.26, 1.0)
            z = 0.028 + (qz - 0.028) * 0.5 * (1 + math.cos(math.pi * k))
            # Plis tout autour du cadre, plus marqués dans la chute.
            theta = math.atan2(y, x)
            fold = 0.5 * math.sin(theta * 11 + phase[0]) + 0.5 * math.sin(theta * 5 + phase[1])
            z += 0.02 * fold * math.sin(math.pi * k) + 0.006 * math.sin(x * 9 + phase[2]) * math.sin(y * 7)
            verts.append((cx + x, cy + y, max(z, 0.014)))
    for j in range(n):
        for i in range(n):
            a = j * (n + 1) + i
            faces.append((a, a + 1, a + n + 2, a + n + 1))
    mesh = bpy.data.meshes.new(PREFIX + 'Quilt')
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + 'Quilt', mesh))
    obj.data.materials.append(quilt)
    solid = obj.modifiers.new('Solid', 'SOLIDIFY')
    solid.thickness = 0.03
    solid.offset = -1
    sub = obj.modifiers.new('Smooth', 'SUBSURF')
    sub.levels = sub.render_levels = 1

    # Plateau en bois clair, mat : le reflet de l'écran s'y étale sans former d'image.
    board = wood('KotatsuWood', (0.3, 0.19, 0.11), (0.22, 0.13, 0.072), rough=0.5, scale=15.0)
    box('KotatsuTop', (0.86, 0.86, 0.032), (cx, cy, top), board, bevel=0.008)
    surface = top + 0.016
    # Bol de mandarines.
    bowl = principled('Bowl', (0.02, 0.025, 0.06), rough=0.25, coat=0.8)
    bx, by = 0.17, cy + 0.12
    cone('Bowl', 0.07, 0.115, 0.055, (bx, by, surface + 0.0275), bowl, verts=40)
    mikan = add_noise_bump(principled('Mikan', (0.9, 0.22, 0.01), rough=0.45, coat=0.2), 400, 0.25)
    for k, (dx, dy, dz) in enumerate(((0.0, 0.0, 0.07), (0.045, 0.03, 0.06), (-0.045, 0.025, 0.06),
                                       (0.02, -0.045, 0.06), (-0.025, -0.035, 0.064), (0.0, 0.0, 0.11))):
        r = 0.034 if k < 5 else 0.032
        ellipsoid(f'Mikan{k}', (r, r, r * 0.86), (bx + dx, by + dy, surface + dz), mikan, seg=20, rings=12)
    ellipsoid('MikanLeaf', (0.012, 0.022, 0.003), (bx + 0.01, by, surface + 0.141), m['leaf'], rot=(20, 0, 35),
              seg=10, rings=6)
    ellipsoid('MikanLoose', (0.034, 0.034, 0.029), (0.33, cy - 0.2, surface + 0.029), mikan, seg=20, rings=12)
    # Deux tasses à thé (yunomi).
    cup = add_noise_bump(principled('Yunomi', (0.16, 0.2, 0.24), rough=0.35, coat=0.5), 90, 0.2)
    tea = principled('Tea', (0.08, 0.1, 0.01), rough=0.05)
    for k, (x, y) in enumerate(((-0.22, cy - 0.12), (-0.05, cy + 0.27))):
        cone(f'Yunomi{k}', 0.03, 0.036, 0.085, (x, y, surface + 0.0425), cup, verts=28)
        cylinder(f'Tea{k}', 0.031, 0.002, (x, y, surface + 0.078), tea, verts=24)
    # Ramen instantané du soir, baguettes posées sur le couvercle.
    paper_cup = principled('CupNoodle', (0.6, 0.58, 0.55), rough=0.5)
    band = principled('CupBand', (0.32, 0.02, 0.1), rough=0.4)
    rx, ry = 0.03, cy - 0.24
    cone('CupRamen', 0.042, 0.053, 0.1, (rx, ry, surface + 0.05), paper_cup, verts=32)
    cone('CupRamenBand', 0.0475, 0.0505, 0.03, (rx, ry, surface + 0.06), band, verts=32)
    cylinder('CupRamenLid', 0.056, 0.003, (rx + 0.004, ry - 0.004, surface + 0.102), m['alu'], verts=32)
    for k, dx in enumerate((-0.012, 0.012)):
        cylinder(f'Chopstick{k}', 0.0035, 0.22, (rx + dx, ry + 0.01, surface + 0.108), m['hinoki'], rot=(0, 90, 12 + k * 4),
                 verts=8)
    # Sachet de chips entamé.
    bag = principled('ChipsBag', vivid(YELLOW, 0.55), rough=0.35, coat=0.2)
    # Haut du sachet rouge, bas jaune.
    tree = bag.node_tree
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(tree.nodes.new('ShaderNodeTexCoord').outputs['Object'], split.inputs['Vector'])
    tree.links.new(mix_color(tree, node_math(tree, 'GREATER_THAN', split.outputs['Y'], 0.035), vivid(YELLOW, 0.55),
                             (0.5, 0.025, 0.03)), bsdf_of(bag).inputs['Base Color'])
    cushion('ChipsBag', (0.12, 0.17), 0.035, (0.31, cy - 0.06, surface), bag, rot_z=20, seed=5, n=16)
    chip = principled('Chip', (0.55, 0.36, 0.1), rough=0.6)
    for k, (dx, dy, a) in enumerate(((-0.09, -0.2, 10), (-0.06, -0.245, 70), (-0.12, -0.25, 130))):
        ellipsoid(f'Chip{k}', (0.02, 0.016, 0.003), (0.31 + dx, cy + dy, surface + 0.004), chip, rot=(8, 0, a),
                  seg=12, rings=6)
    # Manette de jeu, télécommande, téléphone retourné.
    pad = group('Gamepad', (-0.24, cy + 0.12, surface), 28)
    attach(pad, [box('PadBody', (0.15, 0.065, 0.03), (0, 0, 0.015), m['matte_black'], bevel=0.012),
                 ellipsoid('PadGripL', (0.028, 0.04, 0.02), (-0.055, -0.03, 0.018), m['matte_black']),
                 ellipsoid('PadGripR', (0.028, 0.04, 0.02), (0.055, -0.03, 0.018), m['matte_black']),
                 box('PadLight', (0.05, 0.004, 0.004), (0, 0.033, 0.026), m['led_pink'])])
    box('Remote', (0.045, 0.17, 0.02), (0.33, cy + 0.27, surface + 0.01), m['matte_black'], bevel=0.008, rot=(0, 0, -12))
    box('Phone', (0.075, 0.155, 0.009), (-0.3, cy - 0.3, surface + 0.0045), principled(
        'PhoneCase', (0.09, 0.03, 0.14), rough=0.35, coat=0.5), bevel=0.006, rot=(0, 0, 18))
    tube('PadCable', [(-0.22, cy + 0.16, surface + 0.02), (-0.12, cy + 0.24, surface + 0.005),
                      (0.0, cy + 0.37, surface + 0.003), (0.06, cy + 0.48, 0.39), (0.09, cy + 0.58, 0.22),
                      (0.12, cy + 0.68, 0.06), (0.18, cy + 0.92, 0.04), (0.15, 2.3, 0.004), (0.05, 2.74, 0.004)],
         0.0025, m['cable'])

    # Zabutons : un de chaque côté de la kotatsu, un près de la baie.
    for k, (x, y, rot, fabric) in enumerate(((-1.17, cy - 0.05, 7, m['fabric_pink']), (1.16, cy - 0.12, -5, m['fabric_deep']),
                                            (-1.85, 2.25, 18, m['fabric_mint']))):
        cushion(f'Zabuton{k}', (0.56, 0.6), 0.095, (x, y, 0.0), fabric, rot_z=rot, seed=k)
        ellipsoid(f'ZabutonTuft{k}', (0.014, 0.014, 0.008), (x, y, 0.066), fabric, seg=10, rings=6)
    # Le chat dort sur le coussin de droite.
    sleeping_cat('Cat', (1.15, cy - 0.1, 0.07), -50, tabby(), principled('CatPale', (0.6, 0.45, 0.32), rough=0.85,
                                                                           sheen=1.0))


def posters(m, frames):
    """Quatre affiches 2:3 en cadres alu noir, éclairées par des spots sur rail ; plaquette en hinoki dessous."""
    paper = principled('PosterPaper', (0.8, 0.79, 0.77), rough=0.6, emission=(1.0, 0.96, 0.9), strength=0.9)
    frame = principled('FrameAlu', (0.02, 0.02, 0.022), rough=0.35, metal=0.6)
    plate = principled('PlateHinoki', (0.75, 0.56, 0.34), rough=0.6, emission=(1.0, 0.82, 0.58), strength=0.25)
    gap, lip = 0.012, 0.025
    # Rangs : la visite va de l'écran au n°2 tout à gauche, puis balaie vers la droite.
    for side, cy, rank in ((-1, 1.2, 2), (-1, 2.4, 3), (1, 2.4, 4), (1, 1.2, 5)):
        corners = side_wall_rect(side, side * (W - 0.027), cy, PZ, PW, PH)
        quad(f'Poster{rank}', corners, paper)
        frames[f'poster{rank}'] = corners
        # Fond du cadre derrière l'affiche ; baguette tout autour, jamais devant.
        box(f'PosterBack{rank}', (0.022, PW + 0.07, PH + 0.07), (side * (W - 0.011), cy, PZ), frame, bevel=0.004)
        bx = side * (W - 0.028)
        out_w = PW / 2 + gap + lip / 2
        out_h = PH / 2 + gap + lip / 2
        for name, size, off in (('T', (0.012, PW + 2 * gap + 2 * lip, lip), (0, out_h)),
                                ('B', (0.012, PW + 2 * gap + 2 * lip, lip), (0, -out_h)),
                                ('L', (0.012, lip, PH + 2 * gap), (out_w, 0)),
                                ('R', (0.012, lip, PH + 2 * gap), (-out_w, 0))):
            box(f'PosterLip{rank}{name}', size, (bx, cy + off[0], PZ + off[1]), frame, bevel=0.003)
        # Plaquette en hinoki : le site y grave le rang.
        plate_z = PZ - PH / 2 - gap - lip - 0.055
        box(f'Plate{rank}', (0.012, 0.34, 0.08), (side * (W - 0.01), cy, plate_z), plate, bevel=0.003)
        frames[f'plate{rank}'] = side_wall_rect(side, side * (W - 0.0168), cy, plate_z, 0.32, 0.064)
        # Spot sur rail au plafond, tourné vers l'affiche.
        spot = Vector((side * (W - 0.72), cy, H - 0.13))
        target = Vector((side * (W - 0.02), cy, PZ - 0.08))
        aim = (target - spot).normalized()
        head = cylinder(f'SpotHead{rank}', 0.032, 0.1, spot, m['black'], verts=20)
        head.rotation_euler = aim.to_track_quat('Z', 'Y').to_euler()
        box(f'SpotStem{rank}', (0.012, 0.012, 0.1), (spot.x, spot.y, H - 0.065), m['black'])
        spot_light(f'PosterSpot{rank}', spot + aim * 0.06, target, 16.0, 30, 0.6, (1.0, 0.9, 0.78), 0.025)
    for side in (-1, 1):
        box(f'TrackRail{side}', (0.035, 2.4, 0.028), (side * (W - 0.72), 1.8, H - 0.036), m['black'])


def figure_shelf(m, rng):
    """Étagère à cases (4 × 4) dans le coin droit : figurines, mangas, plantes, petites LED."""
    oak = m['oak']
    width, t_o, t_i, n = 1.47, 0.045, 0.015, 4
    cell = (width - 2 * t_o - (n - 1) * t_i) / n
    x0, yf, yb = 1.33, 2.81, 3.19
    x1, yc = x0 + width, (yf + yb) / 2
    box('ShelfTop', (width, yb - yf, t_o), ((x0 + x1) / 2, yc, width - t_o / 2), oak, bevel=0.003)
    box('ShelfFloor', (width, yb - yf, t_o), ((x0 + x1) / 2, yc, t_o / 2), oak, bevel=0.003)
    box('ShelfLeft', (t_o, yb - yf, width), (x0 + t_o / 2, yc, width / 2), oak, bevel=0.003)
    box('ShelfRight', (t_o, yb - yf, width), (x1 - t_o / 2, yc, width / 2), oak, bevel=0.003)
    box('ShelfBack', (width - 2 * t_o, 0.006, width - 2 * t_o), ((x0 + x1) / 2, yb - 0.003, width / 2),
        principled('ShelfBack', (0.05, 0.035, 0.04), rough=0.7))
    for k in range(1, n):
        box(f'ShelfV{k}', (t_i, yb - yf - 0.006, width - 2 * t_o),
            (x0 + t_o + k * cell + (k - 0.5) * t_i, yc, width / 2), oak)
        box(f'ShelfH{k}', (width - 2 * t_o, yb - yf - 0.006, t_i),
            ((x0 + x1) / 2, yc, t_o + k * cell + (k - 0.5) * t_i), oak)

    def cell_at(c, r):
        return x0 + t_o + c * (cell + t_i) + cell / 2, t_o + r * (cell + t_i)

    hair, outfit, skin = m['hair'], m['outfit'], m['skin']
    front = yf + 0.12
    for (c, r) in ((0, 3), (2, 2), (1, 1), (3, 1), (2, 3), (1, 0), (3, 0), (3, 2)):
        x, z = cell_at(c, r)
        box(f'CellLed{c}{r}', (cell - 0.04, 0.012, 0.004), (x, yf + 0.03, z + cell - 0.004),
            m['led_warm'] if (c + r) % 2 else m['led_mint'])
    x, z = cell_at(0, 3)
    chibi('FigA', (x - 0.06, front, z), hair[0], outfit[0], skin, m['acrylic'], rot_z=10, s=1.1, twin=True)
    chibi('FigB', (x + 0.07, front + 0.03, z), hair[1], outfit[1], skin, m['acrylic'], rot_z=-12, s=1.0)
    x, z = cell_at(1, 3)
    manga_row('MangaA', x - cell / 2 + 0.005, x + cell / 2 - 0.005, yf + 0.11, z, m['manga'], rng)
    x, z = cell_at(2, 3)
    mecha('Mecha', (x, front, z), m['plastic_white'], m['hair'][0], outfit[4], m['gold'], rot_z=-8, s=1.15)
    x, z = cell_at(3, 3)
    blade_plant('ShelfPlant', (x, front + 0.04, z), m['terracotta'], m['soil'], m['blade'], rng, height=0.22,
                blades=7, pot_r=0.055)
    x, z = cell_at(0, 2)
    manga_row('MangaB', x - cell / 2 + 0.005, x + cell / 2 - 0.08, yf + 0.11, z, m['manga'], rng)
    box('MangaLean', (0.02, 0.13, 0.18), (x + cell / 2 - 0.06, yf + 0.11, z + 0.088), m['manga'][2], rot=(0, -18, 0))
    x, z = cell_at(1, 2)
    daruma('Daruma', (x - 0.07, front, z), m['red'], m['white'], m['black'], rot_z=8, s=1.0)
    maneki('Neko', (x + 0.07, front + 0.01, z), m['plastic_white'], m['red'], m['gold'], rot_z=-14, s=1.05)
    x, z = cell_at(2, 2)
    chibi('FigC', (x - 0.08, front, z), hair[2], outfit[2], skin, m['acrylic'], rot_z=6, s=1.0)
    chibi('FigD', (x + 0.0, front + 0.05, z), hair[3], outfit[3], skin, m['acrylic'], rot_z=-4, s=1.2, twin=True)
    chibi('FigE', (x + 0.09, front, z), hair[5], outfit[1], skin, m['acrylic'], rot_z=-10, s=0.95)
    x, z = cell_at(3, 2)
    manga_row('MangaC', x - cell / 2 + 0.005, x + cell / 2 - 0.005, yf + 0.11, z, m['manga'], rng)
    for c, r in ((0, 1), (0, 0), (2, 0)):
        x, z = cell_at(c, r)
        box(f'Bin{c}{r}', (cell - 0.02, 0.33, cell - 0.03), (x, yc + 0.01, z + (cell - 0.03) / 2), m['bin'], bevel=0.01)
        box(f'BinHandle{c}{r}', (0.08, 0.004, 0.025), (x, yf + 0.024, z + cell - 0.08), m['matte_black'])
    x, z = cell_at(1, 1)
    plush('Plush', (x, front, z), m['fabric_mint'], m['black'], rot_z=-6, s=1.05)
    x, z = cell_at(2, 1)
    manga_row('MangaD', x - cell / 2 + 0.005, x + cell / 2 - 0.005, yf + 0.11, z, m['manga'], rng)
    x, z = cell_at(3, 1)
    kokeshi('Kokeshi', (x - 0.05, front, z), m['red'], m['hinoki'], m['black'], s=1.2)
    chibi('FigF', (x + 0.06, front, z), hair[4], outfit[0], skin, m['acrylic'], rot_z=-15, s=1.05)
    x, z = cell_at(1, 0)
    manga_stack('MangaStack', x, yf + 0.14, z, m['manga'], rng, count=6)
    x, z = cell_at(3, 0)
    for k in range(4):
        box(f'GameCase{k}', (0.014, 0.135, 0.17), (x - 0.1 + k * 0.016, yf + 0.11, z + 0.085), m['outfit'][k % 5],
            bevel=0.001)

    # Dessus : pothos qui retombe, petit bonsaï, lampe de bureau éteinte.
    leaf = leaf_mesh('PothosLeaf', 0.075, 0.06)
    leaf.materials.append(m['leaf'])
    pot_x, pot_y = x1 - 0.2, yc
    cone('PothosPot', 0.07, 0.085, 0.14, (pot_x, pot_y, width + 0.07), m['pot'], verts=28)
    for k, path in enumerate((
            [(pot_x, pot_y, width + 0.13), (pot_x + 0.05, yf + 0.02, width + 0.08), (pot_x + 0.12, yf - 0.03, width - 0.2),
             (pot_x + 0.14, yf - 0.04, width - 0.55), (pot_x + 0.12, yf - 0.03, width - 0.8)],
            [(pot_x, pot_y, width + 0.13), (pot_x - 0.16, pot_y - 0.05, width + 0.06), (pot_x - 0.34, yf - 0.02, width + 0.01),
             (pot_x - 0.46, yf - 0.05, width - 0.25), (pot_x - 0.5, yf - 0.06, width - 0.42)],
            [(pot_x, pot_y, width + 0.13), (pot_x + 0.04, pot_y + 0.03, width + 0.22), (pot_x - 0.04, pot_y, width + 0.3)])):
        vine(f'Pothos{k}', path, leaf, m['stem'], rng)
    manga_stack('ShelfTopManga', x0 + 0.25, yc, width, m['manga'], rng, count=3, rot_z=8)
    plush('TopPlush', (x0 + 0.55, yc - 0.03, width), m['fabric_pink'], m['black'], rot_z=-20, s=0.9)


def neon_sign(m):
    """Enseigne au néon « もう一話 » (encore un épisode) au-dessus de l'étagère."""
    tube_mat = emissive('NeonMint', MINT_LIGHT, 5.0)
    cx, cz, y = 2.065, 1.95, F - 0.035
    jp_text('Neon', 'もう一話', (cx, y, cz), (90, 0, 0), 0.3, tube_mat, face='YuGothM.ttc', extrude=0.004,
            bevel=0.003, fit=(0.9, 0.26))
    # Petit cœur rose à droite du texte.
    jp_text('NeonHeart', '♡', (cx + 0.56, y, cz + 0.1), (90, 0, 0), 0.14, emissive('NeonPink', PINK_LIGHT, 6.0),
            face='YuGothM.ttc', extrude=0.004, bevel=0.002, fit=(0.12, 0.12))
    for k, (dx, dz) in enumerate(((-0.5, 0.17), (0.5, 0.17), (-0.5, -0.17), (0.5, -0.17))):
        cylinder(f'NeonStandoff{k}', 0.008, 0.03, (cx + dx, F - 0.015, cz + dz), m['alu'], rot=(90, 0, 0), verts=12)
    point_light('NeonGlow', (cx, F - 0.28, cz), 6.0, MINT_LIGHT, 0.2)
    tube('NeonCable', [(cx + 0.45, y, cz - 0.15), (cx + 0.52, F - 0.012, cz - 0.3), (cx + 0.6, F - 0.012, 1.6),
                       (cx + 0.62, F - 0.02, 1.48)], 0.003, m['cable'])


def left_wall(m, rng):
    """Mur de gauche : commode tansu en keyaki sous les affiches, lampe en papier dans le coin."""
    wood, iron = m['keyaki'], m['iron']
    x_wall, depth, y0, y1, height = -W, 0.4, 0.62, 2.0, 0.64
    xc = x_wall + depth / 2
    box('Tansu', (depth, y1 - y0, height), (xc, (y0 + y1) / 2, height / 2), wood, bevel=0.006)
    rows = 3
    for r in range(rows):
        z = 0.05 + (r + 0.5) * (height - 0.08) / rows
        for c, (ya, yb) in enumerate(((y0 + 0.03, (y0 + y1) / 2 - 0.01), ((y0 + y1) / 2 + 0.01, y1 - 0.03))):
            box(f'TansuDrawer{r}{c}', (0.012, yb - ya, (height - 0.08) / rows - 0.02), (x_wall + depth + 0.004, (ya + yb) / 2, z),
                wood, bevel=0.003)
            torus(f'TansuRing{r}{c}', 0.022, 0.004, (x_wall + depth + 0.014, (ya + yb) / 2, z), iron, rot=(0, 90, 0), seg=20, ring=6)
    for z in (0.006, height - 0.006):
        box(f'TansuBand{z:.2f}', (0.006, y1 - y0, 0.012), (x_wall + depth + 0.003, (y0 + y1) / 2, z), iron)
    # Dessus de la tansu : objets bas, pour ne rien cacher des affiches.
    surf = height
    daruma('DarumaBig', (-W + 0.2, 0.82, surf), m['red'], m['white'], m['black'], rot_z=95, s=1.25)
    manga_stack('TansuManga', -W + 0.2, 1.62, surf, m['manga'], rng, count=4, rot_z=90)
    maneki('NekoTansu', (-W + 0.19, 1.86, surf), m['plastic_white'], m['red'], m['gold'], rot_z=100, s=0.9)
    blade_plant('TansuPlant', (-W + 0.2, 1.42, surf), m['pot'], m['soil'], m['blade'], rng, height=0.14, blades=6,
                pot_r=0.045)

    # Lampe en papier (akari) dans le coin, près des rideaux : lumière chaude.
    lx, ly = -W + 0.26, F - 0.27
    paper = emissive('LampPaper', (1.0, 0.6, 0.25), 1.8)
    shade = cylinder('LampShade', 0.15, 0.62, (lx, ly, 0.5), paper, verts=40)
    shade.visible_shadow = False
    for k in range(7):
        torus(f'LampRib{k}', 0.151, 0.0025, (lx, ly, 0.2 + k * 0.1), m['matte_black'], seg=32, ring=6)
    for k in range(3):
        a = 2 * math.pi * k / 3
        tube(f'LampLeg{k}', [(lx + 0.13 * math.cos(a), ly + 0.13 * math.sin(a), 0.19),
                             (lx + 0.16 * math.cos(a), ly + 0.16 * math.sin(a), 0.0)], 0.004, m['matte_black'], poly=True)
    point_light('LampLight', (lx, ly, 0.52), 10.0, (1.0, 0.6, 0.28), 0.12)
    tube('LampCable', [(lx, ly, 0.19), (lx + 0.1, ly - 0.2, 0.004), (lx + 0.4, ly - 0.6, 0.004),
                       (-W + 0.02, 1.0, 0.004)], 0.003, m['cable'])
    # Mangas posés au sol, au premier plan à gauche.
    manga_stack('FloorManga', -1.15, 0.62, 0.0, m['manga'], rng, count=3, rot_z=-25)


def right_wall(m, rng):
    """Mur de droite : futon déplié au sol, climatiseur mural."""
    x0, x1, y0, y1 = 1.86, 2.84, 0.05, 2.12
    box('Shikibuton', (x1 - x0, y1 - y0, 0.08), ((x0 + x1) / 2, (y0 + y1) / 2, 0.04), m['sheet'], bevel=0.03)
    duvet = plaid_material('Kakebuton', (0.03, 0.025, 0.07), (0.055, 0.035, 0.11), (0.13, 0.14, 0.19), period=0.52)
    comforter = box('Kakebuton', (x1 - x0 + 0.06, 1.45, 0.08), ((x0 + x1) / 2, y0 + 0.7, 0.11), duvet, bevel=0.035)
    noise = bpy.data.textures.new(PREFIX + 'Puff', 'CLOUDS')
    noise.noise_scale = 0.3
    sub = comforter.modifiers.new('Smooth', 'SUBSURF')
    sub.levels = sub.render_levels = 3
    puff = comforter.modifiers.new('Puff', 'DISPLACE')
    puff.texture = noise
    puff.strength = 0.035
    # Bord replié de la couette, oreiller, peluche.
    fold = box('KakebutonFold', (x1 - x0 + 0.04, 0.3, 0.07), ((x0 + x1) / 2, y0 + 1.52, 0.14), duvet,
               bevel=0.03, rot=(-8, 0, 0))
    fold.modifiers.new('Smooth', 'SUBSURF').render_levels = 2
    box('Pillow', (0.5, 0.32, 0.12), ((x0 + x1) / 2, y1 - 0.24, 0.13), m['sheet'], bevel=0.05)
    plush('BedPlush', ((x0 + x1) / 2 - 0.18, y1 - 0.3, 0.17), m['fabric_mint'], m['black'], rot_z=-150, s=1.1)
    tube('PhoneCable', [(x0 - 0.02, 1.6, 0.004), (x0 - 0.2, 1.3, 0.004), (x0 - 0.15, 0.9, 0.004), (x0 + 0.1, 0.75, 0.085)],
         0.0025, principled('WhiteCable', (0.6, 0.6, 0.62), rough=0.4))

    # Climatiseur mural, haut sur le mur, voyant vert.
    ac = box('AirCon', (0.24, 0.8, 0.27), (W - 0.12, 1.8, 2.25), m['plastic_white'], bevel=0.03)
    box('AirConVent', (0.012, 0.72, 0.035), (W - 0.24, 1.8, 2.14), m['matte_black'])
    beads('AirConLed', [(W - 0.241, 1.48, 2.2)], 0.004, m['led_green'])
    tube('AirConPipe', [(W - 0.05, 2.2, 2.2), (W - 0.03, 2.32, 2.25), (W - 0.02, 2.45, 2.38)], 0.012, m['plastic_white'])
    del ac


def corner_plant(m, rng):
    """Grande sansevière entre la baie et la télé."""
    blade_plant('CornerPlant', (-1.02, 2.88, 0.0), m['pot'], m['soil'], m['blade'], rng, height=0.72, blades=11,
                pot_r=0.11)


def lights(m):
    """La ville éclaire la pièce en rose et menthe ; la télé, la lampe et l'enseigne font le reste."""
    # Néons de la ville : lumière qui entre par la baie (rose vers le sol, menthe vers le plafond).
    pink = area_light('CityPink', (-2.0, F + 3.6, 4.2), (-0.9, 1.3, 0.0), 320.0, (0.5, 0.5), PINK_LIGHT)
    mint = area_light('CityMint', (-1.8, F + 3.0, -1.4), (-1.2, 1.2, H), 180.0, (0.8, 0.8), MINT_LIGHT)
    for light in (pink, mint):
        light.visible_glossy = False
    # Halo rose derrière la télé (l'écran éclaire déjà la kotatsu tout seul).
    point_light('TvBiasGlow', (0, 3.1, 0.97), 16.0, PINK_LIGHT, 0.4)
    # Un filet de lumière chaude du coin cuisine, derrière le spectateur.
    area_light('Kitchen', (0.6, B + 0.3, 2.2), (0.0, 1.6, 0.3), 6.0, (1.4, 0.5), (1.0, 0.72, 0.5))


def check_frames(scene, frames):
    """Lance des rayons de l'œil vers chaque cadre : rien ne doit passer devant."""
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    origin = Vector(CAM)
    steps = [0.004 + 0.992 * k / 24 for k in range(25)]
    for name, corners in frames.items():
        tl, tr, br, bl = (Vector(c) for c in corners)
        hits = set()
        for s in steps:
            for t in steps:
                p = tl.lerp(tr, s).lerp(bl.lerp(br, s), t)
                ray = p - origin
                hit, _, _, _, obj, _ = scene.ray_cast(depsgraph, origin, ray.normalized(), distance=ray.length - 0.003)
                if hit and not obj.name.startswith(PREFIX + 'Rain'):
                    hits.add(obj.name)
        cam = Vector(CAM)
        pts = [Vector(c) - cam for c in corners]
        us = [math.degrees(math.atan2(p.x, p.y)) for p in pts]
        ys = [(1 - (p.z / math.hypot(p.x, p.y) + 0.9) / 1.9) * 100 for p in pts]
        print(f'CADRE {name}: u {min(us):.1f}..{max(us):.1f}°, haut {min(ys):.1f} %, bas {max(ys):.1f} %, '
              f'hauteur {max(ys) - min(ys):.1f} %' + (f' — CACHÉ PAR {sorted(hits)}' if hits else ''))


def build(scene):
    """Chambre au 10e étage, la nuit : la ville entre par la baie.

    Repères : X gauche-droite, Y vers la télé, Z en haut. La pièce va de
    x = -2,88 à 2,88, y = -1,6 à 3,2, z = 0 à 2,45 ; la rue est 31 m plus bas.
    """
    rng = random.Random(7)
    frames = {}
    m = room_materials()
    night_sky(scene)
    floor_and_walls(m)
    window_and_balcony(m)
    city()
    tv_wall(m, frames)
    kotatsu(m, rng)
    posters(m, frames)
    figure_shelf(m, rng)
    neon_sign(m)
    left_wall(m, rng)
    right_wall(m, rng)
    corner_plant(m, rng)
    lights(m)
    check_frames(scene, frames)
    return frames


SPEC = {
    'theme': 'neon',
    'build': build,
    'camera': CAM,
    'yaw': 0.0,
    'u_range': (-85.0, 85.0),
    'v_range': (-0.9, 1.0),
    'world': (0.006, 0.003, 0.012),
    'exposure': 0.45,
}
