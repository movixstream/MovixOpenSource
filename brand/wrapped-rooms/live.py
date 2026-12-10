"""Les salles du Wrapped en vraie 3D, pour le mode « salle 3D » du lecteur.

Le navigateur ne sait pas refaire le rendu de Cycles en direct. On « cuit »
donc la lumière de chaque salle dans de grandes images (des atlas), et on
exporte la salle avec : le lecteur n'a plus de lumière à calculer, et l'on
peut s'y déplacer. Deux couches, la salle et l'écran seul : le lecteur éteint
la première pendant le film et teinte la seconde de la couleur de l'image.

À lancer dans un Blender ouvert (MCP), étape par étape, chaque étape rend la
main vite sauf `bake` :

    import sys; sys.path.insert(0, r'<dépôt>/brand/wrapped-rooms')
    import live
    live.build('cinema')      # construit la salle (rooms/cinema.py)
    live.flatten()            # tout en maillages, regroupés ; brumes retirées
    live.unwrap()             # dépliage UV de l'atlas
    live.bake()               # cuisson de la lumière, en deux couches (long)
    live.export(r'<dossier>') # <salle>-raw.glb, <salle>-house.png, -screen.png, <salle>.json

Puis, hors Blender, `python encode3d.py <dossier>` : compression du modèle
(gltfpack) et des textures (WebP), copie vers src/assets/wrapped/rooms3d/.

Ce qui se perd par rapport au rendu : les brumes et les faisceaux (des
volumes, qui ne se cuisent pas sur une surface), et les reflets qui bougent
avec le regard (ils sont figés, vus depuis la place d'origine).

Pour la netteté :
- l'atlas n'est pas partagé à parts égales : une face proche de la place
  d'origine reçoit plus de pixels qu'une face lointaine, et une face qu'on ne
  voit jamais (dos d'un mur, dessous posé au sol) presque rien ;
- Cycles cuit un seul point par pixel, sans lissage : un motif plus fin que le
  pixel (trous d'un panneau perforé) donnait du moiré. On cuit donc en taille
  double, puis chaque pixel de l'atlas est la moyenne de quatre ;
- la lumière est rangée sur une échelle logarithmique (même précision
  relative dans les ombres que dans les lampes), pas en racine cubique.
"""
import importlib
import json
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)

import bmesh  # noqa: E402
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402
from mathutils.bvhtree import BVHTree  # noqa: E402

import kit  # noqa: E402

UV = 'bake'
ATLAS = kit.PREFIX + 'Atlas'
SCREEN = kit.PREFIX + 'ScreenLight'
#: Au-delà de cette distance de la place d'origine, un objet est du décor lointain (ville, ciel) : atlas à part.
FAR = 16.0
#: Lampes qui, dans le rendu du Wrapped, imitent la lumière de l'écran : le projecteur et un rebond
#: sur la salle. La couche « écran » cuit déjà la vraie lumière de l'écran ; laissées dans la couche
#: « salle », elles inondaient rideaux, lambrequin et scène d'une lumière qui ne venait de rien
#: pendant le film. Elles ne sont cuites dans aucune couche.
SCREEN_STAND_INS = ('Projector', 'ProjectorLamp', 'ScreenBounce')
#: Cuisson en taille double, réduite ensuite : quatre points par pixel de l'atlas.
SUPERSAMPLE = 2
#: Échelle de la lumière dans les PNG : (valeur du pixel) va de la plage à la plage / 2^STOPS.
STOPS = 16.0
#: Partage de l'atlas : au plus près, une face compte comme à cette distance (m) ; au plus loin, comme à celle-ci.
NEAR, FARTHEST = 1.5, 12.0
#: Poids d'une face qu'on ne voit jamais, par rapport à une face vue à 1 m.
HIDDEN = 0.02
#: Ce qui est dans le champ quand on regarde l'écran depuis la place d'origine compte d'autant plus.
IN_VIEW = 3.0
#: Demi-angles (degrés) de ce champ, à l'horizontale et à la verticale.
VIEW_HALF = (48.0, 32.0)
#: Une face dont la normale bute sur autre chose à moins de ça (m) est collée à cette chose : invisible.
CONTACT = 0.015

