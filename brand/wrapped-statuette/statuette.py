"""Statuettes dorées de la page « Ton profil » du Wrapped (page 3.11).

Le membre reçoit son prix : une cariatide dorée, robe plissée, qui lève un
objet au-dessus de sa tête, sur un socle sombre à gradins dont la plaque est
vide (le site y grave le pseudo en CSS). Le corps est le même pour tous ;
l'objet levé change avec le profil de spectateur : une bobine de film, une
fusée, une couronne… Un trophée par profil (fichiers `t_*.py`, outils dans
`props.py`). Ce sont des formes à nous : ni l'Oscar ni aucun trophée réel.

Ce script tourne dans le Blender ouvert de l'utilisateur, par le MCP
« MCP for Blender ». Il construit tout dans sa propre scène `WR_Statuette`
(toutes ses données sont préfixées `WR_Statuette`, rien d'autre n'est touché)
et rend, même caméra :

- `base` : le socle, sa plaque et le pied doré, sans la figure (elle reste
  là pour son ombre et son reflet, mais la caméra ne la voit pas) ;
- `turn` : la figure seule et son objet, tournés autour de leur axe, dans un
  cadre recadré sur eux. Seule la figure tourne : le socle, la plaque et la
  caméra ne bougent pas, la gravure du site reste donc en place sur toutes
  les images. Deux séries par trophée : 36 vues (5° d'écart) pour les grands
  écrans, 24 vues (7,5°) pour les téléphones, où la planche doit peser moins ;
- `preview` : tout ensemble, pour juger la forme et la lumière ;
- `prop` : le haut de la figure seulement (l'objet et les bras), pour les
  planches d'essai.

Les rendus ont un fond transparent : le site pose la statuette sur sa scène
(faisceau, lueurs) en CSS. L'or reste or ; le socle, presque neutre, est
teinté par le site à la couleur de l'ambiance.

Dans Blender (chaque appel du MCP repart de zéro côté Python) :

    import sys, importlib
    sys.path.insert(0, r'<dépôt movix>\\brand\\wrapped-statuette')
    import statuette; importlib.reload(statuette)
    scene = statuette.reset()    # scène WR_Statuette vide (seules les données WR_Statuette sont effacées)
    statuette.build(scene)       # socle, corps, lumières, caméra et tous les trophées
    out = r'<dépôt movix>\\work\\wrapped-statuette'
    statuette.render(scene, 'base', out)
    statuette.render(scene, 'preview', out, angle=15)           # sert de contrôle à encode.py
    statuette.queue_finals(scene, out)                          # toutes les vues de tous les trophées, en file

La file rend une vue par battement de minuterie : Blender reste joignable, et
`statuette.queue_state()` (ou out/queue.json) dit où elle en est. Compter
1,6 s par vue sur une RTX 5070 Ti (512 passes par pixel, l'or se reflète dans
l'or), soit près d'une heure pour les 32 trophées. Moitié moins de passes
irait deux fois plus vite, mais les reflets fins deviennent flous.

Retoucher un seul objet, sans rien reconstruire d'autre (le nom d'un trophée
est celui de son profil de spectateur ; `reel`, la bobine, est celui par défaut) :

    scene = bpy.data.scenes['WR_Statuette']
    statuette.build_trophy(scene, 'scifi')
    statuette.contact(scene, out, ['scifi'])                    # out/contact/scifi-015.png …
    print(statuette.check(scene, 'scifi'))                      # enveloppe et symétrie
    statuette.queue_finals(scene, out, ['scifi'])               # ses vues finales, dans out/t/scifi/

Puis `python -I brand/wrapped-statuette/encode.py` range les images en
planches et écrit les WebP et statuette.json pour le site.

Repères : X vers la droite de l'image, Y vers le fond (la caméra regarde vers
+Y), Z en haut ; le sol est à z = 0 et l'axe de rotation est l'axe Z. Unité :
la hauteur de la figure (1 ≈ du pied au haut de l'objet).

Pourquoi une demi-rotation suffit : la figure et chaque objet sont
symétriques gauche-droite et avant-arrière, donc identiques à eux-mêmes
tournés de 180°. Sous une lumière fixe, l'image à θ + 180° est exactement
celle à θ : FRAMES images réparties sur un demi-tour couvrent le tour
complet, deux fois plus finement que si l'on rendait 360°.

Pourquoi une caméra décentrée (shift) et pas inclinée : les verticales
restent verticales et la face avant du socle reste parallèle à l'image. La
plaque est donc un rectangle droit, où le texte du site se pose sans
perspective, et le reflet au sol (CSS) est une simple image retournée.
"""
import bisect
import importlib
import json
import math
import os
import shutil
import sys
import time

import bmesh
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOMS = os.path.normpath(os.path.join(HERE, '..', 'wrapped-rooms'))
for folder in (ROOMS, HERE):
    if folder not in sys.path:
        sys.path.insert(0, folder)

import kit  # noqa: E402  (outils communs des salles : matières, boîtes, réglages de rendu)
import props  # noqa: E402  (outils et registre des trophées)

importlib.reload(props)          # le registre repart de zéro à chaque rechargement de ce fichier

NAME = 'WR_Statuette'                # préfixe de toutes nos données, et nom de la scène
PRE = NAME[len(kit.PREFIX):] + '_'   # « Statuette_ » : kit y ajoute lui-même « WR_ »
SEED = 11
# Fichiers d'objets, chargés à la fin de ce fichier. La bobine, elle, est définie ici.
TROPHY_MODULES = ('t_cinema', 't_genres', 't_habits')
DEFAULT_TROPHY = 'reel'

# ─── Image ───────────────────────────────────────────────────────────────────
SCALE = 900.0                    # pixels par unité, dans le plan de l'axe (y = 0)
WIDTH, HEIGHT = 800, 1380        # image entière : socle et figure
SAMPLES = 512                    # la scène est légère : autant de quoi garder l'or stable d'une image à la suivante
EXPOSURE = 0.0
HALF_TURN = 180.0                # la figure est identique à elle-même tournée d'un demi-tour
FRAMES = 36                      # vues du demi-tour, grands écrans : 5° entre deux vues
FRAMES_SMALL = 24                # vues du demi-tour, téléphones : 7,5°

CAM_D = 3.2                      # distance de la caméra à l'axe
CAM_Z = 0.95                     # hauteur de l'œil : le buste de la figure
Z_MID = 0.6275                   # hauteur au milieu de l'image (caméra décentrée, pas inclinée)

