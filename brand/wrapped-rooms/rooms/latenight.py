"""Salle « Un canapé éclairé par l'écran à 3 h du matin » (thème night).

Un salon d'appartement en ville, au milieu de la nuit. On est assis au
milieu du canapé : la télé baigne la pièce d'une lueur froide, la lune entre
par la fenêtre de gauche et pose un carré de lumière sur le tapis, où dort
le chat, et la rue dessine au plafond le quadrillage des carreaux ; une
petite lampe ambrée veille sur le buffet de droite, sous l'horloge qui
marque 3 h, comme le réveil du meuble télé ; sur le coussin, le téléphone
est resté allumé sur Movix. Le n°1 passe à la télé ; les n°2 à n°5 sont des
affiches encadrées, chacune sous sa petite applique.
"""
import math
import os
import random

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

from kit import *  # noqa: F401,F403

# Repères : X gauche-droite, Y vers la télé, Z en haut. Le spectateur est
# assis au milieu du canapé, les yeux en (0, 0, 1,12).
EYE = (0.0, 0.0, 1.12)
XL, XR, YF, YB, H = -3.4, 3.4, 3.6, -1.9, 2.75   # faces intérieures des murs, plafond
WALL = 0.3
WIN_Y0, WIN_Y1, WIN_Z0, WIN_Z1 = 2.15, 3.35, 0.55, 2.45   # ouverture de la fenêtre (mur gauche)
POSTER_W, POSTER_H, POSTER_Z = 0.62, 0.93, 1.55
# Lune visible dans la fenêtre (azimut, élévation en degrés), et direction
# d'où vient sa lumière : plus haute et plus à gauche, pour poser le carré
# de lune sur le tapis (on triche comme au cinéma).
MOON_DISC = (-49.4, 11.6)
MOON_LIGHT = (-66.0, 40.0)
# Vraie capture de l'accueil de movix.tokyo sur téléphone (390 × 844 px CSS,
# prise le 2026-12-02), affichée sur l'écran du téléphone posé sur le coussin.
PHONE_SHOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'assets', 'movix-phone.jpg')


# ─── Petits outils ───────────────────────────────────────────────────────────

