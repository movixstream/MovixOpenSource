"""Logos de Noël du groupe ix en vraie 3D (Blender + Cycles).

Même décor pour Movix, Loadix, groupe ix et Vodix : guirlande de sapin
lumineuse autour des crochets, boules, houx et nœuds aux coins, neige sur
les bras, petit bonnet sur la lettre, fond clair enneigé. Les crochets et la
lettre sont extrudés depuis les tracés exacts du kit (shapes.json, écrit par
export_shapes.py à partir de brand/render_logos.py).

À lancer dans Blender (console Python ou MCP for Blender) :

    import sys; sys.path.insert(0, r"C:/…/movix/brand/noel3d")
    import importlib, blender_noel as bn; importlib.reload(bn)
    bn.build("movix")
    bn.render("movix", r"C:/…/movix/brand/noel/movix-noel.png")

Unités : 1 unité = 1 unité du logo (icône de 100 × 100), le tout posé sous
un parent réduit au centième (le logo fait 1 m dans la scène).
"""
import json
import math
import random
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix, Vector, noise

HERE = Path(__file__).resolve().parent
SHAPES = json.loads((HERE / "shapes.json").read_text(encoding="utf-8"))
COLLECTION = "NoelLogo"
ROOT = "NoelRoot"

BRAND = {"movix": "#DC2626", "loadix": "#3B6EFF", "groupe-ix": "#101012", "vodix": "#8B5CF6"}

FRAME_DEPTH = 10.0
FRAME_BEVEL = 1.0
LETTER_DEPTH = 7.0
LETTER_BEVEL = 0.7


# --- Outils -----------------------------------------------------------------

def srgb(hex_color, alpha=1.0):
    def lin(c):
        c /= 255
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin(int(hex_color[1:3], 16)), lin(int(hex_color[3:5], 16)), lin(int(hex_color[5:7], 16)), alpha)


def collection():
    col = bpy.data.collections.get(COLLECTION)
    if col is None:
        col = bpy.data.collections.new(COLLECTION)
    if col.name not in bpy.context.scene.collection.children:
        bpy.context.scene.collection.children.link(col)
    return col