STATE = {}


def _scene():
    return bpy.context.scene


def _meshes():
    return [o for o in _scene().objects if o.type == 'MESH']


def _select(objects):
    # Après des suppressions, la liste du calque garde des trous tant qu'il n'est pas remis à jour.
    bpy.context.view_layer.update()
    for obj in bpy.context.view_layer.objects:
        if obj:
            obj.select_set(False)
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0] if objects else None


def build(room):
    """Construit la salle comme pour son rendu (run.py), dans la scène ouverte."""
    for name in [m for m in sys.modules if m == 'rooms' or m.startswith('rooms.')]:
        del sys.modules[name]
    importlib.reload(kit)
    spec = importlib.import_module(f'rooms.{room}').SPEC
    scene = _scene()
    kit.clear_scene()
    bpy.data.orphans_purge(do_local_ids=True, do_linked_ids=True, do_recursive=True)
    kit.setup_render(scene, 1920, 1080, 64, spec.get('exposure', 0.0))
    kit.setup_world(scene, spec['world'])
    frames = spec['build'](scene)
    kit.pano_camera(scene, spec['camera'], spec['yaw'], spec['u_range'], spec['v_range'])
    STATE.clear()
    STATE.update(room=room, theme=spec['theme'], camera=tuple(spec['camera']), exposure=spec.get('exposure', 0.0), world=tuple(spec['world']),
                 frames={name: [tuple(c) for c in corners] for name, corners in frames.items()})
    return f'{room}: {len(scene.objects)} objets, cadres {sorted(frames)}'


def _is_volume(material):
    if not material or not material.node_tree:
        return False
    output = next((n for n in material.node_tree.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output), None)
    return bool(output and output.inputs['Volume'].is_linked and not output.inputs['Surface'].is_linked)