def lin(hexcode):
    """Couleur sRGB « #rrggbb » en valeurs linéaires (celles de Blender)."""
    value = hexcode.lstrip('#')
    out = []
    for i in range(0, 6, 2):
        c = int(value[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def direction(az_deg, el_deg):
    """Vecteur unitaire vers un azimut (0 = vers la télé, + à droite) et une élévation."""
    az, el = math.radians(az_deg), math.radians(el_deg)
    return Vector((math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)))


def face_eye(x, y):
    """Rotation en Z (degrés) qui tourne la face -Y d'un objet vers le spectateur."""
    return math.degrees(math.atan2(EYE[0] - x, y - EYE[1]))


def node_math(tree, op, a, b=None):
    """Nœud Math relié à des sorties ou à des valeurs ; renvoie sa sortie."""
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


def bsdf_of(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def bare_material(name):
    """Matière vide (seule la sortie reste) pour un réseau de nœuds fait main."""
    material = bpy.data.materials.new(PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    return material, tree, next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')


def mesh_object(name, bm, material, smooth=35.0, collection=None):
    """Objet tiré d'un bmesh (libéré ensuite) ; une matière ou une liste de matières."""
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm.to_mesh(mesh)
    bm.free()
    finish_mesh(mesh, smooth)
    obj = link(bpy.data.objects.new(PREFIX + name, mesh), collection)
    for mat in (material if isinstance(material, (list, tuple)) else [material]):
        obj.data.materials.append(mat)
    return obj


def add_cube(bm, size, center=(0, 0, 0), mat_index=0):
    geom = bmesh.ops.create_cube(bm, size=1.0)
    verts = geom['verts']
    bmesh.ops.scale(bm, vec=Vector(size), verts=verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=verts)
    for face in {f for v in verts for f in v.link_faces}:
        face.material_index = mat_index
    return verts


def boxes(name, parts, material, bevel=0.0, loc=(0, 0, 0), rot=(0, 0, 0)):
    """Un seul objet fait de plusieurs pavés (centre, taille[, index de matière])."""
    bm = bmesh.new()
    for part in parts:
        add_cube(bm, part[1], part[0], part[2] if len(part) > 2 else 0)
    obj = mesh_object(name, bm, material)
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    add_bevel(obj, bevel, 2)
    return obj


def ellipsoid(name, radii, loc, material, rot=(0, 0, 0), segments=24, rings=14):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=1.0)
    bmesh.ops.scale(bm, vec=Vector(radii), verts=bm.verts)
    obj = mesh_object(name, bm, material, smooth=180)
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    return obj


def cone(name, r_bottom, r_top, depth, loc, material, caps=True, segments=40, rot=(0, 0, 0)):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=caps, cap_tris=False, segments=segments,
                          radius1=r_bottom, radius2=r_top, depth=depth)
    obj = mesh_object(name, bm, material, smooth=50)
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    return obj


def tube(name, points, radius, material, radii=None):
    """Tube lisse passant par des points (bras d'applique, anse, queue du chat)."""
    curve = bpy.data.curves.new(PREFIX + name, 'CURVE')
    curve.dimensions = '3D'
    curve.bevel_depth = radius
    curve.bevel_resolution = 4
    curve.use_fill_caps = True
    spline = curve.splines.new('BEZIER')
    spline.bezier_points.add(len(points) - 1)
    for k, (point, co) in enumerate(zip(spline.bezier_points, points)):
        point.co = co
        point.handle_left_type = point.handle_right_type = 'AUTO'
        if radii:
            point.radius = radii[k]
    obj = link(bpy.data.objects.new(PREFIX + name, curve))
    obj.data.materials.append(material)
    return obj


def soften(obj, levels=1):
    """Arrondit un objet (coussins, plaid) par subdivision."""
    mod = obj.modifiers.new('Soft', 'SUBSURF')
    mod.levels = levels
    mod.render_levels = levels
    return obj


# ─── Matières ────────────────────────────────────────────────────────────────

def plank_floor():
    """Parquet de chêne en lames qui filent vers la télé."""
    mat = principled('Planks', (0.15, 0.085, 0.043), rough=0.52, coat=0.08)
    tree = mat.node_tree
    bsdf = bsdf_of(mat)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    swap = tree.nodes.new('ShaderNodeCombineXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    # La texture de briques aligne ses rangs sur X : on échange X et Y.
    tree.links.new(split.outputs['Y'], swap.inputs['X'])
    tree.links.new(split.outputs['X'], swap.inputs['Y'])
    brick = tree.nodes.new('ShaderNodeTexBrick')
    brick.offset = 0.42
    brick.offset_frequency = 2
    for key, value in (('Scale', 1.0), ('Brick Width', 1.3), ('Row Height', 0.17), ('Mortar Size', 0.0025),
                       ('Mortar Smooth', 0.2), ('Bias', 0.0)):
        brick.inputs[key].default_value = value
    brick.inputs['Color1'].default_value = (0.12, 0.066, 0.034, 1)
    brick.inputs['Color2'].default_value = (0.19, 0.11, 0.056, 1)
    brick.inputs['Mortar'].default_value = (0.025, 0.015, 0.008, 1)
    tree.links.new(swap.outputs['Vector'], brick.inputs['Vector'])
    tree.links.new(brick.outputs['Color'], bsdf.inputs['Base Color'])
    bump = tree.nodes.new('ShaderNodeBump')
    bump.invert = True
    bump.inputs['Strength'].default_value = 0.3
    tree.links.new(brick.outputs['Fac'], bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def rug_material(width, depth):
    """Tapis de laine ardoise : treillis de losanges et liseré crème."""
    mat = principled('Rug', (0.07, 0.075, 0.12), rough=1.0, sheen=0.7, sheen_tint=(0.85, 0.88, 1.0))
    tree = mat.node_tree
    bsdf = bsdf_of(mat)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    x, y = split.outputs['X'], split.outputs['Y']

    def diagonal(op):
        s = node_math(tree, 'MULTIPLY', node_math(tree, op, x, y), 1 / 0.42)
        d = node_math(tree, 'ABSOLUTE', node_math(tree, 'SUBTRACT', node_math(tree, 'FRACT', s), 0.5))
        return node_math(tree, 'GREATER_THAN', d, 0.472)

    lattice = node_math(tree, 'MAXIMUM', diagonal('ADD'), diagonal('SUBTRACT'))
    # Distance au bord du tapis, en mètres : liseré, puis bande unie.
    ex = node_math(tree, 'SUBTRACT', width / 2, node_math(tree, 'ABSOLUTE', x))
    ey = node_math(tree, 'SUBTRACT', depth / 2, node_math(tree, 'ABSOLUTE', y))
    edge = node_math(tree, 'MINIMUM', ex, ey)
    border = node_math(tree, 'MULTIPLY', node_math(tree, 'GREATER_THAN', edge, 0.075),
                       node_math(tree, 'LESS_THAN', edge, 0.1))
    field = node_math(tree, 'MULTIPLY', lattice, node_math(tree, 'GREATER_THAN', edge, 0.14))
    pattern = node_math(tree, 'MAXIMUM', field, border)
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = (0.055, 0.06, 0.1, 1)
    ramp.color_ramp.elements[1].color = (0.15, 0.145, 0.14, 1)
    tree.links.new(pattern, ramp.inputs['Fac'])
    tree.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    return add_noise_bump(mat, 420, 0.35)


def knit_material():
    """Grosse maille ocre : colonnes de mailles en relief, creux plus sombres.

    Les UV du plaid sont en mètres : X le long de la tombée, Y en travers.
    """
    mat = principled('Knit', (0.25, 0.14, 0.045), rough=0.95, sheen=0.8, sheen_tint=(1.0, 0.85, 0.6))
    tree = mat.node_tree
    bsdf = bsdf_of(mat)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['UV'], split.inputs['Vector'])
    # Colonnes de 3 cm ; des mailles de 2,4 cm, décalées d'une colonne à l'autre.
    column = node_math(tree, 'DIVIDE', split.outputs['Y'], 0.03)
    rib = node_math(tree, 'ABSOLUTE', node_math(tree, 'SINE', node_math(tree, 'MULTIPLY', column, math.pi)))
    shift = node_math(tree, 'MULTIPLY', node_math(tree, 'FLOOR', column), 0.5)
    row = node_math(tree, 'ADD', node_math(tree, 'DIVIDE', split.outputs['X'], 0.024), shift)
    stitch = node_math(tree, 'ABSOLUTE', node_math(tree, 'SINE', node_math(tree, 'MULTIPLY', row, math.pi)))
    height = node_math(tree, 'MULTIPLY', node_math(tree, 'POWER', rib, 0.6),
                       node_math(tree, 'ADD', 0.5, node_math(tree, 'MULTIPLY', stitch, 0.5)))
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = (0.1, 0.052, 0.016, 1)
    ramp.color_ramp.elements[1].position = 0.7
    ramp.color_ramp.elements[1].color = (0.27, 0.15, 0.05, 1)
    tree.links.new(height, ramp.inputs['Fac'])
    tree.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    bump = tree.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = 0.9
    bump.inputs['Distance'].default_value = 0.006
    tree.links.new(height, bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return mat


def poster_paper(lift=0.35, top_lift=0.35):
    """Papier des affiches : blanc mat éclairé par l'applique.

    S'y ajoute un léger rehaut vu par la seule caméra, plus fort en haut comme
    sous une applique : l'affiche se lit jusqu'en bas sans éclairer la pièce.
    """
    mat = principled('PosterPaper', (0.86, 0.86, 0.85), rough=0.85, spec=0.25)
    tree = mat.node_tree
    bsdf = bsdf_of(mat)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['UV'], split.inputs['Vector'])
    path = tree.nodes.new('ShaderNodeLightPath')
    level = node_math(tree, 'ADD', lift, node_math(tree, 'MULTIPLY', node_math(tree, 'POWER', split.outputs['Y'], 2.0),
                                                   top_lift))
    emit = tree.nodes.new('ShaderNodeEmission')
    emit.inputs['Color'].default_value = (1.0, 0.9, 0.78, 1)
    tree.links.new(node_math(tree, 'MULTIPLY', level, path.outputs['Is Camera Ray']), emit.inputs['Strength'])
    add = tree.nodes.new('ShaderNodeAddShader')
    tree.links.new(bsdf.outputs['BSDF'], add.inputs[0])
    tree.links.new(emit.outputs['Emission'], add.inputs[1])
    tree.links.new(add.outputs['Shader'], output.inputs['Surface'])
    mat.cycles.emission_sampling = 'NONE'
    return mat


def screen_material(room=6.0, camera=12.0):
    """Écran de la télé : blanc lumineux à la caméra (le site y multiplie l'image
    du n°1), lueur plus douce pour éclairer la pièce."""
    mat, tree, output = bare_material('TvScreen')
    path = tree.nodes.new('ShaderNodeLightPath')
    emit = tree.nodes.new('ShaderNodeEmission')
    emit.inputs['Color'].default_value = (0.8, 0.87, 1.0, 1)
    tree.links.new(node_math(tree, 'ADD', room, node_math(tree, 'MULTIPLY', path.outputs['Is Camera Ray'],
                                                          camera - room)), emit.inputs['Strength'])
    tree.links.new(emit.outputs['Emission'], output.inputs['Surface'])
    return mat


def phone_screen_material():
    """Écran du téléphone : la capture de Movix, lumineuse comme un écran dans le
    noir. Les coordonnées « Generated » de la dalle vont de 0 à 1 en largeur (X)
    et en hauteur (Y, vers le haut du téléphone) : l'image tombe droite."""
    mat, tree, output = bare_material('PhoneScreen')
    emit = tree.nodes.new('ShaderNodeEmission')
    emit.inputs['Strength'].default_value = 1.3
    coords = tree.nodes.new('ShaderNodeTexCoord')
    shot = tree.nodes.new('ShaderNodeTexImage')
    shot.image = bpy.data.images.load(PHONE_SHOT, check_existing=True)
    shot.interpolation = 'Cubic'
    shot.extension = 'EXTEND'
    tree.links.new(coords.outputs['Generated'], shot.inputs['Vector'])
    tree.links.new(shot.outputs['Color'], emit.inputs['Color'])
    tree.links.new(emit.outputs['Emission'], output.inputs['Surface'])
    return mat


def facade_material(name, base, lit_share, strength):
    """Façades de la ville : fenêtres allumées au hasard, rares à 3 h du matin."""
    mat = principled(name, base, rough=0.85)
    tree = mat.node_tree
    bsdf = bsdf_of(mat)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    info = tree.nodes.new('ShaderNodeObjectInfo')
    geo = tree.nodes.new('ShaderNodeNewGeometry')
    normal = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(geo.outputs['Normal'], normal.inputs['Vector'])
    # Sur une face tournée vers X ou vers Y, x + y avance le long de la façade.
    along = node_math(tree, 'DIVIDE', node_math(tree, 'ADD', split.outputs['X'], split.outputs['Y']), 2.3)
    up = node_math(tree, 'DIVIDE', split.outputs['Z'], 3.0)

    def inside(value, lo, hi):
        frac = node_math(tree, 'FRACT', value)
        return node_math(tree, 'MULTIPLY', node_math(tree, 'GREATER_THAN', frac, lo),
                         node_math(tree, 'LESS_THAN', frac, hi))

    window = node_math(tree, 'MULTIPLY', inside(along, 0.2, 0.8), inside(up, 0.3, 0.78))
    wall = node_math(tree, 'LESS_THAN', node_math(tree, 'ABSOLUTE', normal.outputs['Z']), 0.5)
    cell = tree.nodes.new('ShaderNodeCombineXYZ')
    tree.links.new(node_math(tree, 'FLOOR', along), cell.inputs['X'])
    tree.links.new(node_math(tree, 'FLOOR', up), cell.inputs['Y'])
    tree.links.new(node_math(tree, 'MULTIPLY', info.outputs['Random'], 977.0), cell.inputs['Z'])
    noise = tree.nodes.new('ShaderNodeTexWhiteNoise')
    noise.noise_dimensions = '3D'
    tree.links.new(cell.outputs['Vector'], noise.inputs['Vector'])
    lit = node_math(tree, 'GREATER_THAN', noise.outputs['Value'], 1.0 - lit_share)
    glow = node_math(tree, 'MULTIPLY', node_math(tree, 'MULTIPLY', window, wall), lit)
    # Le rouge de la couleur du bruit est sa valeur même : on tire teinte et
    # intensité sur le vert et le bleu, qui sont indépendants.
    tint = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(noise.outputs['Color'], tint.inputs['Vector'])
    level = node_math(tree, 'ADD', node_math(tree, 'MULTIPLY', tint.outputs['Y'], strength), strength * 0.35)
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.interpolation = 'CONSTANT'
    ramp.color_ramp.elements[0].color = (1.0, 0.62, 0.3, 1)
    ramp.color_ramp.elements[1].position = 0.82
    # Quelques fenêtres bleues : d'autres insomniaques devant leur écran.
    ramp.color_ramp.elements[1].color = (0.5, 0.62, 1.0, 1)
    tree.links.new(tint.outputs['Z'], ramp.inputs['Fac'])
    tree.links.new(ramp.outputs['Color'], bsdf.inputs['Emission Color'])
    tree.links.new(node_math(tree, 'MULTIPLY', glow, level), bsdf.inputs['Emission Strength'])
    return mat


def street_material():
    """Sol de la ville vu de très loin : rues pointillées de réverbères."""
    mat = principled('Streets', (0.008, 0.008, 0.011), rough=0.9)
    tree = mat.node_tree
    bsdf = bsdf_of(mat)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    x, y = split.outputs['X'], split.outputs['Y']

    def band(value, period, width):
        frac = node_math(tree, 'FRACT', node_math(tree, 'DIVIDE', value, period))
        return node_math(tree, 'LESS_THAN', frac, width)

    dots = node_math(tree, 'MAXIMUM',
                     node_math(tree, 'MULTIPLY', band(x, 90.0, 0.03), band(y, 26.0, 0.12)),
                     node_math(tree, 'MULTIPLY', band(y, 70.0, 0.035), band(x, 26.0, 0.12)))
    bsdf.inputs['Emission Color'].default_value = (1.0, 0.6, 0.28, 1)
    tree.links.new(node_math(tree, 'MULTIPLY', dots, 12.0), bsdf.inputs['Emission Strength'])
    return mat


def moon_material(radius):
    """Disque de lune : blanc bleuté, mers un peu plus sombres."""
    mat, tree, output = bare_material('MoonDisc')
    emit = tree.nodes.new('ShaderNodeEmission')
    emit.inputs['Strength'].default_value = 6.0
    coords = tree.nodes.new('ShaderNodeTexCoord')
    noise = tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 1.6 / radius
    noise.inputs['Detail'].default_value = 6.0
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.42
    ramp.color_ramp.elements[0].color = (0.55, 0.6, 0.72, 1)
    ramp.color_ramp.elements[1].position = 0.6
    ramp.color_ramp.elements[1].color = (0.95, 0.97, 1.0, 1)
    tree.links.new(coords.outputs['Object'], noise.inputs['Vector'])
    tree.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
    tree.links.new(ramp.outputs['Color'], emit.inputs['Color'])
    tree.links.new(emit.outputs['Emission'], output.inputs['Surface'])
    return mat


def halo_material(radius, color=(0.6, 0.68, 1.0), strength=0.5):
    """Halo autour de la lune : une lueur transparente qui s'éteint vers le bord."""
    mat, tree, output = bare_material('MoonHalo')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    length = tree.nodes.new('ShaderNodeVectorMath')
    length.operation = 'LENGTH'
    tree.links.new(coords.outputs['Object'], length.inputs[0])
    fall = node_math(tree, 'SUBTRACT', 1.0, node_math(tree, 'DIVIDE', length.outputs['Value'], radius))
    fall = node_math(tree, 'POWER', node_math(tree, 'MAXIMUM', fall, 0.0), 3.0)
    emit = tree.nodes.new('ShaderNodeEmission')
    emit.inputs['Color'].default_value = (*color, 1)
    tree.links.new(node_math(tree, 'MULTIPLY', fall, strength), emit.inputs['Strength'])
    clear = tree.nodes.new('ShaderNodeBsdfTransparent')
    add = tree.nodes.new('ShaderNodeAddShader')
    tree.links.new(clear.outputs['BSDF'], add.inputs[0])
    tree.links.new(emit.outputs['Emission'], add.inputs[1])
    tree.links.new(add.outputs['Shader'], output.inputs['Surface'])
    return mat


def make_materials():
    m = {}
    m['wall'] = add_noise_bump(principled('Plaster', (0.06, 0.066, 0.095), rough=0.92), 70, 0.05)
    add_color_variation(m['wall'], (0.052, 0.058, 0.085), (0.068, 0.074, 0.105), 1.6)
    m['ceiling'] = add_noise_bump(principled('CeilingPaint', (0.09, 0.095, 0.11), rough=0.95), 60, 0.03)
    m['trim'] = principled('Trim', (0.11, 0.115, 0.135), rough=0.5)
    m['floor'] = plank_floor()
    m['felt'] = principled('Felt', (0.006, 0.006, 0.008), rough=1.0, sheen=0.3)
    m['walnut'] = add_color_variation(principled('Walnut', (0.075, 0.038, 0.02), rough=0.48, coat=0.12),
                                      (0.058, 0.029, 0.015), (0.09, 0.047, 0.024), 7.0)
    # Lattes du mur télé : chêne fumé presque neutre, pour que le halo y reste indigo.
    m['slat'] = add_color_variation(principled('SmokedOak', (0.085, 0.072, 0.064), rough=0.55, coat=0.08),
                                    (0.07, 0.06, 0.054), (0.1, 0.085, 0.075), 7.0)
    m['oak'] = add_color_variation(principled('Oak', (0.24, 0.14, 0.07), rough=0.6),
                                   (0.2, 0.115, 0.055), (0.27, 0.16, 0.08), 5.0)
    m['tv'] = principled('TvBlack', (0.006, 0.006, 0.007), rough=0.3, coat=0.4)
    m['screen'] = screen_material()
    m['black'] = principled('Black', (0.012, 0.012, 0.014), rough=0.5)
    m['metal'] = principled('BlackMetal', (0.02, 0.02, 0.022), rough=0.35, metal=0.8)
    m['speaker'] = principled('SpeakerCloth', (0.012, 0.012, 0.014), rough=1.0, sheen=0.4)
    m['velvet'] = add_noise_bump(principled('SofaVelvet', (0.04, 0.045, 0.13), rough=0.8, sheen=1.0,
                                            sheen_tint=(0.75, 0.8, 1.0)), 380, 0.05)
    m['knit'] = knit_material()
    # Chat gris anthracite plutôt que noir : sa forme se lit dans le carré de lune.
    m['fur'] = add_noise_bump(principled('Fur', (0.05, 0.048, 0.054), rough=0.9, spec=0.2, sheen=0.3,
                                         sheen_tint=(0.85, 0.9, 1.0)), 600, 0.1)
    m['ceramic'] = principled('Ceramic', (0.75, 0.74, 0.72), rough=0.22, coat=0.5)
    m['tea'] = principled('Tea', (0.05, 0.02, 0.008), rough=0.08)
    m['paper'] = poster_paper()
    m['frame'] = principled('Frame', (0.018, 0.018, 0.02), rough=0.38, metal=0.6)
    m['brass'] = principled('Brass', (0.8, 0.57, 0.3), rough=0.3, metal=1.0)
    m['picture_glow'] = emissive('PictureGlow', (1.0, 0.84, 0.62), 30.0)
    m['window_paint'] = principled('WindowPaint', (0.5, 0.51, 0.53), rough=0.45)
    m['sill'] = principled('Sill', (0.42, 0.42, 0.43), rough=0.3, coat=0.3)
    m['curtain'] = add_noise_bump(principled('Curtain', (0.014, 0.016, 0.06), rough=0.85, sheen=0.9,
                                             sheen_tint=(0.7, 0.75, 1.0)), 220, 0.04)
    m['amber_led'] = emissive('AmberLed', (1.0, 0.5, 0.1), 5.0)
    m['blue_led'] = emissive('BlueLed', (0.2, 0.42, 1.0), 12.0)
    m['red_led'] = emissive('RedLed', (1.0, 0.08, 0.05), 4.0)
    m['red_light'] = emissive('AviationRed', (1.0, 0.08, 0.04), 40.0)
    m['leaf'] = principled('Leaf', (0.018, 0.04, 0.018), rough=0.38, sheen=0.25)
    m['bark'] = principled('Bark', (0.05, 0.035, 0.022), rough=0.8)
    m['pot'] = principled('Pot', (0.1, 0.085, 0.075), rough=0.65)
    m['soil'] = principled('Soil', (0.02, 0.015, 0.01), rough=1.0)
    m['clock_face'] = principled('ClockFace', (0.72, 0.68, 0.6), rough=0.55)
    m['rug'] = rug_material(3.4, 2.4)
    m['popcorn'] = principled('Popcorn', (0.85, 0.7, 0.42), rough=0.65)
    m['bowl'] = principled('Bowl', lin('#2b318f'), rough=0.3, coat=0.5)
    m['phone_screen'] = phone_screen_material()
    m['bluray'] = principled('BluRay', (0.02, 0.07, 0.3), rough=0.5)
    m['shade'] = principled('LampShade', (0.9, 0.62, 0.3), rough=0.9, emission=(1.0, 0.6, 0.24), strength=3.0)
    m['lamp_base'] = principled('LampBase', lin('#c98a3d'), rough=0.25, coat=0.6)
    m['books'] = [principled(f'Book{i}', c, rough=0.7) for i, c in enumerate(
        ((0.12, 0.03, 0.03), (0.03, 0.05, 0.12), (0.35, 0.28, 0.18), (0.05, 0.08, 0.05), (0.2, 0.12, 0.04)))]
    m['radiator'] = principled('Radiator', (0.45, 0.46, 0.47), rough=0.4)
    m['facades'] = [facade_material('FacadeNear', (0.012, 0.013, 0.02), 0.07, 0.8),
                    facade_material('FacadeMid', (0.016, 0.018, 0.03), 0.12, 1.4),
                    facade_material('FacadeFar', (0.022, 0.025, 0.045), 0.16, 2.2)]
    m['streets'] = street_material()
    return m


# ─── Ciel de nuit (dans le monde) ────────────────────────────────────────────

def night_sky(scene):
    """Dégradé du ciel : lueur de la ville à l'horizon, nuit profonde en haut, rares étoiles."""
    tree = scene.world.node_tree
    background = next(n for n in tree.nodes if n.type == 'BACKGROUND')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Generated'], split.inputs['Vector'])
    height = tree.nodes.new('ShaderNodeMapRange')
    height.inputs['From Min'].default_value = -0.02
    height.inputs['From Max'].default_value = 0.45
    tree.links.new(split.outputs['Z'], height.inputs['Value'])
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = (0.05, 0.042, 0.085, 1)
    middle = ramp.color_ramp.elements.new(0.25)
    middle.color = (0.016, 0.018, 0.05, 1)
    ramp.color_ramp.elements[-1].color = (0.004, 0.005, 0.016, 1)
    tree.links.new(height.outputs['Result'], ramp.inputs['Fac'])
    stars = tree.nodes.new('ShaderNodeTexVoronoi')
    stars.inputs['Scale'].default_value = 260.0
    tree.links.new(coords.outputs['Generated'], stars.inputs['Vector'])
    dots = node_math(tree, 'LESS_THAN', stars.outputs['Distance'], 0.05)
    keep = tree.nodes.new('ShaderNodeTexWhiteNoise')
    tree.links.new(stars.outputs['Position'], keep.inputs['Vector'])
    dots = node_math(tree, 'MULTIPLY', dots, node_math(tree, 'GREATER_THAN', keep.outputs['Value'], 0.8))
    dots = node_math(tree, 'MULTIPLY', dots, node_math(tree, 'GREATER_THAN', split.outputs['Z'], 0.12))
    add = tree.nodes.new('ShaderNodeVectorMath')
    add.operation = 'ADD'
    tree.links.new(ramp.outputs['Color'], add.inputs[0])
    tree.links.new(node_math(tree, 'MULTIPLY', dots, 0.5), add.inputs[1])
    tree.links.new(add.outputs['Vector'], background.inputs['Color'])


# ─── Pièce ───────────────────────────────────────────────────────────────────

def room_shell(m):
    """Sol, plafond et murs ; le mur de gauche est percé pour la fenêtre."""
    width, depth = XR - XL + 2 * WALL, YF - YB + 2 * WALL
    box('Floor', (width, depth, 0.1), (0, (YF + YB) / 2, -0.05), m['floor'])
    box('Ceiling', (width, depth, 0.1), (0, (YF + YB) / 2, H + 0.05), m['ceiling'])
    box('WallFront', (XR - XL, WALL, H), (0, YF + WALL / 2, H / 2), m['wall'])
    box('WallBack', (XR - XL, WALL, H), (0, YB - WALL / 2, H / 2), m['wall'])
    box('WallRight', (WALL, depth, H), (XR + WALL / 2, (YF + YB) / 2, H / 2), m['wall'])
    lx, mid = XL - WALL / 2, (WIN_Y0 + WIN_Y1) / 2
    box('WallLeftBack', (WALL, WIN_Y0 - (YB - WALL), H), (lx, (WIN_Y0 + YB - WALL) / 2, H / 2), m['wall'])
    box('WallLeftFront', (WALL, YF + WALL - WIN_Y1, H), (lx, (YF + WALL + WIN_Y1) / 2, H / 2), m['wall'])
    box('WallLeftLow', (WALL, WIN_Y1 - WIN_Y0, WIN_Z0), (lx, mid, WIN_Z0 / 2), m['wall'])
    box('WallLeftHigh', (WALL, WIN_Y1 - WIN_Y0, H - WIN_Z1), (lx, mid, (H + WIN_Z1) / 2), m['wall'])

    # Plinthes et corniche à deux redents (pas devant les lattes de la télé).
    parts = []
    for x0, x1 in ((XL, -1.4), (1.4, XR)):
        parts.append((((x0 + x1) / 2, YF - 0.008, 0.05), (x1 - x0, 0.016, 0.1)))
        parts.append((((x0 + x1) / 2, YF - 0.025, H - 0.035), (x1 - x0, 0.05, 0.07)))
        parts.append((((x0 + x1) / 2, YF - 0.04, H - 0.0125), (x1 - x0, 0.08, 0.025)))
    for x, sign in ((XL, 1), (XR, -1)):
        parts.append(((x + sign * 0.008, (YF + YB) / 2, 0.05), (0.016, YF - YB, 0.1)))
        parts.append(((x + sign * 0.025, (YF + YB) / 2, H - 0.035), (0.05, YF - YB, 0.07)))
        parts.append(((x + sign * 0.04, (YF + YB) / 2, H - 0.0125), (0.08, YF - YB, 0.025)))
    boxes('Trims', parts, m['trim'], bevel=0.004)


def slat_wall(m):
    """Mur de la télé : lattes de noyer verticales sur feutre noir."""
    x0, x1 = -1.4, 1.4
    box('SlatFelt', (x1 - x0, 0.012, H), (0, YF - 0.006, H / 2), m['felt'])
    pitch, w, d = 0.046, 0.027, 0.02
    n = int((x1 - x0 - w) / pitch) + 1
    start = -(n - 1) * pitch / 2
    parts = [((start + i * pitch, YF - 0.012 - d / 2, H / 2), (w, d, H)) for i in range(n)]
    boxes('Slats', parts, m['slat'], bevel=0.003)


def television(m):
    """Grande télé (16:9) sur bras mural, et son rétroéclairage indigo sur les lattes.

    La télé est décollée du mur d'une douzaine de centimètres : la lueur
    déborde tout autour d'elle sur les lattes, comme un halo.
    """
    w = 1.70
    h = w * 9 / 16
    cz = 1.28
    front = YF - 0.2
    box('TvBody', (w + 0.024, 0.032, h + 0.034), (0, front + 0.016, cz - 0.005), m['tv'], bevel=0.004)
    sy = front - 0.0012
    corners = [(-w / 2, sy, cz + h / 2), (w / 2, sy, cz + h / 2), (w / 2, sy, cz - h / 2), (-w / 2, sy, cz - h / 2)]
    quad('Screen', corners, m['screen'])
    bias = area_light('TvBias', (0, front + 0.045, cz), (0, YF + 1.0, cz), 60, (w + 0.2, h + 0.14),
                      color=(0.28, 0.34, 1.0))
    bias.visible_glossy = False
    bias.visible_camera = False
    return corners


SEGMENTS = {'0': 'abcdef', '1': 'bc', '2': 'abdeg', '3': 'abcdg', '4': 'bcfg', '5': 'acdfg',
            '6': 'acdefg', '7': 'abc', '8': 'abcdefg', '9': 'abcdfg'}


def seven_segment(name, text, height, material, face_y):
    """Chiffres à 7 segments centrés sur (0, face_y, 0), dans le plan XZ local."""
    t = height * 0.15
    w = height * 0.56
    gap = height * 0.22
    widths = [t * 1.2 if ch == ':' else w for ch in text]
    total = sum(widths) + gap * (len(text) - 1)
    bm = bmesh.new()
    x = -total / 2
    for ch, cw in zip(text, widths):
        if ch == ':':
            for zz in (0.3, 0.7):
                add_cube(bm, (t, 0.003, t), (x + cw / 2, face_y, (zz - 0.5) * height))
        else:
            hl, vl = w - 1.15 * t, height / 2 - 1.15 * t
            spots = {'a': (w / 2, height - t / 2, hl, t), 'g': (w / 2, height / 2, hl, t),
                     'd': (w / 2, t / 2, hl, t), 'f': (t / 2, 3 * height / 4, t, vl),
                     'b': (w - t / 2, 3 * height / 4, t, vl), 'e': (t / 2, height / 4, t, vl),
                     'c': (w - t / 2, height / 4, t, vl)}
            for key in SEGMENTS[ch]:
                cx, cz, sx, sz = spots[key]
                add_cube(bm, (sx, 0.003, sz), (x + cx, face_y, cz - height / 2))
        x += cw + gap
    return mesh_object(name, bm, material)


def media_console(m):
    """Meuble télé : barre de son, console de jeu, réveil à 3:00, plante et films."""
    x0, x1, y0, y1, z0, z1 = -1.3, 1.3, YF - 0.5, YF - 0.04, 0.14, 0.52
    cy = (y0 + y1) / 2
    box('Console', (x1 - x0, y1 - y0, z1 - z0), (0, cy, (z0 + z1) / 2), m['walnut'], bevel=0.008)
    for k in range(1, 4):
        box(f'ConsoleGroove{k}', (0.006, 0.004, z1 - z0 - 0.05), (x0 + (x1 - x0) * k / 4, y0 - 0.001, (z0 + z1) / 2),
            m['black'])
    for sx in (x0 + 0.08, x1 - 0.08):
        for sy in (y0 + 0.06, y1 - 0.06):
            cylinder(f'ConsoleLeg{sx:.2f}_{sy:.2f}', 0.015, z0, (sx, sy, z0 / 2), m['metal'], verts=12)
    box('Soundbar', (0.95, 0.1, 0.062), (0, y0 + 0.12, z1 + 0.031), m['speaker'], bevel=0.02)
    box('GameConsole', (0.32, 0.24, 0.055), (-0.86, cy, z1 + 0.0275), m['black'], bevel=0.008)
    box('GameConsoleLed', (0.2, 0.003, 0.004), (-0.86, cy - 0.1215, z1 + 0.014), m['blue_led'])

    # Le réveil : afficheur ambré qui marque 3:00, tourné vers le canapé.
    pos = Vector((0.84, cy + 0.02, z1 + 0.05))
    angle = face_eye(pos.x, pos.y)
    box('Clock', (0.25, 0.08, 0.1), pos, m['tv'], bevel=0.01, rot=(0, 0, angle))
    digits = seven_segment('ClockDigits', '3:00', 0.062, m['amber_led'], -0.0412)
    digits.location = pos
    digits.rotation_euler = (0, 0, math.radians(angle))

    # Petite plante grasse et pile de films.
    cylinder('ConsolePot', 0.055, 0.09, (1.16, cy, z1 + 0.045), m['ceramic'], verts=24)
    rng = random.Random(4)
    for k in range(7):
        a = k / 7 * 2 * math.pi
        cone(f'Succulent{k}', 0.02, 0.003, 0.09, (1.16 + 0.025 * math.cos(a), cy + 0.025 * math.sin(a), z1 + 0.12),
             m['leaf'], segments=8, rot=(30 * math.sin(a), -30 * math.cos(a), rng.uniform(0, 90)))
    parts = [((rng.uniform(-0.01, 0.01), rng.uniform(-0.01, 0.01), 0.007 + 0.0142 * k), (0.135, 0.17, 0.014))
             for k in range(4)]
    boxes('ConsoleFilms', parts, m['bluray'], bevel=0.002, loc=(-1.17, cy, z1), rot=(0, 0, 8))


def frame_box(name, c, right, up, n, offset_r, offset_u, size_r, size_u, depth, out, material, bevel=0.002):
    """Pavé posé à plat sur un mur, repéré par la droite, le haut et la normale du mur."""
    center = c + right * offset_r + up * offset_u + n * out
    size = (abs(right.x) * size_r + abs(n.x) * depth, abs(right.y) * size_r + abs(n.y) * depth, size_u)
    return box(name, size, center, material, bevel=bevel)


def hang_poster(slot, center, normal, m, power):
    """Affiche encadrée sous sa petite applique de tableau.

    `center` est sur la surface du mur, `normal` pointe vers la pièce. Le cadre
    et l'applique restent hors du rectangle de l'affiche.
    """
    n = Vector(normal)
    up = Vector((0, 0, 1))
    right = (-n).cross(up).normalized()
    c = Vector(center)
    corners = facing_rect(c + n * 0.01, -n, POSTER_W, POSTER_H)
    quad(f'Poster{slot}', corners, m['paper'])
    hw, hh, fw, fd = POSTER_W / 2, POSTER_H / 2, 0.022, 0.012
    frame_box(f'Backing{slot}', c, right, up, n, 0, 0, POSTER_W, POSTER_H, 0.008, 0.004, m['black'], 0)
    for name, dr, du, sr, su in (('T', 0, hh + fw / 2, POSTER_W + 2 * fw, fw), ('B', 0, -hh - fw / 2, POSTER_W + 2 * fw, fw),
                                 ('L', -hw - fw / 2, 0, fw, POSTER_H), ('R', hw + fw / 2, 0, fw, POSTER_H)):
        frame_box(f'Frame{slot}{name}', c, right, up, n, dr, du, sr, su, fd, fd / 2, m['frame'])

    # Applique de laiton : platine, bras courbe, réglette lumineuse dessous.
    bar_u, bar_out = hh + fw + 0.1, 0.17
    frame_box(f'LightPlate{slot}', c, right, up, n, 0, bar_u + 0.07, 0.05, 0.08, 0.014, 0.007, m['brass'])
    tube(f'LightArm{slot}', [c + up * (bar_u + 0.07) + n * 0.012, c + up * (bar_u + 0.085) + n * 0.1,
                             c + up * bar_u + n * bar_out], 0.006, m['brass'])
    rot = (0, 90, 0) if abs(right.x) > 0.5 else (90, 0, 0)
    cylinder(f'LightBar{slot}', 0.016, 0.36, c + up * bar_u + n * bar_out, m['brass'], rot=rot, verts=24)
    frame_box(f'LightSlit{slot}', c, right, up, n, 0, bar_u - 0.0155, 0.32, 0.003, 0.01, bar_out - 0.002,
              m['picture_glow'], 0)
    lamp = area_light(f'PictureLight{slot}', c + up * (bar_u - 0.02) + n * (bar_out - 0.005), c - up * 0.2, power,
                      (0.3, 0.025), color=(1.0, 0.84, 0.64))
    lamp.visible_camera = False
    return corners


def window(m):
    """Fenêtre à petits carreaux, appui, radiateur et rideaux de velours."""
    fx, y0, y1, z0, z1 = XL - 0.13, WIN_Y0, WIN_Y1, WIN_Z0, WIN_Z1
    ym, zm = (y0 + y1) / 2, (z0 + z1) / 2
    t, d = 0.065, 0.06
    parts = [((fx, ym, z1 - t / 2), (d, y1 - y0, t)), ((fx, ym, z0 + t / 2), (d, y1 - y0, t)),
             ((fx, y0 + t / 2, zm), (d, t, z1 - z0)), ((fx, y1 - t / 2, zm), (d, t, z1 - z0)),
             ((fx, ym, zm), (d, 0.075, z1 - z0))]
    for k in (1, 2):
        parts.append(((fx, ym, z0 + t + (z1 - z0 - 2 * t) * k / 3), (0.035, y1 - y0, 0.026)))
    boxes('WindowFrame', parts, m['window_paint'], bevel=0.004)
    box('Sill', (XL + 0.04 - fx, y1 - y0 + 0.12, 0.035), ((XL + 0.04 + fx) / 2, ym, z0 - 0.0175), m['sill'], bevel=0.005)

    # Radiateur en fonte sous l'appui.
    fins = [((XL + 0.06, 2.3 + k * 0.8 / 15, 0.32), (0.07, 0.03, 0.4)) for k in range(16)]
    fins += [((XL + 0.06, 2.7, 0.14), (0.04, 0.84, 0.03)), ((XL + 0.06, 2.7, 0.5), (0.04, 0.84, 0.03))]
    boxes('Radiator', fins, m['radiator'], bevel=0.006)

    # Tringle et rideaux tirés de part et d'autre.
    rod_x = XL + 0.1
    cylinder('CurtainRod', 0.012, 1.78, (rod_x, 2.69, 2.58), m['metal'], rot=(90, 0, 0), verts=16)
    for y in (1.8, 3.58):
        ellipsoid(f'RodEnd{y}', (0.022, 0.022, 0.022), (rod_x, y, 2.58), m['metal'], segments=12, rings=8)
    for name, ya, yb in (('CurtainNear', 1.84, 2.25), ('CurtainFar', 3.37, 3.58)):
        drape = folded_curtain(name, ya, yb, 0.0, 0.03, 2.57, m['curtain'], wave=0.1, depth=0.04)
        drape.rotation_euler = (0, 0, math.radians(90))
        drape.location = (rod_x, 0, 0)


def city(m):
    """La ville au loin, vue du 7e étage : trois plans d'immeubles, rues et tours balisées.

    Tout reste à moins de 950 m : la caméra du panorama ne voit pas plus loin
    que 1 000 m.
    """
    rng = random.Random(21)
    eye = Vector(EYE)
    ground = -22.0
    coll = bpy.data.collections.new(PREFIX + 'City')
    bpy.context.scene.collection.children.link(coll)
    plane = box('CityGround', (1500, 1500, 1.0), (-560, 470, ground - 0.5), m['streets'], rot=(0, 0, 21),
                collection=coll)
    plane.visible_shadow = False
    count = 0
    for layer, (d0, d1, n, el_lo, el_hi, w_lo, w_hi) in enumerate((
            (110, 250, 22, -5.0, 1.5, 14, 30), (250, 520, 44, -1.5, 4.5, 16, 40), (520, 930, 70, 0.3, 6.5, 18, 48))):
        for _ in range(n):
            az = rng.uniform(-75, -27)
            dist = rng.uniform(d0, d1)
            el = rng.uniform(el_lo, el_hi)
            tower = layer > 0 and rng.random() < 0.1
            if tower:
                el += rng.uniform(2.5, 5.0)
            if abs(az - MOON_DISC[0]) < 3.0:
                el = min(el, 6.0)
            top = eye.z + dist * math.tan(math.radians(el))
            height = top - ground
            x, y = dist * math.sin(math.radians(az)), dist * math.cos(math.radians(az))
            bw, bd = rng.uniform(w_lo, w_hi), rng.uniform(w_lo, w_hi)
            obj = box(f'Building{count}', (bw, bd, height), (x, y, ground + height / 2), m['facades'][layer],
                      rot=(0, 0, rng.uniform(0, 90)), collection=coll)
            obj.visible_shadow = False
            if tower:
                r = dist * 0.0022
                beacon = ellipsoid(f'Beacon{count}', (r, r, r), (x, y, top + r), m['red_light'], segments=8, rings=6)
                beacon.visible_shadow = False
            count += 1


def moon(m):
    """Disque de lune et son halo, très loin derrière la fenêtre."""
    d = direction(*MOON_DISC)
    eye = Vector(EYE)
    dist = 900.0
    r = dist * math.tan(math.radians(0.95))
    for name, radius, extra, material in (('MoonDisc', r, 0.0, moon_material(r)),
                                          ('MoonHalo', r * 6, 30.0, halo_material(r * 6))):
        bm = bmesh.new()
        bmesh.ops.create_circle(bm, cap_ends=True, segments=64, radius=radius)
        obj = mesh_object(name, bm, material, smooth=180)
        obj.location = eye + d * (dist + extra)
        obj.rotation_euler = (-d).to_track_quat('Z', 'Y').to_euler()
        obj.visible_shadow = False
        obj.visible_diffuse = False
        obj.visible_glossy = False


def moonlight(m):
    """Lumière de lune (soleil faible, bleuté) et son rayon dans la poussière."""
    to_moon = direction(*MOON_LIGHT)
    data = bpy.data.lights.new(PREFIX + 'Moonlight', 'SUN')
    data.energy = 6.0
    data.color = (0.6, 0.7, 1.0)
    data.angle = math.radians(1.2)
    sun = link(bpy.data.objects.new(PREFIX + 'Moonlight', data))
    ray = -to_moon
    sun.rotation_euler = ray.to_track_quat('-Z', 'Y').to_euler()
    near = [Vector((XL, WIN_Y0, WIN_Z0)), Vector((XL, WIN_Y1, WIN_Z0)), Vector((XL, WIN_Y1, WIN_Z1)),
            Vector((XL, WIN_Y0, WIN_Z1))]
    far = [p + ray * (p.z / -ray.z) for p in near]
    light_shaft('MoonBeam', near, far, 0.018, anisotropy=0.45, noise_scale=1.0, contrast=0.2)


def street_glow(m):
    """Lueur orangée de la rue, très en contrebas : elle entre par la fenêtre et
    pose le quadrillage des carreaux au plafond."""
    ym = (WIN_Y0 + WIN_Y1) / 2
    lamp = spot_light('StreetGlow', (XL - 3.5, ym, -4.0), (XL, ym, (WIN_Z0 + WIN_Z1) / 2), 620, 30,
                      blend=0.4, color=(1.0, 0.38, 0.1), radius=0.05)
    lamp.visible_camera = False


def sideboard(m):
    """Buffet de droite : la petite lampe ambrée, des livres, et l'horloge au-dessus."""
    x0, x1, y0, y1, z0, z1 = XR - 0.44, XR - 0.015, 2.05, 3.35, 0.14, 0.74
    cx = (x0 + x1) / 2
    box('Sideboard', (x1 - x0, y1 - y0, z1 - z0), (cx, (y0 + y1) / 2, (z0 + z1) / 2), m['walnut'], bevel=0.008)
    for k in (1, 2):
        box(f'SideboardGroove{k}', (0.004, 0.006, z1 - z0 - 0.05), (x0 - 0.001, y0 + (y1 - y0) * k / 3, (z0 + z1) / 2),
            m['black'])
    for sx in (x0 + 0.06, x1 - 0.06):
        for sy in (y0 + 0.07, y1 - 0.07):
            cylinder(f'SideboardLeg{sx:.2f}_{sy:.2f}', 0.015, z0, (sx, sy, z0 / 2), m['metal'], verts=12)

    # La lampe : pied de céramique ambrée, abat-jour qui laisse filer la
    # lumière vers le haut et vers le bas.
    ly = 2.8
    ellipsoid('LampBase', (0.075, 0.075, 0.11), (cx, ly, z1 + 0.105), m['lamp_base'])
    cylinder('LampNeck', 0.01, 0.14, (cx, ly, z1 + 0.27), m['brass'], verts=12)
    shade = cone('LampShade', 0.165, 0.13, 0.22, (cx, ly, z1 + 0.37), m['shade'], caps=False, segments=48)
    solid = shade.modifiers.new('Solid', 'SOLIDIFY')
    solid.thickness = 0.004
    bulb = point_light('LampBulb', (cx, ly, z1 + 0.33), 20, (1.0, 0.6, 0.28), 0.025)
    bulb.visible_camera = False

    # Livres empilés et petit vase.
    rng = random.Random(8)
    z = z1
    for k in range(4):
        th = rng.uniform(0.025, 0.045)
        box(f'Book{k}', (rng.uniform(0.17, 0.22), rng.uniform(0.24, 0.3), th), (cx + rng.uniform(-0.01, 0.01), 2.32, z + th / 2),
            m['books'][k], bevel=0.003, rot=(0, 0, rng.uniform(-8, 8)))
        z += th
    cone('Vase', 0.05, 0.03, 0.18, (cx, 3.15, z1 + 0.09), m['bowl'], segments=24)

    # Horloge murale : cadran crème, aiguilles sur 3 h pile.
    c = Vector((XR, ly, 1.8))
    n, up, right = Vector((-1, 0, 0)), Vector((0, 0, 1)), Vector((0, -1, 0))
    cylinder('ClockRim', 0.165, 0.035, c + n * 0.0175, m['black'], rot=(0, 90, 0), verts=64)
    cylinder('ClockFace', 0.148, 0.036, c + n * 0.0185, m['clock_face'], rot=(0, 90, 0), verts=64)
    for k in range(12):
        a = math.radians(k * 30)
        along = up * math.cos(a) + right * math.sin(a)
        size = 0.026 if k % 3 == 0 else 0.014
        box(f'ClockTick{k}', (0.003, 0.007, size), c + n * 0.037 + along * (0.13 - size / 2), m['black'],
            rot=(k * 30, 0, 0))
    box('ClockHour', (0.004, 0.08, 0.014), c + n * 0.039 + right * 0.03, m['black'])
    box('ClockMinute', (0.004, 0.009, 0.125), c + n * 0.041 + up * 0.048, m['black'])
    cylinder('ClockPin', 0.009, 0.012, c + n * 0.042, m['brass'], rot=(0, 90, 0), verts=16)


def floor_plant(m, base=(-2.9, 3.2)):
    """Grand figuier lyre dans l'angle, sa silhouette devant la fenêtre."""
    bx, by = base
    cone('PlantPot', 0.13, 0.17, 0.36, (bx, by, 0.18), m['pot'], segments=40)
    cylinder('PlantSoil', 0.155, 0.01, (bx, by, 0.35), m['soil'], verts=32)
    tube('PlantTrunk', [(bx, by, 0.34), (bx + 0.03, by - 0.01, 0.9), (bx - 0.02, by + 0.02, 1.4), (bx + 0.01, by, 1.78)],
         0.013, m['bark'])
    rng = random.Random(12)
    bm = bmesh.new()
    for k in range(30):
        t = k / 29
        z = 0.72 + t * 1.08
        a = math.radians(k * 137.5 + rng.uniform(-15, 15))
        el = math.radians(20 + 30 * t + rng.uniform(-10, 10))
        length = (0.3 - 0.08 * t) * rng.uniform(0.85, 1.1)
        width = length * 0.62
        geom = bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=6, radius=1.0)
        verts = geom['verts']
        for v in verts:
            v.co.x *= length / 2
            v.co.y *= width / 2
            v.co.z *= 0.006
            # La feuille se creuse au milieu et retombe vers la pointe.
            v.co.z += 0.03 * (v.co.y / (width / 2)) ** 2 - 0.06 * max(0.0, v.co.x / (length / 2)) ** 2
        spin = Matrix.Rotation(a, 4, 'Z') @ Matrix.Rotation(-el, 4, 'Y')
        bmesh.ops.transform(bm, matrix=spin, verts=verts)
        reach = Vector((math.cos(a) * math.cos(el), math.sin(a) * math.cos(el), math.sin(el)))
        bmesh.ops.translate(bm, vec=Vector((bx, by, z)) + reach * (length / 2 + 0.02), verts=verts)
    mesh_object('PlantLeaves', bm, m['leaf'], smooth=180)


def rug_and_table(m):
    """Tapis, table basse et ce qui traîne dessus à 3 h du matin."""
    box('Rug', (3.4, 2.4, 0.012), (0, 1.55, 0.006), m['rug'], bevel=0.004)
    # Table basse ronde en chêne, pieds fuselés.
    tx, ty, top, radius = 0.0, 1.4, 0.42, 0.46
    add_bevel(cylinder('TableTop', radius, 0.04, (tx, ty, top - 0.02), m['oak'], verts=72), 0.012, 3)
    for k in range(4):
        a = math.radians(45 + 90 * k)
        lx, ly = tx + math.cos(a) * radius * 0.68, ty + math.sin(a) * radius * 0.68
        cone(f'TableLeg{k}', 0.014, 0.024, top - 0.04, (lx, ly, (top - 0.04) / 2), m['oak'], segments=16)

    # La tasse de thé, refroidie depuis longtemps.
    mx, my = -0.2, 1.2
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=40, radius1=0.04, radius2=0.043, depth=0.095)
    bm.normal_update()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z > 0.9], context='FACES_ONLY')
    mug = mesh_object('Mug', bm, m['ceramic'], smooth=40)
    mug.location = (mx, my, top + 0.0475)
    solid = mug.modifiers.new('Solid', 'SOLIDIFY')
    solid.thickness = 0.004
    cylinder('MugTea', 0.039, 0.002, (mx, my, top + 0.075), m['tea'], verts=32)
    tube('MugHandle', [(mx + 0.04, my, top + 0.075), (mx + 0.07, my, top + 0.07), (mx + 0.072, my, top + 0.04),
                       (mx + 0.04, my, top + 0.025)], 0.0065, m['ceramic'])

    # Bol de pop-corn presque vide.
    px, py = 0.17, 1.5
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=20, radius=1.0)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z > 0.2], context='VERTS')
    for v in bm.verts:
        v.co.z = max(v.co.z, -0.82)
    bmesh.ops.scale(bm, vec=Vector((0.11, 0.11, 0.085)), verts=bm.verts)
    bowl = mesh_object('Bowl', bm, m['bowl'], smooth=180)
    bowl.location = (px, py, top + 0.82 * 0.085)
    solid = bowl.modifiers.new('Solid', 'SOLIDIFY')
    solid.thickness = 0.005
    rng = random.Random(9)
    bm = bmesh.new()
    for _ in range(45):
        r = 0.085 * math.sqrt(rng.random())
        a = rng.uniform(0, 2 * math.pi)
        z = -0.035 + 0.04 * (1 - (r / 0.085) ** 2) + rng.uniform(-0.006, 0.006)
        geom = bmesh.ops.create_icosphere(bm, subdivisions=1, radius=rng.uniform(0.011, 0.016))
        verts = geom['verts']
        bmesh.ops.scale(bm, vec=Vector((1.0, rng.uniform(0.75, 1.2), rng.uniform(0.7, 1.05))), verts=verts)
        bmesh.ops.rotate(bm, verts=verts, cent=Vector((0, 0, 0)),
                         matrix=Matrix.Rotation(rng.uniform(0, 3.14), 3, Vector((rng.random(), rng.random(), 1)).normalized()))
        bmesh.ops.translate(bm, vec=Vector((r * math.cos(a), r * math.sin(a), z)), verts=verts)
    popcorn = mesh_object('Popcorn', bm, m['popcorn'], smooth=180)
    popcorn.location = bowl.location
    for k, (dx, dy) in enumerate(((-0.15, -0.1), (-0.12, 0.1), (0.14, -0.13))):
        ellipsoid(f'Kernel{k}', (0.013, 0.011, 0.009), (px + dx, py + dy, top + 0.009), m['popcorn'],
                  rot=(0, 0, k * 50), segments=10, rings=6)

    # Télécommande et boîtiers de films.
    parts = [((0, 0, 0.009), (0.046, 0.185, 0.018), 0)]
    parts += [((-0.011 + 0.022 * (k % 2), 0.0 + 0.022 * (k // 2), 0.0185), (0.009, 0.009, 0.004), 1) for k in range(6)]
    parts.append(((0, 0.07, 0.0185), (0.011, 0.011, 0.004), 2))
    boxes('Remote', parts, [m['black'], m['metal'], m['red_led']], bevel=0.002, loc=(0.16, 1.17, top), rot=(0, 0, 28))
    parts = [((rng.uniform(-0.008, 0.008), rng.uniform(-0.008, 0.008), 0.007 + 0.0142 * k), (0.135, 0.17, 0.014))
             for k in range(2)]
    boxes('TableFilms', parts, m['bluray'], bevel=0.002, loc=(-0.17, 1.58, top), rot=(0, 0, -14))


def couch(m):
    """Le canapé où l'on est assis : on ne voit que les places voisines et les accoudoirs."""
    v = m['velvet']
    box('SofaBase', (2.24, 1.12, 0.2), (0, 0.02, 0.2), v, bevel=0.03)
    box('SofaBack', (2.68, 0.3, 0.82), (0, -0.62, 0.51), v, bevel=0.05)
    for side in (-1, 1):
        soften(box(f'SofaArm{side}', (0.22, 1.18, 0.58), (side * 1.23, 0.0, 0.37), v, bevel=0.06))
        for ly in (-0.6, 0.5):
            cylinder(f'SofaLeg{side}{ly}', 0.022, 0.08, (side * 1.25, ly, 0.04), m['oak'], verts=12)
    for k, cx in enumerate((-0.745, 0.0, 0.745)):
        soften(box(f'SeatCushion{k}', (0.735, 0.74, 0.17), (cx, 0.21, 0.385), v, bevel=0.06))
        soften(box(f'BackCushion{k}', (0.735, 0.24, 0.5), (cx, -0.33, 0.7), v, bevel=0.06, rot=(-10, 0, 0)))


def blanket(m):
    """Plaid en grosse maille jeté sur l'accoudoir gauche, froissé au bord du coussin."""
    # Profil (x, z) : du coussin vers l'accoudoir, puis le long de sa face extérieure.
    path = [(-0.74, 0.5), (-0.95, 0.53), (-1.07, 0.585), (-1.12, 0.655), (-1.19, 0.7), (-1.28, 0.7),
            (-1.355, 0.645), (-1.378, 0.45), (-1.378, 0.24)]
    acc = [0.0]
    for a, b in zip(path, path[1:]):
        acc.append(acc[-1] + math.dist(a, b))
    total = acc[-1]

    def at(s):
        for i in range(len(path) - 1):
            if s <= acc[i + 1] or i == len(path) - 2:
                seg = acc[i + 1] - acc[i]
                t = (s - acc[i]) / seg
                (ax, az), (bx, bz) = path[i], path[i + 1]
                return (ax + (bx - ax) * t, az + (bz - az) * t), ((bx - ax) / seg, (bz - az) / seg)

    rng = random.Random(5)
    seed = Vector((rng.uniform(0, 50), rng.uniform(0, 50), rng.uniform(0, 50)))
    ns, nt = 72, 56
    bm = bmesh.new()
    uv_layer = bm.loops.layers.uv.new('UVMap')
    grid, flat = [], {}
    for i in range(ns + 1):
        s = total * i / ns
        (px, pz), (tx, tz) = at(s)
        nx, nz = tz, -tx
        hang = min(1.0, max(0.0, (s - (total - 0.5)) / 0.3))
        edge0 = -0.04 + 0.035 * math.sin(s * 9.0 + 1.3)
        edge1 = 0.66 + 0.025 * math.sin(s * 7.0 + 0.4)
        row = []
        for j in range(nt + 1):
            y = edge0 + (edge1 - edge0) * j / nt
            # Plis souples : un bruit doux étiré dans le sens où tombe le tissu,
            # plus marqué là où il pend.
            fold = (0.045 * noise.noise(seed + Vector((s / 0.3, y / 0.13, 0.0)))
                    + 0.012 * noise.noise(seed + Vector((s / 0.1, y / 0.05, 3.7)))) * (0.7 + 0.6 * hang)
            # Un bourrelet là où le plaid se tasse contre l'accoudoir.
            fold += 0.035 * math.exp(-((s - 0.3) / 0.06) ** 2) * (0.65 + 0.35 * math.sin(y / 0.11 + 1.0))
            off = 0.014 + max(fold, 0.0) + 0.35 * min(fold, 0.0)
            x, z = px + nx * off, pz + nz * off
            v = y
            if y > 0.58 and px > -1.1:
                # Le bord avant retombe par-dessus le coussin.
                drop = y - 0.58
                y, z = 0.6 + drop * 0.25, z - drop * 1.6
            vert = bm.verts.new((x, y, z))
            flat[vert] = (s, v)
            row.append(vert)
        grid.append(row)
    for i in range(ns):
        for j in range(nt):
            face = bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
            for loop in face.loops:
                loop[uv_layer].uv = flat[loop.vert]
    obj = mesh_object('Blanket', bm, m['knit'], smooth=180)
    solid = obj.modifiers.new('Solid', 'SOLIDIFY')
    solid.thickness = 0.014
    soften(obj)


def phone(m):
    """Le téléphone allumé, posé à plat sur le coussin de droite, ouvert sur Movix."""
    pos = Vector((0.86, 0.36, 0.475))
    # Le haut du téléphone pointe à l'opposé du spectateur : l'écran se lit droit.
    angle = -62
    box('Phone', (0.074, 0.156, 0.008), pos + Vector((0, 0, 0.004)), m['black'], bevel=0.003, rot=(0, 0, angle))
    box('PhoneScreen', (0.068, 0.148, 0.001), pos + Vector((0, 0, 0.0085)), m['phone_screen'], rot=(0, 0, angle))
    # Lueur sur le coussin, de la couleur moyenne de la capture.
    glow = point_light('PhoneGlow', pos + Vector((0, 0, 0.05)), 0.5, (1.0, 0.86, 0.81), 0.04)
    glow.visible_camera = False


def cat(m):
    """Le chat, roulé en boule dans le carré de lune sur le tapis, museau vers nous."""
    rig = link(bpy.data.objects.new(PREFIX + 'Cat', None))
    rig.location = (-1.28, 1.6, 0.012)
    face = Vector((0.55, -0.83, 0.0)).normalized()
    side = Vector((-face.y, face.x, 0.0))
    head = Vector((0.13, -0.1, 0.1))
    turn = math.degrees(math.atan2(face.y, face.x))
    parts = [ellipsoid('CatBody', (0.21, 0.15, 0.09), (0, 0, 0.085), m['fur'], rot=(0, 0, 8)),
             ellipsoid('CatHaunch', (0.12, 0.11, 0.08), (-0.1, 0.045, 0.09), m['fur']),
             ellipsoid('CatHead', (0.07, 0.064, 0.056), head, m['fur'], rot=(0, 0, turn)),
             ellipsoid('CatMuzzle', (0.03, 0.028, 0.022), head + face * 0.055 + Vector((0, 0, -0.014)), m['fur'],
                       rot=(0, 0, turn))]
    for k, sign in enumerate((-1, 1)):
        parts.append(ellipsoid(f'CatPaw{k}', (0.04, 0.026, 0.02), head + face * 0.05 + side * (0.035 * sign)
                               + Vector((0, 0, -0.075)), m['fur'], rot=(0, 0, turn)))
        base = head + side * (0.037 * sign) + Vector((0, 0, 0.04)) - face * 0.01
        ear = cone(f'CatEar{k}', 0.026, 0.002, 0.052, base + Vector((0, 0, 0.022)), m['fur'], segments=12)
        ear.rotation_euler = Matrix.Rotation(math.radians(-16 * sign), 4, face).to_euler()
        parts.append(ear)
    parts.append(tube('CatTail', [(-0.19, 0.07, 0.03), (-0.235, -0.04, 0.026), (-0.15, -0.145, 0.022),
                                  (-0.02, -0.175, 0.022), (0.07, -0.16, 0.026)], 0.022, m['fur'],
                      radii=[1.0, 1.0, 0.95, 0.85, 0.65]))
    for part in parts:
        part.parent = rig


def wall_panels(m):
    """Moulures haussmanniennes : cadres en relief autour des affiches et au-dessus du buffet."""
    up = Vector((0, 0, 1))

    def panel(name, center, normal, w, h, profile=0.032, depth=0.014):
        n = Vector(normal)
        right = (-n).cross(up).normalized()
        c = Vector(center)
        for key, dr, du, sr, su in (('T', 0, h / 2 - profile / 2, w, profile),
                                    ('B', 0, -h / 2 + profile / 2, w, profile),
                                    ('L', -w / 2 + profile / 2, 0, profile, h - 2 * profile),
                                    ('R', w / 2 - profile / 2, 0, profile, h - 2 * profile)):
            frame_box(f'{name}{key}', c, right, up, n, dr, du, sr, su, depth, depth / 2, m['trim'], 0.004)

    panel('PanelLeft', (XL, 1.25, 1.42), (1, 0, 0), 1.05, 2.0)
    panel('PanelFront3', (-2.05, YF, 1.42), (0, -1, 0), 1.0, 2.0)
    panel('PanelFront4', (2.05, YF, 1.42), (0, -1, 0), 1.0, 2.0)
    panel('PanelRight', (XR, 1.25, 1.42), (-1, 0, 0), 1.05, 2.0)
    panel('PanelClock', (XR, 2.7, 1.68), (-1, 0, 0), 1.15, 1.45)


def build(scene):
    """Salon de nuit : on est dans le canapé, la télé allumée devant soi.

    Repères : X gauche-droite, Y vers la télé, Z en haut. La pièce va de
    x = -3,4 à 3,4, y = -1,9 à 3,6, z = 0 à 2,75.
    """
    m = make_materials()
    night_sky(scene)
    room_shell(m)
    slat_wall(m)
    frames = {'screen': television(m)}
    media_console(m)
    # Rangs : la visite part de la télé, va au n°2 tout à gauche, puis balaie vers la droite.
    for slot, center, normal in (('2', (XL, 1.25, POSTER_Z), (1, 0, 0)),
                                 ('3', (-2.05, YF, POSTER_Z), (0, -1, 0)),
                                 ('4', (2.05, YF, POSTER_Z), (0, -1, 0)),
                                 ('5', (XR, 1.25, POSTER_Z), (-1, 0, 0))):
        frames[f'poster{slot}'] = hang_poster(slot, center, normal, m, 5.0)
    window(m)
    city(m)
    moon(m)
    moonlight(m)
    street_glow(m)
    sideboard(m)
    floor_plant(m)
    rug_and_table(m)
    couch(m)
    blanket(m)
    phone(m)
    cat(m)
    wall_panels(m)
    return frames


SPEC = {
    'theme': 'night',
    'build': build,
    'camera': EYE,
    'yaw': 0.0,
    'u_range': (-85.0, 85.0),
    'v_range': (-0.9, 1.0),
    'world': (0.002, 0.0025, 0.006),
    'exposure': 0.3,
}
