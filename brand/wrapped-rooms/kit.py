"""Outils communs des salles 3D du Wrapped Movix (rendues dans Blender).

Chaque salle (un fichier dans rooms/) donne :
- une image panoramique « Central Cylindrical » : tourner la tête revient à
  faire glisser l'image de côté, ce qui permet de « regarder autour de soi » ;
- les coins de chaque cadre (écran, affiches) en pixels, pour que le site y
  pose les vraies images du membre.

Les surfaces des cadres sont rendues en blanc lumineux : le site y multiplie
l'affiche, qui prend ainsi la lumière de la salle.

Tout est construit à partir de rien, sans bibliothèque d'objets ; le script
tourne dans un Blender sans fenêtre (voir run.py). Une salle importe ces
outils avec `from kit import *`.
"""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

PREFIX = 'WR_'


# ─── Scène et rendu ──────────────────────────────────────────────────────────

def clear_scene():
    """Vide la scène de départ (cube, lampe et caméra d'usine)."""
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for coll in (bpy.data.meshes, bpy.data.materials, bpy.data.lights, bpy.data.cameras, bpy.data.curves):
        for block in list(coll):
            if block.users == 0:
                coll.remove(block)


def setup_render(scene, width, height, samples, exposure=0.0):
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    for kind in ('OPTIX', 'CUDA'):
        try:
            prefs.compute_device_type = kind
            prefs.refresh_devices()
            break
        except TypeError:
            continue
    for device in prefs.devices:
        device.use = device.type in ('OPTIX', 'CUDA')
    scene.cycles.device = 'GPU'
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = 'OPTIX'
    except TypeError:
        pass
    scene.cycles.max_bounces = 6
    scene.cycles.diffuse_bounces = 3
    scene.cycles.glossy_bounces = 3
    scene.cycles.transmission_bounces = 4
    scene.cycles.volume_bounces = 0
    scene.cycles.transparent_max_bounces = 8
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    try:
        scene.view_settings.view_transform = 'AgX'
    except TypeError:
        pass
    try:
        scene.view_settings.look = 'AgX - Medium High Contrast'
    except TypeError:
        pass
    scene.view_settings.exposure = exposure
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_depth = '8'


def setup_world(scene, color=(0.002, 0.003, 0.006), haze=0.0, haze_color=(1, 1, 1)):
    world = bpy.data.worlds.new(PREFIX + 'World')
    scene.world = world
    nodes = world.node_tree.nodes
    background = next(n for n in nodes if n.type == 'BACKGROUND')
    background.inputs['Color'].default_value = (*color, 1)
    background.inputs['Strength'].default_value = 1.0
    if haze > 0:
        output = next(n for n in nodes if n.type == 'OUTPUT_WORLD')
        volume = nodes.new('ShaderNodeVolumePrincipled')
        volume.inputs['Density'].default_value = haze
        volume.inputs['Color'].default_value = (*haze_color, 1)
        volume.inputs['Anisotropy'].default_value = 0.35
        world.node_tree.links.new(volume.outputs['Volume'], output.inputs['Volume'])
    return world


def pano_camera(scene, location, yaw_deg=0.0, u_range=(-100.0, 100.0), v_range=(-0.9, 1.0)):
    """Caméra panoramique cylindrique ; yaw 0 = regarde vers +Y, Z en haut."""
    data = bpy.data.cameras.new(PREFIX + 'Cam')
    data.type = 'PANO'
    data.panorama_type = 'CENTRAL_CYLINDRICAL'
    data.central_cylindrical_range_u_min = math.radians(u_range[0])
    data.central_cylindrical_range_u_max = math.radians(u_range[1])
    data.central_cylindrical_range_v_min = v_range[0]
    data.central_cylindrical_range_v_max = v_range[1]
    cam = bpy.data.objects.new(PREFIX + 'Cam', data)
    scene.collection.objects.link(cam)
    cam.location = location
    cam.rotation_euler = (math.radians(90), 0, math.radians(yaw_deg))
    scene.camera = cam
    return cam


