"""Salle « Une chambre sous les guirlandes » (thème heart).

Une chambre douce, la nuit, pour les amateurs de romance et de drame : on
regarde le film depuis son lit, sous la couette. Le n°1 est projeté sur un
pan de mur blanc, entre une fenêtre ouverte sur la nuit bleue et un cœur de
guirlande ; les n°2 à n°5 sont encadrés sur les murs latéraux, chacun sous sa
petite lampe de tableau. Guirlandes au plafond et le long des murs, lampe de
chevet, plantes, tapis et photos souvenirs ; sur le lit, pop-corn, thé et
chocolats, et des mouchoirs à portée de main pour les fins tristes.
"""
import math
import random

import bmesh
import bpy
from mathutils import Vector

from kit import *  # noqa: F401,F403

# Repères : X gauche-droite, Y vers l'écran, Z en haut. Le spectateur est assis
# dans le lit, adossé aux oreillers, l'œil à 1,22 m. La chambre va de
# x = -2,4 à 2,4, y = -0,7 à 3,9 et z = 0 à 2,7.
CAMERA = (0.0, 0.0, 1.22)
W2, Y_BACK, Y_FRONT, H = 2.4, -0.7, 3.9, 2.7
WIN_X0, WIN_X1, WIN_Z0, WIN_Z1 = -2.2, -1.5, 0.82, 2.3   # fenêtre, à gauche de l'écran


