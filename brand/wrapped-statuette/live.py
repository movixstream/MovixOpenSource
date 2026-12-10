"""Statuette en 3D « en direct » (essai) : le modèle pour le navigateur.

La page « Ton profil » montre d'habitude la statuette en images rendues
d'avance (planche de 36 vues). Cet essai la montre en vraie 3D, dessinée par
le navigateur (three.js) : ce script écrit le modèle et ce qu'il faut pour
l'éclairer comme dans Blender.

Il n'appelle pas l'exporteur glTF de Blender (il a fait planter Blender par le
MCP) : il lit les maillages évalués (biseaux appliqués) et écrit lui-même un
GLB simple : deux nœuds, `Base` (socle, plaque, rivets, pied) et `Turn` (la
figure et son objet, qui tournent autour de l'axe vertical), une primitive
par matière. Repère glTF : Y en haut, la caméra regarde vers -Z (Blender
(x, y, z) → glTF (x, z, -y)).

À côté, `<id>.json` : les panneaux de lumière du studio (le site en fait une
carte de reflets), la caméra des rendus et la place de la composition du
site dans l'image rendue, la face de la plaque où graver le pseudo.

Dans Blender, après `statuette.build(scene, [id])` :

    import live; importlib.reload(live)
    live.export(scene, 'omnivore', r'<dépôt>\\src\\assets\\wrapped\\statuette\\live')

Puis compresser : `npx gltfpack -i <id>-raw.glb -o <id>.glb -cc -kn`.
"""
import json
import math
import os
import struct

import bpy
import numpy as np

import statuette as S

GROUPS = ('base', 'figure')
# Nom court de chaque matière, lu par le site.
MATERIAL_KEYS = {'Gold': 'gold', 'GoldSatin': 'satin', 'GoldDark': 'dark', 'GoldBrushed': 'flange', 'Plaque': 'plaque', 'Base': 'base'}


def _key(material):
    name = material.name.split('.')[0]
    for suffix, key in MATERIAL_KEYS.items():
        if name.endswith('_' + suffix):
            return key
    return name


def _input(node, names, default):
    for name in names:
        if name in node.inputs:
            value = node.inputs[name].default_value
            return tuple(value) if hasattr(value, '__len__') else float(value)
    return default


def _material(material):
    bsdf = S._bsdf(material)
    color = _input(bsdf, ('Base Color',), (0.8, 0.8, 0.8, 1.0))
    out = {
        'name': _key(material),
        'pbrMetallicRoughness': {
            'baseColorFactor': [round(float(c), 5) for c in color[:3]] + [1.0],
            'metallicFactor': round(_input(bsdf, ('Metallic',), 0.0), 4),
            'roughnessFactor': round(_input(bsdf, ('Roughness',), 0.5), 4),
        },
    }
    coat = _input(bsdf, ('Coat Weight', 'Coat'), 0.0)
    extensions = {}
    if coat > 0:
        extensions['KHR_materials_clearcoat'] = {'clearcoatFactor': round(coat, 4), 'clearcoatRoughnessFactor': round(_input(bsdf, ('Coat Roughness',), 0.03), 4)}
    anisotropy = _input(bsdf, ('Anisotropic',), 0.0)
    if anisotropy > 0:
        # Brossé en rond : le site oriente lui-même les reflets (le GLB n'a pas de tangentes).
        out['extras'] = {'anisotropy': round(anisotropy, 4)}
    if extensions:
        out['extensions'] = extensions
    return out