def project(cam, scene, world_co):
    """Pixel (x, y depuis le haut) d'un point du monde dans le panorama.

    Formule vérifiée par un rendu de repères colorés : u suit l'angle vers la
    droite, v la hauteur divisée par la distance horizontale.
    """
    data = cam.data
    local = cam.matrix_world.inverted() @ Vector(world_co)
    x, y, z = local.x, local.y, -local.z
    theta = math.atan2(x, z)
    height = y / math.hypot(x, z)
    u = (theta - data.central_cylindrical_range_u_min) / (
        data.central_cylindrical_range_u_max - data.central_cylindrical_range_u_min)
    v = (height - data.central_cylindrical_range_v_min) / (
        data.central_cylindrical_range_v_max - data.central_cylindrical_range_v_min)
    return [round(u * scene.render.resolution_x, 1), round((1 - v) * scene.render.resolution_y, 1)]


# ─── Matières ────────────────────────────────────────────────────────────────

def principled(name, color, rough=0.5, metal=0.0, sheen=0.0, sheen_tint=(1, 1, 1),
               coat=0.0, emission=None, strength=0.0, spec=0.5):
    material = bpy.data.materials.new(PREFIX + name)
    node = next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    node.inputs['Base Color'].default_value = (*color, 1)
    node.inputs['Roughness'].default_value = rough
    node.inputs['Metallic'].default_value = metal
    node.inputs['Sheen Weight'].default_value = sheen
    node.inputs['Sheen Tint'].default_value = (*sheen_tint, 1)
    node.inputs['Sheen Roughness'].default_value = 0.35
    node.inputs['Coat Weight'].default_value = coat
    node.inputs['Specular IOR Level'].default_value = spec
    if emission:
        node.inputs['Emission Color'].default_value = (*emission, 1)
        node.inputs['Emission Strength'].default_value = strength
    return material


def emissive(name, color, strength):
    material = bpy.data.materials.new(PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    emit = tree.nodes.new('ShaderNodeEmission')
    emit.inputs['Color'].default_value = (*color, 1)
    emit.inputs['Strength'].default_value = strength
    tree.links.new(emit.outputs['Emission'], output.inputs['Surface'])
    return material


def add_noise_bump(material, scale=60.0, strength=0.15, detail=8.0):
    """Petit relief de bruit (tissu, moquette, crépi) sur une matière Principled."""
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    noise = tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = scale
    noise.inputs['Detail'].default_value = detail
    bump = tree.nodes.new('ShaderNodeBump')
    bump.inputs['Strength'].default_value = strength
    tree.links.new(coords.outputs['Object'], noise.inputs['Vector'])
    tree.links.new(noise.outputs['Fac'], bump.inputs['Height'])
    tree.links.new(bump.outputs['Normal'], bsdf.inputs['Normal'])
    return material


def add_color_variation(material, color_a, color_b, scale=4.0):
    """Mélange deux teintes avec un bruit doux : évite les aplats parfaits."""
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    noise = tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = scale
    noise.inputs['Detail'].default_value = 4.0
    ramp = tree.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].color = (*color_a, 1)
    ramp.color_ramp.elements[1].color = (*color_b, 1)
    ramp.color_ramp.elements[0].position = 0.35
    ramp.color_ramp.elements[1].position = 0.65
    tree.links.new(coords.outputs['Object'], noise.inputs['Vector'])
    tree.links.new(noise.outputs['Fac'], ramp.inputs['Fac'])
    tree.links.new(ramp.outputs['Color'], bsdf.inputs['Base Color'])
    return material


