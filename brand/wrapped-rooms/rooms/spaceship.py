"""Salle « Une cabine de vaisseau en orbite » (thème cosmos).

Salon d'équipage d'un vaisseau, de nuit à bord : panneaux de coque, filets
de LED cyan et violets, canapé tourné vers le grand écran, table
holographique. Par les hublots d'angle, une planète et sa lune ; par la
verrière du plafond, les étoiles. Le n°1 passe à l'écran, les n°2 à n°5
sont dans des panneaux rétroéclairés sur les murs latéraux.
"""
import math
import random

import bmesh
import bpy
from mathutils import Vector

from kit import *  # noqa: F401,F403


def lin(code):
    """Couleur « #rrggbb » (sRGB) en valeurs linéaires, comme les attend Blender."""
    rgb = []
    for i in (1, 3, 5):
        c = int(code[i:i + 2], 16) / 255
        rgb.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(rgb)


# Palette cosmos.
INK, NIGHT, VIOLET, DEEP, CYAN, GOLD = (lin(c) for c in
                                        ('#0a0a16', '#151433', '#6a3df0', '#2d1a8a', '#8ff0ff', '#f4cc83'))

CAM = Vector((0.0, 0.0, 1.3))   # yeux du membre, derrière le canapé
SIDE = 4.3                       # murs latéraux en x = ±4,3
FRONT, BACK = 6.0, -3.2          # mur de l'écran, mur du fond
FRONT_HALF = 2.15                # demi-largeur du mur de l'écran
CORNER_Y = 3.7                   # jonction des pans coupés et des murs latéraux
H = 3.7                          # hauteur sous plafond
DADO = 0.6                       # filet cyan du soubassement


def direction(u_deg, e_deg):
    """Direction vue de la caméra : u vers la droite, e vers le haut (degrés)."""
    u, e = math.radians(u_deg), math.radians(e_deg)
    return Vector((math.sin(u) * math.cos(e), math.cos(u) * math.cos(e), math.sin(e)))


# ─── Graphes de nœuds ────────────────────────────────────────────────────────

class Graph:
    """Câblage de nœuds de shader, une ligne par opération."""

    def __init__(self, tree):
        self.tree = tree

    def node(self, kind, **props):
        node = self.tree.nodes.new(kind)
        for key, value in props.items():
            setattr(node, key, value)
        return node

    def feed(self, socket, value):
        if isinstance(value, bpy.types.NodeSocket):
            self.tree.links.new(value, socket)
        elif isinstance(value, (tuple, list, Vector)) and len(value) == 3 and socket.type == 'RGBA':
            socket.default_value = (*value, 1.0)
        else:
            socket.default_value = value

    def math(self, op, a, b=None):
        node = self.node('ShaderNodeMath', operation=op)
        self.feed(node.inputs[0], a)
        if b is not None:
            self.feed(node.inputs[1], b)
        return node.outputs[0]

    def vec(self, op, a, b=None, scale=None):
        node = self.node('ShaderNodeVectorMath', operation=op)
        self.feed(node.inputs[0], a)
        if b is not None:
            self.feed(node.inputs[1], b)
        if scale is not None:
            self.feed(node.inputs['Scale'], scale)
        return node.outputs['Value'] if op in ('DOT_PRODUCT', 'LENGTH', 'DISTANCE') else node.outputs['Vector']

    def remap(self, value, a, b, lo=0.0, hi=1.0, smooth=False):
        node = self.node('ShaderNodeMapRange')
        if smooth:
            node.interpolation_type = 'SMOOTHSTEP'
        self.feed(node.inputs['Value'], value)
        for key, v in (('From Min', a), ('From Max', b), ('To Min', lo), ('To Max', hi)):
            node.inputs[key].default_value = v
        return node.outputs['Result']

    def mix(self, fac, a, b):
        node = self.node('ShaderNodeMixRGB')
        self.feed(node.inputs[0], fac)
        self.feed(node.inputs[1], a)
        self.feed(node.inputs[2], b)
        return node.outputs[0]

    def noise(self, vector, scale, detail=4.0, rough=0.5, distortion=0.0):
        node = self.node('ShaderNodeTexNoise')
        self.feed(node.inputs['Vector'], vector)
        node.inputs['Scale'].default_value = scale
        node.inputs['Detail'].default_value = detail
        node.inputs['Roughness'].default_value = rough
        node.inputs['Distortion'].default_value = distortion
        return node.outputs[0]

    def emit(self, output, color, strength=1.0, clear=False):
        """Branche une émission (au besoin transparente) sur la sortie."""
        emission = self.node('ShaderNodeEmission')
        self.feed(emission.inputs['Color'], color)
        self.feed(emission.inputs['Strength'], strength)
        shader = emission.outputs[0]
        if clear:
            add = self.node('ShaderNodeAddShader')
            self.tree.links.new(self.node('ShaderNodeBsdfTransparent').outputs[0], add.inputs[0])
            self.tree.links.new(shader, add.inputs[1])
            shader = add.outputs[0]
        self.tree.links.new(shader, output.inputs['Surface'])