# ─── Socle ───────────────────────────────────────────────────────────────────
# Trois gradins (largeur, profondeur, hauteur), du sol vers le haut.
TIERS = ((0.74, 0.62, 0.055), (0.58, 0.46, 0.200), (0.38, 0.30, 0.035))
Z_TIERS = tuple(sum(t[2] for t in TIERS[:i]) for i in range(len(TIERS) + 1))
FOOT = ((0.096, 0.000), (0.096, 0.011), (0.084, 0.015), (0.084, 0.030))   # pied doré : (rayon, hauteur)
Z_FOOT = Z_TIERS[-1]             # dessus du socle
Z_FIG = Z_FOOT + FOOT[-1][1]     # pied de la figure
PLAQUE_W, PLAQUE_H, PLAQUE_T = 0.46, 0.135, 0.008
PLAQUE_Z = Z_TIERS[1] + TIERS[1][2] / 2
PLAQUE_Y = -TIERS[1][1] / 2 - PLAQUE_T / 2     # milieu de l'épaisseur ; la face avant est à PLAQUE_Y - PLAQUE_T / 2
PLAQUE_BEVEL = 0.0025

# ─── Figure (hauteurs depuis son pied) ───────────────────────────────────────
# Silhouette du corps : (hauteur, demi-largeur en x, demi-profondeur en y).
BODY = (
    (0.000, 0.068, 0.068),       # ourlet, évasé sur le pied
    (0.012, 0.064, 0.064),
    (0.040, 0.052, 0.052),
    (0.100, 0.047, 0.047),       # chevilles : le plus fin de la robe
    (0.200, 0.050, 0.047),
    (0.300, 0.058, 0.049),
    (0.372, 0.057, 0.046),       # hanches
    (0.405, 0.050, 0.040),
    (0.432, 0.044, 0.035),       # taille
    (0.500, 0.055, 0.039),
    (0.552, 0.076, 0.043),       # buste
    (0.586, 0.089, 0.042),       # épaules
    (0.606, 0.083, 0.037),
    (0.622, 0.050, 0.029),
    (0.636, 0.027, 0.024),       # cou
    (0.660, 0.021, 0.021),
)
PLEATS = 16                      # plis de la robe (multiple de 4 : la symétrie tient)
PLEAT_DEPTH = 0.085              # creux d'un pli, en part du rayon
PLEAT_FROM, PLEAT_TO = (0.012, 0.045), (0.398, 0.404)   # les plis naissent à l'ourlet et s'arrêtent net sous la ceinture
BELT = (0.404, 0.426, 1.075)     # ceinture : de, à, épaisseur (facteur du rayon)
AROUND = PLEATS * 10             # points par anneau du corps
RING_DZ = 0.004                  # pas des anneaux
HEAD_Z, HEAD_R = 0.692, (0.036, 0.039, 0.046)
REEL_Z, REEL_R = 0.884, 0.135    # centre et rayon de la bobine
REEL_HALF = 0.019                # demi-écart entre les deux flasques
FLANGE_T, FLANGE_BEVEL = 0.006, 0.0012
HOLES, HOLE_R, HOLE_AT, SPINDLE_R = 5, 0.033, 0.079, 0.011
HUB_R, FILM_R = 0.040, 0.066
GRIP = math.radians(25.0)        # les mains tiennent la bobine 25° sous son diamètre horizontal
HAND = (REEL_R * math.cos(GRIP), REEL_Z - REEL_R * math.sin(GRIP))
SHOULDER = (0.078, 0.592)        # départ du bras : (x, z)
ELBOW = (0.160, 0.690)           # point qui écarte le coude, pour la bobine
ARM_R = (0.0235, 0.0130)         # rayon du bras à l'épaule et au poignet
HAND_R = (0.0165, 0.0285, 0.021)  # demi-axes de la main
FIGURE_TOP = REEL_Z + REEL_R     # haut de la bobine : aucun objet ne monte plus haut
# Zone rendue pour la figure (unités autour de l'axe) : assez large pour ses coudes à tout angle.
TURN_HALF_W, TURN_BELOW, TURN_ABOVE = 0.185, 0.012, 0.022
PROP_FROM = 0.545                # bas des vues d'essai (`prop`) : juste sous les épaules