def starry_ceiling(name, base, star_color=(1.0, 0.92, 0.8), density=55.0, strength=7.0):
    """Plafond de salle « à l'italienne » : fond sombre et petites étoiles."""
    material = principled(name, base, rough=0.9)
    tree = material.node_tree
    bsdf = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    coords = tree.nodes.new('ShaderNodeTexCoord')
    voronoi = tree.nodes.new('ShaderNodeTexVoronoi')
    voronoi.inputs['Scale'].default_value = density
    remap = tree.nodes.new('ShaderNodeMapRange')
    remap.inputs['From Min'].default_value = 0.02
    remap.inputs['From Max'].default_value = 0.045
    remap.inputs['To Min'].default_value = 1.0
    remap.inputs['To Max'].default_value = 0.0
    twinkle = tree.nodes.new('ShaderNodeMath')
    twinkle.operation = 'MULTIPLY'
    twinkle.inputs[1].default_value = strength
    tree.links.new(coords.outputs['Object'], voronoi.inputs['Vector'])
    tree.links.new(voronoi.outputs['Distance'], remap.inputs['Value'])
    tree.links.new(remap.outputs['Result'], twinkle.inputs[0])
    bsdf.inputs['Emission Color'].default_value = (*star_color, 1)
    tree.links.new(twinkle.outputs['Value'], bsdf.inputs['Emission Strength'])
    return material


# ─── Géométrie ───────────────────────────────────────────────────────────────

def link(obj, collection=None):
    (collection or bpy.context.scene.collection).objects.link(obj)
    return obj


def finish_mesh(mesh, smooth_angle=35.0):
    for poly in mesh.polygons:
        poly.use_smooth = True
    try:
        mesh.set_sharp_from_angle(angle=math.radians(smooth_angle))
    except (AttributeError, TypeError):
        pass


def add_bevel(obj, width, segments=3):
    if width <= 0:
        return
    mod = obj.modifiers.new('Bevel', 'BEVEL')
    mod.width = width
    mod.segments = segments
    mod.limit_method = 'ANGLE'
    mod.harden_normals = False


def box(name, size, loc, material, bevel=0.0, rot=(0, 0, 0), collection=None):
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    bm.to_mesh(mesh)
    bm.free()
    finish_mesh(mesh)
    obj = link(bpy.data.objects.new(PREFIX + name, mesh), collection)
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    if material:
        obj.data.materials.append(material)
    add_bevel(obj, bevel)
    return obj


def cylinder(name, radius, depth, loc, material, rot=(0, 0, 0), verts=40, collection=None):
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=verts, radius1=radius, radius2=radius, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    finish_mesh(mesh, 50)
    obj = link(bpy.data.objects.new(PREFIX + name, mesh), collection)
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    obj.data.materials.append(material)
    return obj


def quad(name, corners, material, collection=None):
    """Rectangle donné par ses 4 coins (haut-gauche, haut-droit, bas-droit, bas-gauche, vus de face).

    Les UV vont de 0 à 1 : une image y tient entière.
    """
    mesh = bpy.data.meshes.new(PREFIX + name)
    mesh.from_pydata([Vector(c) for c in corners], [], [(3, 2, 1, 0)])
    uv = mesh.uv_layers.new()
    for loop, value in zip(mesh.loops, ((0, 0), (1, 0), (1, 1), (0, 1))):
        uv.data[loop.index].uv = value
    obj = link(bpy.data.objects.new(PREFIX + name, mesh), collection)
    obj.data.materials.append(material)
    return obj


def text(name, body, loc, rot, size, material, extrude=0.01, align='CENTER', collection=None):
    curve = bpy.data.curves.new(PREFIX + name, type='FONT')
    curve.body = body
    curve.size = size
    curve.extrude = extrude
    curve.align_x = align
    curve.align_y = 'CENTER'
    obj = link(bpy.data.objects.new(PREFIX + name, curve), collection)
    obj.location = loc
    obj.rotation_euler = [math.radians(a) for a in rot]
    obj.data.materials.append(material)
    return obj