def _gather(scene):
    """Triangles de chaque (groupe, matière), en coordonnées du monde puis glTF."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    found = {}
    materials = {}
    for obj in S.statuette_objects():
        part = obj.get('statuette_part')
        # Les flasques de la bobine sont des courbes : leur forme évaluée est un maillage comme un autre.
        if part not in GROUPS or obj.type not in ('MESH', 'CURVE'):
            continue
        if part == 'figure' and not obj.visible_get():
            continue      # un autre trophée, caché
        evaluated = obj.evaluated_get(depsgraph)
        mesh = evaluated.to_mesh()
        mesh.calc_loop_triangles()
        count = len(mesh.loop_triangles)
        if not count:
            evaluated.to_mesh_clear()
            continue
        loops = np.empty(count * 3, dtype=np.int64)
        mesh.loop_triangles.foreach_get('loops', loops)
        slots = np.empty(count, dtype=np.int64)
        mesh.loop_triangles.foreach_get('material_index', slots)
        corner_vertex = np.empty(len(mesh.loops), dtype=np.int64)
        mesh.loops.foreach_get('vertex_index', corner_vertex)
        co = np.empty(len(mesh.vertices) * 3, dtype=np.float64)
        mesh.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3)
        normals = np.empty(len(mesh.loops) * 3, dtype=np.float64)
        mesh.corner_normals.foreach_get('vector', normals)
        normals = normals.reshape(-1, 3)
        matrix = np.array(obj.matrix_world)
        normal_matrix = np.linalg.inv(matrix[:3, :3]).T
        world = co @ matrix[:3, :3].T + matrix[:3, 3]
        world_normals = normals @ normal_matrix.T
        world_normals /= np.maximum(np.linalg.norm(world_normals, axis=1, keepdims=True), 1e-12)
        mats = list(mesh.materials)
        for slot in np.unique(slots):
            material = mats[slot] if slot < len(mats) and mats[slot] is not None else None
            if material is None:
                continue
            corners = loops.reshape(-1, 3)[slots == slot].reshape(-1)
            positions = world[corner_vertex[corners]]
            corner_normals = world_normals[corners]
            key = (part, _key(material))
            materials[key[1]] = material
            found.setdefault(key, []).append((positions, corner_normals))
        evaluated.to_mesh_clear()
    return found, materials


def _to_gltf(v):
    return np.stack([v[:, 0], v[:, 2], -v[:, 1]], axis=1)


def write_glb(path, found, materials):
    buffer = bytearray()
    views, accessors, meshes = [], [], {}
    keys = sorted(materials)
    material_index = {key: index for index, key in enumerate(keys)}

    def add(data, target, component, kind, extra=None):
        while len(buffer) % 4:
            buffer.append(0)
        offset = len(buffer)
        raw = data.tobytes()
        buffer.extend(raw)
        views.append({'buffer': 0, 'byteOffset': offset, 'byteLength': len(raw), 'target': target})
        accessor = {'bufferView': len(views) - 1, 'componentType': component, 'count': int(data.shape[0]), 'type': kind}
        if extra:
            accessor.update(extra)
        accessors.append(accessor)
        return len(accessors) - 1

    for (group, key), parts in sorted(found.items()):
        positions = _to_gltf(np.concatenate([p for p, _ in parts]))
        normals = _to_gltf(np.concatenate([n for _, n in parts]))
        # Coins identiques (même place, même normale) : un seul sommet.
        packed = np.concatenate([np.round(positions * 1e5), np.round(normals * 1e4)], axis=1)
        _, first, inverse = np.unique(packed, axis=0, return_index=True, return_inverse=True)
        inverse = inverse.reshape(-1)
        pos = positions[first].astype(np.float32)
        nor = normals[first].astype(np.float32)
        nor /= np.maximum(np.linalg.norm(nor, axis=1, keepdims=True), 1e-12)
        index = inverse.astype(np.uint32 if len(first) > 65535 else np.uint16)
        p = add(pos, 34962, 5126, 'VEC3', {'min': pos.min(axis=0).tolist(), 'max': pos.max(axis=0).tolist()})
        n = add(nor, 34962, 5126, 'VEC3')
        i = add(index, 34963, 5125 if index.dtype == np.uint32 else 5123, 'SCALAR')
        meshes.setdefault(group, []).append({'attributes': {'POSITION': p, 'NORMAL': n}, 'indices': i, 'material': material_index[key]})

    names = {'base': 'Base', 'figure': 'Turn'}
    mesh_list = [{'name': names[group], 'primitives': meshes[group]} for group in GROUPS if group in meshes]
    nodes = [{'name': 'Statuette', 'children': list(range(1, len(mesh_list) + 1))}]
    nodes += [{'name': mesh['name'], 'mesh': index} for index, mesh in enumerate(mesh_list)]
    used = sorted({ext for key in keys for ext in _material(materials[key]).get('extensions', {})})
    document = {
        'asset': {'version': '2.0', 'generator': 'movix brand/wrapped-statuette/live.py'},
        'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': nodes, 'meshes': mesh_list,
        'materials': [_material(materials[key]) for key in keys],
        'accessors': accessors, 'bufferViews': views, 'buffers': [{'byteLength': len(buffer)}],
    }
    if used:
        document['extensionsUsed'] = used
    text = json.dumps(document, separators=(',', ':')).encode('utf-8')
    text += b' ' * (-len(text) % 4)
    while len(buffer) % 4:
        buffer.append(0)
    with open(path, 'wb') as handle:
        handle.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(buffer)))
        handle.write(struct.pack('<II', len(text), 0x4E4F534A))
        handle.write(text)
        handle.write(struct.pack('<II', len(buffer), 0x004E4942))
        handle.write(buffer)
    return sum(len(m['primitives']) for m in mesh_list)


def _panels():
    """Panneaux du studio, en coordonnées glTF : quatre coins (haut-gauche, haut-droit, bas-droit, bas-gauche),
    force, couleur, et le dégradé vertical (reste, de, à) s'il en a un."""
    out = []
    for obj in S.statuette_objects():
        if obj.get('statuette_part') != 'light':
            continue
        matrix = obj.matrix_world
        corners = [list(_to_gltf(np.array([tuple(matrix @ v.co)]))[0].round(5)) for v in obj.data.vertices]
        material = obj.data.materials[0]
        emit = next(n for n in material.node_tree.nodes if n.type == 'EMISSION')
        ramp = next((n for n in material.node_tree.nodes if n.type == 'MAP_RANGE'), None)
        strength = ramp.inputs['To Max'].default_value if ramp else emit.inputs['Strength'].default_value
        entry = {'name': obj.name.replace(S.NAME + '_Panel_', ''), 'corners': [[float(c) for c in corner] for corner in corners],
                 'strength': round(float(strength), 4), 'color': [round(float(c), 4) for c in emit.inputs['Color'].default_value[:3]]}
        if ramp:
            entry['fade'] = [round(ramp.inputs['To Min'].default_value / strength, 4), ramp.inputs['From Min'].default_value, ramp.inputs['From Max'].default_value]
        out.append(entry)
    return out