def shader_material(name):
    """Matière vide (sortie seule) pour un graphe fait à la main."""
    material = bpy.data.materials.new(PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    return material, Graph(tree), output


def no_light_sampling(material):
    """Astres lointains : leur lueur ne sert pas de lampe (moins de bruit dans la salle)."""
    try:
        material.cycles.emission_sampling = 'NONE'
    except (AttributeError, TypeError):
        pass


# ─── Matières ────────────────────────────────────────────────────────────────

def plated(name, color, rough, metal, tile=1.0, mortar=0.012, relief=0.3):
    """Tôles de sol ou de plafond : dalles carrées séparées par des joints sombres."""
    material = principled(name, color, rough=rough, metal=metal)
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    brick = tree.nodes.new('ShaderNodeTexBrick')
    brick.offset = 0.0
    for key, value in (('Scale', 1.0), ('Brick Width', tile), ('Row Height', tile), ('Mortar Size', mortar),
                       ('Mortar Smooth', 0.2), ('Bias', 0.0)):
        brick.inputs[key].default_value = value
    brick.inputs['Color1'].default_value = (*color, 1)
    brick.inputs['Color2'].default_value = (*(c * 0.86 for c in color), 1)
    brick.inputs['Mortar'].default_value = (0.002, 0.002, 0.003, 1)
    tree.links.new(coords.outputs['Object'], brick.inputs['Vector'])
    tree.links.new(brick.outputs[0], bsdf.inputs['Base Color'])
    bump = tree.nodes.new('ShaderNodeBump')
    bump.invert = True
    bump.inputs['Strength'].default_value = relief
    bump.inputs['Distance'].default_value = 0.01
    tree.links.new(brick.outputs[1], bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return material


def channel_leather(name, color):
    """Cuir capitonné en bandes horizontales, comme un siège de navette."""
    material = principled(name, color, rough=0.5, sheen=0.35, sheen_tint=(0.75, 0.65, 1.0), coat=0.15)
    tree = material.node_tree
    g = Graph(tree)
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    split = g.node('ShaderNodeSeparateXYZ')
    g.feed(split.inputs[0], g.node('ShaderNodeTexCoord').outputs['Object'])
    wave = g.math('ABSOLUTE', g.math('SINE', g.math('MULTIPLY', split.outputs['Z'], 2 * math.pi / 0.22)))
    bump = g.node('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.45
    bump.inputs['Distance'].default_value = 0.02
    g.feed(bump.inputs['Height'], g.math('POWER', wave, 0.35))
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return material


def console_screen(name, color, pattern):
    """Petit écran de console : barres, courbe ou cercles lumineux, sans texte."""
    material, g, output = shader_material(name)
    split = g.node('ShaderNodeSeparateXYZ')
    g.feed(split.inputs[0], g.node('ShaderNodeTexCoord').outputs['UV'])
    x, y = split.outputs['X'], split.outputs['Y']
    if pattern == 'bars':
        cells = g.math('MULTIPLY', x, 9.0)
        white = g.node('ShaderNodeTexWhiteNoise', noise_dimensions='1D')
        g.feed(white.inputs['W'], g.math('FLOOR', cells))
        level = g.remap(white.outputs['Value'], 0.0, 1.0, 0.18, 0.85)
        value = g.math('MULTIPLY', g.math('LESS_THAN', y, level), g.math('GREATER_THAN', g.math('FRACT', cells), 0.28))
    elif pattern == 'wave':
        curve = g.math('ADD', 0.5, g.math('MULTIPLY', g.math('SINE', g.math('MULTIPLY', x, 13.0)), 0.26))
        value = g.remap(g.math('ABSOLUTE', g.math('SUBTRACT', y, curve)), 0.0, 0.07, 1.0, 0.0)
    else:
        centered = g.vec('SUBTRACT', g.node('ShaderNodeTexCoord').outputs['UV'], (0.5, 0.5, 0.0))
        rings = g.math('FRACT', g.math('MULTIPLY', g.vec('LENGTH', g.vec('MULTIPLY', centered, (1.8, 1.0, 1.0))), 6.0))
        value = g.math('LESS_THAN', rings, 0.14)
    glow = g.mix(g.remap(value, 0.0, 1.0), [c * 0.08 for c in color], color)
    g.emit(output, glow, 3.0)
    return material


def planet_material(sun, power=1.7):
    """Planète vue d'orbite : océans violets, terres ocre et sarcelle, nuages, villes dorées la nuit.

    Le relief est éclairé par le calcul (produit scalaire avec le soleil) :
    aucune lampe de la salle n'y touche.
    """
    material, g, output = shader_material('Planet')
    normal = g.vec('NORMALIZE', g.node('ShaderNodeTexCoord').outputs['Object'])
    light = g.vec('DOT_PRODUCT', normal, tuple(sun))
    day = g.remap(light, -0.08, 0.45, smooth=True)
    night = g.remap(light, -0.3, 0.02, 1.0, 0.0, smooth=True)
    land_noise = g.noise(normal, 1.5, 12.0, 0.62, 0.2)
    land = g.remap(land_noise, 0.53, 0.555, smooth=True)
    tone = g.noise(normal, 5.0, 6.0, 0.55)
    ground = g.mix(g.remap(tone, 0.38, 0.62), (0.26, 0.15, 0.06), (0.04, 0.09, 0.075))
    sea = g.mix(g.remap(land_noise, 0.3, 0.53), (0.012, 0.008, 0.07), (0.035, 0.03, 0.2))
    surface = g.mix(land, sea, ground)
    clouds = g.remap(g.noise(normal, 3.2, 14.0, 0.58, 0.9), 0.54, 0.76, 0.0, 0.85)
    surface = g.mix(clouds, surface, (0.82, 0.85, 0.95))
    # Face de nuit à peine teintée de violet : on devine toute la sphère.
    lit = g.vec('SCALE', surface, scale=g.math('ADD', g.math('MULTIPLY', day, power), 0.06))
    # Voile bleu du bord : on y voit l'atmosphère en biais.
    weight = g.node('ShaderNodeLayerWeight')
    weight.inputs['Blend'].default_value = 0.5
    rim = g.math('POWER', weight.outputs['Facing'], 2.6)
    glow = g.remap(light, -0.25, 0.35, smooth=True)
    haze = g.vec('SCALE', CYAN, scale=g.math('MULTIPLY', g.math('MULTIPLY', rim, glow), 0.8))
    # Villes, sur les terres de la face nocturne.
    city = g.remap(g.noise(normal, 46.0, 8.0, 0.7), 0.6, 0.72)
    city = g.math('MULTIPLY', g.math('MULTIPLY', city, land), g.math('SUBTRACT', 1.0, clouds))
    lights = g.vec('SCALE', GOLD, scale=g.math('MULTIPLY', g.math('MULTIPLY', city, night), 1.4))
    g.emit(output, g.vec('ADD', g.vec('ADD', lit, haze), lights))
    no_light_sampling(material)
    return material


def atmosphere_material(sun, ratio, width=0.045, power=5.0):
    """Coquille d'atmosphère : lueur la plus forte au ras du bord, qui s'éteint vers l'espace.

    `ratio` est le rayon de la coquille sur celui de la planète. Pour chaque
    rayon de vue, on retrouve à quelle distance du centre il passe (en rayons
    de planète) : la lueur culmine au bord du disque.
    """
    material, g, output = shader_material('Atmosphere')
    geo = g.node('ShaderNodeNewGeometry')
    cos = g.math('ABSOLUTE', g.vec('DOT_PRODUCT', geo.outputs['Normal'], geo.outputs['Incoming']))
    reach = g.math('MULTIPLY', g.math('SQRT', g.math('SUBTRACT', 1.0, g.math('MULTIPLY', cos, cos))), ratio)
    inner = g.math('POWER', g.math('MINIMUM', reach, 1.0), 18.0)
    out = g.math('DIVIDE', g.math('MAXIMUM', g.math('SUBTRACT', reach, 1.0), 0.0), width)
    outer = g.math('EXPONENT', g.math('MULTIPLY', g.math('MULTIPLY', out, out), -1.0))
    normal = g.vec('NORMALIZE', g.node('ShaderNodeTexCoord').outputs['Object'])
    light = g.vec('DOT_PRODUCT', normal, tuple(sun))
    lit = g.remap(light, -0.6, 0.25, 0.12, 1.0, smooth=True)
    tint = g.mix(g.remap(light, -0.25, 0.35, smooth=True), VIOLET, CYAN)
    strength = g.math('MULTIPLY', g.math('MULTIPLY', g.math('MULTIPLY', inner, outer), lit), power)
    g.emit(output, tint, strength, clear=True)
    no_light_sampling(material)
    return material


def moon_material(light_dir, power=1.6, earthshine=0.1):
    """Lune grise et mauve, cratérisée : face claire tournée vers `light_dir`,
    face sombre à peine éclairée par la planète."""
    material, g, output = shader_material('Moon')
    normal = g.vec('NORMALIZE', g.node('ShaderNodeTexCoord').outputs['Object'])
    light = g.vec('DOT_PRODUCT', normal, tuple(light_dir))
    lit = g.math('ADD', g.math('MULTIPLY', g.remap(light, -0.03, 0.3, smooth=True), power), earthshine)
    voronoi = g.node('ShaderNodeTexVoronoi')
    voronoi.inputs['Scale'].default_value = 7.0
    g.feed(voronoi.inputs['Vector'], normal)
    crater = g.remap(voronoi.outputs['Distance'], 0.05, 0.32)
    maria = g.remap(g.noise(normal, 2.2, 6.0, 0.5), 0.4, 0.62)
    albedo = g.mix(maria, (0.07, 0.06, 0.085), (0.24, 0.22, 0.27))
    albedo = g.mix(crater, g.vec('SCALE', albedo, scale=0.55), albedo)
    g.emit(output, g.vec('SCALE', albedo, scale=lit))
    no_light_sampling(material)
    return material


def glare_material(power=1.2, sharpness=40.0, color=GOLD):
    """Halo du soleil : lueur chaude qui s'éteint vite autour du disque."""
    material, g, output = shader_material('SunGlare')
    geo = g.node('ShaderNodeNewGeometry')
    facing = g.math('ABSOLUTE', g.vec('DOT_PRODUCT', geo.outputs['Normal'], geo.outputs['Incoming']))
    g.emit(output, color, g.math('MULTIPLY', g.math('POWER', facing, sharpness), power), clear=True)
    no_light_sampling(material)
    return material


def space_world(scene, nebula_dir):
    """Fond d'espace : deux couches d'étoiles et une nébuleuse violette, plus dense vers `nebula_dir`."""
    tree = scene.world.node_tree
    g = Graph(tree)
    background = next(n for n in tree.nodes if n.type == 'BACKGROUND')
    sight = g.node('ShaderNodeTexCoord').outputs['Generated']

    def stars(scale, keep, size, power, offset):
        voronoi = g.node('ShaderNodeTexVoronoi')
        voronoi.inputs['Scale'].default_value = scale
        g.feed(voronoi.inputs['Vector'], g.vec('ADD', sight, offset))
        rand = g.node('ShaderNodeSeparateColor')
        g.feed(rand.inputs[0], voronoi.outputs['Color'])
        dot = g.math('POWER', g.remap(voronoi.outputs['Distance'], 0.0, size, 1.0, 0.0), 2.0)
        chosen = g.remap(rand.outputs[0], 1.0 - keep, 1.0 - keep + 0.002)
        bright = g.remap(rand.outputs[1], 0.0, 1.0, 0.2, 1.0)
        amount = g.math('MULTIPLY', g.math('MULTIPLY', dot, chosen), g.math('MULTIPLY', bright, power))
        tint = g.mix(rand.outputs[2], (1.0, 0.85, 0.7), (0.72, 0.84, 1.0))
        return g.vec('SCALE', tint, scale=amount)

    sky = g.vec('ADD', stars(70.0, 0.3, 0.17, 6.0, (0.0, 0.0, 0.0)), stars(24.0, 0.12, 0.1, 30.0, (3.1, 7.7, 1.3)))
    cloud = g.remap(g.noise(sight, 1.6, 10.0, 0.62, 0.5), 0.46, 0.78, smooth=True)
    wisps = g.noise(sight, 5.0, 8.0, 0.55)
    focus = g.remap(g.vec('DOT_PRODUCT', g.vec('NORMALIZE', sight), tuple(nebula_dir)), 0.75, 1.0, 0.15, 1.0,
                    smooth=True)
    density = g.math('MULTIPLY', g.math('MULTIPLY', cloud, g.remap(wisps, 0.3, 0.75, 0.3, 1.0)), focus)
    nebula = g.vec('SCALE', g.mix(g.remap(wisps, 0.4, 0.7), VIOLET, (0.1, 0.45, 0.6)),
                   scale=g.math('MULTIPLY', density, 0.35))
    sky = g.vec('ADD', g.vec('ADD', sky, nebula), tuple(c * 0.15 for c in INK))
    g.feed(background.inputs['Color'], sky)


# ─── Géométrie ───────────────────────────────────────────────────────────────

def sphere(name, radius, loc, material, segments=64, rings=32, scale=(1, 1, 1)):
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.scale = scale
    obj.data.materials.append(material)
    return obj


def torus(name, major, minor, loc, material, rot=(0, 0, 0), segments=64, sides=12):
    mesh = bpy.data.meshes.new(PREFIX + name)
    verts, faces = [], []
    for i in range(segments):
        a = 2 * math.pi * i / segments
        for j in range(sides):
            b = 2 * math.pi * j / sides
            r = major + minor * math.cos(b)
            verts.append((r * math.cos(a), r * math.sin(a), minor * math.sin(b)))
    for i in range(segments):
        for j in range(sides):
            i2, j2 = (i + 1) % segments, (j + 1) % sides
            faces.append((i * sides + j, i2 * sides + j, i2 * sides + j2, i * sides + j2))
    mesh.from_pydata(verts, [], faces)
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh))
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    obj.data.materials.append(material)
    return obj


class Wall:
    """Repère d'un mur vu de l'intérieur : s vers la droite du spectateur, h vers le haut, d vers la salle."""

    def __init__(self, name, start, end):
        self.name = name
        self.o = Vector((start[0], start[1], 0.0))
        span = Vector((end[0] - start[0], end[1] - start[1], 0.0))
        self.length = span.length
        self.t = span.normalized()
        self.n = Vector((self.t.y, -self.t.x, 0.0))
        self.yaw = math.degrees(math.atan2(self.t.y, self.t.x))

    def at(self, s, h, d=0.0):
        return self.o + self.t * s + Vector((0.0, 0.0, h)) + self.n * d

    def box(self, tag, s0, s1, h0, h1, d0, d1, material, bevel=0.0, tilt=0.0):
        """Pavé aligné sur le mur ; `tilt` le fait tourner dans le plan du mur (degrés)."""
        center = self.at((s0 + s1) / 2, (h0 + h1) / 2, (d0 + d1) / 2)
        return box(f'{self.name}{tag}', (s1 - s0, abs(d1 - d0), h1 - h0), center, material, bevel=bevel,
                   rot=(0, tilt, self.yaw))

    def panels(self, tag, s0, s1, h0, h1, cols, rows, material, depth=0.035, gap=0.02):
        """Grille de plaques de coque séparées par des joints sombres."""
        w, h = (s1 - s0) / cols, (h1 - h0) / rows
        for i in range(cols):
            for j in range(rows):
                self.box(f'{tag}{i}_{j}', s0 + i * w + gap / 2, s0 + (i + 1) * w - gap / 2,
                         h0 + j * h + gap / 2, h0 + (j + 1) * h - gap / 2, 0.0, depth, material, bevel=0.006)

    def crown(self, gunmetal, cove):
        """Corniche en haut du mur, soulignée d'une gorge de LED violette."""
        self.box('Cornice', 0, self.length, H - 0.3, H, 0.0, 0.16, gunmetal, bevel=0.01)
        self.box('Cove', 0, self.length, H - 0.33, H - 0.3, 0.1, 0.15, cove)

    def dado(self, material, led, cols):
        """Soubassement sombre et filet de LED cyan qui fait le tour de la salle."""
        self.panels('Dado', 0, self.length, 0.04, DADO - 0.03, cols, 1, material)
        self.box('DadoLed', 0, self.length, DADO - 0.015, DADO + 0.012, 0.0, 0.03, led)


def octagon(s0, s1, h0, h1, c):
    return [(s0 + c, h0), (s1 - c, h0), (s1, h0 + c), (s1, h1 - c), (s1 - c, h1), (s0 + c, h1), (s0, h1 - c),
            (s0, h0 + c)]


def hull_window(wall, s0, s1, h0, h1, chamfer, hull, trim, led):
    """Hublot octogonal : mur percé, coins pleins, cadre de métal et filet cyan."""
    length = wall.length
    wall.box('Below', 0, length, 0, h0, -0.3, 0, hull)
    wall.box('Above', 0, length, h1, H, -0.3, 0, hull)
    wall.box('JambA', 0, s0, h0, h1, -0.3, 0, hull)
    wall.box('JambB', s1, length, h0, h1, -0.3, 0, hull)
    side = chamfer * math.sqrt(2)
    for k, (s, h) in enumerate(((s0, h0), (s1, h0), (s1, h1), (s0, h1))):
        wall.box(f'Chamfer{k}', s - side / 2, s + side / 2, h - side / 2, h + side / 2, -0.3, 0, hull, tilt=45)
    points = octagon(s0, s1, h0, h1, chamfer)
    cs, ch = (s0 + s1) / 2, (h0 + h1) / 2
    for k in range(8):
        (sa, ha), (sb, hb) = points[k], points[(k + 1) % 8]
        length = math.hypot(sb - sa, hb - ha)
        angle = math.degrees(math.atan2(hb - ha, sb - sa))
        ms, mh = (sa + sb) / 2, (ha + hb) / 2
        ns, nh = (hb - ha) / length, -(sb - sa) / length
        if ns * (ms - cs) + nh * (mh - ch) < 0:
            ns, nh = -ns, -nh
        for tag, width, depth, material in (('Frame', 0.13, 0.07, trim), ('Led', 0.022, 0.078, led)):
            ps, ph = ms + ns * width / 2, mh + nh * width / 2
            extra = 0.12 if tag == 'Frame' else 0.0
            wall.box(f'Win{tag}{k}', ps - length / 2 - extra / 2, ps + length / 2 + extra / 2, ph - width / 2,
                     ph + width / 2, 0.0, depth, material, bevel=0.01 if tag == 'Frame' else 0.0, tilt=-angle)
    # Rebord intérieur sous le hublot.
    wall.box('Sill', s0 + chamfer - 0.1, s1 - chamfer + 0.1, h0 - 0.06, h0, 0.0, 0.16, trim, bevel=0.01)
    return wall.at(cs, ch, 0.0)


# ─── Mobilier et accessoires ────────────────────────────────────────────────

def lounge_sofa(center, radius, span, count, leather, base, led, trim, pillows):
    """Canapé en arc tourné vers l'écran, vu de dos : dossier capitonné, socle et LED au ras du sol."""
    step = span / count
    chord = 2 * radius * math.sin(math.radians(step / 2))

    def at(a, r, z):
        th = math.radians(a)
        return (center[0] + r * math.sin(th), center[1] - r * math.cos(th), z)

    for i in range(count):
        a = -span / 2 + (i + 0.5) * step
        box(f'SofaBase{i}', (chord * 0.98, 0.62, 0.14), at(a, radius - 0.45, 0.09), base, bevel=0.01, rot=(0, 0, a))
        box(f'SofaLed{i}', (chord, 0.6, 0.015), at(a, radius - 0.45, 0.02), led, rot=(0, 0, a))
        box(f'SofaSeat{i}', (chord + 0.01, 0.78, 0.2), at(a, radius - 0.47, 0.3), leather, bevel=0.06, rot=(0, 0, a))
        box(f'SofaBack{i}', (chord + 0.01, 0.24, 0.62), at(a, radius - 0.14, 0.56), leather, bevel=0.08,
            rot=(-8, 0, a))
        box(f'SofaTrim{i}', (chord + 0.01, 0.05, 0.03), at(a, radius - 0.03, 0.22), trim, rot=(0, 0, a))
    for sign in (-1, 1):
        a = sign * (span / 2 + 2.4)
        box(f'SofaArm{sign}', (0.2, 0.86, 0.6), at(a, radius - 0.42, 0.33), leather, bevel=0.08, rot=(0, 0, a))
    for k, (a, material) in enumerate(pillows):
        box(f'Pillow{k}', (0.46, 0.14, 0.44), at(a, radius - 0.34, 0.72), material, bevel=0.07,
            rot=(-16, 0, a + 6 * (-1) ** k))


def wall_bench(side, y0, y1, cushion, base):
    """Banquette basse le long d'un mur latéral, sous les panneaux."""
    wall_x = side * (SIDE - 0.035)
    depth = 0.44
    cx = wall_x - side * depth / 2
    box(f'Bench{side}', (depth, y1 - y0, 0.3), (cx, (y0 + y1) / 2, 0.15), base, bevel=0.015)
    box(f'BenchCushion{side}', (depth - 0.02, y1 - y0 - 0.02, 0.12), (cx, (y0 + y1) / 2, 0.36), cushion, bevel=0.04)
    return wall_x - side * depth, 0.42


def helmet(loc, facing, shell, visor, trim, led):
    """Casque de combinaison posé : coque, visière dorée, collerette."""
    c = Vector(loc) + Vector((0, 0, 0.17))
    f = Vector(facing).normalized()
    sphere('HelmetShell', 0.16, c, shell, 48, 24)
    sphere('HelmetVisor', 0.14, c + f * 0.055 + Vector((0, 0, 0.01)), visor, 48, 24, scale=(0.92, 0.92, 0.78))
    torus('HelmetRing', 0.12, 0.028, c - Vector((0, 0, 0.13)), trim, segments=40, sides=10)
    side = Vector((f.y, -f.x, 0.0))
    box('HelmetLamp', (0.03, 0.03, 0.05), c + side * 0.158 + Vector((0, 0, 0.03)), led,
        rot=(0, 0, math.degrees(math.atan2(f.y, f.x))))


def duffel(loc, fabric, strap):
    """Sac de paquetage couché sur la banquette, deux sangles."""
    x, y, z = loc
    bag = cylinder('Duffel', 0.15, 0.62, (x, y, z + 0.13), fabric, rot=(90, 0, 0), verts=32)
    bag.scale = (1.0, 0.85, 1.0)
    add_bevel(bag, 0.06, 4)
    for k in (-1, 1):
        ring = torus(f'DuffelStrap{k}', 0.152, 0.012, (x, y + k * 0.17, z + 0.13), strap, rot=(90, 0, 0),
                     segments=32, sides=6)
        ring.scale = (1.0, 0.86, 1.0)


def side_table(loc, top, foot, mug, drink):
    """Guéridon à côté du siège : une tasse et sa boisson chaude dorée."""
    x, y = loc
    cylinder('TableFoot', 0.05, 0.5, (x, y, 0.25), foot, verts=24)
    cylinder('TableBase', 0.2, 0.03, (x, y, 0.015), foot, verts=40)
    cylinder('TableTop', 0.26, 0.035, (x, y, 0.5), top, verts=64)
    cylinder('Mug', 0.045, 0.11, (x + 0.06, y + 0.04, 0.573), mug, verts=32)
    cylinder('MugDrink', 0.04, 0.005, (x + 0.06, y + 0.04, 0.625), drink, verts=32)
    torus('MugHandle', 0.03, 0.008, (x + 0.06 - 0.055, y + 0.04, 0.575), mug, rot=(90, 0, 0), segments=24, sides=6)


def planter(loc, pot, leaf, led, rng):
    """Bac de culture hydroponique : longues feuilles et lampe de culture violette."""
    x, y = loc
    box('Planter', (0.56, 0.56, 0.5), (x, y, 0.25), pot, bevel=0.02)
    box('PlanterSoil', (0.5, 0.5, 0.02), (x, y, 0.5), principled('Soil', (0.02, 0.015, 0.012), rough=1.0))
    box('PlanterLed', (0.5, 0.02, 0.02), (x, y - 0.285, 0.44), led)
    for k in range(30):
        length = rng.uniform(0.45, 0.9)
        tilt, turn = math.radians(rng.uniform(8, 42)), math.radians(rng.uniform(0, 360))
        axis = Vector((math.sin(tilt) * math.sin(turn), -math.sin(tilt) * math.cos(turn), math.cos(tilt)))
        base = Vector((x + rng.uniform(-0.12, 0.12), y + rng.uniform(-0.12, 0.12), 0.5))
        obj = sphere(f'Leaf{k}', 1.0, base + axis * length / 2, leaf, 12, 8, scale=(0.04, 0.008, length / 2))
        obj.rotation_euler = (tilt, 0, turn)


def crates(loc, shell, accent, led):
    """Deux caisses de bord empilées, loquets dorés et voyant cyan."""
    x, y = loc
    box('CrateLow', (0.72, 0.52, 0.42), (x, y, 0.21), shell, bevel=0.03, rot=(0, 0, 38))
    box('CrateHigh', (0.56, 0.44, 0.3), (x + 0.04, y - 0.02, 0.57), shell, bevel=0.03, rot=(0, 0, 47))
    for k, (dx, dz) in enumerate(((-0.18, 0.3), (0.18, 0.3))):
        box(f'CrateLatch{k}', (0.06, 0.03, 0.05), (x + dx * 0.79, y - 0.2 - dx * 0.6, dz), accent, rot=(0, 0, 38))
    box('CrateLed', (0.18, 0.012, 0.02), (x + 0.12, y - 0.19, 0.6), led, rot=(0, 0, 47))


# ─── La salle ────────────────────────────────────────────────────────────────

def build(scene):
    """Salon d'équipage en orbite, rien que pour le membre.

    Repères : X gauche-droite, Y vers l'écran, Z en haut ; la caméra est à
    l'origine, assise au fond du salon (yeux à 1,3 m). Le salon va de
    x = -4,3 à 4,3 et de y = -3,2 à 6 ; plafond à 3,7 m, verrière au-dessus.
    """
    rng = random.Random(23)
    sun = direction(41.0, 1.5)
    space_world(scene, direction(30.0, 8.0))

    hull = add_noise_bump(principled('Hull', (0.026, 0.024, 0.052), rough=0.4, metal=0.5), 90, 0.04)
    add_color_variation(hull, (0.021, 0.019, 0.044), (0.032, 0.03, 0.062), 1.5)
    seam = principled('Seam', (0.003, 0.003, 0.006), rough=0.75)
    dado_mat = principled('Dado', (0.012, 0.012, 0.022), rough=0.45, metal=0.6)
    gunmetal = principled('Gunmetal', (0.06, 0.06, 0.075), rough=0.33, metal=0.95)
    trim = principled('Trim', (0.5, 0.5, 0.58), rough=0.3, metal=1.0)
    frame_metal = principled('FrameMetal', (0.11, 0.11, 0.14), rough=0.38, metal=1.0)
    gold = principled('Gold', GOLD, rough=0.3, metal=1.0)
    floor_mat = plated('Floor', (0.045, 0.045, 0.056), rough=0.55, metal=0.5, tile=1.0)
    ceiling_mat = plated('Ceiling', (0.03, 0.03, 0.045), rough=0.7, metal=0.2, tile=1.2)
    leather = channel_leather('Leather', (0.03, 0.014, 0.085))
    bench_leather = channel_leather('BenchLeather', (0.025, 0.02, 0.05))
    dark_glass = principled('DarkGlass', (0.01, 0.01, 0.016), rough=0.2, coat=0.6)
    led_cyan = emissive('LedCyan', CYAN, 4.0)
    led_violet = emissive('LedViolet', VIOLET, 6.0)
    led_gold = emissive('LedGold', GOLD, 4.0)
    glow_cyan = emissive('GlowCyan', CYAN, 0.8)       # filets longs : moins forts
    glow_violet = emissive('GlowViolet', VIOLET, 2.5)
    # L'écran et les panneaux sont rendus en lumière blanche : le site y
    # multiplie l'image du n°1 et les affiches, qui prennent ainsi la lumière.
    screen_light = emissive('Screen', (0.86, 0.93, 1.0), 3.2)
    panel_light = emissive('HoloPanel', (0.93, 0.96, 1.0), 1.9)
    label_light = emissive('Label', (0.82, 0.88, 0.96), 0.8)
    downlight = emissive('Downlight', (1.0, 0.86, 0.68), 3.0)
    frames = {}

    box('Floor', (2 * SIDE + 1, FRONT - BACK + 1, 0.2), (0, (FRONT + BACK) / 2, -0.1), floor_mat)

    # Murs latéraux : soubassement, plaques de coque, nervures, corniche.
    near_y, far_y = SIDE / math.tan(math.radians(70)), SIDE / math.tan(math.radians(55))
    rib_ys = (0.55, (near_y + far_y) / 2)
    for side in (-1, 1):
        start, end = ((-SIDE, BACK), (-SIDE, CORNER_Y)) if side < 0 else ((SIDE, CORNER_Y), (SIDE, BACK))
        wall = Wall(f'Side{side}', start, end)

        def s_of(y):
            return y - BACK if side < 0 else CORNER_Y - y

        wall.box('Back', 0, wall.length, 0, H, -0.3, 0, seam)
        wall.dado(dado_mat, led_cyan, 7)
        bays = sorted([s_of(BACK), s_of(CORNER_Y)] + [s_of(y) for y in rib_ys])
        for k in range(len(bays) - 1):
            wall.panels(f'Upper{k}', bays[k], bays[k + 1], DADO + 0.06, H - 0.33, 1, 2, hull)
        for k, y in enumerate(rib_ys):
            s = s_of(y)
            wall.box(f'Rib{k}', s - 0.06, s + 0.06, DADO + 0.04, H - 0.3, 0, 0.15, gunmetal, bevel=0.012)
            wall.box(f'RibLampA{k}', s - 0.02, s + 0.02, 2.95, 2.99, 0.15, 0.158, led_gold)
            wall.box(f'RibLampB{k}', s - 0.02, s + 0.02, 2.87, 2.91, 0.15, 0.158, led_cyan)
        wall.crown(gunmetal, led_violet)

    # Pans coupés : un grand hublot octogonal de chaque côté de l'écran.
    windows = {}
    for side in (-1, 1):
        start, end = ((-SIDE, CORNER_Y), (-FRONT_HALF, FRONT)) if side < 0 else ((FRONT_HALF, FRONT), (SIDE, CORNER_Y))
        wall = Wall(f'Angle{side}', start, end)
        s0, s1 = (0.45, wall.length - 0.4) if side < 0 else (0.4, wall.length - 0.45)
        windows[side] = hull_window(wall, s0, s1, 0.85, 3.05, 0.42, hull, frame_metal, led_cyan)
        wall.panels('Dado', 0, wall.length, 0.04, DADO - 0.03, 3, 1, dado_mat)
        wall.box('DadoLed', 0, wall.length, DADO - 0.015, DADO + 0.012, 0.0, 0.03, led_cyan)
        wall.crown(gunmetal, led_violet)

    # Mur de l'écran.
    front = Wall('Front', (-FRONT_HALF, FRONT), (FRONT_HALF, FRONT))
    front.box('Back', 0, front.length, 0, H, -0.3, 0, seam)
    front.panels('Upper', 0, front.length, DADO + 0.06, H - 0.33, 4, 2, hull)
    front.crown(gunmetal, led_violet)

    # Piliers d'angle : cachent les jonctions des murs.
    for side in (-1, 1):
        box(f'PillarFront{side}', (0.26, 0.26, H), (side * FRONT_HALF, FRONT, H / 2), gunmetal, bevel=0.02,
            rot=(0, 0, side * 23))
        box(f'PillarSide{side}', (0.26, 0.26, H), (side * SIDE, CORNER_Y, H / 2), gunmetal, bevel=0.02,
            rot=(0, 0, side * 68))

    # Grand écran 16:9 : dalle posée devant un caisson sombre qui flotte à
    # 4 cm du mur, avec un halo violet caché derrière.
    screen_w = 3.5
    screen_h = screen_w * 9 / 16
    screen_z = 2.0
    panel_face = FRONT - 0.035
    unit_back, unit_front = panel_face - 0.04, panel_face - 0.12
    sy = unit_front - 0.005
    frames['screen'] = facing_rect((0, sy, screen_z), (0, 1, 0), screen_w, screen_h)
    quad('Screen', frames['screen'], screen_light)
    box('ScreenUnit', (screen_w + 0.14, unit_back - unit_front, screen_h + 0.14),
        (0, (unit_back + unit_front) / 2, screen_z), gunmetal, bevel=0.015)
    box('ScreenHalo', (screen_w + 0.06, 0.012, screen_h + 0.06), (0, panel_face - 0.02, screen_z), led_violet)

    # Insigne du vaisseau au-dessus de l'écran : anneau, étoile et ailes dorés.
    badge = Vector((0, panel_face - 0.03, screen_z + screen_h / 2 + 0.26))
    torus('BadgeRing', 0.11, 0.012, badge, gold, rot=(90, 0, 0), segments=48, sides=8)
    for tilt in (45, -45):
        box(f'BadgeStar{tilt}', (0.045, 0.02, 0.045), badge, gold, rot=(0, tilt, 0))
    box('BadgeStarV', (0.02, 0.02, 0.17), badge, gold)
    box('BadgeStarH', (0.17, 0.02, 0.02), badge, gold)
    for sign in (-1, 1):
        for k, (length, dz) in enumerate(((0.42, 0.03), (0.32, 0.0), (0.22, -0.03))):
            box(f'BadgeWing{sign}{k}', (length, 0.015, 0.014),
                (sign * (0.15 + length / 2), badge.y, badge.z + dz), gold)

    # Console de pilotage sous l'écran : caisson, pupitre incliné, écrans et voyants.
    console_half, console_depth = 1.95, 0.55
    console_front = panel_face - console_depth
    box('Console', (2 * console_half, console_depth, 0.72), (0, panel_face - console_depth / 2, 0.36), gunmetal,
        bevel=0.02)
    box('ConsoleDesk', (2 * console_half + 0.04, 0.5, 0.05), (0, panel_face - 0.27, 0.77), dark_glass, bevel=0.01,
        rot=(14, 0, 0))
    box('ConsoleEdge', (2 * console_half, 0.02, 0.02), (0, console_front - 0.006, 0.7), led_cyan)
    patterns = ('bars', 'wave', 'rings', 'wave', 'bars', 'rings')
    tints = (CYAN, VIOLET, CYAN, CYAN, VIOLET, CYAN)
    for k, (pattern, tint) in enumerate(zip(patterns, tints)):
        cx = -console_half + 0.38 + k * (2 * console_half - 0.76) / 5
        corners = facing_rect((cx, console_front - 0.009, 0.47), (0, 1, 0), 0.44, 0.2)
        quad(f'ConsoleScreen{k}', corners, console_screen(f'ConsoleScreen{k}', tint, pattern))
        box(f'ConsoleBezel{k}', (0.5, 0.01, 0.26), (cx, console_front + 0.001, 0.47), dark_glass)
    lamps = (led_gold, led_cyan, led_violet)
    for k in range(18):
        cx = -console_half + 0.3 + k * (2 * console_half - 0.6) / 17
        if rng.random() < 0.75:
            box(f'ConsoleLamp{k}', (0.04, 0.012, 0.025), (cx, console_front - 0.005, 0.27), rng.choice(lamps))

    # Table holographique : la planète en fil de lumière, au-dessus du dossier.
    table = Vector((0, 3.4, 0))
    cylinder('HoloFoot', 0.14, 0.36, table + Vector((0, 0, 0.18)), gunmetal)
    cylinder('HoloTop', 0.55, 0.05, table + Vector((0, 0, 0.385)), dark_glass, verts=64)
    torus('HoloRim', 0.55, 0.016, table + Vector((0, 0, 0.392)), led_cyan, segments=96, sides=8)
    cylinder('HoloEmitter', 0.12, 0.012, table + Vector((0, 0, 0.415)), led_cyan, verts=48)
    holo_line = emissive('HoloLine', CYAN, 1.2)
    globe = sphere('HoloGlobe', 0.17, table + Vector((0, 0, 0.72)), holo_line, 24, 12)
    wire = globe.modifiers.new('Wire', 'WIREFRAME')
    wire.thickness = 0.004
    fill, g, output = shader_material('HoloFill')
    g.emit(output, CYAN, 0.15, clear=True)
    sphere('HoloFill', 0.165, table + Vector((0, 0, 0.72)), fill, 32, 16)
    torus('HoloOrbit', 0.26, 0.004, table + Vector((0, 0, 0.72)), holo_line, rot=(72, 0, 18), segments=96, sides=6)
    point_light('HoloGlow', table + Vector((0, 0, 0.72)), 10, CYAN, 0.15)

    # Canapé en arc face à l'écran (vu de dos), deux coussins qui dépassent.
    lounge_sofa((0, 4.95), 3.15, 62, 6, leather, gunmetal, glow_violet, trim,
                ((-14, principled('PillowCyan', (0.05, 0.22, 0.28), rough=0.9, sheen=0.8)),
                 (12, principled('PillowGold', (0.45, 0.27, 0.08), rough=0.9, sheen=0.8))))

    # Panneaux rétroéclairés des n°2 à n°5, deux par mur latéral.
    poster_w, poster_h, poster_z = 0.84, 1.26, 1.98
    ranks = {(-1, near_y): 2, (-1, far_y): 3, (1, far_y): 4, (1, near_y): 5}
    for (side, cy), rank in ranks.items():
        corners = side_wall_rect(side, side * (SIDE - 0.125), cy, poster_z, poster_w, poster_h)
        quad(f'Poster{rank}', corners, panel_light)
        frames[f'poster{rank}'] = corners
        box(f'PosterBox{rank}', (0.055, poster_w + 0.12, poster_h + 0.12), (side * (SIDE - 0.0925), cy, poster_z),
            gunmetal, bevel=0.01)
        box(f'PosterHalo{rank}', (0.012, poster_w + 0.06, poster_h + 0.06), (side * (SIDE - 0.05), cy, poster_z),
            led_violet)
        # Étiquette lumineuse sous le panneau : le site y grave le rang.
        plate_w, plate_h = 0.6, 0.19
        plate_z = poster_z - poster_h / 2 - 0.06 - 0.05 - plate_h / 2
        box(f'PlateHolder{rank}', (0.04, plate_w, plate_h), (side * (SIDE - 0.055), cy, plate_z), gunmetal,
            bevel=0.006)
        plate = side_wall_rect(side, side * (SIDE - 0.076), cy, plate_z, plate_w - 0.06, plate_h - 0.06)
        quad(f'Plate{rank}', plate, label_light)
        frames[f'plate{rank}'] = plate

    # Banquettes sous les panneaux : sac de paquetage à gauche, casque à droite.
    for side in (-1, 1):
        wall_bench(side, 0.45, 3.25, bench_leather, gunmetal)
    duffel((-SIDE + 0.27, 1.45, 0.42), principled('Canvas', (0.05, 0.03, 0.12), rough=0.85, sheen=0.5),
           principled('Strap', (0.02, 0.02, 0.025), rough=0.6))
    helmet((SIDE - 0.28, 1.5, 0.42), (-0.85, -0.5, 0), principled('HelmetShell', (0.55, 0.56, 0.6), rough=0.4),
           principled('Visor', tuple(c * 0.7 for c in GOLD), rough=0.1, metal=1.0), trim, led_cyan)
    side_table((2.05, 2.25), trim, gunmetal, principled('Ceramic', (0.7, 0.7, 0.72), rough=0.25),
               emissive('Drink', GOLD, 0.6))

    # Plafond de tôles, verrière centrale sur les étoiles, spots dorés.
    sky_half, sky_y0, sky_y1, sky_top = 1.6, -2.2, 5.2, 4.45
    slab = 0.15
    for name, (x0, x1, y0, y1) in (('L', (-SIDE - 0.6, -sky_half, BACK - 0.6, FRONT + 0.6)),
                                   ('R', (sky_half, SIDE + 0.6, BACK - 0.6, FRONT + 0.6)),
                                   ('F', (-sky_half, sky_half, sky_y1, FRONT + 0.6)),
                                   ('B', (-sky_half, sky_half, BACK - 0.6, sky_y0))):
        box(f'Ceiling{name}', (x1 - x0, y1 - y0, slab), ((x0 + x1) / 2, (y0 + y1) / 2, H + slab / 2), ceiling_mat)
    well = sky_top - H
    for sx in (-1, 1):
        box(f'SkyWall{sx}', (0.12, sky_y1 - sky_y0, well), (sx * (sky_half + 0.06), (sky_y0 + sky_y1) / 2,
                                                            H + well / 2), gunmetal)
        box(f'SkyLed{sx}', (0.025, sky_y1 - sky_y0, 0.02), (sx * (sky_half + 0.02), (sky_y0 + sky_y1) / 2,
                                                            H - 0.012), glow_cyan)
        # Poutres du plafond dans le prolongement des nervures, et spots dorés
        # qui lèchent le mur entre les panneaux, comme les appliques du ciné.
        for k, y in enumerate(rib_ys):
            box(f'Beam{sx}_{k}', (SIDE - sky_half, 0.18, 0.12), (sx * (SIDE + sky_half) / 2, y, H - 0.06), gunmetal,
                bevel=0.01)
            spot = Vector((sx * (SIDE - 0.26), y, H - 0.125))
            cylinder(f'Downlight{sx}_{k}', 0.05, 0.02, spot, downlight, verts=32)
            torus(f'DownlightRim{sx}_{k}', 0.062, 0.01, spot - Vector((0, 0, 0.006)), gunmetal, segments=32,
                  sides=8)
            spot_light(f'DownlightBeam{sx}_{k}', spot - Vector((0, 0, 0.03)), (sx * SIDE, y, 1.8), 300, 80, 0.5,
                       (1.0, 0.8, 0.56), 0.04)
    for y, name in ((sky_y0 - 0.06, 'B'), (sky_y1 + 0.06, 'F')):
        box(f'SkyEnd{name}', (2 * sky_half + 0.24, 0.12, well), (0, y, H + well / 2), gunmetal)
    y = sky_y0 + 0.55
    while y < sky_y1:
        box(f'SkyRib{y:.2f}', (2 * sky_half, 0.1, 0.22), (0, y, sky_top - 0.11), gunmetal, bevel=0.01)
        y += 1.1
    # Le soleil n'entre que par le hublot de droite : un écran invisible
    # ferme la verrière pour ses ombres.
    blocker = box('SunBlocker', (2 * sky_half + 0.5, sky_y1 - sky_y0 + 0.5, 0.02),
                  (0, (sky_y0 + sky_y1) / 2, sky_top + 0.03), seam)
    for attr in ('visible_camera', 'visible_diffuse', 'visible_glossy', 'visible_transmission',
                 'visible_volume_scatter'):
        setattr(blocker, attr, False)

    # Mur du fond (hors champ, ferme la salle).
    box('BackWall', (2 * SIDE + 0.6, 0.3, H), (0, BACK - 0.15, H / 2), seam)
    # Une brume légère révèle les cônes des spots et adoucit les filets lumineux.
    # Elle commence 2 cm au-dessus du sol : une face confondue avec le sol
    # y dessinait des triangles sombres.
    haze_box('Haze', (-SIDE + 0.05, BACK + 0.05, 0.02), (SIDE - 0.05, FRONT - 0.6, H - 0.05), 0.01, anisotropy=0.3)

    # Accessoires : bac de culture côté lune, caisses côté planète.
    planter((3.78, 4.0), gunmetal, principled('Leaf', (0.02, 0.1, 0.055), rough=0.45, sheen=0.3), led_violet, rng)
    crates((-3.75, 4.05), principled('CrateShell', (0.11, 0.11, 0.13), rough=0.45, metal=0.3), gold, led_cyan)

    # La planète par le hublot de gauche ; le soleil et la lune par celui de droite.
    distance = 600.0
    planet_r = distance * math.sin(math.radians(9.0))
    planet_c = CAM + direction(-35.0, 4.0) * distance
    sphere('Planet', planet_r, planet_c, planet_material(sun), 256, 128)
    ratio = 1.1
    sphere('Atmosphere', planet_r * ratio, planet_c, atmosphere_material(sun, ratio), 256, 128)
    # Lune en haut du hublot : phase élargie pour qu'on la voie, mais son
    # croissant regarde bien le soleil.
    moon_d, moon_dir = 560.0, direction(30.5, 11.0)
    toward_sun = (sun - moon_dir * sun.dot(moon_dir)).normalized()
    phase = math.radians(100.0)
    moon_light = (-moon_dir * math.cos(phase) + toward_sun * math.sin(phase)).normalized()
    sphere('Moon', moon_d * math.sin(math.radians(3.0)), CAM + moon_dir * moon_d, moon_material(moon_light),
           96, 48)
    # Le halo reste en deçà des 1000 m où la caméra coupe : plus loin, sa face
    # arrière disparaissait et un anneau sombre cernait le soleil.
    sun_d = 800.0
    disc, g, output = shader_material('SunDisc')
    g.emit(output, (1.0, 0.95, 0.85), 30.0)
    no_light_sampling(disc)
    sun_disc = sphere('SunDisc', sun_d * math.sin(math.radians(0.5)), CAM + sun * sun_d, disc, 32, 16)
    sun_disc.visible_shadow = False   # sinon il éclipse la lampe du soleil
    sphere('SunGlare', sun_d * math.sin(math.radians(4.0)), CAM + sun * sun_d, glare_material(1.6, 30.0), 64, 32)
    sphere('SunHalo', sun_d * math.sin(math.radians(7.0)), CAM + sun * sun_d,
           glare_material(0.1, 5.0, (1.0, 0.78, 0.5)), 64, 32)

    # Lumières : soleil rasant par le hublot de droite, reflet de la planète à
    # gauche, douche douce au-dessus du canapé, appoint derrière le membre.
    sun_data = bpy.data.lights.new(PREFIX + 'Sun', 'SUN')
    sun_data.energy = 2.5
    sun_data.color = (1.0, 0.85, 0.62)
    sun_data.angle = math.radians(0.6)
    sun_obj = link(bpy.data.objects.new(PREFIX + 'Sun', sun_data))
    sun_obj.rotation_euler = (-sun).to_track_quat('-Z', 'Y').to_euler()
    area_light('PlanetShine', windows[-1] + Vector((0.4, -0.35, 0)), (0.5, 2.5, 0.6), 50, (2.0, 2.0),
               (0.45, 0.6, 1.0))
    area_light('RoomFill', (0, -2.2, 3.4), (0, 3.0, 0.5), 60, (3.0, 1.0), (0.7, 0.72, 1.0))
    area_light('CeilingFill', (0, 2.5, H - 0.05), (0, 2.5, 0), 40, (2.4, 3.0), (0.72, 0.74, 1.0))
    for obj in scene.objects:
        if obj.type == 'LIGHT':
            obj.visible_camera = False

    return frames


SPEC = {
    'theme': 'cosmos',
    'build': build,
    'camera': tuple(CAM),
    'yaw': 0.0,
    'u_range': (-85.0, 85.0),
    'v_range': (-0.9, 1.0),
    'world': tuple(c * 0.15 for c in INK),
    'exposure': 0.45,
}