def clear():
    col = bpy.data.collections.get(COLLECTION)
    if col:
        for ob in list(col.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
    for block in (bpy.data.meshes, bpy.data.curves, bpy.data.metaballs, bpy.data.lights, bpy.data.cameras):
        for item in list(block):
            if item.users == 0:
                block.remove(item)


def root():
    ob = bpy.data.objects.get(ROOT)
    if ob is None:
        ob = bpy.data.objects.new(ROOT, None)
        collection().objects.link(ob)
    ob.scale = (0.01, 0.01, 0.01)
    return ob


def add(name, data, parent=True):
    ob = bpy.data.objects.new(name, data)
    collection().objects.link(ob)
    if parent:
        ob.parent = root()
    return ob


def principled(name, color=None, **inputs):
    """Matériau Principled ; `inputs` = noms de prises → valeurs."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    if color is not None:
        bsdf.inputs["Base Color"].default_value = srgb(color) if isinstance(color, str) else color
    for key, value in inputs.items():
        socket = bsdf.inputs[key.replace("_", " ")]
        if isinstance(value, str):
            value = srgb(value)
        socket.default_value = value
    return mat


def mesh_from_bmesh(name, bm, material=None, smooth=True, sharp_angle=None):
    me = bpy.data.meshes.new(name)
    if smooth:
        for f in bm.faces:
            f.smooth = True
        if sharp_angle is not None:
            for e in bm.edges:
                if len(e.link_faces) == 2 and e.calc_face_angle(0) > sharp_angle:
                    e.smooth = False
    bm.to_mesh(me)
    bm.free()
    if material is not None:
        if isinstance(material, (list, tuple)):
            for m in material:
                me.materials.append(m)
        else:
            me.materials.append(material)
    return me


# --- Logo en relief ---------------------------------------------------------

def to_xz(x, y):
    """Coordonnées du kit (y vers le bas) → plan du logo (X, Z)."""
    return x - 50.0, 50.0 - y


def extruded(name, polys, depth, bevel, material):
    """Polygones pleins (trous en pair-impair) extrudés, bords arrondis."""
    cu = bpy.data.curves.new(name + "Curve", "CURVE")
    cu.dimensions = "2D"
    cu.fill_mode = "BOTH"
    cu.extrude = depth / 2
    cu.bevel_depth = bevel
    cu.bevel_resolution = 5
    cu.offset = 0.0
    for poly in polys:
        sp = cu.splines.new("POLY")
        sp.points.add(len(poly) - 1)
        for pt, (x, y) in zip(sp.points, poly):
            X, Z = to_xz(x, y)
            pt.co = (X, Z, 0.0, 1.0)
        sp.use_cyclic_u = True
    tmp = bpy.data.objects.new(name + "Tmp", cu)
    collection().objects.link(tmp)
    tmp.rotation_euler = (math.pi / 2, 0, 0)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(deps))
    bpy.data.objects.remove(tmp, do_unlink=True)
    bpy.data.curves.remove(cu)
    # La rotation est appliquée aux sommets : face avant vers -Y (caméra).
    me.transform(Matrix.Rotation(math.pi / 2, 4, "X"))
    bm = bmesh.new()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
    me = mesh_from_bmesh(name, bm, material, smooth=True, sharp_angle=math.radians(40))
    return add(name, me)


def widen_hole(poly, by, radius=0.9, seg=6):
    """Trou arrondi agrandi de `by` de chaque côté (compense l'arrondi des bords)."""
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    x0, y0, x1, y1 = min(xs) - by, min(ys) - by, max(xs) + by, max(ys) + by
    r = radius + by
    pts = []
    for cx, cy, start in ((x1 - r, y0 + r, -90), (x1 - r, y1 - r, 0), (x0 + r, y1 - r, 90), (x0 + r, y0 + r, 180)):
        for i in range(seg + 1):
            a = math.radians(start + 90 * i / seg)
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def hole_centers(holes, side):
    """Centres (X, Z) des trous d'un montant (side = -1 gauche, +1 droite), du haut vers le bas."""
    out = []
    for poly in holes:
        x = sum(p[0] for p in poly) / len(poly)
        y = sum(p[1] for p in poly) / len(poly)
        X, Z = to_xz(x, y)
        if (X > 0) == (side > 0):
            out.append((X, Z))
    return sorted(out, key=lambda c: -c[1])


# --- Neige ------------------------------------------------------------------

def _fresh_tree(mat):
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    return nt


def snow_material(name="NoelSnow", sparkle=True):
    """Neige : diffusion sous la surface bleutée, grain en relief, paillettes.

    La couleur de base reste sous le blanc pur : la lumière n'écrase pas le
    relief et les creux restent bleutés.
    """
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    nt = _fresh_tree(mat)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.8, 0.84, 0.9, 1)
    bsdf.inputs["Roughness"].default_value = 0.62
    bsdf.inputs["Subsurface Weight"].default_value = 1.0
    bsdf.inputs["Subsurface Radius"].default_value = (0.45, 0.62, 0.95)
    bsdf.inputs["Subsurface Scale"].default_value = 0.012
    bsdf.inputs["Specular IOR Level"].default_value = 0.55
    coord = nt.nodes.new("ShaderNodeTexCoord")
    # Grain : deux bruits (gros grumeaux, grain fin) en relief.
    coarse = nt.nodes.new("ShaderNodeTexNoise")
    coarse.inputs["Scale"].default_value = 0.9
    coarse.inputs["Detail"].default_value = 6
    fine = nt.nodes.new("ShaderNodeTexNoise")
    fine.inputs["Scale"].default_value = 7.0
    fine.inputs["Detail"].default_value = 4
    mix = nt.nodes.new("ShaderNodeMath")
    mix.operation = "MULTIPLY_ADD"
    mix.inputs[1].default_value = 0.45
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.45
    bump.inputs["Distance"].default_value = 0.4
    nt.links.new(coord.outputs["Object"], coarse.inputs["Vector"])
    nt.links.new(coord.outputs["Object"], fine.inputs["Vector"])
    nt.links.new(fine.outputs["Fac"], mix.inputs[0])
    nt.links.new(coarse.outputs["Fac"], mix.inputs[2])
    nt.links.new(mix.outputs[0], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    if sparkle:
        # Paillettes : quelques cellules seulement, minuscules et vives.
        vor = nt.nodes.new("ShaderNodeTexVoronoi")
        vor.inputs["Scale"].default_value = 2.6
        sep = nt.nodes.new("ShaderNodeSeparateColor")
        keep = nt.nodes.new("ShaderNodeMath")
        keep.operation = "GREATER_THAN"
        keep.inputs[1].default_value = 0.72
        small = nt.nodes.new("ShaderNodeMath")
        small.operation = "LESS_THAN"
        small.inputs[1].default_value = 0.07
        both = nt.nodes.new("ShaderNodeMath")
        both.operation = "MULTIPLY"
        gain = nt.nodes.new("ShaderNodeMath")
        gain.operation = "MULTIPLY"
        gain.inputs[1].default_value = 9.0
        nt.links.new(coord.outputs["Object"], vor.inputs["Vector"])
        nt.links.new(vor.outputs["Color"], sep.inputs["Color"])
        nt.links.new(sep.outputs[0], keep.inputs[0])
        nt.links.new(vor.outputs["Distance"], small.inputs[0])
        nt.links.new(keep.outputs[0], both.inputs[0])
        nt.links.new(small.outputs[0], both.inputs[1])
        nt.links.new(both.outputs[0], gain.inputs[0])
        bsdf.inputs["Emission Color"].default_value = (1.0, 0.98, 0.94, 1)
        nt.links.new(gain.outputs[0], bsdf.inputs["Emission Strength"])
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def ice_material():
    return principled("NoelIce", (0.92, 0.96, 1.0, 1), Roughness=0.12, Transmission_Weight=0.8, IOR=1.31,
                      Coat_Weight=0.4, Subsurface_Weight=0.2)


def meta_to_mesh(mb, name):
    tmp = bpy.data.objects.new(name + "Tmp", mb)
    collection().objects.link(tmp)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(deps))
    bpy.data.objects.remove(tmp, do_unlink=True)
    bpy.data.metaballs.remove(mb)
    bm = bmesh.new()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    return bm


def lumpy(bm, seed, big=0.45, small=0.16):
    """Grumeaux : deux échelles de bruit le long des normales."""
    bm.normal_update()
    off = Vector((seed * 3.1, seed * 1.7, seed * 2.3))
    for v in bm.verts:
        p = v.co + off
        d = big * noise.fractal(p * 0.32, 0.6, 2.0, 3) + small * noise.fractal(p * 1.3, 0.5, 2.0, 2)
        v.co += v.normal * d


def snow_pile(name, x0, x1, top, depth, height, seed, drips=(), overhang=1.8, front_lip=True):
    """Congère posée sur une face horizontale (X de x0 à x1, dessus en Z=top).

    Corps irrégulier en paquets, rebord qui déborde et retombe sur l'avant
    et aux bouts, petites mottes sur le dessus, coulures sur la face avant.
    """
    rnd = random.Random(seed)
    mb = bpy.data.metaballs.new(name + "Meta")
    mb.resolution = 0.45
    mb.render_resolution = 0.22
    mb.threshold = 0.6

    def ball(co, radius, sx=1.0, sy=1.0, sz=1.0, stiff=1.6):
        el = mb.elements.new()
        el.type = "ELLIPSOID"
        el.co = co
        el.radius = radius
        el.size_x, el.size_y, el.size_z = sx, sy, sz
        el.stiffness = stiff

    length = x1 - x0 + 2 * overhang
    count = max(5, int(length / 1.4))
    for i in range(count):
        t = (i + 0.5) / count
        x = x0 - overhang + length * t
        edge = min(t, 1 - t)
        bulge = 0.55 + 0.45 * min(1.0, edge * 5)
        h = height * bulge * rnd.uniform(0.7, 1.15)
        sag = 0.0 if 0.06 < t < 0.94 else -h * 0.35  # les bouts retombent par-dessus l'arête
        for row in (-0.32, 0.0, 0.32):
            ball((x + rnd.uniform(-0.5, 0.5), row * depth + rnd.uniform(-0.7, 0.7), top + h * 0.2 + sag),
                 h * rnd.uniform(0.95, 1.2), rnd.uniform(1.0, 1.35), rnd.uniform(0.95, 1.25), 0.7)
        if front_lip:
            # Rebord : la neige avance au-dessus de la face avant et s'arrondit.
            ball((x + rnd.uniform(-0.4, 0.4), -depth / 2 - 0.35, top + h * 0.05 + sag),
                 h * rnd.uniform(0.6, 0.78), 1.25, 0.75, 0.85)
        if rnd.random() < 0.35 and 0.12 < t < 0.88:
            ball((x + rnd.uniform(-0.6, 0.6), rnd.uniform(-0.25, 0.25) * depth, top + h * 0.85),
                 h * rnd.uniform(0.4, 0.55), 1.0, 1.0, 0.8)
    for pos, length_drip in drips:
        ball((x0 + (x1 - x0) * pos, -depth / 2 - 0.45, top - length_drip * 0.3), 1.0,
             0.62, 0.55, length_drip / 1.2, 1.3)
    bm = meta_to_mesh(mb, name)
    lumpy(bm, seed, big=0.38 * height / 4.5, small=0.14)
    return add(name, mesh_from_bmesh(name, bm, snow_material()))


def icicles(name, x0, x1, top, front_y, seed, count=5, length=(1.8, 4.8)):
    """Glaçons pendus sous le rebord de neige, sur la face avant."""
    rnd = random.Random(seed)
    bm = bmesh.new()
    for k in range(count):
        x = x0 + (x1 - x0) * (k + rnd.uniform(0.2, 0.8)) / count
        L = rnd.uniform(*length)
        r = rnd.uniform(0.5, 0.72) * (0.6 + 0.4 * L / length[1])
        geom = bmesh.ops.create_cone(bm, cap_ends=False, segments=12, radius1=r, radius2=0.02, depth=L)
        verts = geom["verts"]
        bmesh.ops.translate(bm, verts=verts, vec=Vector((0, 0, -L / 2)))
        for v in verts:  # légère courbure et irrégularités
            f = -v.co.z / L
            v.co.x += 0.12 * math.sin(f * 5 + k) * f
            v.co *= 1 + 0.12 * noise.noise(v.co * 3 + Vector((k, 0, 0)))
        bmesh.ops.translate(bm, verts=verts, vec=Vector((x, front_y, top)))
    for f in bm.faces:
        f.smooth = True
    return add(name, mesh_from_bmesh(name, bm, ice_material(), smooth=False))


def top_edges(polys):
    """Bords horizontaux du haut d'une forme (dessous plein, dessus vide) : (y, x0, x1)."""
    def inside(pt, poly):
        hit = False
        for i in range(len(poly)):
            (xi, yi), (xj, yj) = poly[i], poly[i - 1]
            if (yi > pt[1]) != (yj > pt[1]) and pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi:
                hit = not hit
        return hit
    edges = []
    for poly in polys:
        for i in range(len(poly)):
            (ax, ay), (bx, by) = poly[i], poly[(i + 1) % len(poly)]
            if abs(ay - by) > 0.05 or abs(ax - bx) < 2.5:
                continue
            mx = (ax + bx) / 2
            if any(inside((mx, ay - 0.4), p) for p in polys) or not any(inside((mx, ay + 0.4), p) for p in polys):
                continue
            edges.append((ay, min(ax, bx), max(ax, bx)))
    return edges


# --- Scène : lumières, caméra, fond -----------------------------------------

def setup_render(size=2048, samples=320):
    scene = bpy.context.scene
    try:
        scene.render.engine = "CYCLES"
    except TypeError as error:
        print(error)
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for kind in ("OPTIX", "CUDA"):
        try:
            prefs.compute_device_type = kind
            break
        except TypeError:
            continue
    prefs.refresh_devices()
    for d in prefs.devices:
        d.use = d.type in ("OPTIX", "CUDA")
    scene.cycles.device = "GPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.use_denoising = True
    scene.render.resolution_x = size
    scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    # « Khronos PBR Neutral » garde les couleurs de marque (AgX les délave) sans
    # brûler les blancs comme « Standard » : la neige garde son relief.
    try:
        scene.view_settings.view_transform = "Khronos PBR Neutral"
    except TypeError:
        scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = -0.1
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"


def setup_world():
    world = bpy.data.worlds.get("NoelWorld") or bpy.data.worlds.new("NoelWorld")
    world.use_nodes = True
    bg = next(n for n in world.node_tree.nodes if n.type == "BACKGROUND")
    bg.inputs["Color"].default_value = (0.7, 0.8, 1.0, 1)
    bg.inputs["Strength"].default_value = 0.4
    bpy.context.scene.world = world


def light(name, kind, location, target, energy, size=1.0, color=(1, 1, 1)):
    data = bpy.data.lights.get(name) or bpy.data.lights.new(name, kind)
    data.energy = energy
    data.color = color
    if kind == "AREA":
        data.shape = "DISK"
        data.size = size
    ob = bpy.data.objects.get(name) or add(name, data, parent=False)
    ob.location = location
    direction = Vector(target) - Vector(location)
    ob.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return ob


def setup_lights():
    light("NoelKey", "AREA", (-1.6, -2.4, 2.0), (0, 0, 0.05), 175, size=1.4, color=(1.0, 0.93, 0.84))
    light("NoelFill", "AREA", (2.0, -2.2, 0.6), (0, 0, 0), 60, size=2.0, color=(0.86, 0.92, 1.0))
    light("NoelRim", "AREA", (0.4, 1.6, 2.2), (0, 0, 0.1), 160, size=1.2, color=(1.0, 0.95, 0.88))


def setup_camera(margin=1.0):
    cam_data = bpy.data.cameras.get("NoelCam") or bpy.data.cameras.new("NoelCam")
    cam_data.lens = 85
    cam_data.sensor_fit = "AUTO"
    cam_data.sensor_width = 36
    cam = bpy.data.objects.get("NoelCam") or add("NoelCam", cam_data, parent=False)
    # Assez loin pour un rendu presque de face ; un peu au-dessus.
    distance = 3.15 * margin
    elevation = math.radians(6)
    cam.location = (0, -distance * math.cos(elevation), 0.02 + distance * math.sin(elevation))
    direction = Vector((0, 0, 0.02)) - cam.location
    cam.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    cam_data.dof.use_dof = True
    cam_data.dof.focus_distance = distance
    cam_data.dof.aperture_fstop = 5.6
    bpy.context.scene.camera = cam
    return cam


def backdrop():
    """Grand fond clair derrière le logo : blanc au centre, bleuté aux bords."""
    me = bpy.data.meshes.new("NoelBackdrop")
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=160)
    bm.to_mesh(me)
    bm.free()
    mat = bpy.data.materials.get("NoelBackdrop") or bpy.data.materials.new("NoelBackdrop")
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeBsdfPrincipled")
    emit.inputs["Roughness"].default_value = 1.0
    emit.inputs["Specular IOR Level"].default_value = 0.0
    coord = nt.nodes.new("ShaderNodeTexCoord")
    grad = nt.nodes.new("ShaderNodeTexGradient")
    grad.gradient_type = "SPHERICAL"
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = (0.75, 0.75, 1)
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = srgb("#D5DFEC")
    ramp.color_ramp.elements[1].position = 0.75
    ramp.color_ramp.elements[1].color = srgb("#FFFFFF")
    nt.links.new(coord.outputs["Object"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], grad.inputs["Vector"])
    nt.links.new(grad.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], emit.inputs["Base Color"])
    nt.links.new(ramp.outputs["Color"], emit.inputs["Emission Color"])
    emit.inputs["Emission Strength"].default_value = 0.62
    nt.links.new(emit.outputs[0], out.inputs["Surface"])
    me.materials.append(mat)
    ob = add("NoelBackdrop", me)
    ob.rotation_euler = (math.pi / 2, 0, 0)
    ob.location = (0, 24, 0)
    ob.visible_shadow = False
    return ob