def flatten():
    """Tout devient maillage, modificateurs appliqués, puis regroupé en peu d'objets.

    Les objets sont regroupés par réglages de visibilité aux rayons (une ampoule
    transparente aux ombres doit le rester pendant la cuisson) et par
    éloignement (décor lointain à part).
    """
    scene = _scene()
    view_layer = bpy.context.view_layer
    # L'écran reçoit sa propre matière : sa lumière se cuit à part de celle de la salle.
    corners = [Vector(c) for c in STATE['frames']['screen']]
    found = False
    for obj in scene.objects:
        if obj.type != 'MESH' or len(obj.data.vertices) != 4 or not obj.data.materials:
            continue
        world = [obj.matrix_world @ v.co for v in obj.data.vertices]
        if all(min((w - c).length for w in world) < 2e-3 for c in corners):
            light = obj.data.materials[0].copy()
            light.name = SCREEN
            obj.data.materials[0] = light
            found = True
    if not found:
        raise RuntimeError("écran introuvable : aucun rectangle sur les coins du cadre « screen »")
    # Les volumes (brume, faisceaux) ne se cuisent pas : on les retire, et la brume du monde avec.
    removed = 0
    for obj in list(scene.objects):
        if obj.type == 'MESH' and obj.data.materials and all(_is_volume(m) for m in obj.data.materials):
            bpy.data.objects.remove(obj, do_unlink=True)
            removed += 1
    world_output = next((n for n in scene.world.node_tree.nodes if n.type == 'OUTPUT_WORLD'), None)
    if world_output:
        for link in list(world_output.inputs['Volume'].links):
            scene.world.node_tree.links.remove(link)

    # Copies de collections, s'il y en a.
    instancers = [o for o in scene.objects if o.type == 'EMPTY' and o.instance_type != 'NONE']
    if instancers:
        _select(instancers)
        bpy.ops.object.duplicates_make_real()

    geometry = [o for o in scene.objects if o.type in {'MESH', 'CURVE', 'FONT', 'SURFACE', 'META'} and not o.hide_render]
    for obj in list(scene.objects):
        if obj.type in {'MESH', 'CURVE', 'FONT', 'SURFACE', 'META'} and obj.hide_render:
            bpy.data.objects.remove(obj, do_unlink=True)
    depsgraph = bpy.context.evaluated_depsgraph_get()
    camera = Vector(STATE['camera'])
    groups = {}
    for obj in geometry:
        evaluated = obj.evaluated_get(depsgraph)
        mesh = bpy.data.meshes.new_from_object(evaluated, preserve_all_data_layers=True, depsgraph=depsgraph)
        mesh.transform(obj.matrix_world)
        if obj.matrix_world.determinant() < 0:
            mesh.flip_normals()
        if not mesh.polygons:
            bpy.data.meshes.remove(mesh)
            continue
        nearest = min((Vector(v.co) - camera).length for v in mesh.vertices) if len(mesh.vertices) < 4000 else \
            min((Vector(mesh.vertices[i].co) - camera).length for i in range(0, len(mesh.vertices), 37))
        flags = (obj.visible_camera, obj.visible_diffuse, obj.visible_glossy, obj.visible_transmission,
                 obj.visible_volume_scatter, obj.visible_shadow)
        key = (flags, nearest > FAR)
        copy = bpy.data.objects.new(kit.PREFIX + 'part', mesh)
        scene.collection.objects.link(copy)
        groups.setdefault(key, []).append(copy)
    for obj in geometry:
        bpy.data.objects.remove(obj, do_unlink=True)

    parts = []
    for index, ((flags, far), objects) in enumerate(sorted(groups.items(), key=lambda item: (item[0][1], [not f for f in item[0][0]]))):
        _select(objects)
        if len(objects) > 1:
            bpy.ops.object.join()
        joined = view_layer.objects.active
        joined.name = f"{kit.PREFIX}{'far' if far else 'room'}{index}"
        (joined.visible_camera, joined.visible_diffuse, joined.visible_glossy, joined.visible_transmission,
         joined.visible_volume_scatter, joined.visible_shadow) = flags
        joined['wr_far'] = far
        parts.append(joined)
    STATE['parts'] = [p.name for p in parts]
    return f'volumes retirés {removed} ; ' + ' ; '.join(
        f"{p.name}: {len(p.data.polygons)} faces, {len(p.data.materials)} matières, caméra={p.visible_camera}" for p in parts)