def folded_curtain(name, x0, x1, y, z0, z1, material, wave=0.32, depth=0.09, facing=-1, collection=None):
    """Rideau plissé : une nappe verticale ondulée entre x0 et x1, au plan y."""
    mesh = bpy.data.meshes.new(PREFIX + name)
    bm = bmesh.new()
    nx = max(8, int(abs(x1 - x0) / wave * 10))
    nz = 6
    rng = random.Random(name)
    phases = [rng.uniform(0.8, 1.2) for _ in range(nx + 1)]
    grid = []
    for i in range(nx + 1):
        t = i / nx
        x = x0 + (x1 - x0) * t
        column = []
        for j in range(nz + 1):
            s = j / nz
            z = z0 + (z1 - z0) * s
            # Les plis se creusent un peu plus en bas, où le tissu tombe librement.
            amp = depth * (0.75 + 0.35 * (1 - s)) * phases[i]
            dy = amp * math.sin(2 * math.pi * (x - x0) / wave)
            column.append(bm.verts.new((x, y + facing * dy, z)))
        grid.append(column)
    for i in range(nx):
        for j in range(nz):
            bm.faces.new((grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]))
    bm.to_mesh(mesh)
    bm.free()
    for poly in mesh.polygons:
        poly.use_smooth = True
    obj = link(bpy.data.objects.new(PREFIX + name, mesh), collection)
    obj.data.materials.append(material)
    solid = obj.modifiers.new('Solid', 'SOLIDIFY')
    solid.thickness = 0.02
    return obj