# --- Assemblage -------------------------------------------------------------

def build(name):
    data = SHAPES[name]
    clear()
    root()
    setup_render()
    setup_world()
    setup_lights()
    setup_camera()
    backdrop()

    frame_mat = principled(f"NoelFrame-{name}", BRAND[name], Roughness=0.28, Coat_Weight=0.6,
                           Coat_Roughness=0.08)
    letter_mat = principled("NoelLetter", "#060607", Roughness=0.38, Specular_IOR_Level=0.35, Coat_Weight=0.45,
                           Coat_Roughness=0.06)
    holes = [widen_hole(h, FRAME_BEVEL) for h in data["holes"]]
    extruded("NoelFrame", data["brackets"] + holes, FRAME_DEPTH, FRAME_BEVEL, frame_mat)
    extruded("NoelLetter", data["letters"], LETTER_DEPTH, LETTER_BEVEL, letter_mat)

    top = 35.0 + FRAME_BEVEL
    bottom = -27.0 + FRAME_BEVEL
    depth = FRAME_DEPTH + 2 * FRAME_BEVEL
    snow_pile("NoelSnowTL", -38, -14, top, depth, 5.0, 1, drips=[(0.62, 2.4)])
    snow_pile("NoelSnowTR", 14, 38, top, depth, 5.0, 2, drips=[(0.34, 2.0), (0.78, 2.8)])
    snow_pile("NoelSnowBL", -30, -14, bottom, depth, 3.2, 3, overhang=1.0)
    snow_pile("NoelSnowBR", 14, 30, bottom, depth, 3.2, 4, overhang=1.0)
    front = -depth / 2 - 0.2
    icicles("NoelIceTL", -30, -15, top - 0.4, front, 5, count=4)
    icicles("NoelIceTR", 15, 30, top - 0.4, front, 6, count=4)

    # Neige sur les autres dessus plats de la lettre ; le premier porte le bonnet.
    hat_edge = letter_hat_spot(data["letters"])
    letter_depth = LETTER_DEPTH + 2 * LETTER_BEVEL
    for k, (y, x0, x1) in enumerate(e for e in top_edges(data["letters"]) if e != hat_edge):
        X0, Z = to_xz(x0, y)
        X1, _ = to_xz(x1, y)
        snow_pile(f"NoelSnowLetter{k}", X0, X1, Z + LETTER_BEVEL, letter_depth,
                         min(2.6, max(1.6, (x1 - x0) * 0.3)), 60 + k, overhang=0.7)

    import blender_decor as deco

    # Guirlandes : lacées dans les trous de pellicule quand il y en a (Movix),
    # sinon en hélice autour de chaque montant. La droite est en miroir.
    pinch = []
    if data["holes"]:
        centers = hole_centers(data["holes"], -1)
        cx = centers[0][0]
        left = deco.laced_path(cx, [z for _, z in centers], -1, (-37.0, -7.0, 31.0), (-38.0, -7.0, -31.0))
        pinch = [Vector((x, 0, z)) for x, z in centers]
        pinch += [Vector((-p.x, p.y, p.z)) for p in pinch]
    else:
        left = deco.helix(-34, 33, -32, 6.4, 7.6, 15.0, -math.pi / 2 - 0.7)
    right = [Vector((-p.x, p.y, p.z)) for p in left]
    deco.fir_garland("NoelGarlandL", left, 11, pinch=pinch)
    deco.fir_garland("NoelGarlandR", right, 12, pinch=pinch)
    deco.bulbs("NoelBulbsL", left, 21, avoid=pinch)
    deco.bulbs("NoelBulbsR", right, 22, avoid=pinch)

    # Boules : sous les bras du haut, et sur les guirlandes côté extérieur.
    gold = deco.mat_gold()
    red = deco.mat_glossy("NoelBaubleRed", "#C1121F")
    green = deco.mat_glossy("NoelBaubleGreen", "#167A3C")
    hook = 26.0 - FRAME_BEVEL + 0.4
    for i, (x, y, z, drop, r, mat) in enumerate((
        (-25.0, -1.0, hook, 2.6, 2.5, gold), (-20.0, 0.5, hook, 7.0, 2.0, green),
        (20.0, 0.5, hook, 5.0, 2.0, green), (25.0, -1.0, hook, 2.4, 2.4, red),
        (-41.5, -2.5, 12.0, 1.4, 2.2, gold), (-41.5, -2.5, -17.0, 1.4, 2.0, red),
        (41.5, -2.5, 9.0, 1.4, 2.2, red), (41.5, -2.5, -21.0, 1.4, 2.0, green),
    )):
        deco.bauble(f"NoelBauble{i}", (x, y, z), drop, r, mat)

    # Houx et nœuds aux quatre coins (le dernier en or).
    corners = (("TL", -37.5, 35.5, 135, "#C8102E"), ("TR", 37.5, 35.5, 45, "#C8102E"),
               ("BL", -37.5, -35.5, 225, "#C8102E"), ("BR", 37.5, -35.5, 315, "#D9A23A"))
    for k, (tag, x, z, angle, color) in enumerate(corners):
        deco.holly(f"NoelHolly{tag}", (x, -7.5, z), angle, 30 + k, scale=1.4)
        deco.bow(f"NoelBow{tag}", (x, -11.0, z), 40 + k, size=1.3, main=color,
                 edge="#E2A93B" if color != "#D9A23A" else "#B8121F")

    # Bonnet sur le dessus le plus haut, à gauche, de la lettre.
    y, x0, x1 = hat_edge
    hx, hz = to_xz((x0 + x1) / 2, y)
    scale = max(0.95, min(1.25, (x1 - x0) / 7.0))
    hat = deco.santa_hat("NoelHat", (0, 0, 0), scale=scale)
    hat.location = (hx, -0.3, hz + LETTER_BEVEL + 0.6 * scale)


    deco.confetti("NoelConfetti", 7)
    deco.snowflakes("NoelFlakes", 8)
    deco.falling_snow("NoelSnowfall", 9)
    setup_compositor()


