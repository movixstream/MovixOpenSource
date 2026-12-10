"""Salle « Un sous-sol qui grince » (thème thrill).

Vieux sous-sol de briques, la nuit : solives et tuyaux au plafond bas,
ampoule nue au bout de son fil, veilleuse rouge au-dessus d'une chaudière à
tentacules. Un drap cloué au mur sert d'écran, éclairé par un vieux
projecteur 16 mm posé sur une caisse : le n°1 y passe. Les n°2 à n°5 sont
scotchés ou cloués aux murs latéraux, chacun sous une lampe à pince.
"""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

from kit import *  # noqa: F401,F403


def srgb(code):
    """Couleur « #rrggbb » de la charte, en valeurs linéaires pour Blender."""
    out = []
    for i in (1, 3, 5):
        c = int(code[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


# Charte « thrill ».
INK, NIGHT = srgb('#0d0909'), srgb('#1c1012')
BLOOD, DEEP = srgb('#c4122f'), srgb('#650a16')
SALMON, CREAM = srgb('#ffa596'), srgb('#f2d9a6')

# Pièce : X gauche-droite, Y vers le drap, Z en haut (mètres).
W2, Y_BACK, Y_FRONT = 2.9, -3.2, 3.0
JOIST_Z, CEIL_Z = 2.3, 2.5
CAMERA = (0.0, -1.4, 1.2)


# ─── Petits outils de nœuds ──────────────────────────────────────────────────

def _socket(node, identifier, output=False):
    return next(s for s in (node.outputs if output else node.inputs) if s.identifier == identifier)


def _feed(tree, socket, value):
    """Branche une sortie de nœud sur `socket`, ou y pose une valeur fixe."""
    if isinstance(value, bpy.types.NodeSocket):
        tree.links.new(value, socket)
    elif isinstance(value, (tuple, list)):
        socket.default_value = (*value, 1.0)[:len(socket.default_value)]
    else:
        socket.default_value = value


def mix_rgb(tree, fac, a, b, blend='MIX'):
    node = tree.nodes.new('ShaderNodeMix')
    node.data_type = 'RGBA'
    node.blend_type = blend
    _feed(tree, _socket(node, 'Factor_Float'), fac)
    _feed(tree, _socket(node, 'A_Color'), a)
    _feed(tree, _socket(node, 'B_Color'), b)
    return _socket(node, 'Result_Color', output=True)


def math_node(tree, op, a, b=0.0):
    node = tree.nodes.new('ShaderNodeMath')
    node.operation = op
    _feed(tree, node.inputs[0], a)
    _feed(tree, node.inputs[1], b)
    return node.outputs[0]


def map_range(tree, value, lo, hi, to_lo=0.0, to_hi=1.0):
    node = tree.nodes.new('ShaderNodeMapRange')  # bornée par défaut
    _feed(tree, node.inputs['Value'], value)
    node.inputs['From Min'].default_value = lo
    node.inputs['From Max'].default_value = hi
    node.inputs['To Min'].default_value = to_lo
    node.inputs['To Max'].default_value = to_hi
    return node.outputs['Result']


def noise(tree, vector, scale, detail=4.0, rough=0.55):
    node = tree.nodes.new('ShaderNodeTexNoise')
    _feed(tree, node.inputs['Vector'], vector)
    node.inputs['Scale'].default_value = scale
    node.inputs['Detail'].default_value = detail
    node.inputs['Roughness'].default_value = rough
    return node.outputs['Fac']


def stretched(tree, vector, scale):
    node = tree.nodes.new('ShaderNodeMapping')
    _feed(tree, node.inputs['Vector'], vector)
    node.inputs['Scale'].default_value = scale
    return node.outputs['Vector']


def bump(tree, bsdf, height, strength, invert=False):
    node = tree.nodes.new('ShaderNodeBump')
    node.invert = invert
    node.inputs['Strength'].default_value = strength
    _feed(tree, node.inputs['Height'], height)
    tree.links.new(node.outputs['Normal'], bsdf.inputs['Normal'])


def _bsdf(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


# ─── Matières ────────────────────────────────────────────────────────────────

def brick_material(name, along):
    """Briques chaulées : joints creusés, auréoles d'humidité, coulures.

    `along` est l'axe du monde qui court le long du mur ('X' ou 'Y') ; les
    taches d'humidité suivent la hauteur réelle (position dans le monde).
    """
    mat = principled(name, (0.1, 0.03, 0.02), rough=0.9)
    tree = mat.node_tree
    bsdf = _bsdf(mat)
    geo = tree.nodes.new('ShaderNodeNewGeometry')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(geo.outputs['Position'], split.inputs['Vector'])
    flat = tree.nodes.new('ShaderNodeCombineXYZ')
    tree.links.new(split.outputs[along], flat.inputs['X'])
    tree.links.new(split.outputs['Z'], flat.inputs['Y'])
    plane = flat.outputs['Vector']
    height = split.outputs['Z']

    brick = tree.nodes.new('ShaderNodeTexBrick')
    brick.offset, brick.offset_frequency = 0.5, 2
    for key, value in (('Scale', 1.0), ('Mortar Size', 0.011), ('Mortar Smooth', 0.35), ('Bias', 0.0),
                       ('Brick Width', 0.23), ('Row Height', 0.077)):
        brick.inputs[key].default_value = value
    brick.inputs['Color1'].default_value = (*srgb('#5e2a1e'), 1)
    brick.inputs['Color2'].default_value = (*srgb('#3b1913'), 1)
    brick.inputs['Mortar'].default_value = (*srgb('#5a524b'), 1)
    tree.links.new(plane, brick.inputs['Vector'])
    color = brick.outputs['Color']

    # Restes de chaux par plaques.
    lime = map_range(tree, noise(tree, plane, 1.3, 8.0, 0.62), 0.47, 0.63)
    color = mix_rgb(tree, math_node(tree, 'MULTIPLY', lime, 0.8), color, srgb('#857a6e'))
    # L'humidité remonte du sol, avec un bord déchiqueté.
    ragged = math_node(tree, 'MULTIPLY', math_node(tree, 'SUBTRACT', noise(tree, plane, 2.0, 6.0), 0.5), 0.9)
    damp = map_range(tree, math_node(tree, 'ADD', height, ragged), 0.4, 1.15, 1.0, 0.0)
    color = mix_rgb(tree, damp, color, (0.2, 0.19, 0.13), 'MULTIPLY')
    # Liseré de salpêtre clair au bord de la tache.
    rim = map_range(tree, math_node(tree, 'ABSOLUTE', math_node(tree, 'SUBTRACT', damp, 0.08)), 0.0, 0.07, 1.0, 0.0)
    color = mix_rgb(tree, math_node(tree, 'MULTIPLY', rim, 0.35), color, srgb('#8f877b'))
    # Coulures verticales.
    streaks = map_range(tree, noise(tree, stretched(tree, plane, (7.0, 0.22, 1.0)), 1.0, 3.0), 0.56, 0.74)
    color = mix_rgb(tree, math_node(tree, 'MULTIPLY', streaks, 0.45), color, (0.35, 0.32, 0.27), 'MULTIPLY')
    tree.links.new(color, bsdf.inputs['Base Color'])
    tree.links.new(map_range(tree, damp, 0.0, 1.0, 0.9, 0.62), bsdf.inputs['Roughness'])
    bump(tree, bsdf, math_node(tree, 'ADD', brick.outputs['Fac'], math_node(tree, 'MULTIPLY', noise(tree, plane, 40.0, 4.0), 0.25)),
         0.4, invert=True)
    return mat


def plank_material(name):
    """Planches du plancher du dessus, vues d'en dessous, posées en travers des solives."""
    mat = principled(name, srgb('#2b1c13'), rough=0.85)
    tree = mat.node_tree
    bsdf = _bsdf(mat)
    geo = tree.nodes.new('ShaderNodeNewGeometry')
    planks = tree.nodes.new('ShaderNodeTexBrick')
    planks.offset, planks.offset_frequency = 0.37, 1
    for key, value in (('Scale', 1.0), ('Mortar Size', 0.006), ('Mortar Smooth', 0.1), ('Bias', 0.0),
                       ('Brick Width', 2.4), ('Row Height', 0.145)):
        planks.inputs[key].default_value = value
    planks.inputs['Color1'].default_value = (*srgb('#3a2619'), 1)
    planks.inputs['Color2'].default_value = (*srgb('#24170f'), 1)
    planks.inputs['Mortar'].default_value = (*INK, 1)
    tree.links.new(geo.outputs['Position'], planks.inputs['Vector'])
    grain = noise(tree, stretched(tree, geo.outputs['Position'], (0.6, 18.0, 1.0)), 2.0, 5.0)
    tree.links.new(mix_rgb(tree, math_node(tree, 'MULTIPLY', grain, 0.5), planks.outputs['Color'], (0.5, 0.45, 0.4),
                           'MULTIPLY'), bsdf.inputs['Base Color'])
    bump(tree, bsdf, planks.outputs['Fac'], 0.5, invert=True)
    return mat


def wood_material(name, color, dark, light, grain_axis=(0.5, 0.5, 14.0), rough=0.75):
    """Bois brut : veines étirées le long de `grain_axis` (échelle par axe local)."""
    mat = principled(name, color, rough=rough)
    tree = mat.node_tree
    bsdf = _bsdf(mat)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    grain = noise(tree, stretched(tree, coords.outputs['Object'], grain_axis), 3.0, 6.0, 0.6)
    tree.links.new(mix_rgb(tree, grain, dark, light), bsdf.inputs['Base Color'])
    bump(tree, bsdf, grain, 0.15)
    return mat


def rag_rug_material(name):
    """Tapis tressé ovale : anneaux de chiffons crème, rouge sang et lie-de-vin."""
    mat = principled(name, DEEP, rough=0.95, sheen=0.6, sheen_tint=SALMON)
    tree = mat.node_tree
    bsdf = _bsdf(mat)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    oval = stretched(tree, coords.outputs['Object'], (1.0, 1.0, 0.0))
    rings = tree.nodes.new('ShaderNodeTexWave')
    rings.wave_type = 'RINGS'
    rings.rings_direction = 'SPHERICAL'
    rings.wave_profile = 'SAW'
    rings.inputs['Scale'].default_value = 2.6
    rings.inputs['Distortion'].default_value = 1.4
    rings.inputs['Detail'].default_value = 2.0
    tree.links.new(oval, rings.inputs['Vector'])
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.interpolation = 'CONSTANT'
    # Tons sourds et proches : un vieux tapis usé, pas une cible.
    stops = ((0.0, DEEP), (0.24, (0.12, 0.06, 0.03)), (0.44, (0.26, 0.035, 0.03)), (0.62, (0.05, 0.022, 0.016)),
             (0.8, (0.3, 0.22, 0.13)), (0.88, DEEP))
    elements = ramp.color_ramp.elements
    elements[0].position, elements[0].color = stops[0][0], (*[c * 0.45 for c in stops[0][1]], 1)
    elements[1].position, elements[1].color = stops[1][0], (*[c * 0.45 for c in stops[1][1]], 1)
    for pos, col in stops[2:]:
        el = elements.new(pos)
        el.color = (*[c * 0.45 for c in col], 1)
    tree.links.new(rings.outputs['Fac'], ramp.inputs['Fac'])
    braid = noise(tree, coords.outputs['Object'], 90.0, 2.0)
    tree.links.new(mix_rgb(tree, math_node(tree, 'MULTIPLY', braid, 0.35), ramp.outputs['Color'], (0.4, 0.4, 0.4),
                           'MULTIPLY'), bsdf.inputs['Base Color'])
    bump(tree, bsdf, braid, 0.35)
    return mat


def knit_material(name):
    """Plaid au crochet : carrés crème et rouges, maille en relief."""
    mat = principled(name, CREAM, rough=0.95, sheen=0.8, sheen_tint=CREAM)
    tree = mat.node_tree
    bsdf = _bsdf(mat)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    checker = tree.nodes.new('ShaderNodeTexChecker')
    checker.inputs['Scale'].default_value = 9.0
    checker.inputs['Color1'].default_value = (*[c * 0.75 for c in CREAM], 1)
    checker.inputs['Color2'].default_value = (*[c * 0.9 for c in BLOOD], 1)
    tree.links.new(coords.outputs['Object'], checker.inputs['Vector'])
    stitch = noise(tree, coords.outputs['Object'], 160.0, 2.0)
    tree.links.new(mix_rgb(tree, math_node(tree, 'MULTIPLY', stitch, 0.4), checker.outputs['Color'], (0.45, 0.4, 0.38),
                           'MULTIPLY'), bsdf.inputs['Base Color'])
    bump(tree, bsdf, stitch, 0.5)
    return mat


def glass_material(name, tint=(0.9, 0.95, 0.9)):
    mat = principled(name, tint, rough=0.12)
    bsdf = _bsdf(mat)
    bsdf.inputs['Transmission Weight'].default_value = 1.0
    bsdf.inputs['IOR'].default_value = 1.45
    return mat


# ─── Petits outils de géométrie ─────────────────────────────────────────────

def group(name, loc, yaw=0.0, pitch=0.0):
    """Repère local (objet vide) : les pièces s'y placent en coordonnées locales."""
    root = link(bpy.data.objects.new(PREFIX + name, None))
    root.location = loc
    root.rotation_euler = (math.radians(pitch), 0.0, math.radians(yaw))
    return root


def attach(root, obj):
    obj.parent = root
    return obj


def to_world(root, co):
    matrix = Matrix.Translation(root.location) @ root.rotation_euler.to_matrix().to_4x4()
    return matrix @ Vector(co)


def rod(name, a, b, radius, material, verts=16):
    """Cylindre tendu entre deux points."""
    a, b = Vector(a), Vector(b)
    obj = cylinder(name, radius, (b - a).length, (a + b) / 2, material, verts=verts)
    obj.rotation_euler = Vector((0, 0, 1)).rotation_difference(b - a).to_euler()
    return obj


def sphere(name, radius, loc, material, scale=(1, 1, 1), segments=24, rings=12):
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    bmesh.ops.scale(bm, vec=Vector(scale), verts=bm.verts)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.data.materials.append(material)
    return obj


def shell(name, r_mouth, r_back, depth, loc, direction, material, thickness=0.003, segments=32):
    """Cône ou tube ouvert, embouchure tournée vers `direction` (réflecteur, objectif)."""
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    # create_cone met radius1 en -Z : l'embouchure part donc vers -Z local.
    bmesh.ops.create_cone(bm, cap_ends=False, segments=segments, radius1=r_mouth, radius2=r_back, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.rotation_euler = Vector((0, 0, -1)).rotation_difference(Vector(direction)).to_euler()
    obj.data.materials.append(material)
    solid = obj.modifiers.new('Solid', 'SOLIDIFY')
    solid.thickness = thickness
    return obj


def pipe(name, points, radius, material, smooth=False, resolution=4):
    """Tuyau le long d'une ligne brisée (coudes nets) ou d'une courbe douce."""
    curve = bpy.data.curves.new(PREFIX + name, 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = radius
    curve.bevel_resolution = resolution
    curve.use_fill_caps = True
    if smooth:
        spline = curve.splines.new('BEZIER')
        spline.bezier_points.add(len(points) - 1)
        for point, co in zip(spline.bezier_points, points):
            point.co = co
            point.handle_left_type = point.handle_right_type = 'AUTO'
        spline.resolution_u = 16
    else:
        spline = curve.splines.new('POLY')
        spline.points.add(len(points) - 1)
        for point, co in zip(spline.points, points):
            point.co = (*co, 1.0)
    obj = link(bpy.data.objects.new(PREFIX + name, curve))
    obj.data.materials.append(material)
    return obj


def cable(name, points, radius, material, steps=8):
    """Fil souple : courbe de Catmull-Rom par les points, jamais sous le sol."""
    pts = [Vector(p) for p in points]
    ext = [pts[0]] + pts + [pts[-1]]
    out = []
    for i in range(1, len(ext) - 2):
        p0, p1, p2, p3 = ext[i - 1], ext[i], ext[i + 1], ext[i + 2]
        for s in range(steps):
            t = s / steps
            p = 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                       + (3 * p1 - p0 - 3 * p2 + p3) * t * t * t)
            p.z = max(p.z, radius)
            out.append(tuple(p))
    out.append(tuple(pts[-1]))
    return pipe(name, out, radius, material)


def no_shadow(obj):
    """Verre lumineux : visible, mais laisse passer la lampe qu'il entoure."""
    obj.visible_shadow = False
    return obj


def smoothstep(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


# ─── Drap, affiches et lampes ───────────────────────────────────────────────

def bedsheet(rect, margin, y, material, nail_mat, rng):
    """Drap cloué au mur. `rect` = (x0, x1, z0, z1) : la zone de l'image.

    Cette zone et un liseré de 1,5 cm restent parfaitement plans, collés au
    mur ; les plis, la retombée entre les clous et l'ourlet qui ondule sont
    tous dans la marge.
    """
    x0, x1, z0, z1 = rect
    left, right, bottom, top = margin
    sx0, sx1, sz0, sz1 = x0 - left, x1 + right, z0 - bottom, z1 + top
    nails = [sx0 + 0.03, -0.62, 0.62, sx1 - 0.03]
    folds = [(rng.uniform(3.0, 11.0), rng.uniform(0, 2 * math.pi), rng.uniform(0.4, 1.0)) for _ in range(7)]
    nx, nz = 140, 80
    verts = []
    for j in range(nz + 1):
        for i in range(nx + 1):
            x = sx0 + (sx1 - sx0) * i / nx
            z = sz0 + (sz1 - sz0) * j / nz
            out = math.hypot(max(x0 - 0.015 - x, 0.0, x - x1 - 0.015), max(z0 - 0.015 - z, 0.0, z - z1 - 0.015))
            k = smoothstep(out / 0.11)
            wave = sum(a * (0.5 + 0.5 * math.sin(f * x + p + 1.7 * z)) for f, p, a in folds) / len(folds)
            dy = k * (0.003 + 0.032 * wave)
            # Le bas pend librement et décolle un peu du mur.
            dy += k * 0.035 * smoothstep((z0 - z) / bottom)
            if z > z1 + 0.015:
                # Entre deux clous, le haut retombe en feston.
                for a, b in zip(nails, nails[1:]):
                    if a <= x <= b:
                        sag = 0.045 * math.sin(math.pi * (x - a) / (b - a))
                        z -= sag * (z - z1 - 0.015) / (sz1 - z1 - 0.015)
                        dy += 0.012 * math.sin(math.pi * (x - a) / (b - a)) * k
                        break
            if z < z0 - 0.015:
                z += 0.018 * math.sin(7.0 * x + 1.3) * smoothstep((z0 - z) / bottom)
            verts.append((x, y - dy, z))
    faces = [(j * (nx + 1) + i, j * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i)
             for j in range(nz) for i in range(nx)]
    mesh = bpy.data.meshes.new(PREFIX + 'Sheet')
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    sheet = link(bpy.data.objects.new(PREFIX + 'Sheet', mesh))
    sheet.data.materials.append(material)
    for k, nx_ in enumerate(nails):
        cylinder(f'SheetNail{k}', 0.007, 0.012, (nx_, y - 0.012, sz1 - 0.02), nail_mat, rot=(90, 0, 0), verts=12)
    return sheet


def wall_poster(slot, side, cy, cz, width, height, art, paper, fixing, fix_mat):
    """Affiche sur un mur latéral : papier à marge, cadre blanc posé dessus.

    Clous ou bouts de scotch restent dans la marge du papier, jamais sur le
    cadre. Renvoie les coins du cadre.
    """
    inward = -side
    wx = side * W2
    corners = side_wall_rect(side, wx + inward * 0.013, cy, cz, width, height)
    quad(f'Poster_{slot}', corners, art)
    margin = 0.03
    quad(f'PosterPaper_{slot}', side_wall_rect(side, wx + inward * 0.009, cy, cz, width + 2 * margin,
                                               height + 2 * margin), paper)
    for dy in (-1, 1):
        for dz in (-1, 1):
            y = cy + dy * (width / 2 + margin)
            z = cz + dz * (height / 2 + margin)
            if fixing == 'tape':
                box(f'PosterTape_{slot}{dy}{dz}', (0.002, 0.07, 0.024), (wx + inward * 0.011, y, z), fix_mat,
                    rot=(45 if dy * dz > 0 else -45, 0, 0))
            else:
                y -= dy * margin / 2
                z -= dz * margin / 2
                cylinder(f'PosterNail_{slot}{dy}{dz}', 0.0065, 0.006, (wx + inward * 0.012, y, z), fix_mat,
                         rot=(0, 90, 0), verts=12)
    return corners


def clip_lamp(name, joist_x, y, target, shade, clamp, glow, power):
    """Lampe à pince serrée sur une solive, réflecteur braqué sur une affiche."""
    mount = Vector((joist_x, y, JOIST_Z))
    head = mount + Vector((0.0, 0.0, -0.13))
    direction = (Vector(target) - head).normalized()
    box(f'{name}Jaw', (0.05, 0.035, 0.05), mount + Vector((0, 0, -0.02)), clamp, bevel=0.004)
    rod(f'{name}Neck', mount + Vector((0, 0, -0.04)), head - direction * 0.08, 0.008, clamp, verts=10)
    shell(f'{name}Shade', 0.1, 0.035, 0.15, head, direction, shade)
    sphere(f'{name}Cap', 0.036, head - direction * 0.075, shade, segments=16, rings=8)
    no_shadow(sphere(f'{name}Bulb', 0.028, head - direction * 0.02, glow, segments=16, rings=8))
    spot_light(name, head - direction * 0.01, target, power, 80, 0.75, (1.0, 0.8, 0.58), 0.025)


def bare_bulb(name, x, y, drop, cord_mat, socket_mat, glass, power):
    """Ampoule nue au bout de son fil, douille en bakélite et chaînette."""
    top = JOIST_Z
    socket_top = top - drop
    rod(f'{name}Cord', (x, y, top), (x, y, socket_top), 0.0045, cord_mat, verts=8)
    box(f'{name}Rose', (0.06, 0.06, 0.02), (x, y, top - 0.01), socket_mat, bevel=0.006)
    cylinder(f'{name}Socket', 0.021, 0.06, (x, y, socket_top - 0.03), socket_mat, verts=20)
    bulb_z = socket_top - 0.06 - 0.042
    no_shadow(sphere(f'{name}Glass', 0.034, (x, y, bulb_z), glass, scale=(1, 1, 1.25), segments=24, rings=12))
    rod(f'{name}Chain', (x + 0.018, y, socket_top - 0.04), (x + 0.022, y, socket_top - 0.33), 0.0018, socket_mat, verts=6)
    sphere(f'{name}Bead', 0.006, (x + 0.022, y, socket_top - 0.335), socket_mat, segments=8, rings=4)
    light = point_light(name, (x, y, bulb_z), power, (1.0, 0.6, 0.3), 0.03)
    return light


# ─── Mobilier ────────────────────────────────────────────────────────────────

def armchair(loc, yaw, velvet, legs, knit):
    """Vieux fauteuil club en velours, un plaid au crochet jeté sur le dossier."""
    root = group('Armchair', loc, yaw)
    for sx in (-1, 1):
        for sy in (-1, 1):
            attach(root, cylinder(f'ChairLeg{sx}{sy}', 0.024, 0.1, (sx * 0.34, sy * 0.3, 0.05), legs, verts=12))
    attach(root, box('ChairBase', (0.86, 0.76, 0.3), (0, 0, 0.25), velvet, bevel=0.05))
    attach(root, box('ChairCushion', (0.58, 0.6, 0.13), (0, 0.06, 0.46), velvet, bevel=0.05))
    attach(root, box('ChairBack', (0.86, 0.2, 0.56), (0, -0.28, 0.66), velvet, bevel=0.07, rot=(9, 0, 0)))
    for sx in (-1, 1):
        attach(root, box(f'ChairArm{sx}', (0.15, 0.72, 0.24), (sx * 0.355, 0.01, 0.52), velvet, bevel=0.05))
        attach(root, cylinder(f'ChairRoll{sx}', 0.088, 0.74, (sx * 0.36, 0.02, 0.63), velvet, rot=(90, 0, 0), verts=28))
    # Plaid : une nappe qui passe sur le haut du dossier et retombe derrière.
    profile = [(-0.14, 0.86), (-0.17, 0.95), (-0.26, 0.99), (-0.37, 0.97), (-0.44, 0.88), (-0.45, 0.72),
               (-0.43, 0.56), (-0.42, 0.44)]
    nx = 36
    verts, faces = [], []
    for j, (py, pz) in enumerate(profile):
        for i in range(nx + 1):
            x = -0.36 + 0.72 * i / nx
            fold = 0.012 * math.sin(x * 23.0 + j * 0.9) * (j / len(profile))
            hem = 0.03 * math.sin(x * 11.0) if j == len(profile) - 1 else 0.0
            verts.append((x, py - abs(fold) - 0.008, pz + hem))
    for j in range(len(profile) - 1):
        for i in range(nx):
            faces.append((j * (nx + 1) + i, j * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i + 1, (j + 1) * (nx + 1) + i))
    mesh = bpy.data.meshes.new(PREFIX + 'Throw')
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    throw = attach(root, link(bpy.data.objects.new(PREFIX + 'Throw', mesh)))
    throw.rotation_euler = (math.radians(9), 0, 0)
    throw.location = (0, 0.06, -0.09)
    throw.data.materials.append(knit)
    solid = throw.modifiers.new('Solid', 'SOLIDIFY')
    solid.thickness = 0.012
    throw.modifiers.new('Smooth', 'SUBSURF').levels = 1
    return root


def slat_crate(name, loc, yaw, size, wood):
    """Caisse à claire-voie retournée (le fond en lattes sert de plateau)."""
    sx, sy, sz = size
    root = group(name, loc, yaw)
    post = 0.035
    for cx in (-1, 1):
        for cy in (-1, 1):
            attach(root, box(f'{name}Post{cx}{cy}', (post, post, sz), (cx * (sx / 2 - post / 2), cy * (sy / 2 - post / 2), sz / 2),
                             wood, bevel=0.003))
    slat_h, gap = 0.075, 0.03
    z = 0.03
    k = 0
    while z + slat_h <= sz - 0.02:
        for cy in (-1, 1):
            attach(root, box(f'{name}SlatX{k}{cy}', (sx, 0.012, slat_h), (0, cy * (sy / 2 - 0.006), z + slat_h / 2), wood, bevel=0.002))
        for cx in (-1, 1):
            attach(root, box(f'{name}SlatY{k}{cx}', (0.012, sy - 0.024, slat_h), (cx * (sx / 2 - 0.006), 0, z + slat_h / 2), wood,
                             bevel=0.002))
        z += slat_h + gap
        k += 1
    n = 5
    for i in range(n):
        width = (sy - 0.02 * (n - 1)) / n
        y = -sy / 2 + width / 2 + i * (width + 0.02)
        attach(root, box(f'{name}Top{i}', (sx, width, 0.014), (0, y, sz - 0.007), wood, bevel=0.002))
    return root


def projector(loc, yaw, pitch, paint, chrome, reel_mat, film, vents, pilot):
    """Projecteur 16 mm : boîtier, carter de lampe ajouré, objectif, deux bobines.

    Renvoie le repère local et la position de l'objectif dans ce repère.
    """
    root = group('Projector', loc, yaw, pitch)
    attach(root, box('ProjBody', (0.2, 0.34, 0.16), (0, 0, 0.09), paint, bevel=0.018))
    attach(root, box('ProjGate', (0.15, 0.08, 0.13), (0, 0.2, 0.085), paint, bevel=0.012))
    attach(root, box('ProjLamp', (0.12, 0.12, 0.15), (-0.02, -0.09, 0.235), paint, bevel=0.012))
    # Fentes du carter : la lampe chauffe et un peu de lumière s'échappe.
    for k in range(4):
        z = 0.2 + k * 0.022
        for side in (-1, 1):
            attach(root, box(f'ProjVent{k}{side}', (0.004, 0.07, 0.005), (-0.02 + side * 0.061, -0.09, z), vents))
    for sx in (-1, 1):
        for sy in (-1, 1):
            attach(root, cylinder(f'ProjFoot{sx}{sy}', 0.014, 0.02, (sx * 0.08, sy * 0.14, 0.0), chrome, verts=10))
    lens_y0, lens_y1, lens_z = 0.24, 0.335, 0.09
    lens = attach(root, shell('ProjLens', 0.03, 0.03, lens_y1 - lens_y0, (0, (lens_y0 + lens_y1) / 2, lens_z), (0, 1, 0),
                              chrome, thickness=0.004))
    attach(root, cylinder('ProjLensRing', 0.036, 0.018, (0, lens_y0 + 0.012, lens_z), paint, rot=(90, 0, 0), verts=24))
    # Bras et bobines (dans le plan du projecteur, axe le long de X).
    for name, base, hub in (('Feed', (0, 0.09, 0.17), (0, 0.17, 0.4)), ('Take', (0, -0.13, 0.17), (0, -0.21, 0.4))):
        attach(root, rod(f'ProjArm{name}', base, hub, 0.011, chrome, verts=10))
        for side in (-1, 1):
            attach(root, cylinder(f'ProjReel{name}{side}', 0.145, 0.003, (side * 0.014, hub[1], hub[2]), reel_mat,
                                  rot=(0, 90, 0), verts=40))
        attach(root, cylinder(f'ProjFilm{name}', 0.095 if name == 'Feed' else 0.06, 0.024, hub, film, rot=(0, 90, 0), verts=36))
        attach(root, cylinder(f'ProjHub{name}', 0.02, 0.05, hub, chrome, rot=(0, 90, 0), verts=12))
    # Boucles de pellicule entre les bobines et le couloir.
    attach(root, box('ProjFilmIn', (0.016, 0.004, 0.13), (0, 0.2, 0.24), film, rot=(-12, 0, 0)))
    attach(root, box('ProjFilmOut', (0.016, 0.004, 0.13), (0, -0.21, 0.26), film, rot=(14, 0, 0)))
    for k, y in enumerate((0.06, -0.02)):
        attach(root, cylinder(f'ProjKnob{k}', 0.018, 0.02, (0.105, y, 0.09), chrome, rot=(0, 90, 0), verts=14))
    attach(root, sphere('ProjPilot', 0.007, (0.1, 0.13, 0.13), pilot, segments=10, rings=5))
    return root, Vector((0, lens_y1, lens_z)), lens


def jar(root, name, x, y, z, radius, height, glass, content, lid):
    attach(root, cylinder(f'{name}Glass', radius, height, (x, y, z + height / 2), glass, verts=20))
    fill = height * 0.78
    attach(root, cylinder(f'{name}Fill', radius * 0.9, fill, (x, y, z + 0.004 + fill / 2), content, verts=20))
    attach(root, cylinder(f'{name}Lid', radius * 1.04, 0.016, (x, y, z + height + 0.008), lid, verts=20))


def fill_shelf(root, name, x0, x1, z, room, depth, mats, rng):
    """Remplit une étagère de gauche à droite : bocaux, cartons, cassettes, pots."""
    x = x0
    k = 0
    while x < x1 - 0.06:
        kind = rng.choices(('jars', 'box', 'tapes', 'can', 'gap'), (4, 3, 1.5, 1, 0.7))[0]
        if kind == 'jars':
            for _ in range(rng.randint(2, 4)):
                r = rng.uniform(0.04, 0.055)
                if x + 2 * r > x1:
                    break
                h = min(room - 0.02, rng.uniform(0.12, 0.2))
                jar(root, f'{name}Jar{k}', x + r, rng.uniform(-0.05, 0.05), z, r, h, mats['glass'],
                    rng.choice(mats['preserves']), mats['lid'])
                x += 2 * r + 0.012
                k += 1
        elif kind == 'box':
            w = rng.uniform(0.18, 0.34)
            if x + w > x1:
                break
            h = min(room - 0.01, rng.uniform(0.14, 0.3))
            attach(root, box(f'{name}Box{k}', (w, depth * rng.uniform(0.7, 0.92), h), (x + w / 2, 0, z + h / 2),
                             rng.choice(mats['cardboard']), bevel=0.006, rot=(0, 0, rng.uniform(-3, 3))))
            x += w + 0.015
        elif kind == 'tapes':
            n = rng.randint(3, 6)
            for i in range(n):
                attach(root, box(f'{name}Tape{k}_{i}', (0.106, 0.19, 0.026), (x + 0.06, rng.uniform(-0.01, 0.01), z + 0.013 + i * 0.027),
                                 rng.choice(mats['tapes']), bevel=0.002, rot=(0, 0, rng.uniform(-6, 6))))
            x += 0.13
        elif kind == 'can':
            r = 0.085
            if x + 2 * r > x1:
                break
            attach(root, cylinder(f'{name}Can{k}', r, 0.19, (x + r, 0, z + 0.095), mats['can'], verts=24))
            attach(root, cylinder(f'{name}CanLid{k}', r * 1.01, 0.012, (x + r, 0, z + 0.19), rng.choice(mats['paint']), verts=24))
            x += 2 * r + 0.02
        else:
            x += rng.uniform(0.05, 0.12)
        k += 1


def shelving(name, loc, yaw, width, depth, height, levels, wood, mats, rng):
    """Étagère de cave en planches, remplie de bocaux et de cartons."""
    root = group(name, loc, yaw)
    board = 0.024
    for sx in (-1, 1):
        attach(root, box(f'{name}Side{sx}', (board, depth, height), (sx * (width / 2 - board / 2), 0, height / 2), wood, bevel=0.004))
    shelf_z = [0.08 + k * (height - 0.12) / (levels - 1) for k in range(levels)]
    for k, z in enumerate(shelf_z):
        attach(root, box(f'{name}Board{k}', (width - 2 * board, depth, board), (0, 0, z), wood, bevel=0.003))
        if k < levels - 1:
            fill_shelf(root, f'{name}L{k}', -width / 2 + board + 0.015, width / 2 - board - 0.015, z + board / 2,
                       shelf_z[k + 1] - z - board, depth, mats, rng)
    return root


def octopus_furnace(center, mats):
    """Vieille chaudière « pieuvre » : corps rond en fonte, foyer qui rougeoie,
    grosses gaines qui montent puis filent sous les solives comme des tentacules."""
    cx, cy = center
    radius, top = 0.55, 1.15
    box('FurnacePlinth', (1.22, 1.22, 0.1), (cx, cy, 0.05), mats['plinth'], bevel=0.012)
    cylinder('FurnaceBody', radius, top - 0.1, (cx, cy, 0.1 + (top - 0.1) / 2), mats['body'], verts=64)
    for k, z in enumerate((0.16, 0.62, top - 0.02)):
        cylinder(f'FurnaceBand{k}', radius + 0.016, 0.05, (cx, cy, z), mats['band'], verts=64)
    sphere('FurnaceDome', radius, (cx, cy, top), mats['body'], scale=(1, 1, 0.42), segments=64, rings=32)
    cylinder('FurnaceCrown', 0.2, 0.08, (cx, cy, top + 0.24), mats['band'], verts=32)
    # Porte du foyer tournée vers le spectateur : fentes rougeoyantes.
    face = math.atan2(CAMERA[1] - cy, CAMERA[0] - cx)
    out = Vector((math.cos(face), math.sin(face), 0.0))
    door = group('FurnaceDoor', Vector((cx, cy, 0.4)) + out * (radius + 0.008), math.degrees(face) - 90)
    attach(door, box('FurnaceDoorPlate', (0.36, 0.03, 0.27), (0, 0, 0), mats['band'], bevel=0.008))
    for k, dz in enumerate((-0.075, -0.025, 0.025, 0.075)):
        attach(door, box(f'FurnaceSlit{k}', (0.24, 0.006, 0.022), (0, 0.016, dz), mats['fire']))
    attach(door, rod('FurnaceHandle', (0.13, 0.04, -0.08), (0.13, 0.04, 0.08), 0.009, mats['band'], verts=8))
    point_light('FurnaceFire', Vector((cx, cy, 0.38)) + out * (radius + 0.14), 7, (1.0, 0.36, 0.07), 0.06)
    # Manomètre un peu à gauche de la porte : cadran crème, aiguille rouge.
    tilt = face - math.radians(28)
    dial_out = Vector((math.cos(tilt), math.sin(tilt), 0.0))
    gauge = group('FurnaceGauge', Vector((cx, cy, 0.9)) + dial_out * (radius + 0.03), math.degrees(tilt) - 90)
    attach(gauge, rod('GaugeStem', (0, -0.04, 0), (0, 0.0, 0), 0.012, mats['band'], verts=10))
    attach(gauge, cylinder('GaugeBezel', 0.07, 0.03, (0, 0.012, 0), mats['chrome'], rot=(90, 0, 0), verts=32))
    attach(gauge, cylinder('GaugeFace', 0.058, 0.004, (0, 0.028, 0), mats['dial'], rot=(90, 0, 0), verts=32))
    attach(gauge, box('GaugeNeedle', (0.006, 0.003, 0.05), (0.012, 0.032, 0.012), mats['needle'], rot=(0, -50, 0)))
    # Gaines rigides entourées de calorifuge : elles partent en biais du dôme
    # comme des tentacules, se coudent sous les solives et filent dans la
    # pièce avant de remonter entre deux solives.
    duct_z, duct_r = 2.19, 0.09
    c = Vector((cx, cy, 0.0))
    runs = ((100, Vector((cx - 0.13, Y_FRONT + 0.2, duct_z))),
            (15, Vector((W2 + 0.2, cy + 0.2, duct_z))),
            (-125, Vector((1.45, -1.7, duct_z))),
            (-160, Vector((0.2, 1.2, duct_z))))
    for k, (angle, end) in enumerate(runs):
        a = math.radians(angle)
        d = Vector((math.cos(a), math.sin(a), 0.0))
        base = c + d * 0.22 + Vector((0, 0, top + 0.12))
        elbow = c + d * 0.75 + Vector((0, 0, duct_z))
        for name, a_, b_ in (('Rise', base, elbow), ('Run', elbow, end), ('Up', end, end + Vector((0, 0, 0.3)))):
            rod(f'Duct{k}{name}', a_, b_, duct_r, mats['duct'], verts=28)
        sphere(f'DuctElbow{k}', duct_r, elbow, mats['duct'], segments=28, rings=14)
        sphere(f'DuctTurn{k}', duct_r, end, mats['duct'], segments=28, rings=14)
        # Colliers de raccord : au pied, au coude et le long de la traversée.
        rise_dir, run_dir = (elbow - base).normalized(), (end - elbow).normalized()
        for j, (p, axis) in enumerate(((base + rise_dir * 0.14, rise_dir), (elbow - rise_dir * 0.16, rise_dir),
                                       (elbow + run_dir * 0.16, run_dir))):
            rod(f'DuctCollar{k}_{j}', p - axis * 0.025, p + axis * 0.025, duct_r + 0.012, mats['band'], verts=28)
        span = (end - elbow).length
        for j in range(1, int(span / 0.9) + 1):
            p = elbow + run_dir * (0.9 * j)
            if (end - p).length > 0.2:
                rod(f'DuctSeam{k}_{j}', p - run_dir * 0.015, p + run_dir * 0.015, duct_r + 0.007, mats['band'], verts=28)
    # Conduit de fumée vers la cheminée, dans l'angle.
    pipe('Flue', [(cx + 0.18, cy + 0.18, top + 0.1), (cx + 0.18, cy + 0.18, 1.9), (cx + 0.45, Y_FRONT + 0.1, 1.9)],
         0.07, mats['flue'])


def coat_on_peg(loc, cloth, felt, wood):
    """Manteau long et chapeau pendus à une patère : de loin, quelqu'un se tient là."""
    x, y = loc
    box('PegRail', (0.025, 0.62, 0.09), (W2 - 0.0125, y, 1.78), wood, bevel=0.004)
    for k, dy in enumerate((-0.2, 0.0, 0.2)):
        rod(f'Peg{k}', (W2 - 0.02, y + dy, 1.77), (W2 - 0.1, y + dy, 1.8), 0.012, wood, verts=10)
    # Le manteau : sections ovales empilées (col, épaules, taille, ourlet).
    rings = [(1.76, 0.07, 0.05), (1.7, 0.16, 0.08), (1.64, 0.23, 0.1), (1.45, 0.22, 0.11), (1.15, 0.2, 0.11),
             (0.85, 0.24, 0.13), (0.6, 0.27, 0.14)]
    segments = 28
    verts, faces = [], []
    for j, (z, half_w, half_d) in enumerate(rings):
        for i in range(segments):
            t = 2 * math.pi * i / segments
            fold = 1.0 + 0.06 * math.sin(5 * t + j) * (j / len(rings))
            verts.append((x + math.sin(t) * half_d * fold, y + math.cos(t) * half_w * fold, z))
    for j in range(len(rings) - 1):
        for i in range(segments):
            a, b = j * segments + i, j * segments + (i + 1) % segments
            faces.append((a, b, b + segments, a + segments))
    mesh = bpy.data.meshes.new(PREFIX + 'Coat')
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    coat = link(bpy.data.objects.new(PREFIX + 'Coat', mesh))
    coat.data.materials.append(cloth)
    coat.modifiers.new('Solid', 'SOLIDIFY').thickness = 0.01
    coat.modifiers.new('Smooth', 'SUBSURF').levels = 1
    for side in (-1, 1):
        rod(f'CoatSleeve{side}', (x, y + side * 0.2, 1.62), (x + 0.02, y + side * 0.23, 1.0), 0.055, cloth, verts=16)
    # Chapeau mou accroché au-dessus.
    cylinder('HatBrim', 0.15, 0.012, (x - 0.01, y, 1.86), felt, verts=32)
    cylinder('HatCrown', 0.095, 0.11, (x - 0.01, y, 1.92), felt, verts=24)
    cylinder('HatBand', 0.097, 0.025, (x - 0.01, y, 1.885), cloth, verts=24)


def tricycle(loc, yaw, paint, rubber, chrome):
    """Petit tricycle d'enfant abandonné près de la chaudière."""
    root = group('Tricycle', loc, yaw)
    attach(root, cylinder('TrikeFront', 0.17, 0.035, (0, 0.28, 0.17), rubber, rot=(0, 90, 0), verts=32))
    attach(root, cylinder('TrikeFrontHub', 0.06, 0.045, (0, 0.28, 0.17), paint, rot=(0, 90, 0), verts=16))
    for side in (-1, 1):
        attach(root, cylinder(f'TrikeRear{side}', 0.1, 0.03, (side * 0.2, -0.22, 0.1), rubber, rot=(0, 90, 0), verts=24))
        attach(root, cylinder(f'TrikeRearHub{side}', 0.04, 0.035, (side * 0.2, -0.22, 0.1), chrome, rot=(0, 90, 0), verts=12))
    attach(root, rod('TrikeAxle', (-0.2, -0.22, 0.1), (0.2, -0.22, 0.1), 0.01, chrome, verts=8))
    attach(root, rod('TrikeFrame', (0, -0.22, 0.12), (0, 0.22, 0.42), 0.022, paint, verts=12))
    attach(root, rod('TrikeFork', (0, 0.28, 0.17), (0, 0.22, 0.55), 0.016, paint, verts=10))
    attach(root, rod('TrikeBars', (-0.17, 0.2, 0.56), (0.17, 0.2, 0.56), 0.012, chrome, verts=8))
    for side in (-1, 1):
        attach(root, cylinder(f'TrikeGrip{side}', 0.018, 0.06, (side * 0.17, 0.2, 0.56), rubber, rot=(0, 90, 0), verts=10))
    attach(root, box('TrikeSeat', (0.12, 0.16, 0.035), (0, -0.04, 0.33), rubber, bevel=0.012))
    attach(root, rod('TrikeStep', (-0.15, -0.26, 0.13), (0.15, -0.26, 0.13), 0.012, chrome, verts=8))


def striped_material(name, color_a, color_b, stripes=14):
    """Rayures verticales tout autour de l'axe Z de l'objet (seau de pop-corn)."""
    mat = principled(name, color_a, rough=0.6)
    tree = mat.node_tree
    bsdf = _bsdf(mat)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    around = tree.nodes.new('ShaderNodeTexGradient')
    around.gradient_type = 'RADIAL'
    tree.links.new(coords.outputs['Object'], around.inputs['Vector'])
    band = math_node(tree, 'FRACT', math_node(tree, 'MULTIPLY', around.outputs['Fac'], stripes))
    tree.links.new(mix_rgb(tree, math_node(tree, 'GREATER_THAN', band, 0.5), color_a, color_b), bsdf.inputs['Base Color'])
    return mat


def popcorn_bucket(loc, paper, corn, rng):
    """Seau de pop-corn rayé posé sur le tapis, qui déborde un peu."""
    x, y = loc
    shell('PopcornBucket', 0.1, 0.072, 0.17, (x, y, 0.085), (0, 0, 1), paper, thickness=0.003)
    cylinder('PopcornFloor', 0.072, 0.004, (x, y, 0.002), paper, verts=24)
    for i in range(70):
        r = 0.095 * math.sqrt(rng.random())
        a = rng.uniform(0, 2 * math.pi)
        z = 0.15 + 0.05 * (1 - (r / 0.095) ** 2) + rng.uniform(-0.012, 0.012)
        sphere(f'Corn{i}', rng.uniform(0.011, 0.016), (x + r * math.cos(a), y + r * math.sin(a), z), corn,
               scale=(1, rng.uniform(0.7, 1.0), rng.uniform(0.7, 1.0)), segments=8, rings=5)
    for i in range(7):
        a = rng.uniform(0, 2 * math.pi)
        r = rng.uniform(0.14, 0.4)
        sphere(f'CornSpill{i}', 0.013, (x + r * math.cos(a), y + r * math.sin(a), 0.022), corn, segments=8, rings=5)


def cobweb(name, corner, axes, size, material, rng):
    """Vieille toile tendue en travers d'un coin (mur, mur, plafond).

    `axes` donne les trois directions qui partent du coin le long des arêtes ;
    la toile occupe le triangle qui coupe le coin à `size` de lui. Rayons,
    tours affaissés, quelques trous et des fils qui pendent.
    """
    corner = Vector(corner)
    ends = [corner + Vector(a) * size for a in axes]
    hub = (ends[0] + ends[1] + ends[2]) / 3
    anchors = []
    for i in range(3):
        a, b = ends[i], ends[(i + 1) % 3]
        for t in (0.06, 0.3, 0.55, 0.8):
            anchors.append(a.lerp(b, t + rng.uniform(-0.05, 0.05)))
    for k, p in enumerate(anchors):
        pipe(f'{name}Ray{k}', [hub, p], 0.0016, material, resolution=2)
    for ring in range(7):
        t0 = 0.16 + 0.12 * ring
        pts = []
        for k in range(len(anchors) + 1):
            p = anchors[k % len(anchors)]
            q = anchors[(k + 1) % len(anchors)]
            a = hub.lerp(p, t0 + rng.uniform(-0.025, 0.025))
            pts.append(a)
            if k < len(anchors):
                b = hub.lerp(q, t0 + rng.uniform(-0.025, 0.025))
                mid = (a + b) / 2 - Vector((0, 0, 0.012 * t0))
                pts.append(mid)
        # Quelques tours déchirés : la toile est vieille.
        cut = rng.randrange(0, len(pts) - 6)
        keep = [pts[:cut], pts[cut + rng.randint(3, 6):]] if rng.random() < 0.45 else [pts]
        for j, part in enumerate(keep):
            if len(part) > 1:
                pipe(f'{name}Ring{ring}_{j}', part, 0.0011, material, resolution=2)
    for k in range(3):
        top = hub.lerp(rng.choice(anchors), rng.uniform(0.3, 0.8))
        drop = rng.uniform(0.06, 0.16)
        pipe(f'{name}Strand{k}', [top, top + Vector((rng.uniform(-0.01, 0.01), rng.uniform(-0.01, 0.01), -drop))],
             0.0009, material, resolution=2)
        sphere(f'{name}Dust{k}', 0.005, top - Vector((0, 0, drop)), material, segments=8, rings=5)


def lantern(loc, metal, glow):
    """Lampe-tempête posée en haut de l'étagère : une petite flamme chaude."""
    x, y, z = loc
    cylinder('LanternBase', 0.055, 0.05, (x, y, z + 0.025), metal, verts=24)
    no_shadow(cylinder('LanternGlass', 0.042, 0.12, (x, y, z + 0.11), glow, verts=24))
    for k in range(4):
        a = math.pi / 4 + k * math.pi / 2
        rod(f'LanternWire{k}', (x + 0.05 * math.cos(a), y + 0.05 * math.sin(a), z + 0.05),
            (x + 0.05 * math.cos(a), y + 0.05 * math.sin(a), z + 0.17), 0.003, metal, verts=6)
    cylinder('LanternCap', 0.05, 0.03, (x, y, z + 0.185), metal, verts=24)
    point_light('LanternFlame', (x, y, z + 0.11), 3.5, (1.0, 0.55, 0.22), 0.03)


# ─── La salle ────────────────────────────────────────────────────────────────

def build(scene):
    """Sous-sol de briques, la nuit, vu depuis un vieux canapé.

    Repères : X gauche-droite, Y vers le drap, Z en haut. La pièce va de
    x = -2,9 à 2,9, y = -3,2 à 3, z = 0 au plancher du dessus (2,5) ; les
    solives descendent à 2,3.
    """
    rng = random.Random(13)

    # Matières.
    concrete = add_noise_bump(principled('Concrete', (0.05, 0.044, 0.04), rough=0.86), 35, 0.12)
    add_color_variation(concrete, (0.028, 0.024, 0.022), (0.07, 0.062, 0.055), 1.4)
    brick_front = brick_material('BrickFront', 'X')
    brick_side = brick_material('BrickSide', 'Y')
    joist = wood_material('Joist', srgb('#2e1d13'), srgb('#1f130c'), srgb('#3e281a'), (0.4, 14.0, 0.4), rough=0.85)
    subfloor = plank_material('Subfloor')
    raw_wood = wood_material('RawWood', srgb('#6b4a2e'), srgb('#4a3020'), srgb('#7a5636'), (14.0, 0.5, 0.5))
    shelf_wood = wood_material('ShelfWood', srgb('#4a2f1e'), srgb('#33200f'), srgb('#5c3c24'), (14.0, 0.5, 0.5))
    copper = principled('Copper', (0.62, 0.3, 0.16), rough=0.4, metal=1.0)
    add_color_variation(copper, (0.55, 0.25, 0.13), (0.3, 0.33, 0.26), 5)
    iron = principled('CastIron', (0.022, 0.019, 0.018), rough=0.62, metal=0.5)
    valve_red = principled('ValveRed', (0.45, 0.012, 0.02), rough=0.45, coat=0.3)
    chrome = principled('Chrome', (0.55, 0.55, 0.57), rough=0.3, metal=1.0)
    proj_paint = add_noise_bump(principled('ProjPaint', (0.03, 0.035, 0.032), rough=0.45, metal=0.4), 300, 0.2)
    reel_mat = principled('Reel', (0.25, 0.25, 0.26), rough=0.35, metal=1.0)
    film = principled('Film', (0.03, 0.015, 0.008), rough=0.25, coat=0.6)
    velvet = add_noise_bump(principled('ChairVelvet', (0.09, 0.007, 0.01), rough=0.85, sheen=0.7,
                                       sheen_tint=(0.9, 0.5, 0.45)), 260, 0.1)
    add_color_variation(velvet, (0.06, 0.005, 0.008), (0.12, 0.012, 0.015), 4)
    coat_cloth = add_noise_bump(principled('CoatCloth', (0.012, 0.01, 0.01), rough=0.9, sheen=0.4), 180, 0.1)
    felt = principled('HatFelt', (0.008, 0.007, 0.007), rough=0.95, sheen=0.3)
    trike_red = principled('TrikeRed', (0.3, 0.008, 0.015), rough=0.4, coat=0.5)
    rubber = principled('Rubber', (0.01, 0.01, 0.01), rough=0.7)
    bucket_metal = principled('Bucket', (0.28, 0.28, 0.29), rough=0.5, metal=1.0)
    add_color_variation(bucket_metal, (0.3, 0.3, 0.31), (0.14, 0.07, 0.03), 4)
    leg_wood = principled('ChairLegs', (0.05, 0.022, 0.012), rough=0.4, coat=0.4)
    knit = knit_material('Throw')
    rug = rag_rug_material('Rug')
    sheet_cloth = add_noise_bump(principled('SheetCloth', (0.6, 0.56, 0.5), rough=0.95, sheen=0.4), 200, 0.06)
    nail = principled('Nail', (0.2, 0.19, 0.18), rough=0.4, metal=1.0)
    tape = principled('MaskingTape', (0.62, 0.5, 0.32), rough=0.8, emission=(0.85, 0.7, 0.45), strength=0.12)
    aluminium = principled('Aluminium', (0.6, 0.6, 0.62), rough=0.32, metal=1.0)
    clamp_metal = principled('ClampMetal', (0.05, 0.05, 0.055), rough=0.5, metal=0.8)
    bakelite = principled('Bakelite', (0.02, 0.012, 0.01), rough=0.35, coat=0.5)
    cord = principled('Cord', (0.03, 0.025, 0.022), rough=0.8)
    duct_wrap = add_noise_bump(principled('DuctWrap', (0.17, 0.155, 0.14), rough=1.0), 50, 0.3)
    add_color_variation(duct_wrap, (0.1, 0.09, 0.075), (0.2, 0.19, 0.17), 3)
    furnace_body = principled('FurnaceBody', (0.11, 0.1, 0.09), rough=0.55, metal=0.4)
    add_color_variation(furnace_body, (0.12, 0.11, 0.1), (0.1, 0.035, 0.015), 3)
    furnace_band = principled('FurnaceBand', (0.02, 0.018, 0.017), rough=0.45, metal=0.7)
    glass = glass_material('JarGlass')
    preserves = [principled(f'Preserve{k}', c, rough=0.35, coat=0.6)
                 for k, c in enumerate((DEEP, (0.3, 0.12, 0.02), (0.08, 0.1, 0.02), BLOOD, (0.35, 0.18, 0.04)))]
    cardboard = [add_noise_bump(principled(f'Cardboard{k}', c, rough=0.9), 60, 0.1)
                 for k, c in enumerate(((0.2, 0.12, 0.06), (0.16, 0.1, 0.055), (0.24, 0.16, 0.09)))]
    tapes = [principled('VhsBlack', (0.015, 0.014, 0.014), rough=0.4),
             principled('VhsRed', (0.2, 0.006, 0.012), rough=0.5), principled('VhsCream', (0.5, 0.42, 0.28), rough=0.6)]
    can = principled('PaintCan', (0.4, 0.38, 0.36), rough=0.35, metal=1.0)
    paint_lids = [principled('LidRed', (0.35, 0.01, 0.02), rough=0.5), principled('LidCream', (0.6, 0.5, 0.33), rough=0.5)]
    lid = principled('JarLid', (0.5, 0.35, 0.15), rough=0.4, metal=1.0)
    shelf_mats = {'glass': glass, 'preserves': preserves, 'lid': lid, 'cardboard': cardboard, 'tapes': tapes,
                  'can': can, 'paint': paint_lids}

    # Les cadres sont rendus presque blancs : le site y multiplie les images.
    screen_light = emissive('Screen', (1.0, 0.94, 0.84), 3.2)
    poster_art = principled('PosterArt', (0.85, 0.83, 0.78), rough=0.7, emission=(1.0, 0.95, 0.88), strength=0.6)
    poster_paper = principled('PosterPaper', (0.62, 0.58, 0.5), rough=0.8)
    bulb_glass = emissive('BulbGlass', (1.0, 0.72, 0.42), 60.0)
    clip_glow = emissive('ClipGlow', (1.0, 0.85, 0.65), 30.0)
    red_glass = emissive('RedGlass', (1.0, 0.03, 0.045), 30.0)
    fire = emissive('Fire', (1.0, 0.36, 0.06), 14.0)
    vent_glow = emissive('VentGlow', (1.0, 0.42, 0.14), 0.7)
    pilot = emissive('Pilot', (1.0, 0.05, 0.03), 25.0)
    flame = emissive('LanternGlow', (1.0, 0.6, 0.28), 6.0)

    # Coquille : sol, murs de briques, sablière, solives et plancher du dessus.
    length = Y_FRONT - Y_BACK
    mid_y = (Y_FRONT + Y_BACK) / 2
    box('Floor', (2 * W2 + 0.6, length + 0.6, 0.1), (0, mid_y, -0.05), concrete)
    box('WallFront', (2 * W2 + 0.6, 0.3, JOIST_Z + 0.05), (0, Y_FRONT + 0.15, (JOIST_Z - 0.05) / 2), brick_front)
    box('WallBack', (2 * W2 + 0.6, 0.3, JOIST_Z + 0.05), (0, Y_BACK - 0.15, (JOIST_Z - 0.05) / 2), brick_front)
    for side in (-1, 1):
        box(f'Wall{side}', (0.3, length + 0.6, JOIST_Z + 0.05), (side * (W2 + 0.15), mid_y, (JOIST_Z - 0.05) / 2), brick_side)
        box(f'Rim{side}', (0.3, length + 0.6, CEIL_Z - JOIST_Z + 0.04), (side * (W2 + 0.15), mid_y, (JOIST_Z + CEIL_Z) / 2),
            joist)
    for y, name in ((Y_FRONT + 0.15, 'RimFront'), (Y_BACK - 0.15, 'RimBack')):
        box(name, (2 * W2 + 0.6, 0.3, CEIL_Z - JOIST_Z + 0.04), (0, y, (JOIST_Z + CEIL_Z) / 2), joist)
    box('Subfloor', (2 * W2 + 0.6, length + 0.6, 0.03), (0, mid_y, CEIL_Z + 0.015), subfloor)
    for k in range(15):
        x = -2.8 + 0.4 * k
        box(f'Joist{k}', (0.05, length, CEIL_Z - JOIST_Z), (x, mid_y, (JOIST_Z + CEIL_Z) / 2), joist, bevel=0.004)
    # Entretoises en croix entre deux solives, au milieu de la portée.
    for k in range(14):
        x = -2.6 + 0.4 * k
        for sign in (-1, 1):
            box(f'Bridging{k}{sign}', (0.35, 0.025, 0.05), (x, 0.55 + sign * 0.03, (JOIST_Z + CEIL_Z) / 2), joist,
                rot=(0, sign * 26, 0))

    # Le drap et l'image du n°1 (16:9), un peu au-dessus du regard.
    sw, sh, sz = 2.5, 2.5 * 9 / 16, 1.38
    screen_corners = facing_rect((0, Y_FRONT - 0.014, sz), (0, 1, 0), sw, sh)
    quad('Screen', screen_corners, screen_light)
    bedsheet((-sw / 2, sw / 2, sz - sh / 2, sz + sh / 2), (0.28, 0.28, 0.36, 0.13), Y_FRONT - 0.01, sheet_cloth, nail, rng)
    frames = {'screen': screen_corners}

    # Les affiches (n°2 à n°5), deux par mur latéral ; la visite balaie de gauche à droite.
    poster_w, poster_h, poster_z = 0.66, 0.99, 1.45
    places = {'near': -0.05, 'far': 1.3}
    ranks = {'left-near': 2, 'left-far': 3, 'right-far': 4, 'right-near': 5}
    fixings = {'left-near': 'tape', 'left-far': 'nail', 'right-far': 'tape', 'right-near': 'nail'}
    for side, wall in ((-1, 'left'), (1, 'right')):
        for place, cy in places.items():
            slot = f'{wall}-{place}'
            rank = ranks[slot]
            frames[f'poster{rank}'] = wall_poster(slot, side, cy, poster_z, poster_w, poster_h, poster_art, poster_paper,
                                                 fixings[slot], tape if fixings[slot] == 'tape' else nail)
            # Bande de scotch de masquage sous l'affiche : le site y écrit le rang.
            plate_z = poster_z - poster_h / 2 - 0.1
            plate = side_wall_rect(side, side * (W2 - 0.011), cy, plate_z, 0.42, 0.09)
            quad(f'Plate_{slot}', plate, tape)
            frames[f'plate{rank}'] = plate
            clip_lamp(f'Clip_{slot}', side * 2.0, cy, (side * W2, cy, poster_z - 0.2), aluminium, clamp_metal, clip_glow, 45)

    # Tuyaux sous les solives : cuivre en travers, fonte le long du mur gauche.
    for k, (y, z) in enumerate(((2.62, 2.24), (2.7, 2.21))):
        pipe(f'Copper{k}', [(-W2, y, z), (W2, y, z)], 0.012, copper)
    valve_x = -2.15
    cylinder('ValveStem', 0.006, 0.08, (valve_x, 2.62, 2.18), chrome, verts=8)
    cylinder('ValveWheel', 0.055, 0.012, (valve_x, 2.62, 2.14), valve_red, verts=24)
    pipe('DrainRun', [(-W2 + 0.1, Y_BACK, 2.2), (-W2 + 0.1, 2.4, 2.2), (-W2 + 0.1, 2.4, 0.0)], 0.055, iron)
    pipe('Conduit', [(W2 - 0.08, Y_BACK, 2.27), (W2 - 0.08, 2.9, 2.27)], 0.012, chrome)

    # L'ampoule nue, au-dessus du fauteuil.
    bare_bulb('Bulb', -0.8, 0.2, 0.5, cord, bakelite, bulb_glass, 14)

    # Veilleuse rouge grillagée, au-dessus de la chaudière.
    red = Vector((1.68, Y_FRONT - 0.07, 1.98))
    box('RedLampBase', (0.17, 0.03, 0.12), red + Vector((0, 0.045, 0)), clamp_metal, bevel=0.008)
    no_shadow(sphere('RedLampGlass', 0.06, red, red_glass, scale=(1.0, 0.6, 0.7), segments=24, rings=12))
    for k, dz in enumerate((-0.03, 0.0, 0.03)):
        rod(f'RedCageH{k}', red + Vector((-0.07, -0.01, dz)), red + Vector((0.07, -0.01, dz)), 0.003, clamp_metal, verts=6)
    for k, dx in enumerate((-0.03, 0.03)):
        rod(f'RedCageV{k}', red + Vector((dx, -0.035, -0.05)), red + Vector((dx, -0.035, 0.05)), 0.003, clamp_metal, verts=6)
    point_light('RedLamp', red + Vector((0, -0.1, 0)), 28, (1.0, 0.03, 0.05), 0.06)

    octopus_furnace((2.1, 2.05), {'plinth': concrete, 'body': furnace_body, 'band': furnace_band, 'fire': fire,
                                  'duct': duct_wrap, 'flue': iron, 'chrome': chrome,
                                  'dial': principled('Dial', (0.62, 0.55, 0.4), rough=0.5),
                                  'needle': principled('Needle', (0.5, 0.01, 0.02), rough=0.4)})
    tricycle((-0.35, 1.75, 0), -55, trike_red, rubber, chrome)

    # Étagères : une dans le coin gauche du fond, une près du spectateur.
    shelving('ShelfCorner', (-2.17, Y_FRONT - 0.21, 0), 0, 1.05, 0.38, 1.95, 5, shelf_wood, shelf_mats, rng)
    shelving('ShelfNear', (-W2 + 0.21, -1.2, 0), -90, 0.8, 0.4, 1.85, 5, shelf_wood, shelf_mats, rng)
    lantern((-2.42, Y_FRONT - 0.2, 1.922), clamp_metal, flame)
    # Une vieille toile dans le coin, que la lampe-tempête éclaire.
    web = principled('Cobweb', (0.7, 0.68, 0.64), rough=0.45, emission=(0.9, 0.86, 0.8), strength=0.05)
    cobweb('Web', (-W2, Y_FRONT, JOIST_Z), ((0, -1, 0), (1, 0, 0), (0, 0, -1)), 0.4, web, random.Random(5))

    # À droite, près du spectateur : un manteau et un chapeau à une patère.
    coat_on_peg((W2 - 0.15, -0.98), coat_cloth, felt, shelf_wood)

    # Seau sous le tuyau qui goutte, cassettes et boîtes de film par terre.
    bucket = shell('Bucket', 0.15, 0.12, 0.3, (-2.5, 0.62, 0.15), (0, 0, 1), bucket_metal, thickness=0.006)
    cylinder('BucketBottom', 0.12, 0.01, (-2.5, 0.62, 0.005), bucket_metal, verts=32)
    cylinder('BucketWater', 0.128, 0.005, (-2.5, 0.62, 0.11), principled('Water', (0.01, 0.012, 0.012), rough=0.25),
             verts=32)
    rod('BucketHandle', (-2.5, 0.47, 0.3), (-2.5, 0.77, 0.3), 0.004, bucket_metal, verts=6)
    for i in range(5):
        box(f'FloorTape{i}', (0.106, 0.19, 0.026), (-1.42 + rng.uniform(-0.01, 0.01), 0.2, 0.013 + i * 0.027),
            rng.choice(tapes), bevel=0.002, rot=(0, 0, 20 + rng.uniform(-8, 8)))
    for i in range(3):
        cylinder(f'FilmCan{i}', 0.13, 0.03, (1.25 + rng.uniform(-0.015, 0.015), -0.15, 0.015 + i * 0.031), reel_mat,
                 verts=40)

    # Tapis tressé, fauteuil, caisse et projecteur.
    rug_obj = cylinder('Rug', 1.0, 0.012, (-0.1, 0.45, 0.006), rug, verts=64)
    rug_obj.scale = (1.1, 0.82, 1.0)
    rug_obj.rotation_euler = (0, 0, math.radians(4))
    chair_loc = Vector((-0.72, -0.08, 0.0))
    target = Vector((0, Y_FRONT, sz))
    chair_yaw = -math.degrees(math.atan2(target.x - chair_loc.x, target.y - chair_loc.y))
    armchair(chair_loc, chair_yaw, velvet, leg_wood, knit)

    crate_loc = Vector((0.8, -0.35, 0.0))
    crate_h = 0.34
    lens_guess = crate_loc + Vector((0, 0.3, crate_h + 0.1))
    aim = Vector((0, Y_FRONT, sz)) - lens_guess
    proj_yaw = -math.degrees(math.atan2(aim.x, aim.y))
    # Le projecteur ne lève le nez que de 7° (un livre sous les pieds avant) :
    # le faisceau, lui, part de l'objectif droit sur le drap.
    pitch = math.radians(7)
    proj_base = crate_loc + Vector((0, 0, crate_h + 0.14 * math.sin(pitch) + 0.01 * math.cos(pitch)))
    slat_crate('Crate', crate_loc, proj_yaw, (0.36, 0.48, crate_h), raw_wood)
    proj_root, lens_local, _ = projector(proj_base, proj_yaw, math.degrees(pitch), proj_paint, chrome, reel_mat, film,
                                         vent_glow, pilot)
    book = group('BookWedge', crate_loc + Vector((0, 0, crate_h)), proj_yaw)
    attach(book, box('Book', (0.2, 0.15, 0.03), (0, 0.13, 0.015), velvet, bevel=0.003))
    attach(book, box('BookPages', (0.19, 0.14, 0.024), (0.006, 0.13, 0.015), poster_paper))
    point_light('ProjLeak', to_world(proj_root, (-0.11, -0.09, 0.23)), 0.35, (1.0, 0.5, 0.2), 0.03)

    # Son fil passe derrière la caisse et court par terre jusqu'à une prise
    # du mur de droite.
    turn = Matrix.Rotation(math.radians(proj_yaw), 3, 'Z')

    def on_crate(x, y, z):
        return crate_loc + turn @ Vector((x, y, z))

    outlet_y = -0.44
    cable('ProjCord', [to_world(proj_root, (0.05, -0.172, 0.06)), to_world(proj_root, (0.05, -0.215, 0.05)),
                       on_crate(0.05, -0.255, 0.355), on_crate(0.055, -0.268, 0.2), on_crate(0.07, -0.29, 0.03),
                       on_crate(0.1, -0.36, 0.006), (1.35, -0.86, 0.006), (1.95, -0.72, 0.006), (2.45, -0.5, 0.006),
                       (W2 - 0.08, outlet_y - 0.02, 0.006), (W2 - 0.032, outlet_y, 0.04), (W2 - 0.032, outlet_y, 0.276)],
          0.0045, cord)
    box('Outlet', (0.012, 0.075, 0.115), (W2 - 0.006, outlet_y, 0.32), principled('OutletIvory', (0.42, 0.36, 0.26),
                                                                                  rough=0.45, coat=0.3), bevel=0.004)
    box('Plug', (0.04, 0.034, 0.046), (W2 - 0.032, outlet_y, 0.3), bakelite, bevel=0.006)

    # Un seau de pop-corn rayé au pied du fauteuil.
    popcorn_bucket((-0.05, 0.35), striped_material('PopcornPaper', (0.42, 0.012, 0.03), tuple(c * 0.75 for c in CREAM)),
                   principled('Popcorn', (0.8, 0.66, 0.4), rough=0.7), random.Random(7))

    # Faisceau : une lampe ponctuelle derrière un cache dont la fenêtre est
    # l'image du drap réduite (homothétie depuis la lampe) ; la lumière ne
    # sort donc que vers l'image, comme un vrai projecteur.
    lamp = to_world(proj_root, lens_local - Vector((0, 0.035, 0)))
    gate_t = 0.02 / (Y_FRONT - 0.014 - lamp.y)
    window = [lamp + (Vector(c) - lamp) * gate_t for c in screen_corners]
    gate_y = window[0].y
    left, right = window[0].x, window[1].x
    top, bottom = window[0].z, window[3].z
    cx, cz = (left + right) / 2, (top + bottom) / 2
    # Cache très mince : le faisceau monte en biais, une plaque épaisse en
    # rognerait les bords.
    reach, thin = 0.015, 0.0002  # le cache couvre tout le cône de la lampe, et tient dans l'objectif
    for name, size, loc in (('GateL', (left - (cx - reach), thin, 2 * reach), ((left + cx - reach) / 2, gate_y, cz)),
                            ('GateR', ((cx + reach) - right, thin, 2 * reach), ((right + cx + reach) / 2, gate_y, cz)),
                            ('GateT', (right - left, thin, (cz + reach) - top), (cx, gate_y, (top + cz + reach) / 2)),
                            ('GateB', (right - left, thin, bottom - (cz - reach)), (cx, gate_y, (bottom + cz - reach) / 2))):
        box(name, size, loc, clamp_metal)
    axis = Vector((0, Y_FRONT - 0.014, sz)) - lamp
    spread = max(axis.angle(Vector(c) - lamp) for c in screen_corners)
    beam = spot_light('ProjectorLamp', lamp, (0, Y_FRONT - 0.014, sz), 1600, math.degrees(spread) * 2 + 8, 0.0,
                      (1.0, 0.92, 0.8), 0.0)
    beam.data.shadow_soft_size = 0.0001

    haze_box('Haze', (-W2 + 0.05, Y_BACK + 0.05, 0.02), (W2 - 0.05, Y_FRONT - 0.05, JOIST_Z - 0.02), 0.011,
             noise_scale=1.2, anisotropy=0.35)
    pad, end = 1.1, 0.97
    near_t = 0.09 / axis.length
    near = [lamp + (Vector((sx * sw / 2 * pad, Y_FRONT - 0.014, sz + sz_ * sh / 2 * pad)) - lamp) * near_t
            for sx, sz_ in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    far = [lamp + (Vector((sx * sw / 2 * 1.06, Y_FRONT - 0.014, sz + sz_ * sh / 2 * 1.06)) - lamp) * end
           for sx, sz_ in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    far_y = far[0].y
    light_shaft('Beam', near, far, 0.1, anisotropy=0.2, noise_scale=4.0, contrast=0.35,
                ramps=((lamp.y + 0.05, lamp.y + 0.7, 0.15, 1.0), (far_y - 1.4, far_y, 1.0, 0.35)))

    return frames


SPEC = {
    'theme': 'thrill',
    'build': build,
    'camera': CAMERA,
    'yaw': 0.0,
    'u_range': (-85.0, 85.0),
    'v_range': (-0.9, 1.0),
    'world': (0.0012, 0.0008, 0.0009),
    'exposure': 0.6,
}
