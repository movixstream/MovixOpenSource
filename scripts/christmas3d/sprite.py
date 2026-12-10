"""Thème Noël en vraie 3D : rendu des images du site (Blender + Cycles).

Chaque image du thème (src/assets/christmas/*.webp) est une petite scène
modélisée en code (parts.py, assets.py), vue de face par une caméra
orthographique qui cadre exactement la boîte de l'image :
- 1 unité = 1 px CSS de l'image ; X vers la droite, Z vers le haut, la
  caméra regarde vers +Y (Y = profondeur). Le haut de l'image est en Z = 0,
  son bas en Z = -h : un point (x, y) du CSS est en (x, ·, -y) ;
- fond transparent ; lumières « soleil », identiques partout dans l'image :
  les bandes qui se répètent (fil d'ampoules, guirlande, village) restent
  raccord bord à bord.

Les PNG rendus vont dans work/noel3d/ (hors git). encode.py, lancé avec le
Python du système, en fait les WebP du site (lueurs comprises).

À lancer dans Blender (MCP for Blender, ou sa console Python) :

    import sys; sys.path.insert(0, r"C:/…/movix/scripts/christmas3d")
    import importlib, sprite, parts, assets
    for m in (sprite, parts, assets): importlib.reload(m)
    assets.render("string")        # une recette (voir manifest.json)
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

import noel_images

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
OUT = REPO / "work" / "noel3d"
# Images à rendre (manifest.json, une par jour pour le sucre d'orge grignoté).
IMAGES = noel_images.load()

# Briques des logos de Noël (matériaux, aiguilles, nœuds, houx, neige) :
# brand/noel3d/blender_noel.py et blender_decor.py.
_KIT = str(REPO / "brand" / "noel3d")
if _KIT not in sys.path:
    sys.path.insert(0, _KIT)
import blender_noel as bn  # noqa: E402
import blender_decor as deco  # noqa: E402

COLLECTION = "NoelTheme"
ROOT = "NoelThemeRoot"
# Mètres par unité : tout est posé sous une racine réduite au centième.
U = 0.01
# Notre scène, visée par son nom : une autre session peut travailler dans le
# même Blender, dans sa propre scène (données « WR_* », jamais touchées ici).
SCENE = "Scene"
FOREIGN = ("WR_",)


def theme_scene():
    """Notre scène ; elle redevient la scène active si une autre l'a remplacée."""
    sc = bpy.data.scenes.get(SCENE) or bpy.context.scene
    window = bpy.context.window
    if window is not None and window.scene != sc:
        window.scene = sc
    return sc


def use_theme_scene():
    """Les briques des logos travaillent dans la collection du thème ; la scène des logos est masquée."""
    theme_scene()
    bn.COLLECTION = COLLECTION
    bn.ROOT = ROOT
    logo = bpy.data.collections.get("NoelLogo")
    if logo is not None:
        logo.hide_render = True
        logo.hide_viewport = True


def clear():
    """Vide la collection du thème et jette nos données orphelines ; celles
    des autres (FOREIGN) restent, même sans utilisateur."""
    col = bpy.data.collections.get(COLLECTION)
    if col:
        for ob in list(col.objects):
            bpy.data.objects.remove(ob, do_unlink=True)
    for block in (bpy.data.meshes, bpy.data.curves, bpy.data.metaballs, bpy.data.lights, bpy.data.cameras):
        for item in list(block):
            if item.users == 0 and not item.name.startswith(FOREIGN):
                block.remove(item)


def begin(samples=160):
    """Scène vide, prête pour une image : rendu, monde de nuit, lumières."""
    use_theme_scene()
    clear()
    root = bn.root()
    root.location = (0, 0, 0)
    setup_render(samples)
    night_world()
    night_lights()
    return root