def setup_compositor():
    """Halo autour des ampoules (Glare) : les lumières de la guirlande brillent."""
    scene = bpy.context.scene
    tree = bpy.data.node_groups.get("NoelComp") or bpy.data.node_groups.new("NoelComp", "CompositorNodeTree")
    for n in list(tree.nodes):
        tree.nodes.remove(n)
    if not any(s.in_out == "OUTPUT" for s in tree.interface.items_tree if hasattr(s, "in_out")):
        tree.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    rl = tree.nodes.new("CompositorNodeRLayers")
    glare = tree.nodes.new("CompositorNodeGlare")
    out = tree.nodes.new("NodeGroupOutput")
    # Blender 5 : le type et la qualité sont des prises « menu ».
    for key, choices in (("Type", ("Bloom", "BLOOM", "Fog Glow")), ("Quality", ("High", "HIGH"))):
        for choice in choices:
            try:
                glare.inputs[key].default_value = choice
                break
            except (TypeError, KeyError, AttributeError):
                continue
    for key, value in (("Threshold", 1.3), ("Size", 0.45), ("Strength", 0.38)):
        if key in glare.inputs:
            try:
                glare.inputs[key].default_value = value
            except (TypeError, AttributeError):
                pass
    tree.links.new(rl.outputs["Image"], glare.inputs["Image"])
    tree.links.new(glare.outputs["Image"], out.inputs[0])
    scene.compositing_node_group = tree
    scene.render.use_compositing = True