def _face_weights(objects):
    """Poids de chaque face de la salle dans le partage de l'atlas, objet par objet.

    Une face vue de face depuis la place d'origine occupe à l'écran une place qui
    décroît avec la distance : son poids (taille de son îlot dans l'atlas) aussi,
    mesuré en ses coins et en son centre (un grand sol n'est pas « proche » parce
    que son centre l'est). Ce qui est dans le champ quand on regarde l'écran
    compte `IN_VIEW` fois plus. Une face collée à une autre (dessous d'une boîte
    posée) ou tournée vers l'extérieur de la salle (dos d'un mur) n'est jamais
    vue : presque rien.
    """
    eye = Vector(STATE['camera'])
    screen = [Vector(c) for c in STATE['frames']['screen']]
    forward = (sum(screen, Vector()) / 4 - eye).normalized()
    right = forward.cross(Vector((0, 0, 1))).normalized()
    up = right.cross(forward)
    span_x, span_y = math.tan(math.radians(VIEW_HALF[0])), math.tan(math.radians(VIEW_HALF[1]))

    def seen(point):
        """Poids d'un point : l'inverse de sa distance, plus s'il est dans le champ de l'écran."""
        ray = point - eye
        depth = ray.dot(forward)
        weight = 1.0 / min(max(ray.length, NEAR), FARTHEST)
        if depth > 0 and abs(ray.dot(right)) < depth * span_x and abs(ray.dot(up)) < depth * span_y:
            weight *= IN_VIEW
        return weight

    bm = bmesh.new()
    for obj in objects:
        bm.from_mesh(obj.data)  # après flatten(), les maillages sont déjà dans le repère du monde
    bvh = BVHTree.FromBMesh(bm)
    lows = Vector((min(v.co.x for v in bm.verts), min(v.co.y for v in bm.verts), min(v.co.z for v in bm.verts)))
    highs = Vector((max(v.co.x for v in bm.verts), max(v.co.y for v in bm.verts), max(v.co.z for v in bm.verts)))
    bm.free()
    edge = 0.4
    weights, hidden = {}, 0
    for obj in objects:
        out = []
        for poly in obj.data.polygons:
            center, normal = poly.center, poly.normal
            hit = bvh.ray_cast(center + normal * 0.003, normal, 200.0)
            outward = hit[0] is None and any(
                (center[k] - lows[k] < edge and normal[k] < -0.5) or (highs[k] - center[k] < edge and normal[k] > 0.5)
                for k in range(3))
            if (hit[0] is not None and hit[3] < CONTACT) or outward:
                out.append(HIDDEN)
                hidden += 1
                continue
            points = [obj.data.vertices[v].co for v in poly.vertices] + [center]
            weight = sum(seen(point) for point in points) / len(points)
            # Vue de dos depuis la place d'origine : on ne la voit qu'en changeant de place.
            if normal.dot(eye - center) < 0:
                weight *= 0.6
            out.append(weight)
        weights[obj.name] = out
    return weights, hidden