def haze_box(name, min_co, max_co, density, noise_scale=0.7, anisotropy=0.45):
    """Brume de salle : rend visibles les faisceaux, avec des nappes de poussière."""
    material = bpy.data.materials.new(PREFIX + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    volume = tree.nodes.new('ShaderNodeVolumePrincipled')
    volume.inputs['Anisotropy'].default_value = anisotropy
    coords = tree.nodes.new('ShaderNodeTexCoord')
    noise = tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = noise_scale
    noise.inputs['Detail'].default_value = 3.0
    remap = tree.nodes.new('ShaderNodeMapRange')
    remap.inputs['From Min'].default_value = 0.3
    remap.inputs['From Max'].default_value = 0.7
    remap.inputs['To Min'].default_value = density * 0.35
    remap.inputs['To Max'].default_value = density * 1.65
    tree.links.new(coords.outputs['Object'], noise.inputs['Vector'])
    tree.links.new(noise.outputs['Fac'], remap.inputs['Value'])
    tree.links.new(remap.outputs['Result'], volume.inputs['Density'])
    tree.links.new(volume.outputs['Volume'], output.inputs['Volume'])
    size = [b - a for a, b in zip(min_co, max_co)]
    center = [(a + b) / 2 for a, b in zip(min_co, max_co)]
    return box(name, size, center, material)


def light_shaft(name, near, far, density, anisotropy=-0.25, ramps=(), noise_scale=1.4, contrast=0.7):
    """Brume dense en tronc de pyramide, de `near` à `far` (4 coins chacun).

    Vu de dos, un faisceau renvoie très peu de lumière vers l'œil avec une
    brume ordinaire : celle-ci diffuse un peu vers l'arrière (anisotropie
    négative) pour qu'on le voie depuis son siège. Chaque rampe
    (y0, y1, v0, v1) multiplie la densité par une valeur qui passe de v0 à v1
    entre y0 et y1 (bornée au-delà). `contrast` règle l'écart des nappes de
    poussière autour de la densité moyenne (0 = brume égale).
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
    volume = tree.nodes.new('ShaderNodeVolumePrincipled')
    volume.inputs['Anisotropy'].default_value = anisotropy
    coords = tree.nodes.new('ShaderNodeTexCoord')
    noise = tree.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = noise_scale
    noise.inputs['Detail'].default_value = 3.0
    remap = tree.nodes.new('ShaderNodeMapRange')
    remap.inputs['From Min'].default_value = 0.3
    remap.inputs['From Max'].default_value = 0.7
    remap.inputs['To Min'].default_value = density * (1 - contrast)
    remap.inputs['To Max'].default_value = density * (1 + contrast)
    tree.links.new(coords.outputs['Object'], noise.inputs['Vector'])
    tree.links.new(noise.outputs['Fac'], remap.inputs['Value'])
    result = remap.outputs['Result']
    if ramps:
        split = tree.nodes.new('ShaderNodeSeparateXYZ')
        tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    for y0, y1, v0, v1 in ramps:
        ramp = tree.nodes.new('ShaderNodeMapRange')
        ramp.inputs['From Min'].default_value = y0
        ramp.inputs['From Max'].default_value = y1
        ramp.inputs['To Min'].default_value = v0
        ramp.inputs['To Max'].default_value = v1
        times = tree.nodes.new('ShaderNodeMath')
        times.operation = 'MULTIPLY'
        tree.links.new(split.outputs['Y'], ramp.inputs['Value'])
        tree.links.new(result, times.inputs[0])
        tree.links.new(ramp.outputs['Result'], times.inputs[1])
        result = times.outputs['Value']
    tree.links.new(result, volume.inputs['Density'])
    tree.links.new(volume.outputs['Volume'], output.inputs['Volume'])
    obj.data.materials.append(material)
    return obj


def point_light(name, loc, power, color=(1.0, 0.75, 0.5), radius=0.05, collection=None):
    data = bpy.data.lights.new(PREFIX + name, 'POINT')
    data.energy = power
    data.color = color
    data.shadow_soft_size = radius
    obj = link(bpy.data.objects.new(PREFIX + name, data), collection)
    obj.location = loc
    return obj


def spot_light(name, loc, target, power, size_deg, blend=0.3, color=(1, 1, 1), radius=0.05, collection=None):
    data = bpy.data.lights.new(PREFIX + name, 'SPOT')
    data.energy = power
    data.color = color
    data.spot_size = math.radians(size_deg)
    data.spot_blend = blend
    data.shadow_soft_size = radius
    obj = link(bpy.data.objects.new(PREFIX + name, data), collection)
    obj.location = loc
    direction = Vector(target) - Vector(loc)
    obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    return obj


def area_light(name, loc, target, power, size, color=(1, 1, 1), collection=None):
    data = bpy.data.lights.new(PREFIX + name, 'AREA')
    data.energy = power
    data.color = color
    data.shape = 'RECTANGLE'
    data.size, data.size_y = size
    obj = link(bpy.data.objects.new(PREFIX + name, data), collection)
    obj.location = loc
    direction = Vector(target) - Vector(loc)
    obj.rotation_euler = direction.to_track_quat('-Z', 'Y').to_euler()
    return obj


# ─── Cadres ─────────────────────────────────────────────────────────────────

def side_wall_rect(side, x, cy, cz, width, height):
    """Coins d'un rectangle posé sur un mur latéral, vus depuis la salle.

    Ordre : haut-gauche, haut-droit, bas-droit, bas-gauche. Face au mur de
    gauche (side = -1), la droite du spectateur est vers l'écran (+Y) ; face
    au mur de droite, c'est -Y.
    """
    left_y, right_y = (cy - width / 2, cy + width / 2) if side < 0 else (cy + width / 2, cy - width / 2)
    return [(x, left_y, cz + height / 2), (x, right_y, cz + height / 2),
            (x, right_y, cz - height / 2), (x, left_y, cz - height / 2)]

def facing_rect(center, facing, width, height, up=(0.0, 0.0, 1.0)):
    """Coins d'un rectangle vu de face, dans l'ordre haut-gauche, haut-droit, bas-droit, bas-gauche.

    `facing` est la direction dans laquelle regarde le spectateur quand il est
    face au rectangle (l'inverse de la normale de la surface). Exemples :
    écran au fond d'une pièce vue vers +Y → facing (0, 1, 0) ; mur de gauche
    (x négatif) → facing (-1, 0, 0).
    """
    look, top = Vector(facing).normalized(), Vector(up).normalized()
    right = look.cross(top).normalized()
    top = right.cross(look).normalized()
    c = Vector(center)
    half_r, half_u = right * (width / 2), top * (height / 2)
    return [tuple(c - half_r + half_u), tuple(c + half_r + half_u), tuple(c + half_r - half_u), tuple(c - half_r - half_u)]