def letter_hat_spot(letters):
    """Dessus plat le plus haut et le plus à gauche de la lettre : (y, x0, x1) du kit."""
    edges = top_edges(letters)
    top = min(e[0] for e in edges)
    return min((e for e in edges if e[0] - top < 0.5), key=lambda e: e[1])


# Fond et objets du décor « d'ambiance », masqués pour la version sans fond.
AMBIENCE = ("NoelBackdrop", "NoelFlakes", "NoelSnowfall", "NoelConfetti")

VARIANTS = {
    "noel": {"margin": 1.0, "transparent": False},
    "noel-rond": {"margin": 1.2, "transparent": False},      # avatars ronds : les coins tiennent dans le cercle
    "noel-transparent": {"margin": 0.97, "transparent": True},  # logo seul, pour un site ou un montage
}


def render(name, path, variant="noel", final_size=1024):
    scene = bpy.context.scene
    options = VARIANTS[variant]
    setup_camera(options["margin"])
    scene.render.film_transparent = options["transparent"]
    for ob_name in AMBIENCE:
        ob = bpy.data.objects.get(ob_name)
        if ob is not None:
            ob.hide_render = options["transparent"]
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    if final_size and scene.render.resolution_x != final_size:
        image = bpy.data.images.load(str(path), check_existing=False)
        image.scale(final_size, final_size)
        image.save()
        bpy.data.images.remove(image)
    print("rendu :", path)


def render_all(out_dir, names=None):
    """Les trois versions de chaque logo : <nom>-noel.png, -noel-rond.png, -noel-transparent.png."""
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    for name in names or SHAPES:
        build(name)
        for variant in VARIANTS:
            render(name, out_dir / f"{name}-{variant}.png", variant)