def export(scene, ident, out_dir, work_dir=None):
    """Écrit `<id>-raw.glb` (dans `work_dir`, à compresser) et `<id>.json` (dans `out_dir`)."""
    S.show(scene, ident)
    S.apply_kind(scene, 'preview', 0.0)
    bpy.context.view_layer.update()
    work_dir = work_dir or out_dir
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(work_dir, exist_ok=True)
    found, materials = _gather(scene)
    raw = os.path.join(work_dir, f'{ident}-raw.glb')
    primitives = write_glb(raw, found, materials)
    meta = S.meta()
    front = S.PLAQUE_Y - S.PLAQUE_T / 2
    info = {
        'trophy': ident,
        # La caméra des rendus : de face, à `distance` de l'axe et à hauteur `eye` ; l'image (largeur × hauteur px)
        # voit `height / scale` unités dans le plan de l'axe, et son milieu est à la hauteur `middle` (décentrage).
        'camera': {'width': S.WIDTH, 'height': S.HEIGHT, 'scale': S.SCALE, 'distance': S.CAM_D, 'eye': S.CAM_Z, 'middle': S.Z_MID},
        # Coin haut-gauche de la plaque dans l'image rendue : le site en déduit la place de sa composition.
        'plaquePx': meta['plaque'][0],
        # Face avant de la plaque (glTF) : milieu, largeur, hauteur.
        'plaque': {'center': [0.0, round(S.PLAQUE_Z, 5), round(-front, 5)], 'width': S.PLAQUE_W - 2 * S.PLAQUE_BEVEL, 'height': S.PLAQUE_H - 2 * S.PLAQUE_BEVEL},
        'panels': _panels(),
        'exposure': S.EXPOSURE,
    }
    with open(os.path.join(out_dir, f'{ident}.json'), 'w', encoding='utf-8') as handle:
        json.dump(info, handle, ensure_ascii=False, indent=1)
    return f'{raw} : {os.path.getsize(raw)} octets, {primitives} primitives, {len(info["panels"])} panneaux'