def lin(value):
    """Couleur sRGB (« #rrggbb ») en valeurs linéaires (celles de Blender)."""
    value = value.lstrip('#')
    out = []
    for i in (0, 2, 4):
        c = int(value[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def smoothstep(a, b, x):
    if a == b:
        return 0.0 if x < a else 1.0
    t = min(1.0, max(0.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def spline(xs, ys):
    """Spline cubique naturelle passant par les points : courbure continue,
    donc des reflets sans cassure sur l'or poli."""
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    lower, diag, upper, rhs = [0.0] * n, [1.0] * n, [0.0] * n, [0.0] * n
    for i in range(1, n - 1):
        lower[i], diag[i], upper[i] = h[i - 1], 2 * (h[i - 1] + h[i]), h[i]
        rhs[i] = 3 * ((ys[i + 1] - ys[i]) / h[i] - (ys[i] - ys[i - 1]) / h[i - 1])
    for i in range(1, n):
        w = lower[i] / diag[i - 1]
        diag[i] -= w * upper[i - 1]
        rhs[i] -= w * rhs[i - 1]
    c = [0.0] * n
    c[-1] = rhs[-1] / diag[-1]
    for i in range(n - 2, -1, -1):
        c[i] = (rhs[i] - upper[i] * c[i + 1]) / diag[i]

    def value(x):
        i = max(0, min(n - 2, bisect.bisect_right(xs, x) - 1))
        t = x - xs[i]
        b = (ys[i + 1] - ys[i]) / h[i] - h[i] * (2 * c[i] + c[i + 1]) / 3
        d = (c[i + 1] - c[i]) / (3 * h[i])
        return ys[i] + b * t + c[i] * t * t + d * t ** 3
    return value


# ─── Scène ───────────────────────────────────────────────────────────────────

def reset():
    """Scène `WR_Statuette` vide. N'efface que les données dont le nom commence par WR_Statuette."""
    scene = bpy.data.scenes.get(NAME) or bpy.data.scenes.new(NAME)
    scene.world = None
    scene.camera = None
    for obj in list(bpy.data.objects):
        if obj.name.startswith(NAME):
            bpy.data.objects.remove(obj, do_unlink=True)
    for coll in list(bpy.data.collections):
        if coll.name.startswith(NAME):
            bpy.data.collections.remove(coll)
    for store in (bpy.data.meshes, bpy.data.curves, bpy.data.lights, bpy.data.cameras,
                  bpy.data.materials, bpy.data.node_groups, bpy.data.worlds, bpy.data.images):
        for block in list(store):
            if block.name.startswith(NAME) and block.users == 0:
                store.remove(block)
    return scene


def _collection(name, parent):
    coll = bpy.data.collections.new(name)
    parent.children.link(coll)
    return coll


def _walk(coll):
    for obj in coll.objects:
        yield obj
    for child in coll.children:
        yield from _walk(child)


def statuette_objects():
    root = bpy.data.collections.get(NAME)
    return list(_walk(root)) if root else []


def _object(name, data, coll, part, materials=()):
    """Objet rangé dans notre collection ; `part` dit à quelle passe il appartient."""
    obj = bpy.data.objects.new(f'{NAME}_{name}', data)
    coll.objects.link(obj)
    for material in materials:
        # Deux objets peuvent partager une même forme (les flasques) : la matière n'y va qu'une fois.
        if obj.data.materials.find(material.name) < 0:
            obj.data.materials.append(material)
    obj['statuette_part'] = part
    return obj


def _mesh(name, bm, smooth_angle=35.0):
    mesh = bpy.data.meshes.new(f'{NAME}_{name}')
    bm.to_mesh(mesh)
    bm.free()
    kit.finish_mesh(mesh, smooth_angle)
    return mesh


# ─── Matières ────────────────────────────────────────────────────────────────

def _bsdf(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def _set(node, names, value):
    """Règle la première entrée qui existe (leurs noms changent d'une version de Blender à l'autre)."""
    for name in names:
        if name in node.inputs:
            node.inputs[name].default_value = value
            return True
    return False


def brushed(material, amount=0.75):
    """Métal brossé en rond, autour de l'axe Z de l'objet : les reflets s'étirent en rayons."""
    tree = material.node_tree
    bsdf = _bsdf(material)
    if not _set(bsdf, ('Anisotropic',), amount) or 'Tangent' not in bsdf.inputs:
        return material
    tangent = tree.nodes.new('ShaderNodeTangent')
    tangent.direction_type = 'RADIAL'
    tangent.axis = 'Z'
    tree.links.new(tangent.outputs['Tangent'], bsdf.inputs['Tangent'])
    return material


MATERIALS = ('gold', 'satin', 'dark', 'flange', 'plaque', 'base')


def materials():
    """Les matières de la scène, créées une seule fois (un trophée refait reprend les mêmes)."""
    names = {'gold': 'Gold', 'satin': 'GoldSatin', 'dark': 'GoldDark', 'flange': 'GoldBrushed', 'plaque': 'Plaque', 'base': 'Base'}
    found = {key: bpy.data.materials.get(kit.PREFIX + PRE + name) for key, name in names.items()}
    if all(found.values()):
        return found
    gold = lin('#ffd98a')
    m = {
        # Or poli de la figure : il vit de ce qu'il reflète (les panneaux, le noir du studio).
        'gold': found['gold'] or kit.principled(PRE + 'Gold', gold, rough=0.13, metal=1.0),
        # Or satiné : le film enroulé sur la bobine, les détails qui doivent se détacher sans briller.
        'satin': found['satin'] or kit.principled(PRE + 'GoldSatin', lin('#f2c873'), rough=0.36, metal=1.0),
        # Or bruni : les creux et les parties sombres d'un objet (un écran, une pupille, une rayure sur deux).
        'dark': found['dark'] or kit.principled(PRE + 'GoldDark', lin('#9a6426'), rough=0.40, metal=1.0),
        # Flasques de la bobine : or brossé en rond, comme une pièce tournée.
        'flange': found['flange'] or brushed(kit.principled(PRE + 'GoldBrushed', gold, rough=0.22, metal=1.0), 0.8),
        # Plaque : or mat, lisse, pour que la gravure du site s'y lise.
        'plaque': found['plaque'] or kit.principled(PRE + 'Plaque', lin('#f0c56a'), rough=0.34, metal=1.0),
        # Socle : laque noire satinée, sans teinte ; le site colore ses reflets.
        'base': found['base'] or kit.principled(PRE + 'Base', (0.014, 0.014, 0.015), rough=0.34, spec=0.5, coat=0.35),
    }
    if not found['base']:
        _set(_bsdf(m['base']), ('Coat Roughness',), 0.12)
    return m


def panel(name, center, target, size, strength, coll, color=(1.0, 1.0, 1.0), fade=None):
    """Panneau lumineux (boîte à lumière de studio), tourné vers `target`.
    La caméra ne le voit pas ; l'or, lui, le reflète. Avec `fade` = (reste, de, à),
    sa lumière monte de `reste` (part de la force) à 1 entre les hauteurs `de` et `à`
    du panneau (0 en bas, 1 en haut) : une face plate qui le reflète montre alors
    un dégradé, pas un aplat."""
    material = kit.emissive(PRE + 'Panel_' + name, color, strength)
    centre = Vector(center)
    look = (Vector(target) - centre).normalized()
    side = look.cross(Vector((0, 0, 1)))
    side = Vector((1, 0, 0)) if side.length < 1e-6 else side.normalized()
    up = side.cross(look).normalized()
    half_w, half_h = side * (size[0] / 2), up * (size[1] / 2)
    mesh = bpy.data.meshes.new(f'{NAME}_Panel_{name}')
    mesh.from_pydata([centre - half_w + half_h, centre + half_w + half_h, centre + half_w - half_h, centre - half_w - half_h],
                     [], [(0, 1, 2, 3)])
    if fade is not None:
        uv = mesh.uv_layers.new()
        for loop, value in zip(mesh.loops, ((0, 1), (1, 1), (1, 0), (0, 0))):
            uv.data[loop.index].uv = value
        tree = material.node_tree
        emit = next(n for n in tree.nodes if n.type == 'EMISSION')
        coords = tree.nodes.new('ShaderNodeTexCoord')
        split = tree.nodes.new('ShaderNodeSeparateXYZ')
        ramp = tree.nodes.new('ShaderNodeMapRange')
        ramp.clamp = True
        ramp.inputs['From Min'].default_value = fade[1]
        ramp.inputs['From Max'].default_value = fade[2]
        ramp.inputs['To Min'].default_value = strength * fade[0]
        ramp.inputs['To Max'].default_value = strength
        tree.links.new(coords.outputs['UV'], split.inputs['Vector'])
        tree.links.new(split.outputs['Y'], ramp.inputs['Value'])
        tree.links.new(ramp.outputs['Result'], emit.inputs['Strength'])
    obj = _object('Panel_' + name, mesh, coll, 'light', (material,))
    obj.visible_camera = False
    obj.visible_shadow = False
    return obj


def calm(objs):
    """La lumière principale n'éclaire plus les objets `objs` (liaison de lumière de Cycles) ; le
    reste de la scène, si. Pour les grandes faces plates et polies : voir `props.Trophy.calm`."""
    key = bpy.data.objects.get(NAME + '_Panel_Key')
    linking = getattr(key, 'light_linking', None)
    if key is None or linking is None or not objs:
        return False
    coll = bpy.data.collections.get(NAME + '_Key_Unlit') or bpy.data.collections.new(NAME + '_Key_Unlit')
    for obj in objs:
        if coll.objects.get(obj.name) is None:
            coll.objects.link(obj)
    for child in coll.collection_objects:
        child.light_linking.link_state = 'EXCLUDE'
    linking.receiver_collection = coll
    return True


# ─── Géométrie ───────────────────────────────────────────────────────────────

def lathe_bm(profile, segments=128, axis_z=0.0):
    """Solide de révolution autour de Z : `profile` est une suite de (rayon, hauteur), de bas en haut."""
    bm = bmesh.new()
    rings = []
    for radius, z in profile:
        rings.append([bm.verts.new((radius * math.cos(2 * math.pi * k / segments),
                                    radius * math.sin(2 * math.pi * k / segments), z + axis_z)) for k in range(segments)])
    for a, b in zip(rings, rings[1:]):
        for k in range(segments):
            bm.faces.new((a[k], a[(k + 1) % segments], b[(k + 1) % segments], b[k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    return bm


def body_bm():
    """La robe et le buste : anneaux denses le long d'une silhouette lisse.

    Section en ellipse (large d'épaules, fine de profil) ; de l'ourlet à la
    ceinture, le rayon ondule en PLEATS plis ronds séparés par des creux nets.
    """
    zs = [p[0] for p in BODY]
    half_x = spline(zs, [p[1] for p in BODY])
    half_y = spline(zs, [p[2] for p in BODY])
    top = zs[-1]
    count = round(top / RING_DZ)
    # Anneaux réguliers, plus ceux qui bordent la ceinture : ses deux arêtes sont nettes.
    heights = sorted({round(i * top / count, 5) for i in range(count + 1)}
                     | {BELT[0] - 0.0006, BELT[0] + 0.0006, BELT[1] - 0.0006, BELT[1] + 0.0006})
    bm = bmesh.new()
    rings = []
    for z in heights:
        rx, ry = max(0.004, half_x(z)), max(0.004, half_y(z))
        belt = smoothstep(BELT[0] - 0.0006, BELT[0] + 0.0006, z) - smoothstep(BELT[1] - 0.0006, BELT[1] + 0.0006, z)
        swell = 1 + (BELT[2] - 1) * belt
        depth = PLEAT_DEPTH * smoothstep(PLEAT_FROM[0], PLEAT_FROM[1], z) * (1 - smoothstep(PLEAT_TO[0], PLEAT_TO[1], z))
        ring = []
        for k in range(AROUND):
            phi = 2 * math.pi * k / AROUND
            fold = 1 - depth * (1 - abs(math.cos(PLEATS / 2 * phi)))
            ring.append(bm.verts.new((rx * swell * fold * math.cos(phi), ry * swell * fold * math.sin(phi), z + Z_FIG)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for k in range(AROUND):
            bm.faces.new((a[k], a[(k + 1) % AROUND], b[(k + 1) % AROUND], b[k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    return bm


def elbow_for(grip):
    """Coude ouvert par défaut : celui de la bobine, à la hauteur qui convient à la prise."""
    return (ELBOW[0], SHOULDER[1] + (grip[1] - SHOULDER[1]) * 0.417)


def arm_bm(side, hand=HAND, elbow=ELBOW):
    """Un bras : tube qui s'affine de l'épaule au poignet (`hand`), le long d'un arc dans le plan
    de face ; `elbow` est le point qui écarte le coude. Un bracelet marque le poignet."""
    (x0, z0), (x1, z1), (x2, z2) = SHOULDER, elbow, hand
    steps, around = 44, 32
    bm = bmesh.new()
    rings = []
    for i in range(steps + 1):
        t = i / steps
        x = (1 - t) ** 2 * x0 + 2 * t * (1 - t) * x1 + t * t * x2
        z = (1 - t) ** 2 * z0 + 2 * t * (1 - t) * z1 + t * t * z2
        tangent = Vector((2 * (1 - t) * (x1 - x0) + 2 * t * (x2 - x1), 0.0, 2 * (1 - t) * (z1 - z0) + 2 * t * (z2 - z1))).normalized()
        normal = Vector((tangent.z, 0.0, -tangent.x))
        radius = ARM_R[0] + (ARM_R[1] - ARM_R[0]) * smoothstep(0.0, 1.0, t)
        cuff = smoothstep(0.865, 0.872, t) - smoothstep(0.925, 0.932, t)
        radius *= 1 + 0.26 * cuff
        ring = []
        for k in range(around):
            phi = 2 * math.pi * k / around
            p = Vector((x, 0.0, z)) + normal * (radius * math.cos(phi)) + Vector((0.0, 1.0, 0.0)) * (radius * math.sin(phi))
            ring.append(bm.verts.new((side * p.x, p.y, p.z + Z_FIG)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for k in range(around):
            quad = (a[k], a[(k + 1) % around], b[(k + 1) % around], b[k])
            bm.faces.new(quad if side > 0 else tuple(reversed(quad)))
    bm.faces.new(rings[0] if side < 0 else list(reversed(rings[0])))
    bm.faces.new(rings[-1] if side > 0 else list(reversed(rings[-1])))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def torus_bm(major, minor, segments=128, around=20):
    """Jonc : tore d'axe Z."""
    bm = bmesh.new()
    rings = []
    for i in range(segments):
        a = 2 * math.pi * i / segments
        rings.append([bm.verts.new(((major + minor * math.cos(2 * math.pi * k / around)) * math.cos(a),
                                    (major + minor * math.cos(2 * math.pi * k / around)) * math.sin(a),
                                    minor * math.sin(2 * math.pi * k / around))) for k in range(around)])
    for i in range(segments):
        a, b = rings[i], rings[(i + 1) % segments]
        for k in range(around):
            bm.faces.new((a[k], b[k], b[(k + 1) % around], a[(k + 1) % around]))
    return bm


def ellipsoid_bm(radii, center):
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=64, v_segments=32, radius=1.0)
    bmesh.ops.scale(bm, vec=Vector(radii), verts=bm.verts)
    bmesh.ops.translate(bm, vec=Vector(center), verts=bm.verts)
    return bm


def circle_spline(curve, cx, cy, radius):
    """Cercle de Bézier à quatre points dans le plan de la courbe."""
    k = 0.5522847498 * radius
    spline_ = curve.splines.new('BEZIER')
    spline_.bezier_points.add(3)
    points = ((cx + radius, cy, 0, 1), (cx, cy + radius, -1, 0), (cx - radius, cy, 0, -1), (cx, cy - radius, 1, 0))
    for point, (x, y, tx, ty) in zip(spline_.bezier_points, points):
        point.handle_left_type = point.handle_right_type = 'FREE'
        point.co = (x, y, 0)
        point.handle_left = (x - tx * k, y - ty * k, 0)
        point.handle_right = (x + tx * k, y + ty * k, 0)
    spline_.use_cyclic_u = True
    return spline_


def flange_curve(name):
    """Un flasque de bobine : disque percé de HOLES trous ronds et de son axe, bords adoucis.
    Les trous sont symétriques gauche-droite (l'un d'eux est en haut)."""
    curve = bpy.data.curves.new(f'{NAME}_{name}', 'CURVE')
    curve.dimensions = '2D'
    curve.fill_mode = 'BOTH'
    curve.resolution_u = 32
    curve.extrude = FLANGE_T / 2 - FLANGE_BEVEL
    curve.bevel_depth = FLANGE_BEVEL
    curve.bevel_resolution = 3
    circle_spline(curve, 0, 0, REEL_R)
    circle_spline(curve, 0, 0, SPINDLE_R)
    for k in range(HOLES):
        phi = math.pi / 2 + 2 * math.pi * k / HOLES
        circle_spline(curve, HOLE_AT * math.cos(phi), HOLE_AT * math.sin(phi), HOLE_R)
    return curve


def frame_camera(scene, cam):
    """Caméra de face, à hauteur de buste, sans inclinaison : le cadre est décentré vers le bas (shift)."""
    cam.location = (0.0, -CAM_D, CAM_Z)
    cam.rotation_euler = (math.pi / 2, 0.0, 0.0)
    cam.data.sensor_fit = 'VERTICAL'
    cam.data.sensor_height = 36.0
    visible = HEIGHT / SCALE     # hauteur vue dans le plan de l'axe
    cam.data.lens = cam.data.sensor_height * CAM_D / visible
    cam.data.shift_x = 0.0
    cam.data.shift_y = (Z_MID - CAM_Z) / visible
    cam.data.clip_start, cam.data.clip_end = 0.1, 100.0


# ─── Trophées ────────────────────────────────────────────────────────────────

@props.trophy(DEFAULT_TROPHY, grip=HAND, elbow=ELBOW)
def reel(t):
    """La bobine de film : le trophée d'origine, et celui d'un profil sans objet à lui.
    Deux flasques percés, le moyeu, un peu de film enroulé, l'axe qui dépasse."""
    reel_at = Vector((0.0, 0.0, REEL_Z + Z_FIG))
    flange = flange_curve('Flange')
    flanges = []
    for sy, label in ((-1, 'Front'), (1, 'Back')):
        obj = t.add('Flange' + label, flange, 'flange')
        obj.location = reel_at + Vector((0.0, sy * REEL_HALF, 0.0))
        obj.rotation_euler = (math.pi / 2, 0.0, 0.0)
        flanges.append(obj)
    inner = REEL_HALF - FLANGE_T / 2
    for name, radius, half, material in (('Hub', HUB_R, inner + 0.001, 'gold'), ('Film', FILM_R, inner - 0.0015, 'satin')):
        obj = t.add(name, _mesh(name, lathe_bm([(radius, -half), (radius, half)])), material)
        obj.location = reel_at
        obj.rotation_euler = (math.pi / 2, 0.0, 0.0)
    cap = REEL_HALF + FLANGE_T / 2
    # Un flasque tout plat reflète un aplat : un jonc au bord et un autre autour du moyeu accrochent la lumière.
    for sy, label in ((-1, 'Front'), (1, 'Back')):
        for name, major, minor in (('Rim', REEL_R - 0.0052, 0.0052), ('Collar', 0.0305, 0.0045)):
            ring = t.add(f'{name}{label}', _mesh(f'{name}{label}', torus_bm(major, minor), 60), 'gold')
            ring.location = reel_at + Vector((0.0, sy * (cap - 0.0012), 0.0))
            ring.rotation_euler = (math.pi / 2, 0.0, 0.0)
    spindle = t.add('Spindle', _mesh('Spindle', lathe_bm([(0.019, -cap - 0.004), (0.019, cap + 0.004)])), 'gold')
    spindle.location = reel_at
    spindle.rotation_euler = (math.pi / 2, 0.0, 0.0)
    kit.add_bevel(spindle, 0.003, 3)
    # Un flasque est un miroir plat : quand il renvoie la lumière principale, toute sa face blanchit d'un
    # coup, sur cinq images de suite. Elle ne l'éclaire donc pas ; les autres panneaux lui laissent ses éclats.
    t.calm(*flanges)


def load_trophies():
    """(Re)charge les fichiers d'objets ; un fichier cassé n'empêche pas les autres de servir."""
    for module in TROPHY_MODULES:
        try:
            if module in sys.modules:
                importlib.reload(sys.modules[module])
            else:
                importlib.import_module(module)
        except ModuleNotFoundError as error:
            if error.name != module:
                print(f'TROPHÉES : {module} ignoré ({error})')
        except Exception as error:      # noqa: BLE001  (un fichier en cours d'écriture ne doit rien bloquer)
            print(f'TROPHÉES : {module} ignoré ({type(error).__name__} : {error})')


def trophy_ids():
    """Tous les trophées déclarés, la bobine d'abord, puis dans l'ordre alphabétique."""
    return [DEFAULT_TROPHY] + sorted(ident for ident in props.TROPHIES if ident != DEFAULT_TROPHY)


def trophy_collection(ident):
    return bpy.data.collections.get(f'{NAME}_T_{ident}')


def remove_trophy(ident):
    coll = trophy_collection(ident)
    if coll is None:
        return
    for obj in list(coll.objects):
        data = obj.data
        bpy.data.objects.remove(obj, do_unlink=True)
        if data is not None and data.users == 0:
            (bpy.data.curves if isinstance(data, bpy.types.Curve) else bpy.data.meshes).remove(data)
    bpy.data.collections.remove(coll)


def build_trophy(scene, ident):
    """(Re)construit un trophée : ses deux bras, ses mains et son objet, dans sa collection
    `WR_Statuette_T_<id>`. Le reste de la scène n'est pas touché."""
    spec = props.TROPHIES[ident]
    remove_trophy(ident)
    coll = _collection(f'{NAME}_T_{ident}', bpy.data.collections[NAME + '_Figure'])
    turn = bpy.data.objects[NAME + '_Turn']
    t = props.Trophy(ident, coll, turn, materials(), Z_FIG, NAME)
    grip = spec['grip']
    elbow = spec['elbow'] or elbow_for(grip)
    hand = spec['hand'] or HAND_R
    for side, label in ((-1, 'L'), (1, 'R')):
        t.add('Arm' + label, _mesh(f'T_{ident}_Arm{label}', arm_bm(side, grip, elbow), 50), 'gold')
        t.add('Hand' + label, _mesh(f'T_{ident}_Hand{label}', ellipsoid_bm(hand, (side * (grip[0] + 0.004), 0, grip[1] + Z_FIG + 0.004)), 60), 'gold')
    spec['build'](t)
    calm(t.soft)
    shown = scene.get('statuette_trophy', DEFAULT_TROPHY)
    coll.hide_render = coll.hide_viewport = ident != shown
    return coll


def show(scene, ident):
    """Un seul trophée à la fois : les autres ne sont ni rendus ni affichés."""
    if trophy_collection(ident) is None:
        raise ValueError(f'trophée non construit : {ident}')
    for other in props.TROPHIES:
        coll = trophy_collection(other)
        if coll is not None:
            coll.hide_render = coll.hide_viewport = other != ident
    scene['statuette_trophy'] = ident


def build(scene, trophies=None):
    """Construit le socle, le corps, les panneaux, la caméra et les trophées dans `scene`
    (supposée vide : appeler reset() avant). `trophies` : les trophées à construire (tous par défaut)."""
    started = time.time()
    root = bpy.data.collections.new(NAME)
    scene.collection.children.link(root)
    base = _collection(NAME + '_Base', root)
    figure = _collection(NAME + '_Figure', root)
    lights = _collection(NAME + '_Lights', root)
    m = materials()

    # Studio noir : toute la lumière vient des panneaux.
    world = bpy.data.worlds.new(NAME + '_World')
    background = next(n for n in world.node_tree.nodes if n.type == 'BACKGROUND')
    background.inputs['Color'].default_value = (0.0, 0.0, 0.0, 1)
    background.inputs['Strength'].default_value = 0.0
    scene.world = world

    # ── Socle : trois gradins, la plaque sur la face avant du plus haut des deux grands.
    for index, (w, d, h) in enumerate(TIERS):
        tier = kit.box(f'{PRE}Tier{index}', (w, d, h), (0, 0, Z_TIERS[index] + h / 2), m['base'], bevel=0.006, collection=base)
        tier['statuette_part'] = 'base'
    plaque = kit.box(PRE + 'Plaque', (PLAQUE_W, PLAQUE_T, PLAQUE_H), (0, PLAQUE_Y, PLAQUE_Z), m['plaque'],
                     bevel=PLAQUE_BEVEL, collection=base)
    plaque['statuette_part'] = 'base'
    # Quatre rivets tiennent la plaque.
    for sx in (-1, 1):
        for sz in (-1, 1):
            bm = ellipsoid_bm((0.0055, 0.003, 0.0055), (sx * (PLAQUE_W / 2 - 0.016), PLAQUE_Y - PLAQUE_T / 2, PLAQUE_Z + sz * (PLAQUE_H / 2 - 0.016)))
            _object(f'Rivet{sx}{sz}', _mesh(f'Rivet{sx}{sz}', bm, 60), base, 'base', (m['gold'],))
    # Pied doré de la figure : il ne tourne pas à l'image (il est rond), il reste donc avec le socle.
    foot = _object('Foot', _mesh('Foot', lathe_bm([(r, z + Z_FOOT) for r, z in FOOT])), base, 'base', (m['gold'],))
    kit.add_bevel(foot, 0.0022, 3)

    # ── Figure : tout ce qui tourne est enfant du même axe. Le corps et la tête servent à tous les trophées.
    turn = bpy.data.objects.new(NAME + '_Turn', None)
    figure.objects.link(turn)
    turn['statuette_part'] = 'figure'
    for name, data in (('Body', _mesh('Body', body_bm(), 50)), ('Head', _mesh('Head', ellipsoid_bm(HEAD_R, (0, 0, HEAD_Z + Z_FIG)), 60))):
        _object(name, data, figure, 'figure', (m['gold'],)).parent = turn

    # ── Lumière : des panneaux de studio autour d'un fond noir. L'or reflète
    # leurs formes ; plus il y en a de différentes, plus la rotation scintille.
    aim = (0.0, 0.0, 0.85)
    panel('Front', (0.0, -5.2, 1.4), aim, (4.2, 3.4), 0.95, lights, fade=(0.05, 0.40, 0.74))                       # grand voile derrière la caméra : l'or n'est jamais noir de face
    panel('Key', (-1.75, -2.1, 2.0), aim, (1.3, 1.9), 15.0, lights, (1.0, 0.96, 0.9))   # principale, haut gauche
    panel('Fill', (2.1, -1.3, 0.9), aim, (0.45, 2.3), 7.0, lights)                       # bande verticale à droite
    panel('Top', (0.0, -0.25, 2.75), (0.0, 0.0, 1.0), (1.5, 1.1), 16.0, lights)          # douche du faisceau
    panel('RimL', (-1.35, 1.7, 1.2), aim, (0.32, 2.5), 22.0, lights)                     # contre-jours : ils cernent la silhouette
    panel('RimR', (1.35, 1.7, 1.2), aim, (0.32, 2.5), 22.0, lights)
    panel('Low', (0.0, -2.9, 0.12), (0.0, 0.0, 0.3), (2.4, 0.22), 5.0, lights)           # rase le socle et éclaire la plaque

    data = bpy.data.cameras.new(NAME + '_Cam')
    cam = bpy.data.objects.new(NAME + '_Cam', data)
    root.objects.link(cam)
    frame_camera(scene, cam)
    scene.camera = cam
    settings(scene)

    # ── Les trophées, la bobine montrée d'abord.
    scene['statuette_trophy'] = DEFAULT_TROPHY
    wanted = trophy_ids() if trophies is None else list(trophies)
    failed = []
    for ident in wanted:
        try:
            build_trophy(scene, ident)
        except Exception as error:      # noqa: BLE001  (un objet raté ne doit pas empêcher les autres)
            failed.append(f'{ident} ({type(error).__name__} : {error})')
    # La scène se montre dans la fenêtre de Blender : l'utilisateur voit ce qui se construit.
    for window in bpy.context.window_manager.windows:
        window.scene = scene
        break
    print(f'BUILT {len(statuette_objects())} objets, {len(wanted) - len(failed)} trophées en {time.time() - started:.1f} s'
          + (f' ; ratés : {", ".join(failed)}' if failed else ''))
    return scene


# ─── Rendu ───────────────────────────────────────────────────────────────────

def settings(scene, scale=1.0, samples=SAMPLES):
    """Réglages de rendu ; `scale` et `samples` réduits pour les essais."""
    kit.setup_render(scene, round(WIDTH * scale), round(HEIGHT * scale), samples, EXPOSURE)
    cycles = scene.cycles
    cycles.seed = SEED
    cycles.use_animated_seed = False
    cycles.adaptive_threshold = 0.004
    cycles.max_bounces = 10
    cycles.glossy_bounces = 8       # l'or se reflète dans l'or (bras, objet, plis)
    cycles.filter_width = 1.5
    render = scene.render
    render.film_transparent = True
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGBA'
    render.image_settings.color_depth = '8'
    render.dither_intensity = 0.0   # pas de grain ajouté : il coûterait cher à la planche WebP, qui lisse déjà les dégradés
    render.use_border = False
    render.use_crop_to_border = False


def _px(co):
    """Pixel (x, y depuis le haut) d'un point du monde dans l'image pleine taille (calcul direct :
    caméra de face, décentrée, sans inclinaison)."""
    x, y, z = co
    k = SCALE * CAM_D / (y + CAM_D)
    return [round(WIDTH / 2 + x * k, 2), round(HEIGHT / 2 - (z - CAM_Z) * k - (CAM_Z - Z_MID) * SCALE, 2)]


def turn_box():
    """Zone de l'image rendue pour la figure : [x, y, largeur, hauteur] en pixels entiers."""
    near = CAM_D / (CAM_D - TURN_HALF_W)      # le point le plus proche de la caméra paraît plus grand
    half = math.ceil(TURN_HALF_W * near * SCALE)
    x0, x1 = WIDTH // 2 - half, WIDTH // 2 + half
    y0 = math.floor(_px((0, -TURN_HALF_W, Z_FIG + FIGURE_TOP + TURN_ABOVE))[1])
    y1 = math.ceil(_px((0, -TURN_HALF_W, Z_FIG - TURN_BELOW))[1])
    return [x0, max(0, y0), x1 - x0, min(HEIGHT, y1) - max(0, y0)]


def prop_box():
    """Zone des vues d'essai : le haut de la zone de la figure, de l'objet aux épaules."""
    x, y, w, _ = turn_box()
    return [x, y, w, math.ceil(_px((0, 0, Z_FIG + PROP_FROM))[1]) - y]


def meta():
    """Ce qu'encode.py doit savoir des rendus (pixels de l'image pleine taille)."""
    front = PLAQUE_Y - PLAQUE_T / 2
    inset = PLAQUE_BEVEL
    corners = [(-PLAQUE_W / 2 + inset, PLAQUE_H / 2 - inset), (PLAQUE_W / 2 - inset, PLAQUE_H / 2 - inset),
               (PLAQUE_W / 2 - inset, -PLAQUE_H / 2 + inset), (-PLAQUE_W / 2 + inset, -PLAQUE_H / 2 + inset)]
    return {
        'size': [WIDTH, HEIGHT],
        'scale': SCALE,
        'half_turn': HALF_TURN,
        # Séries de vues : préfixe des fichiers → nombre de vues du demi-tour.
        'series': {'turn': FRAMES, 'turn-sm': FRAMES_SMALL},
        # Les trophées construits : chacun a ses vues dans t/<id>/.
        'trophies': [ident for ident in trophy_ids() if trophy_collection(ident) is not None],
        'default': DEFAULT_TROPHY,
        'turn': turn_box(),
        # Coins de la face plate de la plaque : haut-gauche, haut-droit, bas-droit, bas-gauche.
        'plaque': [_px((x, front, PLAQUE_Z + z)) for x, z in corners],
        # Boîte du pied doré (x0, y0, x1, y1) : l'or que le site ne doit pas teinter avec la laque.
        'foot': [_px((-FOOT[0][0], -FOOT[0][0], Z_FOOT))[0], _px((0, FOOT[-1][0], Z_FIG))[1],
                 _px((FOOT[0][0], -FOOT[0][0], Z_FOOT))[0], _px((0, -FOOT[0][0], Z_FOOT))[1]],
        # Ligne où la face avant du socle touche le sol : l'axe du reflet.
        'ground': _px((0, -TIERS[0][1] / 2, 0))[1],
        # Pied de la figure et haut de l'objet le plus haut, dans l'axe : la hauteur de la figure à l'image.
        'figure': [_px((0, 0, Z_FIG))[1], _px((0, 0, Z_FIG + FIGURE_TOP))[1]],
        'axis': WIDTH / 2,
    }


def write_meta(out_dir):
    path = os.path.join(out_dir, 'statuette-render.json')
    with open(path, 'w', encoding='utf-8') as handle:
        json.dump(meta(), handle, ensure_ascii=False, indent=1)
    return path


def trophy_dir(out_dir, ident):
    """Dossier des vues d'un trophée."""
    return os.path.join(out_dir, 't', ident)


def apply_kind(scene, kind, angle=0.0):
    """Met la scène dans l'état d'une passe : qui la caméra voit, et l'angle de la figure."""
    if kind not in ('base', 'turn', 'preview', 'prop'):
        raise ValueError(f'passe inconnue : {kind}')
    for obj in statuette_objects():
        part = obj.get('statuette_part')
        if part == 'figure':
            obj.visible_camera = kind != 'base'
        elif part == 'base':
            obj.visible_camera = kind not in ('turn', 'prop')
    turn = bpy.data.objects[NAME + '_Turn']
    turn.rotation_euler = (0.0, 0.0, math.radians(angle))
    scene['statuette_kind'] = kind


def _border(scene, box):
    x, y, w, h = box
    render_ = scene.render
    render_.use_border = True
    render_.use_crop_to_border = True
    render_.border_min_x, render_.border_max_x = x / WIDTH, (x + w) / WIDTH
    render_.border_min_y, render_.border_max_y = 1 - (y + h) / HEIGHT, 1 - y / HEIGHT


def _shot(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True, scene=scene.name)
    return path


def shared_view(folder, index, count, prefix):
    """Une vue de la petite série tombe-t-elle sur un angle déjà rendu pour la grande ?
    Son fichier, ou None. (7,5° × 2 = 5° × 3 : une vue sur deux est commune.)"""
    if prefix == 'turn':
        return None
    position = index * FRAMES / count
    if abs(position - round(position)) > 1e-9:
        return None
    path = os.path.join(folder, f'turn-{round(position) % FRAMES:03d}.png')
    return path if os.path.exists(path) else None


def render(scene, kind, out_dir, frames=None, angle=0.0, scale=1.0, samples=SAMPLES, name=None, count=FRAMES, prefix='turn', trophy=None):
    """Rend une passe dans out_dir. `trophy` choisit le trophée montré (sinon celui en cours ;
    le socle se rend toujours avec la bobine, dont il garde l'ombre).

    - `base` → base.png ; `preview` → preview.png (ou `name`), la figure tournée de `angle` ;
      pour un autre trophée que la bobine, l'aperçu va dans t/<id>/ ;
    - `turn` → t/<id>/<prefix>-NNN.png pour chaque numéro de `frames` (par défaut les `count` vues du
      demi-tour : la vue n est la figure tournée de n × 180 / count degrés), recadrée sur la zone de la
      figure (`turn` dans statuette-render.json). Une vue de la petite série déjà rendue pour la grande
      est copiée, pas refaite ;
    - `prop` → contact/<id>-<angle>.png : l'objet et les bras seulement, pour les planches d'essai.
    `scale` et `samples` servent aux essais rapides.
    """
    os.makedirs(out_dir, exist_ok=True)
    if kind == 'base':
        trophy = DEFAULT_TROPHY
    if trophy is not None:
        show(scene, trophy)
    ident = scene.get('statuette_trophy', DEFAULT_TROPHY)
    settings(scene, scale, samples)
    paths = []
    started = time.time()
    if kind == 'turn':
        folder = trophy_dir(out_dir, ident)
        os.makedirs(folder, exist_ok=True)
        _border(scene, turn_box())
        for index in (range(count) if frames is None else frames):
            path = os.path.join(folder, name or f'{prefix}-{index:03d}.png')
            same = shared_view(folder, index, count, prefix)
            if same:
                shutil.copyfile(same, path)
            else:
                apply_kind(scene, 'turn', index * HALF_TURN / count)
                _shot(scene, path)
            paths.append(path)
    elif kind == 'prop':
        folder = os.path.join(out_dir, 'contact')
        os.makedirs(folder, exist_ok=True)
        _border(scene, prop_box())
        apply_kind(scene, 'prop', angle)
        paths.append(_shot(scene, os.path.join(folder, name or f'{ident}-{round(angle):03d}.png')))
    else:
        folder = out_dir if ident == DEFAULT_TROPHY or kind == 'base' else trophy_dir(out_dir, ident)
        os.makedirs(folder, exist_ok=True)
        apply_kind(scene, kind, angle)
        paths.append(_shot(scene, os.path.join(folder, name or f'{kind}.png')))
    scene.render.use_border = False
    scene.render.use_crop_to_border = False
    write_meta(out_dir)
    print(f'RENDERED {kind} [{ident}] × {len(paths)} à {scene.render.resolution_x}x{scene.render.resolution_y}, '
          f'{scene.cycles.samples} éch., en {time.time() - started:.1f} s → {paths[-1]}')
    return paths


def contact(scene, out_dir, idents=None, angles=(15.0, 60.0, 90.0), scale=1.0, samples=96):
    """Vues d'essai de plusieurs trophées : contact/<id>-<angle>.png, l'objet et les bras, sous
    quelques angles. `python -I brand/wrapped-statuette/contact.py` les range ensuite en planche."""
    paths = []
    for ident in (trophy_ids() if idents is None else idents):
        if trophy_collection(ident) is None:
            continue
        for angle in angles:
            paths += render(scene, 'prop', out_dir, angle=angle, scale=scale, samples=samples, trophy=ident)
    return paths


def check(scene, ident):
    """Contrôle d'un trophée : tient-il dans l'enveloppe, et est-il identique à lui-même tourné
    d'un demi-tour ? Renvoie un texte ; « OK » si rien à redire."""
    coll = trophy_collection(ident)
    if coll is None:
        return f'{ident} : non construit'
    reach, low, high = 0.0, 9.0, -9.0
    points = []
    for obj in coll.objects:
        if obj.get('statuette_part') != 'figure' or not isinstance(obj.data, bpy.types.Mesh):
            continue
        place = Matrix.LocRotScale(obj.location, obj.rotation_euler, obj.scale)
        hand = 'Arm' in obj.name or 'Hand' in obj.name
        for vertex in obj.data.vertices:
            co = place @ vertex.co
            reach = max(reach, math.hypot(co.x, co.y))
            if not hand:
                low, high = min(low, co.z - Z_FIG), max(high, co.z - Z_FIG)
                points.append(co)
    notes = []
    if reach > props.REACH + 0.004:
        notes.append(f'dépasse sur le côté : {reach:.3f} > {props.REACH}')
    if high > props.TOP + 0.0005:
        notes.append(f'trop haut : {high:.3f} > {props.TOP}')
    if low < 0.738:
        notes.append(f'descend dans la tête : {low:.3f} < 0.738')
    # Symétrie : chaque sommet doit retrouver un voisin dans l'objet tourné d'un demi-tour.
    # (Les pièces creusées par `cut` sont jugées sur leur forme pleine : regarder aussi les vues.)
    if points:
        from mathutils.kdtree import KDTree
        tree = KDTree(len(points))
        for index, co in enumerate(points):
            tree.insert(co, index)
        tree.balance()
        worst = max(tree.find(Vector((-co.x, -co.y, co.z)))[2] for co in points)
        if worst > 0.004:
            notes.append(f'pas symétrique au demi-tour : écart {worst:.4f}')
    return f'{ident} : ' + (' ; '.join(notes) if notes else f'OK (rayon {reach:.3f}, de {low:.3f} à {high:.3f})')


# ─── File des rendus finaux ──────────────────────────────────────────────────
# Un trophée = 48 rendus d'une à deux secondes. Tous d'un coup bloqueraient Blender (et le MCP)
# près d'une heure : la file rend une vue par battement de minuterie, Blender reste joignable entre deux.

def _queue():
    return bpy.app.driver_namespace.setdefault('wr_statuette_queue', {'jobs': [], 'done': 0, 'total': 0, 'failed': [], 'out': None, 'started': 0.0})


def queue_state():
    state = _queue()
    return {'done': state['done'], 'total': state['total'], 'left': len(state['jobs']), 'failed': state['failed'][-5:],
            'seconds': round(time.time() - state['started'], 1) if state['started'] else 0}


def _queue_tick():
    state = _queue()
    if not state['jobs']:
        return None
    ident, prefix, index, count = state['jobs'].pop(0)
    scene = bpy.data.scenes.get(NAME)
    try:
        render(scene, 'turn', state['out'], frames=[index], count=count, prefix=prefix, trophy=ident)
    except Exception as error:      # noqa: BLE001  (une vue ratée est notée, la file continue)
        state['failed'].append(f'{ident} {prefix}-{index:03d} : {error}')
    state['done'] += 1
    with open(os.path.join(state['out'], 'queue.json'), 'w', encoding='utf-8') as handle:
        json.dump(queue_state(), handle)
    return 0.02 if state['jobs'] else None


def queue_finals(scene, out_dir, idents=None, missing_only=False):
    """Met en file les vues finales (les deux séries) des trophées `idents` (tous par défaut).
    `missing_only` : seulement les fichiers qui manquent. Suivre avec queue_state() ou queue.json."""
    state = _queue()
    jobs = []
    for ident in (trophy_ids() if idents is None else idents):
        if trophy_collection(ident) is None:
            continue
        folder = trophy_dir(out_dir, ident)
        for prefix, count in (('turn', FRAMES), ('turn-sm', FRAMES_SMALL)):
            for index in range(count):
                if not (missing_only and os.path.exists(os.path.join(folder, f'{prefix}-{index:03d}.png'))):
                    jobs.append((ident, prefix, index, count))
    idle = not state['jobs']
    state['jobs'] += jobs
    state['out'] = out_dir
    if idle:
        state.update(done=0, total=len(jobs), failed=[], started=time.time())
        os.makedirs(out_dir, exist_ok=True)
        bpy.app.timers.register(_queue_tick, first_interval=0.1)
    else:
        state['total'] += len(jobs)
    return queue_state()


def queue_stop():
    state = _queue()
    left = len(state['jobs'])
    state['jobs'] = []
    return left


def report(scene):
    """Contrôle du cadrage : compare le calcul direct de `_px` à la projection de Blender."""
    cam = scene.camera
    cam.matrix_world = Matrix.LocRotScale(cam.location, cam.rotation_euler.to_quaternion(), cam.scale)
    settings(scene)
    lines = []
    for label, co in (('sol, avant du socle', (0, -TIERS[0][1] / 2, 0)), ('coin bas du socle', (TIERS[0][0] / 2, -TIERS[0][1] / 2, 0)),
                      ('dessus du socle', (0, 0, Z_FOOT)), ('pied de la figure', (0, 0, Z_FIG)),
                      ('haut de la bobine', (0, 0, Z_FIG + FIGURE_TOP)), ('coin de la plaque', (-PLAQUE_W / 2, PLAQUE_Y - PLAQUE_T / 2, PLAQUE_Z + PLAQUE_H / 2))):
        ndc = world_to_camera_view(scene, cam, Vector(co))
        lines.append(f'{label} : calcul {_px(co)}, Blender [{ndc.x * WIDTH:.2f}, {(1 - ndc.y) * HEIGHT:.2f}]')
    lines.append(f'zone de la figure : {turn_box()} ; méta : {json.dumps(meta())}')
    print('\n'.join(lines))


load_trophies()