def _scale_islands(obj, face_weights):
    """Agrandit chaque îlot UV selon le poids moyen de ses faces (l'emballage remet tout à l'échelle ensuite)."""
    mesh = obj.data
    layer = mesh.uv_layers[UV]
    count = len(mesh.loops)
    uvs = [0.0] * (count * 2)
    layer.data.foreach_get('uv', uvs)
    parent = list(range(len(mesh.polygons)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    # Deux faces qui partagent une arête avec les mêmes UV des deux côtés sont du même îlot.
    seen = {}
    for poly in mesh.polygons:
        loops = list(poly.loop_indices)
        for a, b in zip(loops, loops[1:] + loops[:1]):
            va, vb = mesh.loops[a].vertex_index, mesh.loops[b].vertex_index
            ua = (round(uvs[2 * a], 6), round(uvs[2 * a + 1], 6))
            ub = (round(uvs[2 * b], 6), round(uvs[2 * b + 1], 6))
            key = (va, ua, vb, ub) if va < vb else (vb, ub, va, ua)
            other = seen.get(key)
            if other is None:
                seen[key] = poly.index
            else:
                root_a, root_b = find(other), find(poly.index)
                if root_a != root_b:
                    parent[root_a] = root_b
    totals = {}
    for poly in mesh.polygons:
        root = find(poly.index)
        area, weighted = totals.get(root, (0.0, 0.0))
        totals[root] = (area + poly.area, weighted + poly.area * face_weights[poly.index])
    scale = {root: (weighted / area if area > 0 else HIDDEN) for root, (area, weighted) in totals.items()}
    for poly in mesh.polygons:
        factor = scale[find(poly.index)]
        for loop in poly.loop_indices:
            uvs[2 * loop] *= factor
            uvs[2 * loop + 1] *= factor
    layer.data.foreach_set('uv', uvs)
    return len(totals)


def unwrap(margin=0.002):
    """Dépliage UV de l'atlas : un pour la salle, un pour le décor lointain.

    Pour la salle, chaque îlot est ensuite agrandi selon ce qu'on en voit (`_face_weights`), puis le tout est
    remballé : les pixels vont là où l'on regarde.
    """
    out = []
    for far in (False, True):
        objects = [o for o in _meshes() if bool(o.get('wr_far')) == far]
        if not objects:
            continue
        for obj in objects:
            layer = obj.data.uv_layers.get(UV) or obj.data.uv_layers.new(name=UV, do_init=False)
            obj.data.uv_layers.active = layer
        _select(objects)
        started = time.time()
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=margin, area_weight=0.0,
                                 correct_aspect=True, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode='OBJECT')
        note = ''
        if not far:
            weights, hidden = _face_weights(objects)
            islands = sum(_scale_islands(obj, weights[obj.name]) for obj in objects)
            tools = _scene().tool_settings
            sync = tools.use_uv_select_sync
            tools.use_uv_select_sync = True
            try:
                bpy.ops.object.mode_set(mode='EDIT')
                bpy.ops.mesh.select_all(action='SELECT')
                bpy.ops.uv.pack_islands(udim_source='CLOSEST_UDIM', rotate=True, scale=True, margin_method='FRACTION',
                                        margin=margin, shape_method='CONCAVE')
            finally:
                bpy.ops.object.mode_set(mode='OBJECT')
                tools.use_uv_select_sync = sync
            note = f', {islands} îlots pondérés, {hidden} faces jamais vues'
        out.append(f"{'lointain' if far else 'salle'}: {len(objects)} objets dépliés en {time.time() - started:.0f}s{note}")
    return ' ; '.join(out)


def _image(name, size):
    image = bpy.data.images.get(name)
    if image and tuple(image.size) != (size, size):
        bpy.data.images.remove(image)
        image = None
    if not image:
        image = bpy.data.images.new(name, size, size, alpha=False, float_buffer=True)
    return image


def _target(objects, image):
    """Désigne l'image comme cible de cuisson dans chaque matière des objets."""
    for obj in objects:
        for material in obj.data.materials:
            if not material or not material.node_tree:
                continue
            nodes = material.node_tree.nodes
            node = nodes.get('WR_BakeTarget') or nodes.new('ShaderNodeTexImage')
            node.name = 'WR_BakeTarget'
            node.image = image
            for other in nodes:
                other.select = False
            node.select = True
            nodes.active = node


def _mute(materials):
    """Éteint ce que ces matières émettent ; renvoie de quoi le rallumer (`_restore`)."""
    saved = []
    for material in materials:
        if not material or not material.node_tree:
            continue
        tree = material.node_tree
        for node in tree.nodes:
            socket = None
            if node.type == 'EMISSION':
                socket = node.inputs['Strength']
            elif node.type == 'BSDF_PRINCIPLED':
                socket = node.inputs['Emission Strength']
            if socket is None:
                continue
            links = [(link.from_socket, link.to_socket) for link in socket.links]
            saved.append((tree, socket, socket.default_value, links))
            for link in list(socket.links):
                tree.links.remove(link)
            socket.default_value = 0.0
    return saved


def _restore(saved):
    for tree, socket, value, links in saved:
        socket.default_value = value
        for source, target in links:
            tree.links.new(source, target)


def _bake(objects, image, samples):
    scene = _scene()
    _target(objects, image)
    scene.cycles.samples = samples
    _select(objects)
    started = time.time()
    bpy.ops.object.bake(type='COMBINED', uv_layer=UV, margin=6 * SUPERSAMPLE, use_clear=True)
    return time.time() - started


def bake(size=4096, samples=256, screen_size=2048, far_size=2048, far_samples=64):
    """Cuit la lumière en deux couches, pour que le lecteur puisse éteindre la salle pendant le film.

    - `House` : tout ce qui éclaire la salle, écran éteint (sans les lampes qui imitent l'écran) ;
    - `Screen` : l'écran seul (blanc), tout le reste éteint. Le lecteur la teinte de la couleur de l'image.
    Le décor lointain n'a que la première. Chaque image est cuite en taille double (`SUPERSAMPLE`),
    réduite à l'export.
    """
    size, screen_size, far_size = size * SUPERSAMPLE, screen_size * SUPERSAMPLE, far_size * SUPERSAMPLE
    scene = _scene()
    scene.render.engine = 'CYCLES'
    scene.cycles.use_denoising = True
    scene.render.bake.use_selected_to_active = False
    scene.render.bake.margin = 6 * SUPERSAMPLE
    scene.render.bake.use_clear = True
    scene.render.bake.view_from = 'ACTIVE_CAMERA'
    room = [o for o in _meshes() if not o.get('wr_far')]
    far = [o for o in _meshes() if o.get('wr_far')]
    screen = bpy.data.materials[SCREEN]
    out = []
    stand_ins = [o for o in scene.objects if o.type == 'LIGHT' and not o.hide_render
                 and o.name in {kit.PREFIX + name for name in SCREEN_STAND_INS}]
    for lamp in stand_ins:
        lamp.hide_render = True
    if stand_ins:
        out.append('sans ' + ', '.join(o.name for o in stand_ins))

    saved = _mute([screen])
    try:
        out.append(f'salle {size}px/{samples}éch. en {_bake(room, _image(ATLAS + "House", size), samples):.0f}s')
        if far:
            out.append(f'lointain {far_size}px en {_bake(far, _image(ATLAS + "Far", far_size), far_samples):.0f}s')
    finally:
        _restore(saved)
        for lamp in stand_ins:
            lamp.hide_render = False

    others = [m for m in bpy.data.materials if m != screen]
    saved = _mute(others)
    lamps = [o for o in scene.objects if o.type == 'LIGHT' and not o.hide_render]
    for lamp in lamps:
        lamp.hide_render = True
    background = next(n for n in scene.world.node_tree.nodes if n.type == 'BACKGROUND')
    strength = background.inputs['Strength'].default_value
    background.inputs['Strength'].default_value = 0.0
    try:
        out.append(f'écran {screen_size}px en {_bake(room, _image(ATLAS + "Screen", screen_size), samples):.0f}s')
    finally:
        background.inputs['Strength'].default_value = strength
        for lamp in lamps:
            lamp.hide_render = False
        _restore(saved)
    return ' ; '.join(out)


def _encode(image, path):
    """Écrit la lumière (valeurs linéaires, sans limite haute) dans un PNG 8 bits, en taille réduite de `SUPERSAMPLE`.

    Échelle logarithmique : lumière = plage × (2^(STOPS × (pixel − 1)) − 2^−STOPS), pixel de 0 à 1.
    Chaque cran vaut 16/255 de diaphragme (4,4 %), dans les ombres comme dans les lampes ; la racine cubique
    d'avant donnait des crans de 12 % sur un mur sombre, visibles en marches. Renvoie la plage.
    """
    import numpy as np
    width, height = image.size
    pixels = np.empty(width * height * 4, dtype=np.float32)
    image.pixels.foreach_get(pixels)
    rgb = np.clip(np.nan_to_num(pixels.reshape(height, width, 4)[:, :, :3]), 0.0, None)
    del pixels
    factor = SUPERSAMPLE if width % SUPERSAMPLE == 0 and height % SUPERSAMPLE == 0 else 1
    if factor > 1:
        height, width = height // factor, width // factor
        rgb = rgb.reshape(height, factor, width, factor, 3).mean(axis=(1, 3))
    rgb = rgb.reshape(-1, 3)
    peak = float(np.percentile(rgb.max(axis=1), 99.9))
    span = min(32.0, max(0.25, peak * 1.15))
    floor = 2.0 ** -STOPS
    pixels = np.ones((rgb.shape[0], 4), dtype=np.float32)
    pixels[:, :3] = np.clip((np.log2(np.clip(rgb / span, 0.0, 1.0) + floor) + STOPS) / STOPS, 0.0, 1.0)
    del rgb
    encoded = bpy.data.images.new(kit.PREFIX + 'Encoded', width, height, alpha=False, float_buffer=False, is_data=True)
    try:
        encoded.pixels.foreach_set(pixels.reshape(-1))
        encoded.filepath_raw = path
        encoded.file_format = 'PNG'
        encoded.save()
    finally:
        bpy.data.images.remove(encoded)
    return round(span, 4)


def _gltf(co):
    """Blender (Z en haut, Y vers l'écran) → glTF (Y en haut, −Z vers l'écran)."""
    return [round(co[0], 4), round(co[2], 4), round(-co[1], 4)]


def export(out):
    """Écrit <salle>-raw.glb, les atlas en PNG (vue AgX appliquée) et <salle>.json."""
    scene = _scene()
    room = STATE['room']
    os.makedirs(out, exist_ok=True)
    atlases, spans = {}, {}
    for key, suffix in (('house', 'House'), ('screen', 'Screen'), ('far', 'Far')):
        image = bpy.data.images.get(ATLAS + suffix)
        if image:
            spans[key] = _encode(image, os.path.join(out, f'{room}-{key}.png'))
            atlases[key] = image.size[0] // SUPERSAMPLE

    plain = bpy.data.materials.get(kit.PREFIX + 'Baked') or bpy.data.materials.new(kit.PREFIX + 'Baked')
    exported = []
    lows, highs = Vector((1e9, 1e9, 1e9)), Vector((-1e9, -1e9, -1e9))
    for obj in _meshes():
        if not obj.visible_camera:
            continue
        copy = obj.copy()
        copy.data = obj.data.copy()
        scene.collection.objects.link(copy)
        mesh = copy.data
        for layer in [l for l in mesh.uv_layers if l.name != UV]:
            mesh.uv_layers.remove(layer)
        mesh.materials.clear()
        mesh.materials.append(plain)
        copy.name = 'far' if obj.get('wr_far') else 'room'
        if not obj.get('wr_far'):
            for vertex in mesh.vertices:
                for axis in range(3):
                    lows[axis] = min(lows[axis], vertex.co[axis])
                    highs[axis] = max(highs[axis], vertex.co[axis])
        exported.append(copy)
    _select(exported)
    bpy.ops.export_scene.gltf(filepath=os.path.join(out, f'{room}-raw.glb'), export_format='GLB', use_selection=True,
                              export_normals=False, export_materials='NONE', export_apply=True, export_yup=True,
                              export_texcoords=True, export_animations=False, export_cameras=False, export_lights=False)
    triangles = sum(len(p.vertices) - 2 for o in exported for p in o.data.polygons)
    for copy in exported:
        mesh = copy.data
        bpy.data.objects.remove(copy, do_unlink=True)
        bpy.data.meshes.remove(mesh)

    frames = STATE['frames']
    meta = {
        'room': room,
        'theme': STATE['theme'],
        # Repère glTF, en mètres.
        'eye': _gltf(STATE['camera']),
        # Coins dans l'ordre haut-gauche, haut-droit, bas-droit, bas-gauche.
        'frames': {name: [_gltf(c) for c in corners] for name, corners in frames.items()},
        'aspect': {name: round((Vector(c[1]) - Vector(c[0])).length / (Vector(c[3]) - Vector(c[0])).length, 4)
                   for name, c in frames.items()},
        # Coin bas puis coin haut, dans le repère glTF (l'axe Y de Blender y devient −Z : ses bornes s'échangent).
        'bounds': [_gltf((lows.x, highs.y, lows.z)), _gltf((highs.x, lows.y, highs.z))],
        # Côté de chaque texture (px) et sa plage : lumière = plage × (2^(stops × (pixel − 1)) − 2^−stops).
        'atlas': atlases,
        'span': spans,
        'stops': STOPS,
        # Exposition du rendu d'origine, en diaphragmes.
        'exposure': STATE['exposure'],
        # Couleur du ciel (lumière linéaire) : ce qu'on voit par les fenêtres là où il n'y a pas de décor.
        'world': [round(c, 5) for c in STATE['world']],
        'triangles': triangles,
    }
    with open(os.path.join(out, f'{room}.json'), 'w', encoding='utf-8') as handle:
        json.dump(meta, handle, ensure_ascii=False, indent=2)
    return f'{room}: {triangles} triangles, atlas {atlases}'