def setup_render(samples=160):
    scene = theme_scene()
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
    for device in prefs.devices:
        device.use = device.type in ("OPTIX", "CUDA")
    scene.cycles.device = "GPU"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.use_denoising = True
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = True
    # Même rendu des couleurs que les logos : le rouge de la marque reste
    # franc et la neige garde son relief.
    try:
        scene.view_settings.view_transform = "Khronos PBR Neutral"
    except TypeError:
        scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    settings = scene.render.image_settings
    settings.file_format = "PNG"
    settings.color_mode = "RGBA"
    settings.color_depth = "8"
    settings.compression = 15
    scene.render.use_compositing = False


def night_world(color=(0.010, 0.016, 0.034), strength=1.0, studio=1.0):
    """Ciel de nuit : il éclaire à peine. Les reflets, eux, voient un studio
    doux (chaud en haut, sombre en bas) : l'or et le vernis brillent au lieu
    de refléter du noir. `strength` 0 éteint tout (passes d'ampoules)."""
    world = bpy.data.worlds.get("NoelThemeWorld") or bpy.data.worlds.new("NoelThemeWorld")
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputWorld")
    night = nt.nodes.new("ShaderNodeBackground")
    night.inputs["Color"].default_value = (*color, 1.0)
    night.inputs["Strength"].default_value = strength
    room = nt.nodes.new("ShaderNodeBackground")
    room.inputs["Strength"].default_value = strength * studio
    # Hauteur du regard (-1 en bas, 1 en haut) → 0..1 → dégradé du studio.
    coord = nt.nodes.new("ShaderNodeTexCoord")
    xyz = nt.nodes.new("ShaderNodeSeparateXYZ")
    height = nt.nodes.new("ShaderNodeMath")
    height.operation = "MULTIPLY_ADD"
    height.inputs[1].default_value = 0.5
    height.inputs[2].default_value = 0.5
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    els = ramp.color_ramp.elements
    els[0].position = 0.0
    els[0].color = (0.006, 0.008, 0.014, 1.0)
    els[1].position = 1.0
    els[1].color = (1.0, 0.94, 0.86, 1.0)
    for pos, rgb in ((0.42, (0.03, 0.035, 0.05)), (0.52, (0.22, 0.19, 0.16)), (0.66, (0.95, 0.8, 0.6))):
        el = els.new(pos)
        el.color = (*rgb, 1.0)
    nt.links.new(coord.outputs["Generated"], xyz.inputs[0])
    nt.links.new(xyz.outputs["Z"], height.inputs[0])
    nt.links.new(height.outputs[0], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], room.inputs["Color"])
    path = nt.nodes.new("ShaderNodeLightPath")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(path.outputs["Is Glossy Ray"], mix.inputs["Fac"])
    nt.links.new(night.outputs[0], mix.inputs[1])
    nt.links.new(room.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    theme_scene().world = world
    return world


def sun(name, travel, strength, color, angle=10.0, shadow=True):
    """Lumière « soleil » qui va dans la direction `travel`."""
    data = bpy.data.lights.get(name) or bpy.data.lights.new(name, "SUN")
    data.use_shadow = shadow
    data.energy = strength
    data.color = color
    data.angle = math.radians(angle)
    ob = bpy.data.objects.get(name) or bn.add(name, data, parent=False)
    ob.rotation_euler = Vector(travel).normalized().to_track_quat("-Z", "Y").to_euler()
    return ob


def night_lights(key=2.6, fill=0.9, rim=2.4):
    """Clé chaude en haut à gauche, lune bleutée à droite, contre-jour qui
    souligne le dessus de la neige et le bord des aiguilles."""
    sun("NoelThemeKey", (0.55, 0.7, -0.55), key, (1.0, 0.88, 0.72), 14)
    sun("NoelThemeFill", (-0.75, 0.55, -0.15), fill, (0.62, 0.74, 1.0), 25)
    sun("NoelThemeRim", (-0.2, -0.55, -0.8), rim, (0.8, 0.87, 1.0), 8)


def moon_lights(key=3.2, fill=0.45, rim=2.4):
    """Nuit du fond (sapins, village) : lune froide en haut à droite, ciel
    bleu très faible, contre-jour qui allume le bord de la neige."""
    sun("NoelThemeKey", (-0.5, 0.65, -0.6), key, (0.74, 0.83, 1.0), 6)
    sun("NoelThemeFill", (0.7, 0.5, -0.2), fill, (0.45, 0.56, 0.82), 30)
    sun("NoelThemeRim", (0.15, -0.6, -0.75), rim, (0.72, 0.81, 1.0), 6)


def set_light(name, strength):
    data = bpy.data.lights.get(name)
    if data is not None:
        data.energy = strength


def camera(w, h, scale, origin=(0.0, 0.0)):
    """Caméra orthographique qui cadre la boîte (ox, oy)–(ox + w, oy + h) de
    la scène (en px CSS), à `scale` px d'image par px CSS."""
    scene = theme_scene()
    data = bpy.data.cameras.get("NoelThemeCam") or bpy.data.cameras.new("NoelThemeCam")
    data.type = "ORTHO"
    data.sensor_fit = "AUTO"
    data.ortho_scale = max(w, h) * U
    data.clip_start = 0.01
    data.clip_end = 200.0
    data.dof.use_dof = False
    cam = bpy.data.objects.get("NoelThemeCam") or bn.add("NoelThemeCam", data, parent=False)
    cam.location = ((origin[0] + w / 2) * U, -40.0, -(origin[1] + h / 2) * U)
    cam.rotation_euler = (math.pi / 2, 0.0, 0.0)
    scene.camera = cam
    scene.render.resolution_x = int(w * scale + 0.5)
    scene.render.resolution_y = int(h * scale + 0.5)
    return cam


# --- Calques et lueurs ------------------------------------------------------

RENDERABLE = {"MESH", "CURVE", "META", "SURFACE", "FONT"}


def objects():
    col = bpy.data.collections.get(COLLECTION)
    return [ob for ob in col.objects if ob.type in RENDERABLE] if col else []


def tag(ob, layer=None, glow=None):
    """`layer` : calque de l'image (coins du bas) ; `glow` : groupe d'ampoules qui scintillent ensemble."""
    if layer is not None:
        ob["noel_layer"] = layer
    if glow is not None:
        ob["noel_glow"] = glow
    return ob


def _show(layer=None, glow=None):
    for ob in objects():
        if glow is not None:
            mine = ob.get("noel_glow")
            seen = mine is not None and (glow == "all" or mine == glow)
            if seen and layer is not None:
                seen = ob.get("noel_layer", layer) == layer
        elif layer is not None:
            seen = ob.get("noel_layer") == layer
        else:
            seen = True
        # Hors champ, un objet garde ses ombres et ses reflets : chaque
        # calque reste éclairé comme dans la scène entière.
        ob.visible_camera = seen
        if glow is not None and not seen and ob.get("noel_occlude"):
            # Passe d'ampoules : ce qui est devant une ampoule la cache (noir).
            ob.visible_camera = True
            ob.is_holdout = True


def shoot(path, layer=None, glow=None):
    """Rend l'image. `layer` : seuls les objets de ce calque sont vus.
    `glow` : seules les ampoules de ce groupe (ou « all »), allumées sur
    fond noir, pour fabriquer leur halo (encode.py)."""
    scene = theme_scene()
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    _show(layer, glow)
    if glow is not None:
        scene.render.film_transparent = False
        night_world(strength=0.0)
        scene.render.image_settings.color_mode = "RGB"
    try:
        scene.render.filepath = str(path)
        bpy.ops.render.render(write_still=True)
    finally:
        scene.render.film_transparent = True
        if glow is not None:
            night_world()
        scene.render.image_settings.color_mode = "RGBA"
        for ob in objects():
            ob.visible_camera = True
            ob.is_holdout = False
    print("rendu :", path)
    return path


def spec(name):
    return IMAGES[name]


def out_path(name, suffix=""):
    return OUT / f"{name}{suffix}.png"