def hex_color(code):
    """Couleur « #rrggbb » (sRGB) en valeurs linéaires, comme les attend Blender."""
    value = code.lstrip('#')
    out = []
    for i in (0, 2, 4):
        c = int(value[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


# Palette du thème heart.
INK, NIGHT = hex_color('#110a0d'), hex_color('#211119')
ROSE, DEEP = hex_color('#c2275f'), hex_color('#661030')
BLUSH, HONEY = hex_color('#ffb8cf'), hex_color('#f4cc83')
WARM = (1.0, 0.64, 0.32)          # lumière des ampoules, de la lampe et des bougies


# ─── Petits outils ───────────────────────────────────────────────────────────

def mix(a, b, t):
    return tuple(x + (y - x) * t for x, y in zip(a, b))


def smoothstep(e0, e1, x):
    t = min(1.0, max(0.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


def bsdf_of(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def quiet(material):
    """Source vue par la caméra mais pas tirée comme une lampe : des centaines
    d'ampoules minuscules feraient du bruit ; de petites lampes posées le long
    des fils éclairent à leur place."""
    try:
        material.cycles.emission_sampling = 'NONE'
    except (AttributeError, TypeError):
        pass
    return material


def mesh_object(name, verts, faces, material=None, smooth=True):
    mesh = bpy.data.meshes.new(PREFIX + name)
    mesh.from_pydata([Vector(v) for v in verts], [], faces)
    mesh.validate()
    for poly in mesh.polygons:
        poly.use_smooth = smooth
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    if material:
        obj.data.materials.append(material)
    return obj


def bm_object(name, bm, materials, smooth=True):
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = smooth
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    for material in materials:
        obj.data.materials.append(material)
    return obj


def solidify(obj, thickness, offset=-1.0):
    mod = obj.modifiers.new('Solid', 'SOLIDIFY')
    mod.thickness = thickness
    mod.offset = offset
    return obj


# ─── Guirlandes ──────────────────────────────────────────────────────────────

def hang(a, b, drop, steps=24):
    """Fil accroché en a et en b, qui pend de `drop` au milieu."""
    a, b = Vector(a), Vector(b)
    return [a.lerp(b, k / steps) - Vector((0, 0, drop * 4 * (k / steps) * (1 - k / steps)))
            for k in range(steps + 1)]


def spaced(points, step, first=None):
    """Points espacés de `step` le long d'une polyligne (la place des ampoules)."""
    pts = [Vector(p) for p in points]
    out, left = [], step / 2 if first is None else first
    for a, b in zip(pts, pts[1:]):
        seg, pos = (b - a).length, 0.0
        while seg > 0 and pos + left <= seg:
            pos += left
            out.append(a.lerp(b, pos / seg))
            left = step
        left -= seg - pos
    return out


def wire(name, points, radius, material, sides=5):
    """Fil fin en vrai maillage (il compte dans le contrôle des cadres)."""
    pts = [Vector(p) for p in points]
    verts, faces = [], []
    for i, p in enumerate(pts):
        tangent = (pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]).normalized()
        side = tangent.cross(Vector((0, 0, 1)))
        if side.length < 1e-3:
            side = tangent.cross(Vector((1, 0, 0)))
        side.normalize()
        up = side.cross(tangent)
        for k in range(sides):
            a = 2 * math.pi * k / sides
            verts.append(p + radius * (math.cos(a) * side + math.sin(a) * up))
    for i in range(len(pts) - 1):
        for k in range(sides):
            a, b = i * sides + k, i * sides + (k + 1) % sides
            faces.append((a, b, b + sides, a + sides))
    return mesh_object(name, verts, faces, material)


def bulbs(name, points, radius, materials, pick=None):
    """Petites ampoules rondes, toutes dans une maille ; `pick(k)` choisit la teinte."""
    bm = bmesh.new()
    for k, p in enumerate(points):
        geom = bmesh.ops.create_uvsphere(bm, u_segments=8, v_segments=6, radius=radius)
        bmesh.ops.translate(bm, vec=Vector(p), verts=geom['verts'])
        index = pick(k) if pick else 0
        for face in {f for v in geom['verts'] for f in v.link_faces}:
            face.material_index = index
    return bm_object(name, bm, materials)


def garland(name, points, step, radius, materials, wire_mat, pick=None, glow=None):
    """Guirlande : fil, ampoules tous les `step` mètres et, si `glow` vaut
    (pas, puissance, couleur, décalage), de petites lampes pour la lueur."""
    wire(name + 'Wire', points, 0.0012, wire_mat)
    spots = spaced(points, step)
    bulbs(name + 'Bulbs', [p - Vector((0, 0, radius * 0.7)) for p in spots], radius, materials, pick)
    if glow:
        every, power, color, offset = glow
        for k, p in enumerate(spaced(points, every)):
            light = point_light(f'{name}Glow{k}', p + Vector(offset), power, color, 0.05)
            light.visible_glossy = False
    return spots


def heart_xy(t):
    """Contour de cœur (t de 0 à 2π) : largeur de -1 à 1, creux en haut, pointe en bas."""
    x = math.sin(t) ** 3
    y = (13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t) + 2.5) / 16
    return x, y


# ─── Matières ────────────────────────────────────────────────────────────────

def plaster(name, color_a, color_b, rough=0.92, bump=0.07):
    """Peinture sur plâtre : deux tons très proches et un léger relief."""
    material = add_color_variation(principled(name, color_a, rough=rough), color_a, color_b, 2.5)
    return add_noise_bump(material, 70, bump)


def wallpaper(name, color_a, color_b, period=0.22, dado=0.92):
    """Papier peint à larges rayures au-dessus de la cimaise, uni en dessous.

    Les rayures suivent x + y (position dans la scène) : verticales sur les
    murs latéraux comme sur le mur du fond."""
    material = principled(name, color_a, rough=0.9)
    tree, bsdf = material.node_tree, bsdf_of(material)
    geometry = tree.nodes.new('ShaderNodeNewGeometry')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    nodes = {}
    for key, op, value in (('along', 'ADD', None), ('scale', 'MULTIPLY', 2 * math.pi / period),
                           ('wave', 'SINE', None), ('above', 'GREATER_THAN', dado), ('both', 'MULTIPLY', None)):
        node = tree.nodes.new('ShaderNodeMath')
        node.operation = op
        if value is not None:
            node.inputs[1].default_value = value
        nodes[key] = node
    edge = tree.nodes.new('ShaderNodeMapRange')       # bords des rayures un peu adoucis
    edge.inputs['From Min'].default_value = -0.2
    edge.inputs['From Max'].default_value = 0.2
    paint = tree.nodes.new('ShaderNodeMix')
    paint.data_type = 'RGBA'
    paint.inputs[6].default_value = (*color_a, 1)
    paint.inputs[7].default_value = (*color_b, 1)
    links = tree.links
    links.new(geometry.outputs['Position'], split.inputs['Vector'])
    links.new(split.outputs['X'], nodes['along'].inputs[0])
    links.new(split.outputs['Y'], nodes['along'].inputs[1])
    links.new(nodes['along'].outputs['Value'], nodes['scale'].inputs[0])
    links.new(nodes['scale'].outputs['Value'], nodes['wave'].inputs[0])
    links.new(nodes['wave'].outputs['Value'], edge.inputs['Value'])
    links.new(split.outputs['Z'], nodes['above'].inputs[0])
    links.new(edge.outputs['Result'], nodes['both'].inputs[0])
    links.new(nodes['above'].outputs['Value'], nodes['both'].inputs[1])
    links.new(nodes['both'].outputs['Value'], paint.inputs[0])
    links.new(paint.outputs[2], bsdf.inputs['Base Color'])
    return add_noise_bump(material, 70, 0.05)


def plank_floor(name, light_wood, dark_wood):
    """Parquet à lames : des « briques » longues dans l'axe du lit, veinées."""
    material = principled(name, light_wood, rough=0.55)
    tree, bsdf = material.node_tree, bsdf_of(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    mapping = tree.nodes.new('ShaderNodeMapping')
    mapping.inputs['Rotation'].default_value = (0, 0, math.radians(90))
    brick = tree.nodes.new('ShaderNodeTexBrick')
    brick.offset = 0.37
    brick.offset_frequency = 1
    brick.inputs['Scale'].default_value = 1.0
    brick.inputs['Brick Width'].default_value = 1.25
    brick.inputs['Row Height'].default_value = 0.15
    brick.inputs['Mortar Size'].default_value = 0.0025
    brick.inputs['Mortar Smooth'].default_value = 0.3
    brick.inputs['Bias'].default_value = 0.0
    brick.inputs['Color1'].default_value = (*light_wood, 1)
    brick.inputs['Color2'].default_value = (*dark_wood, 1)
    brick.inputs['Mortar'].default_value = (0.012, 0.006, 0.003, 1)
    grain = tree.nodes.new('ShaderNodeTexWave')
    grain.bands_direction = 'Y'
    grain.inputs['Scale'].default_value = 9.0
    grain.inputs['Distortion'].default_value = 6.0
    grain.inputs['Detail'].default_value = 3.0
    shade = tree.nodes.new('ShaderNodeValToRGB')
    shade.color_ramp.elements[0].color = (0.72, 0.72, 0.72, 1)
    shade.color_ramp.elements[1].color = (1.0, 1.0, 1.0, 1)
    times = tree.nodes.new('ShaderNodeMix')
    times.data_type = 'RGBA'
    times.blend_type = 'MULTIPLY'
    times.inputs[0].default_value = 1.0
    bump = tree.nodes.new('ShaderNodeBump')
    bump.invert = True
    bump.inputs['Strength'].default_value = 0.35
    bump.inputs['Distance'].default_value = 0.002
    links = tree.links
    links.new(coords.outputs['Object'], mapping.inputs['Vector'])
    links.new(mapping.outputs['Vector'], brick.inputs['Vector'])
    links.new(mapping.outputs['Vector'], grain.inputs['Vector'])
    links.new(grain.outputs['Fac'], shade.inputs['Fac'])
    links.new(brick.outputs['Color'], times.inputs[6])
    links.new(shade.outputs['Color'], times.inputs[7])
    links.new(times.outputs[2], bsdf.inputs['Base Color'])
    links.new(brick.outputs['Fac'], bump.inputs['Height'])
    links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return material


def banded_bump(material, scale, strength, direction='Y', profile='SIN', second=None):
    """Relief en bandes (piqûres de couette, côtes de tricot, lattes) ;
    `second` ajoute une deuxième série de bandes croisées (maille)."""
    tree, bsdf = material.node_tree, bsdf_of(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    wave = tree.nodes.new('ShaderNodeTexWave')
    wave.bands_direction = direction
    wave.wave_profile = profile
    wave.inputs['Scale'].default_value = scale
    wave.inputs['Distortion'].default_value = 0.4
    tree.links.new(coords.outputs['Object'], wave.inputs['Vector'])
    height = wave.outputs['Fac']
    if second:
        other = tree.nodes.new('ShaderNodeTexWave')
        other.bands_direction = second[0]
        other.wave_profile = 'SIN'
        other.inputs['Scale'].default_value = second[1]
        tree.links.new(coords.outputs['Object'], other.inputs['Vector'])
        times = tree.nodes.new('ShaderNodeMath')
        times.operation = 'MULTIPLY'
        tree.links.new(height, times.inputs[0])
        tree.links.new(other.outputs['Fac'], times.inputs[1])
        height = times.outputs['Value']
    bump = tree.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = strength
    tree.links.new(height, bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return material


def night_sky(name):
    """Ciel de nuit : bleu profond en haut, lueur rose de la ville sur l'horizon, étoiles."""
    material = bpy.data.materials.new(PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    height = tree.nodes.new('ShaderNodeMapRange')
    height.inputs['From Min'].default_value = -1.5
    height.inputs['From Max'].default_value = 7.5
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    elements = ramp.color_ramp.elements
    elements[0].position, elements[0].color = 0.0, (0.16, 0.05, 0.12, 1)
    elements[1].position, elements[1].color = 1.0, (0.003, 0.006, 0.03, 1)
    middle = elements.new(0.3)
    middle.color = (0.02, 0.022, 0.075, 1)
    stars = tree.nodes.new('ShaderNodeTexVoronoi')
    stars.inputs['Scale'].default_value = 2.4
    dots = tree.nodes.new('ShaderNodeMapRange')
    dots.inputs['From Min'].default_value = 0.0
    dots.inputs['From Max'].default_value = 0.05
    dots.inputs['To Min'].default_value = 2.5
    dots.inputs['To Max'].default_value = 0.0
    high = tree.nodes.new('ShaderNodeMath')
    high.operation = 'MULTIPLY'
    add = tree.nodes.new('ShaderNodeMix')
    add.data_type = 'RGBA'
    add.blend_type = 'ADD'
    add.inputs[7].default_value = (1.0, 0.94, 0.86, 1)
    emit = tree.nodes.new('ShaderNodeEmission')
    emit.inputs['Strength'].default_value = 1.0
    links = tree.links
    links.new(coords.outputs['Object'], split.inputs['Vector'])
    links.new(split.outputs['Z'], height.inputs['Value'])
    links.new(height.outputs['Result'], ramp.inputs['Fac'])
    links.new(coords.outputs['Object'], stars.inputs['Vector'])
    links.new(stars.outputs['Distance'], dots.inputs['Value'])
    links.new(dots.outputs['Result'], high.inputs[0])
    links.new(height.outputs['Result'], high.inputs[1])      # pas d'étoiles sur l'horizon
    links.new(high.outputs['Value'], add.inputs[0])
    links.new(ramp.outputs['Color'], add.inputs[6])
    links.new(add.outputs[2], emit.inputs['Color'])
    links.new(emit.outputs['Emission'], output.inputs['Surface'])
    return material


def photo(name, stops):
    """Petite photo souvenir : un dégradé vertical (ciel, horizon, sol) avec du grain."""
    material = principled(name, (0.5, 0.5, 0.5), rough=0.35)
    tree, bsdf = material.node_tree, bsdf_of(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    elements = ramp.color_ramp.elements
    (p0, c0), (p1, c1) = stops[0], stops[-1]
    elements[0].position, elements[0].color = p0, (*c0, 1)
    elements[1].position, elements[1].color = p1, (*c1, 1)
    for position, color in stops[1:-1]:
        elements.new(position).color = (*color, 1)
    tree.links.new(coords.outputs['UV'], split.inputs['Vector'])
    tree.links.new(split.outputs['Y'], ramp.inputs['Fac'])
    tree.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    return material


# ─── Objets ──────────────────────────────────────────────────────────────────

def waves(seed, count, freq, amp):
    """Bruit doux : somme de vagues de directions et de fréquences au hasard
    (rad/m dans l'intervalle `freq`), d'amplitude moyenne `amp`."""
    rng = random.Random(seed)
    parts = []
    for _ in range(count):
        a, f = rng.uniform(0, math.pi), rng.uniform(*freq)
        parts.append((math.cos(a) * f, math.sin(a) * f, rng.uniform(0, 2 * math.pi), rng.uniform(0.6, 1.0)))
    norm = amp / math.sqrt(count / 2)
    return lambda x, y: norm * sum(w * math.sin(kx * x + ky * y + p) for kx, ky, p, w in parts)


def draped(name, half_w, y_head, y_foot, top, side_drop, foot_drop, material, relief=None,
           radius=0.06, thickness=0.04, res=0.025, sway=0.012, seed=0, head_drop=0.0):
    """Tissu posé sur le matelas : le dessus suit `relief(x, y)`, les bords
    s'arrondissent sur l'arête (rayon `radius`) puis retombent de `side_drop`
    sur les côtés, de `foot_drop` au pied et de `head_drop` côté tête
    (0 : bord libre, pour une bande posée en travers)."""
    rng = random.Random(seed)
    ph = [rng.uniform(0, 2 * math.pi) for _ in range(2)]
    arc = radius * math.pi / 2
    edge_x = half_w - radius
    edge_f = y_foot - radius
    edge_h = y_head + radius

    def fold(s):
        # Abscisse à plat → (avancée horizontale, descente) autour de l'arête arrondie.
        if s <= 0:
            return s, 0.0
        if s <= arc:
            a = s / radius
            return radius * math.sin(a), radius * (1 - math.cos(a))
        return radius, radius + s - arc

    span_x = edge_x + arc + side_drop
    y_start = edge_h - arc - head_drop if head_drop > 0 else y_head
    y_end = edge_f + arc + foot_drop if foot_drop > 0 else y_foot
    nx = max(4, int(2 * span_x / res))
    ny = max(4, int((y_end - y_start) / res))
    verts, faces = [], []
    for i in range(nx + 1):
        sx = -span_x + 2 * span_x * i / nx
        for j in range(ny + 1):
            sy = y_start + (y_end - y_start) * j / ny
            hx, dx = fold(abs(sx) - edge_x)
            x = math.copysign(edge_x + hx, sx)
            y, dy, hang_y = sy, 0.0, 0.0
            if foot_drop > 0 and sy > edge_f:
                hy, dy = fold(sy - edge_f)
                y = edge_f + hy
                hang_y = max(0.0, dy - radius)
            elif head_drop > 0 and sy < edge_h:
                hy, dy = fold(edge_h - sy)
                y = edge_h - hy
            z = top - dx - dy
            hang_x = max(0.0, dx - radius)
            if hang_x > 0:
                # Le pan qui tombe s'évase un peu et ondule.
                x += math.copysign(0.03 * (hang_x / side_drop) ** 2
                                   + sway * math.sin(9 * sy + ph[0]) * min(1.0, hang_x / 0.08), sx)
            if hang_y > 0:
                y += 0.03 * (hang_y / foot_drop) ** 2 + sway * math.sin(9 * sx + ph[1]) * min(1.0, hang_y / 0.08)
            if relief:
                inside = max(abs(sx) - edge_x, sy - edge_f if foot_drop > 0 else -1.0,
                             edge_h - sy if head_drop > 0 else -1.0)
                z += relief(x, y) * (1 - smoothstep(-0.05, 0.0, inside))
            verts.append((x, y, z))
    for i in range(nx):
        for j in range(ny):
            a = i * (ny + 1) + j
            faces.append((a, a + ny + 1, a + ny + 2, a + 1))
    return solidify(mesh_object(name, verts, faces, material), thickness)


def cushion(name, size, loc, rot, material, puff=0.3):
    """Coussin rembourré : une sphère aplatie aux coins carrés (superellipsoïde)."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=28, v_segments=14, radius=1.0)
    w, d, t = size
    for v in bm.verts:
        x, y, z = v.co
        v.co = Vector((math.copysign(abs(x) ** puff, x) * w / 2,
                       math.copysign(abs(y) ** puff, y) * d / 2, z * t / 2))
    obj = bm_object(name, bm, [material])
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    return obj


def heart_cushion(name, width, thick, loc, rot, material, piping=None, steps=48, rings=12):
    """Coussin en cœur, bombé au milieu, avec un passepoil sur la couture."""
    if piping:
        cord = [(hx * width / 2, hy * width / 2, 0.0)
                for hx, hy in (heart_xy(2 * math.pi * k / 96) for k in range(97))]
        edge = wire(name + 'Piping', cord, 0.007, piping, sides=8)
        edge.location = loc
        edge.rotation_euler = [math.radians(a) for a in rot]
    bm = bmesh.new()
    grid = []
    for r in range(1, rings):
        phi = math.pi * r / rings
        scale = math.sin(phi) ** 0.4
        z = math.cos(phi) * thick / 2
        ring = []
        for k in range(steps):
            hx, hy = heart_xy(2 * math.pi * k / steps)
            ring.append(bm.verts.new((hx * scale * width / 2, hy * scale * width / 2, z)))
        grid.append(ring)
    top = bm.verts.new((0, 0, thick / 2))
    bottom = bm.verts.new((0, 0, -thick / 2))
    for k in range(steps):
        k2 = (k + 1) % steps
        bm.faces.new((top, grid[0][k], grid[0][k2]))
        bm.faces.new((bottom, grid[-1][k2], grid[-1][k]))
    for a, b in zip(grid, grid[1:]):
        for k in range(steps):
            k2 = (k + 1) % steps
            bm.faces.new((a[k], b[k], b[k2], a[k2]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    obj = bm_object(name, bm, [material])
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    return obj


def snake_plant(name, base, rng, material, leaves=11, height=0.72):
    """Sansevière : de longues lames dressées, pliées en V, un peu évasées."""
    bm = bmesh.new()
    for _ in range(leaves):
        yaw = rng.uniform(0, 2 * math.pi)
        out = Vector((math.cos(yaw), math.sin(yaw), 0))
        root = Vector(base) + out * rng.uniform(0.0, 0.05)
        length = height * rng.uniform(0.55, 1.0)
        width = rng.uniform(0.045, 0.07)
        lean = rng.uniform(0.05, 0.25)
        facing = rng.uniform(0, 2 * math.pi)
        side = Vector((math.cos(facing), math.sin(facing), 0))
        normal = side.cross(Vector((0, 0, 1)))
        rows = []
        for i in range(10):
            s = i / 10
            centre = root + Vector((0, 0, length * s)) + out * lean * length * s * s
            w = width * math.sin(math.pi * (0.15 + 0.85 * s)) ** 0.7
            rows.append([bm.verts.new(centre - side * w / 2), bm.verts.new(centre + normal * w * 0.18),
                         bm.verts.new(centre + side * w / 2)])
        tip = bm.verts.new(root + Vector((0, 0, length)) + out * lean * length)
        for a, b in zip(rows, rows[1:]):
            bm.faces.new((a[0], a[1], b[1], b[0]))
            bm.faces.new((a[1], a[2], b[2], b[1]))
        bm.faces.new((rows[-1][0], rows[-1][1], tip))
        bm.faces.new((rows[-1][1], rows[-1][2], tip))
    return solidify(bm_object(name, bm, [material]), 0.003, 0.0)


def heart_leaf(bm, attach, axis, size, cup=0.14, droop=0.3, mat_index=0, steps=22):
    """Feuille en cœur : `attach` est le bout du pétiole, `axis` la direction de la pointe."""
    axis = Vector(axis).normalized()
    side = axis.cross(Vector((0, 0, 1)))
    if side.length < 1e-3:
        side = Vector((1, 0, 0))
    side.normalize()
    normal = side.cross(axis).normalized()
    if normal.z < 0:
        normal.negate()

    def place(u, v):
        # u : le long de la nervure (0 au pétiole, 1 à la pointe), v : en travers.
        lift = cup * abs(v) - droop * max(u, 0) ** 2
        return Vector(attach) + (axis * u + side * v + normal * lift) * size

    centre = bm.verts.new(place(0.42, 0.0))
    ring = []
    for k in range(steps):
        hx, hy = heart_xy(2 * math.pi * k / steps)
        ring.append(bm.verts.new(place((0.47 - hy) / 1.376, hx * 0.62)))
    for k in range(steps):
        face = bm.faces.new((centre, ring[k], ring[(k + 1) % steps]))
        face.material_index = mat_index


def heart_leaf_plant(name, base, rng, leaf_mat, stem_mat, count=9, reach=0.75, size=0.26, facing=(0, -1, 0)):
    """Philodendron aux feuilles en cœur : des pétioles qui montent en arc depuis le pot."""
    bm = bmesh.new()
    base = Vector(base)
    toward = Vector(facing).normalized()
    for k in range(count):
        yaw = math.atan2(toward.y, toward.x) + rng.uniform(-1.6, 1.6)
        out = Vector((math.cos(yaw), math.sin(yaw), 0))
        rise = reach * rng.uniform(0.55, 1.0)
        spread = rng.uniform(0.12, 0.32)
        start = base + out * 0.03
        tip = base + out * spread + Vector((0, 0, rise))
        mid = base + out * spread * 0.2 + Vector((0, 0, rise * 0.85))
        path = [start.lerp(mid, t).lerp(mid.lerp(tip, t), t) for t in (i / 10 for i in range(11))]
        wire(f'{name}Stem{k}', path, 0.005, stem_mat)
        axis = out * 0.75 + Vector((0, 0, rng.uniform(-0.55, 0.05)))
        heart_leaf(bm, tip, axis, size * rng.uniform(0.75, 1.1))
    return bm_object(name, bm, [leaf_mat])


def pot(name, loc, radius, height, material, soil):
    """Pot droit avec sa terre."""
    cylinder(name, radius, height, (loc[0], loc[1], loc[2] + height / 2), material, verts=28)
    cylinder(name + 'Soil', radius * 0.92, 0.01, (loc[0], loc[1], loc[2] + height - 0.02), soil, verts=28)


def candle(name, loc, radius, height, wax, flame, power=0.5):
    """Bougie allumée : cire, flamme et sa petite lumière."""
    x, y, z = loc
    cylinder(name, radius, height, (x, y, z + height / 2), wax, verts=24)
    tip = Vector((x, y, z + height + 0.016))
    blob = bmesh.new()
    bmesh.ops.create_uvsphere(blob, u_segments=10, v_segments=8, radius=1.0)
    for v in blob.verts:
        v.co = Vector((v.co.x * 0.006, v.co.y * 0.006, v.co.z * 0.016 + max(0.0, v.co.z) * 0.006))
    flame_obj = bm_object(name + 'Flame', blob, [flame])
    flame_obj.location = tip
    light = point_light(name + 'Light', tip + Vector((0, 0, 0.02)), power, (1.0, 0.55, 0.2), 0.01)
    light.visible_glossy = False


def mug(name, loc, ceramic, drink):
    """Tasse avec son anse et un fond de thé."""
    x, y, z = loc
    cylinder(name, 0.04, 0.09, (x, y, z + 0.045), ceramic, verts=28)
    cylinder(name + 'Tea', 0.035, 0.004, (x, y, z + 0.082), drink, verts=24)
    arc = [(x + 0.04 + 0.025 * math.sin(math.pi * t), y, z + 0.022 + 0.046 * t) for t in (i / 12 for i in range(13))]
    wire(name + 'Handle', arc, 0.006, ceramic, sides=6)


def popcorn_bowl(name, loc, rng, bowl_mat, corn_mat):
    """Saladier de pop-corn, bien rempli."""
    x, y, z = loc
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=32, radius1=0.075, radius2=0.115, depth=0.075)
    bmesh.ops.translate(bm, vec=Vector((x, y, z + 0.0375)), verts=bm.verts)
    bm_object(name, bm, [bowl_mat])
    corn = bmesh.new()
    for _ in range(70):
        r = 0.105 * math.sqrt(rng.random())
        a = rng.uniform(0, 2 * math.pi)
        heap = 0.035 * (1 - (r / 0.11) ** 2)
        centre = Vector((x + r * math.cos(a), y + r * math.sin(a), z + 0.072 + heap + rng.uniform(-0.006, 0.01)))
        geom = bmesh.ops.create_icosphere(corn, subdivisions=1, radius=rng.uniform(0.011, 0.017))
        for v in geom['verts']:
            v.co = centre + v.co * rng.uniform(0.75, 1.3)
    bm_object(name + 'Corn', corn, [corn_mat])


def heart_prism(bm, centre, scale, z0, z1, turn, steps=64):
    """Cœur extrudé de z0 à z1, à plat ; `turn` (degrés) tourne la pointe, d'abord vers -Y."""
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    low, high = [], []
    for k in range(steps):
        hx, hy = heart_xy(2 * math.pi * k / steps)
        x, y = hx * scale, hy * scale
        px, py = centre[0] + c * x - s * y, centre[1] + s * x + c * y
        low.append(bm.verts.new((px, py, z0)))
        high.append(bm.verts.new((px, py, z1)))
    for k in range(steps):
        k2 = (k + 1) % steps
        bm.faces.new((low[k], low[k2], high[k2], high[k]))
    bm.faces.new(low)
    bm.faces.new(high)


def heart_box(name, centre, scale, turn, box_mat, ribbon_mat):
    """Boîte de chocolats en cœur, couvercle un peu plus large, ruban et nœud doré."""
    x, y, z = centre
    bm = bmesh.new()
    heart_prism(bm, (x, y), scale, z, z + 0.045, turn)
    heart_prism(bm, (x, y), scale * 1.06, z + 0.03, z + 0.06, turn)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm_object(name, bm, [box_mat], smooth=False)
    # Ruban dans l'axe du cœur, du creux (y = 0,47) à la pointe (y = -0,91), et nœud au milieu.
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    mid = -0.22 * scale * 1.06
    box(name + 'Ribbon', (0.016, 1.37 * scale * 1.06, 0.003), (x - s * mid, y + c * mid, z + 0.0615), ribbon_mat,
        rot=(0, 0, turn))
    for k, a in enumerate((35, -35)):
        loop = bmesh.new()
        bmesh.ops.create_uvsphere(loop, u_segments=12, v_segments=8, radius=1.0)
        for v in loop.verts:
            v.co = Vector((v.co.x * 0.03, v.co.y * 0.013, v.co.z * 0.01))
        obj = bm_object(f'{name}Bow{k}', loop, [ribbon_mat])
        obj.location = (x, y, z + 0.068)
        obj.rotation_euler = (0, 0, math.radians(turn + 90 + a))
        offset = Vector((0.026, 0, 0))
        offset.rotate(obj.rotation_euler)
        obj.location = Vector(obj.location) + offset
    knot = bmesh.new()
    bmesh.ops.create_uvsphere(knot, u_segments=10, v_segments=8, radius=0.011)
    bmesh.ops.translate(knot, vec=Vector((x, y, z + 0.068)), verts=knot.verts)
    bm_object(name + 'Knot', knot, [ribbon_mat])


def tissue_box(name, centre, turn, box_mat, slot_mat, tissue_mat):
    """Boîte de mouchoirs, un mouchoir qui dépasse en voile : pour les drames."""
    x, y, z = centre
    w, d, h = 0.2, 0.11, 0.085
    box(name, (w, d, h), (x, y, z + h / 2), box_mat, 0.006, rot=(0, 0, turn))
    slot = cylinder(name + 'Slot', 0.05, 0.002, (x, y, z + h + 0.0005), slot_mat, rot=(0, 0, turn), verts=32)
    slot.scale = (1.0, 0.36, 1.0)                    # fente ovale sur le dessus
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    bm = bmesh.new()
    rings, steps = 6, 24
    tip = bm.verts.new((x, y, z + h + 0.1))
    grid = []
    for r in range(1, rings + 1):
        rho = r / rings
        ring = []
        for k in range(steps):
            a = 2 * math.pi * k / steps
            lx = 0.05 * rho * math.cos(a) * (1 + 0.18 * math.sin(3 * a))
            ly = 0.016 * rho * math.sin(a)
            lz = 0.1 * (1 - rho ** 1.2) + 0.01 * rho * math.sin(2 * a + 1.0)
            ring.append(bm.verts.new((x + c * lx - s * ly, y + s * lx + c * ly, z + h + lz)))
        grid.append(ring)
    for k in range(steps):
        bm.faces.new((tip, grid[0][k], grid[0][(k + 1) % steps]))
    for a, b in zip(grid, grid[1:]):
        for k in range(steps):
            k2 = (k + 1) % steps
            bm.faces.new((a[k], b[k], b[k2], a[k2]))
    solidify(bm_object(name + 'Tissue', bm, [tissue_mat]), 0.002, 0.0)


# ─── Contrôles ───────────────────────────────────────────────────────────────

def check_frames(scene, frames):
    """Un rayon de l'œil vers 81 points de chaque cadre ne doit rien toucher
    avant lui (lampe, fil, plante, bordure…). Écrit le bilan dans la console."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eye = Vector(CAMERA)
    for name, corners in sorted(frames.items()):
        tl, tr, br, bl = (Vector(c) for c in corners)
        hits = {}
        for i in range(9):
            for j in range(9):
                u, v = 0.02 + 0.96 * i / 8, 0.02 + 0.96 * j / 8
                point = tl.lerp(tr, u).lerp(bl.lerp(br, u), v)
                ray = point - eye
                found, _, _, _, obj, _ = scene.ray_cast(depsgraph, eye, ray.normalized(), distance=ray.length - 0.004)
                if found:
                    hits[obj.name] = hits.get(obj.name, 0) + 1
        state = ', '.join(f'{k} ×{n}' for k, n in sorted(hits.items())) or 'dégagé'
        print(f'cadres : {name} → {state}')


def bloom(scene, threshold, strength, size):
    """Léger halo autour des ampoules, de la lune et des flammes (compositeur).
    L'écran et les affiches restent sous le seuil : leurs bords restent nets."""
    tree = bpy.data.node_groups.new(PREFIX + 'Bloom', 'CompositorNodeTree')
    tree.interface.new_socket('Image', in_out='OUTPUT', socket_type='NodeSocketColor')
    layers = tree.nodes.new('CompositorNodeRLayers')
    glare = tree.nodes.new('CompositorNodeGlare')
    for socket, choices in (('Type', ('Bloom', 'BLOOM')), ('Quality', ('High', 'HIGH'))):
        for choice in choices:
            try:
                glare.inputs[socket].default_value = choice
                break
            except (TypeError, ValueError):
                continue
    glare.inputs['Threshold'].default_value = threshold
    glare.inputs['Strength'].default_value = strength
    glare.inputs['Size'].default_value = size
    output = tree.nodes.new('NodeGroupOutput')
    tree.links.new(layers.outputs['Image'], glare.inputs['Image'])
    tree.links.new(glare.outputs['Image'], output.inputs[0])
    scene.compositing_node_group = tree
    scene.render.use_compositing = True


# ─── La chambre ──────────────────────────────────────────────────────────────

def build(scene):
    """Chambre de 4,8 × 4,6 m, la nuit ; le lit au premier plan, l'écran en face."""
    rng = random.Random(14)
    frames = {}

    wall_tone = hex_color('#422538')
    wall = wallpaper('Wall', wall_tone, hex_color('#4f2c44'))
    trim = principled('Trim', mix(wall_tone, (0.6, 0.5, 0.5), 0.1), rough=0.55)
    ceiling = plaster('Ceiling', (0.085, 0.05, 0.07), (0.075, 0.045, 0.062), bump=0.03)
    cream_trim = principled('CreamTrim', (0.55, 0.45, 0.4), rough=0.5)
    floor = plank_floor('Floor', (0.15, 0.072, 0.034), (0.11, 0.05, 0.024))
    white_wall = principled('ProjectionWall', (0.8, 0.78, 0.76), rough=0.95)
    walnut = principled('Walnut', (0.085, 0.038, 0.018), rough=0.55, coat=0.1)
    oak = principled('Oak', (0.32, 0.17, 0.08), rough=0.6)
    brass = principled('Brass', (0.8, 0.56, 0.3), rough=0.32, metal=1.0)
    copper = principled('Copper', (0.55, 0.28, 0.14), rough=0.35, metal=1.0)
    velvet_deep = add_noise_bump(principled('VelvetDeep', DEEP, rough=0.8, sheen=1.0, sheen_tint=BLUSH), 260, 0.06)
    velvet_rose = add_noise_bump(principled('VelvetRose', mix(ROSE, DEEP, 0.3), rough=0.8, sheen=1.0,
                                            sheen_tint=BLUSH), 260, 0.06)
    velvet_honey = add_noise_bump(principled('VelvetHoney', mix(HONEY, (0.5, 0.25, 0.05), 0.45), rough=0.8,
                                             sheen=0.9, sheen_tint=(1.0, 0.85, 0.6)), 260, 0.06)
    sheet = principled('Sheet', mix(BLUSH, (0.8, 0.7, 0.68), 0.45), rough=0.85, sheen=0.4)
    duvet_mat = add_noise_bump(principled('Duvet', (0.5, 0.24, 0.3), rough=0.85, sheen=0.6,
                                          sheen_tint=(1.0, 0.85, 0.88)), 120, 0.05)
    knit = banded_bump(principled('Knit', mix(DEEP, ROSE, 0.35), rough=0.95, sheen=0.7, sheen_tint=BLUSH),
                       14.0, 0.6, 'X', 'SIN', ('Y', 22.0))
    rug_cream = add_noise_bump(principled('RugCream', (0.62, 0.52, 0.45), rough=1.0, sheen=0.8), 320, 0.5)
    rug_rose = add_noise_bump(principled('RugRose', mix(DEEP, ROSE, 0.3), rough=1.0, sheen=0.8), 320, 0.5)
    ceramic = principled('Ceramic', mix(ROSE, BLUSH, 0.45), rough=0.25, coat=0.6)
    ceramic_cream = principled('CeramicCream', (0.72, 0.64, 0.55), rough=0.3, coat=0.5)
    terracotta = principled('Terracotta', (0.32, 0.12, 0.06), rough=0.8)
    basket = banded_bump(principled('Basket', (0.36, 0.22, 0.1), rough=0.9), 30.0, 0.8, 'Z', 'SIN', ('X', 30.0))
    soil = principled('Soil', (0.02, 0.012, 0.008), rough=1.0)
    leaf = add_color_variation(principled('Leaf', (0.02, 0.07, 0.025), rough=0.42, sheen=0.2),
                               (0.015, 0.05, 0.02), (0.035, 0.1, 0.035), 6)
    snake_leaf = banded_bump(add_color_variation(principled('SnakeLeaf', (0.03, 0.08, 0.03), rough=0.4),
                                                 (0.02, 0.055, 0.02), (0.06, 0.12, 0.04), 18), 12.0, 0.15, 'Z')
    stem = principled('Stem', (0.03, 0.08, 0.025), rough=0.5)
    wax = principled('Wax', (0.85, 0.74, 0.6), rough=0.6)
    bsdf_of(wax).inputs['Subsurface Weight'].default_value = 0.4
    flame = quiet(emissive('Flame', (1.0, 0.56, 0.18), 30.0))
    tea = principled('Tea', (0.06, 0.025, 0.01), rough=0.1)
    corn = add_noise_bump(principled('Popcorn', (0.85, 0.72, 0.5), rough=0.8), 400, 0.4)
    paper_cream = principled('Paper', (0.8, 0.73, 0.62), rough=0.9)
    book_mats = [principled(f'Book{k}', c, rough=0.7) for k, c in
                 enumerate((mix(DEEP, ROSE, 0.2), (0.62, 0.55, 0.45), mix(HONEY, (0.3, 0.15, 0.05), 0.5),
                            (0.05, 0.05, 0.08), mix(BLUSH, ROSE, 0.4)))]
    glass = principled('Glass', (1.0, 1.0, 1.0), rough=0.03)
    bsdf_of(glass).inputs['Transmission Weight'].default_value = 1.0
    bsdf_of(glass).inputs['IOR'].default_value = 1.45
    bulb_warm = quiet(emissive('BulbWarm', (1.0, 0.58, 0.22), 9.0))
    bulb_pink = quiet(emissive('BulbPink', (1.0, 0.3, 0.5), 9.0))
    # L'écran et les affiches sont rendus clairs et unis : le site y multiplie
    # l'image du n°1 et les affiches, qui prennent ainsi la lumière de la chambre.
    screen_light = emissive('Screen', (1.0, 0.97, 0.94), 2.6)
    poster_paper = principled('PosterPaper', (0.9, 0.88, 0.85), rough=0.9,
                              emission=(1.0, 0.95, 0.88), strength=0.9)
    mat_board = principled('MatBoard', (0.7, 0.62, 0.52), rough=0.9)
    card = principled('Card', (0.78, 0.7, 0.58), rough=0.9, emission=(1.0, 0.9, 0.75), strength=0.15)
    tape = principled('Tape', mix(ROSE, BLUSH, 0.5), rough=0.6)

    # ── Coque : sol, plafond, murs, plinthes, cimaise et corniche ──
    depth = Y_FRONT - Y_BACK
    mid_y = (Y_FRONT + Y_BACK) / 2
    box('Floor', (2 * W2 + 0.4, depth + 0.4, 0.1), (0, mid_y, -0.05), floor)
    box('Ceiling', (2 * W2 + 0.4, depth + 0.4, 0.1), (0, mid_y, H + 0.05), ceiling)
    for side, name in ((-1, 'L'), (1, 'R')):
        box(f'Wall{name}', (0.2, depth + 0.4, H), (side * (W2 + 0.1), mid_y, H / 2), wall)
    box('WallBack', (2 * W2, 0.2, H), (0, Y_BACK - 0.1, H / 2), wall)
    # Mur du fond percé de la fenêtre.
    box('FrontL', (WIN_X0 + W2, 0.2, H), ((-W2 + WIN_X0) / 2, Y_FRONT + 0.1, H / 2), wall)
    box('FrontR', (W2 - WIN_X1, 0.2, H), ((WIN_X1 + W2) / 2, Y_FRONT + 0.1, H / 2), wall)
    box('FrontUnder', (WIN_X1 - WIN_X0, 0.2, WIN_Z0), ((WIN_X0 + WIN_X1) / 2, Y_FRONT + 0.1, WIN_Z0 / 2), wall)
    box('FrontOver', (WIN_X1 - WIN_X0, 0.2, H - WIN_Z1), ((WIN_X0 + WIN_X1) / 2, Y_FRONT + 0.1, (H + WIN_Z1) / 2),
        wall)

    def run_trim(label, height, thick, z, material, bevel=0.004):
        # Moulure qui fait le tour des murs latéraux et du mur du fond (hors fenêtre).
        for side, name in ((-1, 'L'), (1, 'R')):
            box(f'{label}{name}', (thick, depth, height), (side * (W2 - thick / 2), mid_y, z), material, bevel)
        spans = [(-W2, WIN_X0), (WIN_X1, W2)]
        if not WIN_Z0 - height / 2 <= z <= WIN_Z1 + height / 2:
            spans.append((WIN_X0, WIN_X1))
        for k, (x0, x1) in enumerate(spans):
            box(f'{label}F{k}', (x1 - x0, thick, height), ((x0 + x1) / 2, Y_FRONT - thick / 2, z), material, bevel)

    run_trim('Skirting', 0.12, 0.018, 0.06, cream_trim)
    run_trim('DadoRail', 0.035, 0.025, 0.9, cream_trim)
    run_trim('CorniceA', 0.09, 0.07, H - 0.045, cream_trim, 0.01)
    run_trim('CorniceB', 0.03, 0.11, H - 0.1, cream_trim, 0.008)
    # Panneaux moulurés sous la cimaise, sur les murs latéraux.
    for side, name in ((-1, 'L'), (1, 'R')):
        x = side * (W2 - 0.008)
        y = Y_BACK + 0.25
        k = 0
        while y + 0.8 < Y_FRONT - 0.1:
            y0, y1, z0, z1 = y, y + 0.8, 0.22, 0.78
            for part, size, loc in (('T', (0.016, y1 - y0, 0.02), (x, (y0 + y1) / 2, z1)),
                                    ('B', (0.016, y1 - y0, 0.02), (x, (y0 + y1) / 2, z0)),
                                    ('A', (0.016, 0.02, z1 - z0), (x, y0, (z0 + z1) / 2)),
                                    ('Z', (0.016, 0.02, z1 - z0), (x, y1, (z0 + z1) / 2))):
                box(f'Panel{name}{k}{part}', size, loc, trim, 0.004)
            y += 0.95
            k += 1

    # ── Fenêtre : châssis à deux battants, vitre, nuit dehors, rideaux ──
    win_w, win_h = WIN_X1 - WIN_X0, WIN_Z1 - WIN_Z0
    win_cx, win_cz = (WIN_X0 + WIN_X1) / 2, (WIN_Z0 + WIN_Z1) / 2
    frame_y = Y_FRONT + 0.12
    sash = principled('Sash', (0.7, 0.66, 0.6), rough=0.45)
    for name, size, loc in (('Head', (win_w, 0.06, 0.06), (win_cx, frame_y, WIN_Z1 - 0.03)),
                            ('Foot', (win_w, 0.06, 0.07), (win_cx, frame_y, WIN_Z0 + 0.035)),
                            ('JambL', (0.06, 0.06, win_h), (WIN_X0 + 0.03, frame_y, win_cz)),
                            ('JambR', (0.06, 0.06, win_h), (WIN_X1 - 0.03, frame_y, win_cz)),
                            ('Mullion', (0.05, 0.06, win_h), (win_cx, frame_y, win_cz))):
        box(f'Win{name}', size, loc, sash, 0.004)
    for k in (1, 2):
        z = WIN_Z0 + win_h * k / 3
        box(f'WinBar{k}', (win_w, 0.03, 0.022), (win_cx, frame_y, z), sash, 0.003)
    pane = box('WinGlass', (win_w - 0.04, 0.006, win_h - 0.04), (win_cx, frame_y + 0.01, win_cz), glass)
    pane.visible_shadow = False          # la lune passe la vitre
    box('WinSill', (win_w + 0.12, 0.16, 0.035), (win_cx, Y_FRONT + 0.03, WIN_Z0 - 0.0175), cream_trim, 0.006)
    # Dehors : ciel, lune, toits de l'autre côté de la rue et fenêtres allumées.
    quad('Sky', [(-10.0, Y_FRONT + 8, 9.0), (3.0, Y_FRONT + 8, 9.0), (3.0, Y_FRONT + 8, -4.0),
                 (-10.0, Y_FRONT + 8, -4.0)], night_sky('Sky'))
    moon = cylinder('Moon', 0.26, 0.02, (-4.7, Y_FRONT + 7.5, 3.55), quiet(emissive('Moon', (1.0, 0.93, 0.82), 7.0)),
                    rot=(90, 0, 0), verts=40)
    moon.visible_shadow = False
    roof_mat = principled('Roofs', (0.006, 0.007, 0.014), rough=1.0)
    lit_window = quiet(emissive('LitWindow', (1.0, 0.66, 0.32), 3.0))
    x, k = -7.5, 0
    while x < -1.5:
        width = rng.uniform(1.3, 2.4)
        top = rng.uniform(0.15, 1.1)
        cx = x + width / 2
        box(f'House{k}', (width, 1.5, top + 8), (cx, Y_FRONT + 5.5, top / 2 - 4), roof_mat)
        if rng.random() < 0.6:
            # Pignon : un carré posé sur la pointe, dont la moitié haute dépasse.
            gable = width * 0.55
            box(f'Roof{k}', (gable, 1.4, gable), (cx, Y_FRONT + 5.55, top), roof_mat, rot=(0, 45, 0))
        for c in range(rng.randint(1, 2)):
            box(f'Chimney{k}_{c}', (0.18, 0.18, 0.55), (x + rng.uniform(0.2, width - 0.2), Y_FRONT + 5.3, top + 0.25),
                roof_mat)
        for w in range(rng.randint(1, 3)):
            wx, wz = x + rng.uniform(0.25, width - 0.25), top - rng.uniform(0.35, 0.75)
            quad(f'Lit{k}_{w}', [(wx - 0.12, Y_FRONT + 4.74, wz + 0.18), (wx + 0.12, Y_FRONT + 4.74, wz + 0.18),
                                 (wx + 0.12, Y_FRONT + 4.74, wz - 0.18), (wx - 0.12, Y_FRONT + 4.74, wz - 0.18)],
                 lit_window)
        x += width + rng.uniform(0.05, 0.3)
        k += 1
    point_light('StreetGlow', (-3.5, Y_FRONT + 3.5, -2.5), 120, (1.0, 0.55, 0.3), 1.0)
    # La lune entre par la fenêtre et pose une flaque bleutée sur le pied du lit.
    moonlight = area_light('Moonlight', (-3.4, Y_FRONT + 2.4, 3.3), (-0.45, 1.05, 0.7), 380, (0.45, 0.45),
                           (0.55, 0.66, 1.0))
    moonlight.visible_glossy = False
    # Rideaux de velours de part et d'autre, sur une tringle en laiton.
    rod_y, rod_z = Y_FRONT - 0.13, 2.5
    folded_curtain('CurtainL', -W2 + 0.02, WIN_X0 + 0.1, rod_y, 0.02, rod_z - 0.03, velvet_deep, wave=0.1, depth=0.035)
    folded_curtain('CurtainR', WIN_X1 - 0.08, -1.22, rod_y, 0.02, rod_z - 0.03, velvet_deep, wave=0.1, depth=0.035)
    cylinder('CurtainRod', 0.011, W2 - 1.12, ((-W2 - 1.12) / 2 + 0.0, rod_y, rod_z), brass, rot=(0, 90, 0), verts=16)
    for name, x in (('L', -W2 + 0.04), ('R', -1.13)):
        finial = bmesh.new()
        bmesh.ops.create_uvsphere(finial, u_segments=14, v_segments=10, radius=0.022)
        bmesh.ops.translate(finial, vec=Vector((x, rod_y, rod_z)), verts=finial.verts)
        bm_object(f'Finial{name}', finial, [brass])
    # Rideau de lumières derrière les rideaux, devant la vitre.
    for k in range(7):
        x = -2.07 + k * (0.42 / 6)
        length = rng.uniform(0.85, 1.35)
        strand = [(x, Y_FRONT + 0.04, WIN_Z1 - 0.04 - length * t) for t in (i / 8 for i in range(9))]
        garland(f'Drop{k}', strand, 0.065, 0.0055, [bulb_warm], copper)
    for k in range(3):
        light = point_light(f'DropGlow{k}', (-2.05 + k * 0.2, Y_FRONT - 0.05, 1.75 - k * 0.15), 0.7, WARM, 0.08)
        light.visible_glossy = False

    # ── Le n°1, projeté sur un pan de mur peint en blanc ──
    screen_w, screen_cz = 2.0, 1.58
    screen_h = screen_w * 9 / 16
    screen = facing_rect((0, Y_FRONT - 0.006, screen_cz), (0, 1, 0), screen_w, screen_h)
    quad('Screen', screen, screen_light)
    frames['screen'] = screen
    box('ProjectionPanel', (screen_w + 0.12, 0.004, screen_h + 0.12), (0, Y_FRONT - 0.002, screen_cz), white_wall)
    for name, size, loc in (('T', (screen_w + 0.16, 0.006, 0.02), (0, Y_FRONT - 0.003, screen_cz + screen_h / 2 + 0.07)),
                            ('B', (screen_w + 0.16, 0.006, 0.02), (0, Y_FRONT - 0.003, screen_cz - screen_h / 2 - 0.07)),
                            ('L', (0.02, 0.006, screen_h + 0.16), (-screen_w / 2 - 0.07, Y_FRONT - 0.003, screen_cz)),
                            ('R', (0.02, 0.006, screen_h + 0.16), (screen_w / 2 + 0.07, Y_FRONT - 0.003, screen_cz))):
        box(f'PanelFrame{name}', size, loc, cream_trim, 0.002)
    bounce = area_light('ScreenBounce', (0, Y_FRONT - 0.2, screen_cz), CAMERA, 22, (1.8, 1.0), (0.82, 0.88, 1.0))
    bounce.visible_glossy = False

    # Buffet bas sous l'image : bougies, tourne-disque, vase de fleurs séchées.
    slats = banded_bump(principled('Slats', (0.085, 0.038, 0.018), rough=0.55), 40.0, 0.5, 'X', 'SAW')
    box('Sideboard', (1.9, 0.4, 0.41), (0, Y_FRONT - 0.22, 0.345), slats, 0.008)
    box('SideboardTop', (1.94, 0.42, 0.03), (0, Y_FRONT - 0.22, 0.565), walnut, 0.006)
    for sx in (-0.88, 0.88):
        for sy in (Y_FRONT - 0.36, Y_FRONT - 0.08):
            cylinder(f'SideboardLeg{sx}{sy:.1f}', 0.018, 0.15, (sx, sy, 0.075), brass, verts=12)
    for k, x in enumerate((-0.32, 0.32)):
        cylinder(f'Knob{k}', 0.012, 0.02, (x, Y_FRONT - 0.43, 0.42), brass, rot=(90, 0, 0), verts=14)
    top = 0.58
    tray_z = top + 0.006
    cylinder('CandleTray', 0.16, 0.012, (-0.68, Y_FRONT - 0.22, tray_z), brass, verts=36)
    for k, (dx, dy, height) in enumerate(((-0.06, 0.03, 0.17), (0.06, -0.02, 0.12), (0.0, -0.08, 0.08))):
        candle(f'Candle{k}', (-0.68 + dx, Y_FRONT - 0.22 + dy, tray_z + 0.006), 0.035, height, wax, flame, 0.45)
    # Tourne-disque : socle, plateau, disque noir à étiquette rose, bras.
    box('Turntable', (0.4, 0.32, 0.08), (0.05, Y_FRONT - 0.22, top + 0.04), walnut, 0.008)
    cylinder('Record', 0.145, 0.004, (0.0, Y_FRONT - 0.22, top + 0.083), principled('Vinyl', INK, rough=0.25), verts=48)
    cylinder('RecordLabel', 0.045, 0.005, (0.0, Y_FRONT - 0.22, top + 0.084), principled('Label', ROSE, rough=0.6),
             verts=32)
    wire('ToneArm', [(0.19, Y_FRONT - 0.1, top + 0.11), (0.17, Y_FRONT - 0.25, top + 0.1),
                     (0.09, Y_FRONT - 0.31, top + 0.092)], 0.004, brass)
    # Vase et branches séchées, assez bas pour ne pas toucher l'image.
    vase = bmesh.new()
    bmesh.ops.create_cone(vase, cap_ends=True, segments=28, radius1=0.06, radius2=0.035, depth=0.2)
    bmesh.ops.translate(vase, vec=Vector((0.68, Y_FRONT - 0.2, top + 0.1)), verts=vase.verts)
    bm_object('Vase', vase, [ceramic_cream])
    dried = principled('Dried', (0.55, 0.38, 0.22), rough=0.9, sheen=0.6)
    for k in range(7):
        a = rng.uniform(-0.9, 0.9)
        tip = Vector((0.68 + 0.16 * math.sin(a), Y_FRONT - 0.2 + rng.uniform(-0.05, 0.05), top + 0.27 + rng.uniform(0, 0.04)))
        path = [Vector((0.68, Y_FRONT - 0.2, top + 0.18)).lerp(tip, t) for t in (0, 0.5, 1)]
        wire(f'DriedStem{k}', path, 0.0025, dried)
        plume = bmesh.new()
        bmesh.ops.create_uvsphere(plume, u_segments=10, v_segments=8, radius=1.0)
        for v in plume.verts:
            v.co = Vector((v.co.x * 0.018, v.co.y * 0.018, v.co.z * 0.05))
        obj = bm_object(f'DriedPlume{k}', plume, [dried])
        obj.location = tip
        obj.rotation_euler = (0, math.radians(math.degrees(a) * 0.4), 0)

    # ── Cœur de guirlande à droite de l'image ──
    heart_c = Vector((1.72, Y_FRONT - 0.03, 1.62))
    outline = []
    for k in range(97):
        hx, hy = heart_xy(2 * math.pi * k / 96)
        outline.append(heart_c + Vector((hx * 0.27, 0, hy * 0.27)))
    wire('HeartWreath', outline, 0.004, copper, sides=6)
    heart_spots = spaced(outline, 0.04)
    bulbs('HeartBulbs', [p + Vector((0, -0.008, 0)) for p in heart_spots], 0.0075, [bulb_pink, bulb_warm],
          lambda k: k % 3 == 2)
    heart_glow = point_light('HeartGlow', heart_c + Vector((0, -0.18, 0)), 3.0, (1.0, 0.4, 0.6), 0.12)
    heart_glow.visible_glossy = False

    # Philodendron dans l'angle, sous le cœur.
    pot('CornerPot', (1.88, 3.52, 0.0), 0.15, 0.3, basket, soil)
    heart_leaf_plant('CornerPlant', (1.88, 3.52, 0.28), rng, leaf, stem, count=11, reach=0.75, size=0.27,
                     facing=(-0.6, -1, 0))
    uplight = spot_light('PlantUplight', (1.75, 3.35, 0.05), (1.9, 3.6, 1.2), 4.0, 70, 0.8, WARM, 0.02)
    uplight.visible_glossy = False

    # ── Les affiches n°2 à n°5, encadrées, chacune sous une lampe de tableau ──
    z_mid = 1.65
    for rank, side, cy, width in ((2, -1, 1.6, 0.52), (3, -1, 3.05, 0.6), (4, 1, 3.05, 0.6), (5, 1, 1.6, 0.52)):
        height = width * 1.5
        corners = side_wall_rect(side, side * (W2 - 0.03), cy, z_mid, width, height)
        quad(f'Poster{rank}', corners, poster_paper)
        frames[f'poster{rank}'] = corners
        # Passe-partout et baguette de laiton, juste en retrait du plan de l'affiche.
        mat_w, bar = 0.035, 0.022
        box(f'Mat{rank}', (0.01, width + 2 * mat_w, height + 2 * mat_w), (side * (W2 - 0.024), cy, z_mid), mat_board)
        outer_w, outer_h = width + 2 * mat_w, height + 2 * mat_w
        for name, size, offset in (('T', (0.029, outer_w + 2 * bar, bar), (0, outer_h / 2 + bar / 2)),
                                   ('B', (0.029, outer_w + 2 * bar, bar), (0, -outer_h / 2 - bar / 2)),
                                   ('A', (0.029, bar, outer_h), (outer_w / 2 + bar / 2, 0)),
                                   ('Z', (0.029, bar, outer_h), (-outer_w / 2 - bar / 2, 0))):
            box(f'Frame{rank}{name}', size, (side * (W2 - 0.0145), cy + offset[0], z_mid + offset[1]), brass, 0.004)
        # Lampe de tableau : barre de laiton au bout d'un bras, au-dessus du cadre.
        top_z = z_mid + outer_h / 2 + bar
        lamp_x = side * (W2 - 0.15)
        cylinder(f'PicLamp{rank}', 0.017, width * 0.55, (lamp_x, cy, top_z + 0.11), brass, rot=(90, 0, 0), verts=16)
        cylinder(f'PicArm{rank}', 0.006, 0.15, (side * (W2 - 0.075), cy, top_z + 0.12), brass, rot=(0, 90, 0), verts=10)
        box(f'PicMount{rank}', (0.012, 0.05, 0.07), (side * (W2 - 0.006), cy, top_z + 0.12), brass, 0.003)
        lamp = spot_light(f'PicLight{rank}', (lamp_x, cy, top_z + 0.09), (side * W2, cy, z_mid - 0.15), 5.0, 85, 0.9,
                          (1.0, 0.8, 0.55), 0.03)
        lamp.visible_glossy = False
        # Petite carte crème scotchée sous le cadre : le site y écrit le rang.
        card_w, card_h = 0.3, 0.1
        card_z = z_mid - outer_h / 2 - bar - 0.085
        box(f'Card{rank}', (0.003, card_w, card_h), (side * (W2 - 0.0035), cy, card_z), card)
        frames[f'plate{rank}'] = side_wall_rect(side, side * (W2 - 0.0056), cy, card_z, card_w - 0.02, card_h - 0.025)
        quad(f'Plate{rank}', frames[f'plate{rank}'], card)
        box(f'Tape{rank}', (0.0015, 0.07, 0.028), (side * (W2 - 0.0058), cy, card_z + card_h / 2 + 0.006), tape)

    # Mur de gauche, entre les n°2 et n°3 : photos souvenirs pincées sur une guirlande.
    photo_mats = [photo('PhotoSunset', ((0.0, (0.05, 0.02, 0.03)), (0.32, (0.25, 0.08, 0.06)),
                                        (0.4, (0.95, 0.45, 0.2)), (1.0, (0.35, 0.18, 0.4)))),
                  photo('PhotoSea', ((0.0, (0.55, 0.45, 0.3)), (0.35, (0.6, 0.5, 0.35)), (0.42, (0.05, 0.25, 0.4)),
                                     (0.6, (0.3, 0.55, 0.75)), (1.0, (0.6, 0.75, 0.9)))),
                  photo('PhotoBloom', ((0.0, (0.15, 0.2, 0.05)), (0.5, (0.8, 0.3, 0.4)), (1.0, (0.95, 0.75, 0.7)))),
                  photo('PhotoCity', ((0.0, (0.02, 0.02, 0.05)), (0.35, (0.4, 0.15, 0.25)), (0.5, (0.12, 0.08, 0.2)),
                                      (1.0, (0.02, 0.03, 0.1))))]
    polaroid = principled('Polaroid', (0.8, 0.78, 0.74), rough=0.8)
    line = hang((-W2 + 0.02, 2.0, 2.0), (-W2 + 0.02, 2.6, 2.0), 0.09)
    garland('PhotoLine', line, 0.06, 0.0055, [bulb_warm], copper)
    for k, t in enumerate((0.14, 0.38, 0.62, 0.86)):
        y = 2.0 + 0.6 * t
        z = 2.0 - 0.09 * 4 * t * (1 - t) - 0.012
        tilt = rng.uniform(-7, 7)
        card_obj = box(f'Polaroid{k}', (0.002, 0.088, 0.107), (-W2 + 0.012, y, z - 0.0535), polaroid,
                       rot=(tilt, 0, 0))
        pic = quad(f'Photo{k}', side_wall_rect(-1, 0.0, 0.0, 0.0, 0.078, 0.078), photo_mats[k])
        pic.location = (-W2 + 0.0135, y, z - 0.0535)
        pic.rotation_euler = card_obj.rotation_euler
        # Le quad est construit autour de l'origine : on le remonte dans la partie haute du cadre blanc.
        pic.location.z += 0.008 * math.cos(math.radians(tilt))
        box(f'Peg{k}', (0.012, 0.012, 0.03), (-W2 + 0.016, y, z), oak)

    # Mur de droite, entre les n°4 et n°5 : étagère, livres, bougie, pothos qui retombe.
    shelf_z = 1.45
    box('Shelf', (0.16, 0.62, 0.03), (W2 - 0.08, 2.3, shelf_z), oak, 0.004)
    y = 2.03
    for k, (thick, tall) in enumerate(((0.035, 0.22), (0.03, 0.19), (0.04, 0.24), (0.028, 0.17))):
        box(f'ShelfBook{k}', (0.14, thick, tall), (W2 - 0.085, y + thick / 2, shelf_z + 0.015 + tall / 2),
            book_mats[k % len(book_mats)], 0.003, rot=(0, 0, 0) if k < 3 else (-12, 0, 0))
        y += thick + 0.004
    pot('ShelfPot', (W2 - 0.085, 2.36, shelf_z + 0.015), 0.055, 0.1, terracotta, soil)
    leaves_bm = bmesh.new()
    for k, (dy, length) in enumerate(((-0.03, 0.32), (0.02, 0.45), (0.05, 0.25))):
        start = Vector((W2 - 0.13, 2.36 + dy, shelf_z + 0.1))
        path = [start + Vector((-0.06 * min(1, t * 3), 0.03 * math.sin(t * 5), -length * max(0.0, t - 0.15)))
                for t in (i / 10 for i in range(11))]
        wire(f'Vine{k}', path, 0.0025, stem)
        for p_i, p in enumerate(path[2:], start=2):
            sign = 1 if p_i % 2 else -1
            heart_leaf(leaves_bm, p, Vector((-0.4, 0.45 * sign, -0.6)), 0.05)
    bm_object('Pothos', leaves_bm, [leaf])
    candle('ShelfCandle', (W2 - 0.085, 2.53, shelf_z + 0.015), 0.03, 0.07, wax, flame, 0.35)

    # ── Le lit : sommier de velours, matelas, couette, plaid, coussins ──
    foot = 1.45
    box('BedBase', (1.6, foot + 0.6, 0.24), (0, (foot - 0.62) / 2, 0.22), velvet_deep, 0.02)
    for sx in (-0.72, 0.72):
        for sy in (-0.55, foot - 0.08):
            cylinder(f'BedLeg{sx}{sy:.1f}', 0.03, 0.1, (sx, sy, 0.05), walnut, verts=12)
    box('Mattress', (1.6, foot + 0.62, 0.24), (0, (foot - 0.62) / 2, 0.46), sheet, 0.05)

    big_folds = waves(31, 5, (2.5, 5.0), 0.018)
    # Plis de drapé : segments qui partent du flanc des jambes, en biais vers le bord et le pied.
    fold_rng = random.Random(52)
    folds = []
    for s in (-1, 1):
        for y0 in (0.08, 0.36, 0.62, 0.86):
            a = math.radians(fold_rng.uniform(12, 38))
            folds.append((s * fold_rng.uniform(0.2, 0.26), y0 + fold_rng.uniform(-0.05, 0.05),
                          s * math.cos(a), math.sin(a), fold_rng.uniform(0.35, 0.6),
                          fold_rng.uniform(0.018, 0.03), fold_rng.uniform(0.03, 0.045)))
    tray_x, tray_y = -0.55, 0.74
    choc_x, choc_y = 0.5, 0.76

    def legs(x, y):
        # Les jambes du spectateur sous la couette, genoux un peu relevés, pieds au bout.
        along = smoothstep(-0.15, 0.3, y) * (1 - smoothstep(0.88, 1.05, y))
        lift = 0.06 + 0.035 * math.exp(-((y - 0.42) ** 2) / (2 * 0.16 ** 2))
        ridge = max(lift * along * math.exp(-((x - c) ** 2) / (2 * 0.1 ** 2)) for c in (-0.13, 0.13))
        feet = max(0.075 * math.exp(-((x - c) ** 2) / (2 * 0.07 ** 2) - ((y - 0.97) ** 2) / (2 * 0.06 ** 2))
                   for c in (-0.15, 0.15))
        return max(ridge, feet)

    def drape(x, y):
        # Plis souples, épais au départ des jambes, qui s'effacent vers le bord.
        total = 0.0
        for x0, y0, dx, dy, length, amp, width in folds:
            px, py = x - x0, y - y0
            t = (px * dx + py * dy) / length
            if 0.0 < t < 1.0:
                d = px * dy - py * dx
                total += amp * smoothstep(0.0, 0.15, t) * (1 - t) ** 1.3 * math.exp(-d * d / (2 * width * width))
        return total

    def quilting(x, y):
        # Piqûres tous les 30 cm : la couette gonfle entre deux sillons fins.
        fx, fy = ((x - 0.15) / 0.3) % 1.0, (y / 0.3) % 1.0
        gx, gy = min(fx, 1 - fx) * 0.3, min(fy, 1 - fy) * 0.3
        return 0.02 * (1 - math.exp(-gx * gx / (2 * 0.03 ** 2))) * (1 - math.exp(-gy * gy / (2 * 0.03 ** 2)))

    def pressed(x, y):
        # Le plateau et la boîte de chocolats aplatissent la couette sous eux.
        out = min(max(abs(x - tray_x) - 0.21, abs(y - tray_y) - 0.15),
                  math.hypot(x - choc_x, y - choc_y) - 0.12)
        return 0.25 + 0.75 * smoothstep(-0.02, 0.08, out)

    def duvet_relief(x, y):
        return (legs(x, y) + drape(x, y) + quilting(x, y) + big_folds(x, y)) * pressed(x, y)

    duvet_top = 0.64
    draped('Duvet', 0.84, -0.4, foot + 0.02, duvet_top, 0.36, 0.34, duvet_mat, duvet_relief, radius=0.08,
           thickness=0.06, res=0.018, seed=3)
    # Plaid tricoté plié en travers du pied du lit, au-delà des pieds ; il
    # retombe sur les côtés et au pied, son bord avant est roulé.
    throw_top = duvet_top + 0.095
    draped('Throw', 0.92, 1.1, foot + 0.05, throw_top, 0.32, 0.3, knit, lambda x, y: legs(x, y) + big_folds(x, y),
           radius=0.08, thickness=0.03, seed=5, head_drop=0.035)
    # Coussin cœur debout, adossé au coussin couleur miel couché derrière lui.
    cushion('HoneyCushion', (0.36, 0.34, 0.12), (0.5, 1.32, throw_top + 0.06), (6, -4, 18), velvet_honey)
    heart_cushion('HeartCushion', 0.32, 0.11, (0.46, 1.17, throw_top + 0.15), (70, 0, -14), velvet_rose,
                  velvet_deep)
    # Plateau du film : pop-corn et deux tasses de thé, posé sur le haut des plis.
    under = max(duvet_relief(tray_x + dx, tray_y + dy) for dx in (-0.2, 0.0, 0.2) for dy in (-0.14, 0.0, 0.14))
    tray_c = Vector((tray_x, tray_y, duvet_top + under + 0.004))
    box('Tray', (0.42, 0.3, 0.012), tray_c, oak, 0.003)
    for name, size, off in (('N', (0.42, 0.012, 0.035), (0, 0.144)), ('S', (0.42, 0.012, 0.035), (0, -0.144)),
                            ('E', (0.012, 0.3, 0.035), (0.204, 0)), ('W', (0.012, 0.3, 0.035), (-0.204, 0))):
        box(f'TrayRim{name}', size, tray_c + Vector((off[0], off[1], 0.016)), oak, 0.003)
    popcorn_bowl('Popcorn', (tray_c.x - 0.06, tray_c.y + 0.01, tray_c.z + 0.006), rng, ceramic, corn)
    mug('MugA', (tray_c.x + 0.12, tray_c.y + 0.07, tray_c.z + 0.006), ceramic_cream, tea)
    mug('MugB', (tray_c.x + 0.13, tray_c.y - 0.07, tray_c.z + 0.006), ceramic, tea)
    # Boîte de chocolats en cœur, posée sur la couette à droite.
    satin_red = principled('SatinRed', mix(ROSE, DEEP, 0.15), rough=0.35, sheen=0.4, sheen_tint=BLUSH, coat=0.3)
    gold_ribbon = principled('GoldRibbon', mix(HONEY, (0.55, 0.3, 0.08), 0.35), rough=0.3, metal=0.4)
    under_choc = max(duvet_relief(choc_x + dx, choc_y + dy) for dx in (-0.1, 0.0, 0.1) for dy in (-0.08, 0.0, 0.08))
    heart_box('Chocolates', (choc_x, choc_y, duvet_top + under_choc + 0.002), 0.12, -28, satin_red, gold_ribbon)

    # Grand tapis moelleux sous le lit, bordé de rose : il dépasse de part et d'autre.
    box('Rug', (3.9, 3.4, 0.018), (0, 1.6, 0.009), rug_rose)
    box('RugInner', (3.6, 3.1, 0.02), (0, 1.6, 0.01), rug_cream)

    # ── Chevet de droite : guéridon, lampe à abat-jour, mouchoirs et tasse ──
    table = Vector((1.3, 0.62, 0.0))
    cylinder('SideTable', 0.24, 0.025, table + Vector((0, 0, 0.56)), oak, verts=40)
    cylinder('SideTableStem', 0.022, 0.54, table + Vector((0, 0, 0.28)), walnut, verts=16)
    cylinder('SideTableFoot', 0.15, 0.02, table + Vector((0, 0, 0.01)), walnut, verts=32)
    lamp_c = table + Vector((0.04, 0.06, 0.5725))
    body = bmesh.new()
    bmesh.ops.create_uvsphere(body, u_segments=24, v_segments=14, radius=1.0)
    for v in body.verts:
        v.co = Vector((v.co.x * 0.085, v.co.y * 0.085, v.co.z * 0.1 + 0.1))
    bmesh.ops.translate(body, vec=lamp_c, verts=body.verts)
    bm_object('LampBody', body, [ceramic])
    cylinder('LampNeck', 0.012, 0.08, lamp_c + Vector((0, 0, 0.23)), brass, verts=12)
    shade_mat = principled('LampShade', (0.8, 0.6, 0.45), rough=0.9, emission=(1.0, 0.5, 0.22), strength=0.45)
    shade = bmesh.new()
    bmesh.ops.create_cone(shade, cap_ends=False, segments=36, radius1=0.17, radius2=0.12, depth=0.2)
    bmesh.ops.translate(shade, vec=lamp_c + Vector((0, 0, 0.35)), verts=shade.verts)
    bm_object('LampShade', shade, [shade_mat])
    bulb_light = point_light('LampBulb', lamp_c + Vector((0, 0, 0.32)), 30.0, (1.0, 0.6, 0.3), 0.04)
    bulb_light.visible_glossy = False
    tissue_white = principled('Tissue', (0.86, 0.84, 0.82), rough=0.85, sheen=0.4)
    tissue_box('Tissues', tuple(table + Vector((-0.08, -0.08, 0.5725))), -20,
               principled('TissueBox', mix(ROSE, BLUSH, 0.45), rough=0.45, coat=0.2),
               principled('TissueSlot', mix(ROSE, DEEP, 0.6), rough=0.6), tissue_white)
    mug('NightMug', table + Vector((0.13, -0.1, 0.5725)), ceramic_cream, tea)

    # ── À gauche du lit : sansevière dans son panier, pouf, livres et lanterne ──
    pot('Basket', (-1.95, 1.45, 0.0), 0.16, 0.28, basket, soil)
    snake_plant('SnakePlant', (-1.95, 1.45, 0.26), rng, snake_leaf, leaves=12, height=0.7)
    pouf = (-1.42, 0.72)
    add_bevel(cylinder('Pouf', 0.24, 0.36, (pouf[0], pouf[1], 0.18), velvet_deep, verts=40), 0.04, 4)
    z = 0.36
    for k, (w, d, t, turn) in enumerate(((0.24, 0.18, 0.035, 8), (0.21, 0.16, 0.03, -9))):
        box(f'PoufBook{k}', (w, d, t), (pouf[0] + 0.05, pouf[1] - 0.04, z + t / 2), book_mats[(k + 1) % len(book_mats)],
            0.003, rot=(0, 0, turn))
        z += t
    lantern_c = Vector((pouf[0] - 0.08, pouf[1] + 0.07, 0.36))
    black_metal = principled('BlackMetal', (0.02, 0.018, 0.02), rough=0.4, metal=0.8)
    box('LanternBase', (0.14, 0.14, 0.02), lantern_c + Vector((0, 0, 0.01)), black_metal, 0.003)
    box('LanternTop', (0.15, 0.15, 0.025), lantern_c + Vector((0, 0, 0.235)), black_metal, 0.004)
    for k, (dx, dy) in enumerate(((-0.065, -0.065), (0.065, -0.065), (0.065, 0.065), (-0.065, 0.065))):
        box(f'LanternPost{k}', (0.008, 0.008, 0.21), lantern_c + Vector((dx, dy, 0.125)), black_metal)
    ring = [lantern_c + Vector((0.025 * math.cos(math.pi * t), 0, 0.25 + 0.03 * math.sin(math.pi * t)))
            for t in (i / 10 for i in range(11))]
    wire('LanternRing', ring, 0.003, black_metal)
    candle('LanternCandle', tuple(lantern_c + Vector((0, 0, 0.02))), 0.03, 0.08, wax, flame, 0.8)

    # ── Guirlandes : festons au plafond, d'un mur à l'autre, et le long des murs ──
    for k, y in enumerate((0.75, 1.6, 2.45, 3.3)):
        line = hang((-W2 + 0.06, y, H - 0.1), (W2 - 0.06, y + 0.05, H - 0.1), 0.3 - 0.03 * k, 40)
        garland(f'Ceiling{k}', line, 0.11, 0.011, [bulb_warm, bulb_pink], copper, lambda i: i % 7 == 3,
                (0.55, 0.6, WARM, (0, 0, -0.06)))
    for side, name in ((-1, 'L'), (1, 'R')):
        x = side * (W2 - 0.03)
        y = 0.0
        hooks = []
        while y <= Y_FRONT - 0.15:
            hooks.append(y)
            y += 0.62
        points = []
        for a, b in zip(hooks, hooks[1:]):
            part = hang((x, a, H - 0.17), (x, b, H - 0.17), 0.09, 10)
            points.extend(part if not points else part[1:])
        garland(f'WallLights{name}', points, 0.075, 0.0065, [bulb_warm], copper, None,
                (0.62, 0.45, WARM, (-side * 0.12, 0, -0.06)))

    # ── Lumière d'ambiance ──
    fill = area_light('Fill', (0, 1.4, H - 0.05), (0, 1.4, 0), 3, (3.0, 2.5), (1.0, 0.7, 0.5))
    fill.visible_glossy = False
    bloom(scene, 3.0, 0.5, 0.6)
    check_frames(scene, frames)
    return frames


SPEC = {
    'theme': 'heart',
    'build': build,
    'camera': CAMERA,
    'yaw': 0.0,
    'u_range': (-85.0, 85.0),
    'v_range': (-0.9, 1.0),
    'world': (0.002, 0.0015, 0.003),
    'exposure': 0.4,
}
