"""Pièces du vidéoclub : page « Ton vidéoclub » du Wrapped (page 3.3).

Le mur d'un vidéoclub de quartier, la nuit : un rayon par genre, d'autant
plus long que le genre a été regardé. Le site assemble les rayons à la
volée (2 à 5 rayons, de longueurs variables) avec trois pièces rendues ici,
toutes avec la même caméra orthographique et la même échelle :

- `shelf` : la planche de bois verni et sa réglette porte-prix, en trois
  morceaux côte à côte, [bout gauche][milieu qui se répète][bout droit],
  avec son ombre douce sur le mur juste dessous (attrape-ombre) ;
- `spines` : 40 boîtes VHS debout, tranche face à la caméra, une par case
  de 32 px ; la bande se répète en x sans couture. Rien que des gris, et
  une pastille d'un blanc pur en haut de chaque tranche : le site multiplie
  la bande par la couleur du néon du rayon, la pastille prend cette couleur ;
- `wall` : un panneau de mur à rainures (slatwall) anthracite, éclairé de
  façon uniforme, qui se répète en x et en y.

Ce script tourne dans le Blender ouvert de l'utilisateur, par le MCP
« MCP for Blender ». Il construit tout dans sa propre scène `WR_Videoclub`
(toutes ses données sont préfixées `WR_Videoclub`, rien d'autre n'est
touché), puis rend une seule image par appel :

    import sys, importlib
    sys.path.insert(0, r'<dépôt movix>\\brand\\wrapped-videoclub')
    import videoclub; importlib.reload(videoclub)
    scene = videoclub.reset()     # scène WR_Videoclub vide (seules les données WR_Videoclub sont effacées)
    videoclub.build(scene)
    out = r'<dépôt movix>\\work\\wrapped-videoclub'
    videoclub.render(scene, 'shelf', out, variant='mid')    # planche sans fin : la partie qui se répète
    videoclub.render(scene, 'shelf', out, variant='ends')   # planche avec ses deux bouts
    videoclub.render(scene, 'spines', out)
    videoclub.render(scene, 'wall', out)

Puis `python -I brand/wrapped-videoclub/encode.py` assemble, vérifie les
raccords et écrit les WebP et videoclub.json pour le site.

Repères (mm dans les calculs, m dans Blender) : X vers la droite de l'image,
Y vers le mur (la caméra regarde vers +Y), Z en haut. La face du mur est le
plan y = 0, le dessus de la planche le plan z = 0, et le bord gauche de
chaque image est en x = 0.

Pourquoi des rendus raccordables : la lumière (un soleil large et un ciel
uniforme, plus un soleil de face presque rasant qui n'éclaire que
l'attrape-ombre sous la planche, pour y faire une ombre courte) ne dépend
pas de x, les textures du bois et du mur sont
périodiques par construction (bruit enroulé sur un cercle ou un tore), et
chaque rendu déborde de MARGIN px tout autour (encode.py rogne) pour que ni
le bord de l'image ni le débruitage ne marquent la couture. Les tranches
sont posées en trois exemplaires de la bande : celle du milieu reçoit les
ombres de ses voisines comme si la bande continuait.
"""
import json
import math
import os
import random
import sys
import time

import bmesh
import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOMS = os.path.normpath(os.path.join(HERE, '..', 'wrapped-rooms'))
if ROOMS not in sys.path:
    sys.path.insert(0, ROOMS)

import kit  # noqa: E402  (outils communs des salles : matières, boîtes, réglages de rendu)

NAME = 'WR_Videoclub'              # préfixe de toutes nos données, et nom de la scène
PRE = NAME[len(kit.PREFIX):] + '_'  # « Videoclub_ » : kit y ajoute lui-même « WR_ »
MM = 0.001                          # un millimètre, en mètres
SEED = 1987

# ─── Caméra et échelle ───────────────────────────────────────────────────────
# Caméra orthographique face au mur, inclinée vers le bas de TILT degrés : on
# voit une fine bande du dessus de la planche et le haut des boîtes. La face
# avant d'une boîte debout (BOX_MM de haut) fait exactement BOX px à l'image.
TILT = 7.0
COS_T = math.cos(math.radians(TILT))
SIN_T = math.sin(math.radians(TILT))
BOX = 240
BOX_MM = 187.0
SCALE = BOX / (BOX_MM * COS_T)      # px par mm dans le plan de l'image
SCALE_V = SCALE * COS_T             # px par mm de hauteur, pour une face verticale
SUPER = 2                           # rendus en double taille ; encode.py les réduit (anticrénelage)
MARGIN = 16                         # px (taille finale) rendus en plus autour de chaque pièce
CAM_DISTANCE = 3000.0               # mm entre la caméra et le plan qui passe par l'origine

# ─── Lumière (la même pour les trois pièces) ─────────────────────────────────
# Néons du plafond : un soleil très étalé, venu du haut et de face, et un ciel
# uniforme plus clair en haut qu'en bas. Ni l'un ni l'autre ne dépend de x.
SUN_ELEVATION = 50.0                # degrés au-dessus de l'horizon, venant de la caméra
SUN_ANGLE = 35.0                    # diamètre apparent : ombres douces
SUN_SHARE = 0.75                    # part du soleil sur une face verticale blanche (le ciel fait le reste)
SKY = (0.10, 0.34)                  # luminance du ciel tout en bas et tout en haut (dégradé)
# Ombre de la planche sur le mur : une lumière de face, presque à hauteur
# d'œil, n'éclaire que l'attrape-ombre du mur de l'étagère (liaison de
# lumière). La planche y laisse une ombre douce qui ne dépasse que de peu sous
# sa tranche, au lieu de la longue traînée du soleil des néons.
WASH_ELEVATION = 6.0
WASH_ANGLE = 12.0
WASH_SHARE = 1.0
SAMPLES = {'shelf': 512, 'spines': 384, 'wall': 256}

# ─── Étagère ─────────────────────────────────────────────────────────────────
SHELF_DEPTH = 260.0
SHELF_THICK = 30.0
NOSE_TOP = 6.0                      # arrondi du bord avant, dessus
NOSE_BOTTOM = 2.5                   # et dessous
BOX_FRONT = -125.0                  # y de la face avant des boîtes (leur dos est à ~20 mm du mur)
SHELF_ENDS = (40, 40)               # px : bouts gauche et droit de shelf.webp
SHELF_TILE = 320                    # px : partie du milieu, qui se répète
SHELF_END_INSET = 14                # px : bout de la planche, depuis le bord de l'image
SHELF_TOP_MARGIN = 3                # px au-dessus de l'arête arrière de la planche
SHELF_SHADOW = 36                   # px gardés sous la planche pour son ombre
LABELS_PER_TILE = 2                 # étiquettes de papier par tuile
LABEL_GAP = 3.0                     # mm entre deux étiquettes
RAIL_INSET = 8.0                    # mm entre le bout de la planche et celui de la réglette
RAIL_CAP = 2.0                      # mm : épaisseur des embouts de la réglette
# Profil de la réglette porte-prix (y, z en mm) : fond, lèvres du bas et du haut.
RAIL_PARTS = (
    ((-261.6, -260.0), (-29.6, -1.4)),
    ((-266.6, -261.6), (-29.6, -27.2)),
    ((-266.6, -265.0), (-27.2, -25.0)),
    ((-266.6, -261.6), (-3.8, -1.4)),
    ((-266.6, -265.0), (-6.0, -3.8)),
)
RAIL_CAP_BOX = ((-267.2, -259.8), (-30.0, -1.0))
PAPER_Y = -263.9                    # plan des étiquettes, entre les lèvres
PAPER_Z = (-25.8, -5.2)
PAPER_LINE = (-20.6, -20.15)        # le fin filet gris de chaque étiquette

# ─── Tranches ────────────────────────────────────────────────────────────────
SPINE_COUNT = 40
SPINE_PITCH = 32                    # px : une case par boîte
SPINE_TOP_MARGIN = 3                # px au-dessus du plus haut dessus de boîte
DOT_FROM_TOP = 12.5                 # mm : milieu de la pastille, sous le haut de la tranche

# ─── Mur ─────────────────────────────────────────────────────────────────────
WALL_PERIOD = 98                    # px : une rainure tous les 98 px (76,4 mm à cette échelle)
WALL_PERIODS = 8                    # hauteur de l'image : 8 périodes
WALL_WIDTH = 768
GROOVE_OPEN = 13.0                  # mm : ouverture de la rainure
GROOVE_DEPTH = 18.0                 # mm : fond de la rainure, sombre (la lumière n'y entre presque pas)
GROOVE_FLANGE = 1.2                 # mm : rebord du profilé alu, de chaque côté
GROOVE_PROUD = 0.4                  # mm : le rebord dépasse un peu de la face

# Matières des boîtes (index dans chaque maillage de boîte).
PAPER, PLASTIC, SILVER, GLOSS, DOT = range(5)
GRAY = {'black': 0.012, 'coal': 0.028, 'dark': 0.065, 'mid': 0.15, 'light': 0.32, 'cream': 0.55, 'paper': 0.68}


def up(y, z):
    """Coordonnée vers le haut de l'image (mm) d'un point de profondeur y et de hauteur z."""
    return y * SIN_T + z * COS_T


# ─── Scène ───────────────────────────────────────────────────────────────────

def reset():
    """Scène `WR_Videoclub` vide. N'efface que les données dont le nom commence par WR_Videoclub."""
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
    coll = bpy.data.collections.new(NAME + '_' + name)
    parent.children.link(coll)
    return coll


def _walk(coll):
    for obj in coll.objects:
        yield obj
    for child in coll.children:
        yield from _walk(child)


def videoclub_objects():
    root = bpy.data.collections.get(NAME)
    return list(_walk(root)) if root else []


def _mesh_object(name, bm, materials, collection, parts):
    """Objet `WR_Videoclub_<name>` fait du bmesh `bm`, visible dans les rendus `parts`."""
    mesh = bpy.data.meshes.new(NAME + '_' + name)
    bm.to_mesh(mesh)
    bm.free()
    for material in materials:
        mesh.materials.append(material)
    obj = bpy.data.objects.new(NAME + '_' + name, mesh)
    collection.objects.link(obj)
    obj['vc_parts'] = parts
    return obj


def _instance(name, mesh, collection, parts):
    obj = bpy.data.objects.new(NAME + '_' + name, mesh)
    collection.objects.link(obj)
    obj['vc_parts'] = parts
    return obj


# ─── Mise en page des pièces (px de l'image finale, sans les marges) ──────────

def layout():
    """Taille, lignes de repère et cadrage de chaque pièce.

    `frame` = (x du bord gauche en mm, coordonnée « haut » du bord du haut en
    mm, largeur px, hauteur px). `stand` (étagère) et `base` (tranches) sont
    la même ligne du monde : l'arête avant du bas des boîtes, posée sur la
    planche ; chaque cadrage la met pile sur une limite de pixel.
    """
    u_base = up(BOX_FRONT, 0.0)
    left, right = SHELF_ENDS
    shelf_w = left + SHELF_TILE + right
    stand = math.ceil(-u_base * SCALE + SHELF_TOP_MARGIN)
    shelf_top = u_base + stand / SCALE
    lowest = min(up(RAIL_CAP_BOX[0][0], RAIL_CAP_BOX[1][0]), up(-SHELF_DEPTH + NOSE_BOTTOM, -SHELF_THICK))
    shelf_h = math.ceil((shelf_top - lowest) * SCALE) + SHELF_SHADOW

    highest = max(up(BOX_FRONT + d['front'] + d['d'], d['h']) for d in spine_designs())
    base = math.ceil((highest - u_base) * SCALE + SPINE_TOP_MARGIN)
    below = math.ceil((u_base - up(-SHELF_DEPTH, 0.0)) * SCALE)
    spines_w = SPINE_COUNT * SPINE_PITCH

    return {
        'shelf': {'frame': (0.0, shelf_top, shelf_w, shelf_h), 'size': [shelf_w, shelf_h],
                  'ends': [left, right], 'tile': SHELF_TILE, 'stand': stand,
                  'plank': [SHELF_END_INSET, shelf_w - SHELF_END_INSET],
                  'plank_bottom': round((shelf_top - lowest) * SCALE, 2)},
        'spines': {'frame': (0.0, u_base + base / SCALE, spines_w, base + below), 'size': [spines_w, base + below],
                   'count': SPINE_COUNT, 'pitch': SPINE_PITCH, 'base': base},
        'wall': {'frame': (0.0, 0.0, WALL_WIDTH, WALL_PERIOD * WALL_PERIODS),
                 'size': [WALL_WIDTH, WALL_PERIOD * WALL_PERIODS], 'period': WALL_PERIOD},
    }


# ─── Boîtes VHS : 40 modèles, toujours les mêmes (graine fixe) ────────────────

def _pick_other(rng, choices, avoid):
    options = [c for c in choices if c not in avoid] or list(choices)
    return rng.choice(options)


def _contrast(rng, body, avoid=()):
    """Un gris qui ressort sur `body` (nom de GRAY)."""
    value = GRAY[body]
    if value < 0.1:
        return _pick_other(rng, ('light', 'cream', 'paper', 'mid'), avoid)
    if value > 0.3:
        return _pick_other(rng, ('black', 'coal', 'dark', 'mid'), avoid)
    return _pick_other(rng, ('black', 'coal', 'cream', 'paper'), avoid)


def _rect(u0, u1, v0, v1, gray, material, layer=1):
    return {'shape': 'rect', 'u': (u0, u1), 'v': (v0, v1), 'gray': GRAY[gray] if isinstance(gray, str) else gray,
            'mat': material, 'layer': layer}


def _words(rng, v0, v1, count):
    """Découpe [v0, v1] en `count` « mots » séparés de petits blancs."""
    if v1 - v0 < 12.0:
        return [(v0, v1)]
    gaps = [rng.uniform(3.2, 5.0) for _ in range(count - 1)]
    weights = [rng.uniform(0.6, 1.4) for _ in range(count)]
    room = v1 - v0 - sum(gaps)
    out, v = [], v0
    for k, weight in enumerate(weights):
        length = room * weight / sum(weights)
        out.append((v, v + length))
        v += length + (gaps[k] if k < len(gaps) else 0.0)
    return out


def _title(rng, lo, hi, v0, v1, gray, material, share=(0.32, 0.5), second=None):
    """Titre écrit le long de la tranche, figuré par une barre étroite coupée en « mots ».

    `second` (un gris) ajoute une deuxième ligne plus fine et plus courte,
    juste à côté, comme un sous-titre ou des noms d'acteurs.
    """
    out = []
    width = (hi - lo) * rng.uniform(*share)
    center = (lo + hi) / 2 + rng.uniform(-0.12, 0.12) * (hi - lo - width)
    if second is not None:
        center -= (hi - lo) * 0.08
    for a, b in _words(rng, v0, v1, rng.choice((1, 2, 2, 3))):
        out.append(_rect(center - width / 2, center + width / 2, a, b, gray, material, 2))
    if second is not None:
        x0 = center + width / 2 + 0.9
        x1 = min(hi - 0.8, x0 + (hi - lo) * rng.uniform(0.1, 0.14))
        length = (v1 - v0) * rng.uniform(0.4, 0.7)
        if x1 - x0 > 0.8:
            for a, b in _words(rng, v0, v0 + length, rng.choice((1, 2))):
                out.append(_rect(x0, x1, a, b, second, material, 2))
    return out


def _printed(rng, w, h, body, material, inset, bottom=0.0, top=None, twotone=False):
    """Tranche imprimée d'un coffret : bande du haut (sous la pastille), titre
    en barre étroite le long de la tranche, bande du bas, filets.

    Que des formes abstraites : aucune lettre, aucun logo, aucune marque.
    """
    top = h if top is None else top
    out = []
    lo, hi = -w / 2 + inset, w / 2 - inset
    head = rng.uniform(22.0, 38.0)
    c_head = _contrast(rng, body)
    out.append(_rect(lo, hi, top - head, top - inset, c_head, material, 2))
    if rng.random() < 0.6:
        out.append(_rect(lo, hi, top - head - 2.4, top - head - 1.5, c_head, material, 2))
    foot = rng.uniform(11.0, 22.0)
    c_foot = rng.choice((c_head, _contrast(rng, body, avoid=(c_head,))))
    out.append(_rect(lo, hi, bottom + inset, bottom + foot, c_foot, material, 2))
    if rng.random() < 0.5:
        out.append(_rect(lo, hi, bottom + foot + 1.5, bottom + foot + 2.3, c_foot, material, 2))
    field = body
    if twotone:
        # Deux tons : le haut de la tranche (sous la bande) prend un autre gris.
        split = rng.uniform(bottom + 70.0, bottom + 120.0)
        field = _contrast(rng, body, avoid=(c_head, c_foot))
        out.append(_rect(lo, hi, split, top - head - (3.2 if rng.random() < 0.5 else 0.0), field, material, 1))
    v0 = bottom + foot + rng.uniform(8.0, 20.0)
    v1 = top - head - rng.uniform(8.0, 18.0)
    c_title = _contrast(rng, field, avoid=(c_head,)) if not twotone else rng.choice((c_head, c_foot))
    second = c_title if rng.random() < 0.35 else None
    out += _title(rng, lo, hi, v0, v1, c_title, material, second=second)
    return out


def _rental(rng, w, h, inset):
    """Étiquette du vidéoclub collée sur la tranche : titre tapé (barre fine)
    et bandeau du magasin, sur papier blanc."""
    out = []
    lo, hi = -w / 2 + inset, w / 2 - inset
    l0 = rng.uniform(24.0, 44.0)
    l1 = l0 + rng.uniform(72.0, 112.0)
    out.append(_rect(lo, hi, l0, l1, rng.choice(('paper', 'cream')), PAPER, 1))
    band = rng.uniform(6.0, 9.0)
    out.append(_rect(lo, hi, l1 - band, l1, rng.choice(('coal', 'dark', 'mid')), PAPER, 2))
    v0, v1 = l0 + rng.uniform(5.0, 10.0), l1 - band - rng.uniform(4.0, 10.0)
    out += _title(rng, lo, hi, v0, v1, rng.choice(('black', 'coal')), PAPER, share=(0.14, 0.22))
    if rng.random() < 0.5:
        a = rng.uniform(l0 + 3.0, l0 + 6.0)
        out.append(_rect(lo + 1.0, hi - 1.0, a, a + 0.5, 0.24, PAPER, 2))
    return out


def spine_designs():
    """Les 40 boîtes de la bande, de gauche à droite.

    Chaque modèle : largeur (px, de 25 à 31), dimensions (mm), avance ou
    recul de la face avant, matière et gris du corps, décors de tranche,
    pastille ronde ou carrée en haut, ouverture du coffret sur le dessus.
    Coffrets en carton (tranche imprimée, parfois en deux tons, ou étiquette
    du magasin), boîtiers en plastique (jaquette sous pochette transparente,
    ou étiquette) et quelques coffrets argentés.
    """
    rng = random.Random(SEED)
    kinds = ['sleeve'] * 22 + ['case'] * 14 + ['silver'] * 4
    rng.shuffle(kinds)
    for i in range(1, len(kinds)):   # pas deux coffrets argentés côte à côte
        if kinds[i] == kinds[i - 1] == 'silver':
            j = next(k for k in range(len(kinds)) if kinds[k] == 'sleeve' and abs(k - i) > 2)
            kinds[i], kinds[j] = kinds[j], kinds[i]
    widths = [rng.choice((25, 26, 27, 27, 28, 28, 28, 29, 29, 30, 31)) for _ in range(SPINE_COUNT)]
    moved = rng.sample(range(SPINE_COUNT), 9)
    designs = []
    previous = None
    for i, kind in enumerate(kinds):
        w = widths[i] / SCALE
        if kind == 'sleeve':
            h, d, bevel = rng.choice((187.0, 187.0, 187.5, 188.0)), 104.0, 0.7
            body = _pick_other(rng, ('black', 'coal', 'dark', 'mid', 'light', 'cream'), (previous,))
            body_mat = PAPER
            roll = rng.random()
            style = 'printed' if roll < 0.55 else 'twotone' if roll < 0.8 else 'rental'
        elif kind == 'case':
            h, d, bevel = rng.choice((190.0, 191.0, 192.0, 193.0, 194.0)), 112.0, 1.6
            body = _pick_other(rng, ('black', 'black', 'black', 'coal', 'cream'), (previous,))
            body_mat = PLASTIC
            style = 'insert' if rng.random() < 0.55 else 'rental'
        else:
            h, d, bevel = 187.0, 104.0, 0.7
            body = 'light'
            body_mat = SILVER
            style = 'silver'
        decals = []
        if style in ('printed', 'twotone'):
            decals += _printed(rng, w, h, body, PAPER, inset=bevel + 0.2, twotone=style == 'twotone')
        elif style == 'rental':
            decals += _rental(rng, w, h, inset=max(1.4, bevel + 0.4))
        elif style == 'insert':
            # Jaquette glissée sous la pochette transparente du boîtier.
            inset = bevel + 0.6
            paper = _pick_other(rng, ('black', 'coal', 'dark', 'mid', 'light', 'cream'), (body,))
            decals.append(_rect(-w / 2 + inset, w / 2 - inset, inset + 1.0, h - inset - 1.0, paper, GLOSS, 1))
            decals += _printed(rng, w - 2 * inset, h, paper, GLOSS, inset=0.0, bottom=inset + 1.0, top=h - inset - 1.0)
        else:
            # Coffret argenté : bandes, filets et titre imprimés en sombre.
            decals += _printed(rng, w, h, body, PAPER, inset=bevel + 0.2)
        # La pastille, toujours en haut et toujours d'un blanc pur.
        round_dot = rng.random() < 0.55
        size = 9.6 if round_dot else 8.6
        size = min(size, w - 2 * bevel - 3.0)
        center = h - DOT_FROM_TOP
        decals.append({'shape': 'disc' if round_dot else 'rect', 'u': (-size / 2, size / 2),
                       'v': (center - size / 2, center + size / 2), 'gray': 1.0, 'mat': DOT, 'layer': 3})
        front = 0.0
        if i in moved:
            front = rng.choice((-1, 1)) * rng.uniform(2.0, 5.0)
        designs.append({
            'index': i, 'kind': kind, 'style': style, 'width': widths[i], 'w': w, 'h': h, 'd': d,
            'front': front, 'bevel': bevel, 'body': GRAY[body], 'body_name': body, 'body_mat': body_mat,
            'decals': decals, 'open_top': kind == 'sleeve' and rng.random() < 0.5,
            'yaw': rng.uniform(-0.35, 0.35),
        })
        previous = body
    return designs


def box_mesh_bm(design):
    """Boîte d'un modèle, face avant (la tranche) en y = 0 et dessous en z = 0.

    Le corps est un pavé aux arêtes arrondies ; les décors sont de fines
    plaques posées juste devant la tranche (0,1 à 0,3 mm), et l'ouverture
    d'un coffret une plaque sombre sur le dessus. La couleur de chaque face
    est dans l'attribut « Col », que lisent les matières des boîtes.
    """
    w, d, h, r = design['w'], design['d'], design['h'], design['bevel']
    bm = bmesh.new()
    col = bm.loops.layers.float_color.new('Col')
    made = bmesh.ops.create_cube(bm, size=1.0)
    verts = made['verts']
    bmesh.ops.scale(bm, vec=Vector((w * MM, d * MM, h * MM)), verts=verts)
    bmesh.ops.translate(bm, vec=Vector((0.0, d / 2 * MM, h / 2 * MM)), verts=verts)
    bmesh.ops.bevel(bm, geom=list(bm.edges) + list(bm.verts), offset=r * MM, segments=4, affect='EDGES',
                    profile=0.5, clamp_overlap=True)
    g = design['body']
    for face in bm.faces:
        face.material_index = design['body_mat']
        face.smooth = False
        for loop in face.loops:
            loop[col] = (g, g, g, 1.0)

    def paint(face, gray, material):
        face.material_index = material
        face.smooth = False
        for loop in face.loops:
            loop[col] = (gray, gray, gray, 1.0)

    for decal in design['decals']:
        y = -0.1 * decal['layer'] * MM
        (u0, u1), (v0, v1) = decal['u'], decal['v']
        if decal['shape'] == 'disc':
            cu, cv, radius = (u0 + u1) / 2, (v0 + v1) / 2, (u1 - u0) / 2
            ring = [bm.verts.new(((cu + radius * math.cos(2 * math.pi * k / 32)) * MM, y,
                                  (cv + radius * math.sin(2 * math.pi * k / 32)) * MM)) for k in range(32)]
            face = bm.faces.new(ring)
        else:
            face = bm.faces.new([bm.verts.new((u * MM, y, v * MM)) for u, v in ((u0, v0), (u1, v0), (u1, v1), (u0, v1))])
        paint(face, decal['gray'], decal['mat'])
    if design['open_top']:
        # Coffret ouvert en haut : on voit le bout noir de la cassette.
        e = 1.3
        z = (h + 0.12) * MM
        face = bm.faces.new([bm.verts.new((x * MM, yy * MM, z)) for x, yy in
                             ((-w / 2 + e, e), (w / 2 - e, e), (w / 2 - e, d - e), (-w / 2 + e, d - e))])
        paint(face, 0.016, PAPER)
    return bm


# ─── Matières ────────────────────────────────────────────────────────────────

def _bsdf(material):
    return next(n for n in material.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')


def _math(tree, operation, a, b=None):
    node = tree.nodes.new('ShaderNodeMath')
    node.operation = operation
    for index, value in enumerate((a, b)):
        if value is None:
            continue
        if isinstance(value, (int, float)):
            node.inputs[index].default_value = value
        else:
            tree.links.new(value, node.inputs[index])
    return node.outputs['Value']


def _combine(tree, x, y, z):
    node = tree.nodes.new('ShaderNodeCombineXYZ')
    for socket, value in zip(node.inputs, (x, y, z)):
        if isinstance(value, (int, float)):
            socket.default_value = value
        else:
            tree.links.new(value, socket)
    return node.outputs['Vector']


def _noise(tree, vector, w=None, detail=3.0, roughness=0.55):
    """Bruit de Perlin de taille 1 ; en 4D si `w` est donné."""
    node = tree.nodes.new('ShaderNodeTexNoise')
    node.noise_dimensions = '4D' if w is not None else '3D'
    node.inputs['Scale'].default_value = 1.0
    node.inputs['Detail'].default_value = detail
    node.inputs['Roughness'].default_value = roughness
    tree.links.new(vector, node.inputs['Vector'])
    if w is not None:
        tree.links.new(w, node.inputs['W'])
    return node.outputs['Fac']


def _ramp(tree, factor, stops):
    node = tree.nodes.new('ShaderNodeValToRGB')
    elements = node.color_ramp.elements
    while len(elements) < len(stops):
        elements.new(0.5)
    for element, (position, color) in zip(elements, stops):
        element.position = position
        element.color = (*color, 1.0)
    tree.links.new(factor, node.inputs['Fac'])
    return node.outputs['Color']


def wood(name, period, x0):
    """Bois verni moyen-foncé (noyer, teck), fil le long de la planche.

    Périodique en x de période `period` (mm) par construction : x est enroulé
    sur un cercle avant de lire le bruit, donc la tuile du milieu de
    l'étagère se raccorde sans couture. Le fil (stries) varie peu le long de
    x et beaucoup en travers : une coupe à n'importe quelle colonne passe
    inaperçue.
    """
    material = kit.principled(PRE + name, (0.09, 0.045, 0.02), rough=0.45, coat=0.12, spec=0.3)
    tree = material.node_tree
    bsdf = _bsdf(material)
    bsdf.inputs['Coat Roughness'].default_value = 0.12
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    phase = _math(tree, 'MULTIPLY', _math(tree, 'SUBTRACT', split.outputs['X'], x0 * MM), 2 * math.pi / (period * MM))
    cos, sin = _math(tree, 'COSINE', phase), _math(tree, 'SINE', phase)
    across = _math(tree, 'ADD', split.outputs['Y'], split.outputs['Z'])   # en travers du fil, dessus et chant

    def torus(radius, per_metre, offset):
        return _combine(tree, _math(tree, 'MULTIPLY', cos, radius), _math(tree, 'MULTIPLY', sin, radius),
                        _math(tree, 'ADD', _math(tree, 'MULTIPLY', across, per_metre), offset))

    streak = _noise(tree, torus(0.9, 1 / 0.004, 3.1), detail=4.0, roughness=0.6)   # stries ~50 × 4 mm
    patch = _noise(tree, torus(0.45, 1 / 0.05, 7.7), detail=2.0, roughness=0.5)    # nuances lentes
    # Veines : lignes fines en travers, ondulées par les stries.
    wave = _math(tree, 'ADD', _math(tree, 'MULTIPLY', across, 2 * math.pi / 0.0032),
                 _math(tree, 'MULTIPLY', streak, 7.0))
    ring = _math(tree, 'POWER', _math(tree, 'ADD', _math(tree, 'MULTIPLY', _math(tree, 'SINE', wave), 0.5), 0.5), 4.0)
    mix = _math(tree, 'ADD', _math(tree, 'MULTIPLY', patch, 0.6), _math(tree, 'MULTIPLY', streak, 0.4))
    color = _ramp(tree, mix, ((0.3, (0.055, 0.022, 0.008)), (0.5, (0.1, 0.044, 0.017)), (0.7, (0.155, 0.072, 0.03))))
    darken = _math(tree, 'SUBTRACT', 1.0, _math(tree, 'MULTIPLY', ring, 0.3))
    scale = tree.nodes.new('ShaderNodeVectorMath')
    scale.operation = 'SCALE'
    tree.links.new(color, scale.inputs[0])
    tree.links.new(darken, scale.inputs['Scale'])
    tree.links.new(scale.outputs['Vector'], bsdf.inputs['Base Color'])
    return material


def melamine(name, period_x, period_z, albedo):
    """Mélaminé anthracite du slatwall, à peine nuancé.

    Le bruit est lu sur un tore (x et z enroulés chacun sur un cercle) :
    périodique en x (`period_x`, mm) et en z (`period_z`, mm), donc l'image
    du mur se raccorde dans les deux sens.
    """
    material = kit.principled(PRE + name, (albedo, albedo, albedo), rough=0.6, spec=0.25)
    tree = material.node_tree
    bsdf = _bsdf(material)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Object'], split.inputs['Vector'])
    ax = _math(tree, 'MULTIPLY', split.outputs['X'], 2 * math.pi / (period_x * MM))
    az = _math(tree, 'MULTIPLY', split.outputs['Z'], 2 * math.pi / (period_z * MM))
    cx, sx = _math(tree, 'COSINE', ax), _math(tree, 'SINE', ax)
    cz, sz = _math(tree, 'COSINE', az), _math(tree, 'SINE', az)

    def tore(r1, r2, shift):
        vector = _combine(tree, _math(tree, 'MULTIPLY', cx, r1), _math(tree, 'MULTIPLY', sx, r1),
                          _math(tree, 'ADD', _math(tree, 'MULTIPLY', cz, r2), shift))
        return _noise(tree, vector, w=_math(tree, 'MULTIPLY', sz, r2), detail=2.0, roughness=0.5)

    broad = tore(1.1, 1.1, 2.3)     # marbrures larges
    fine = tore(7.0, 7.0, 5.9)      # grain fin
    value = _math(tree, 'ADD', _math(tree, 'MULTIPLY', broad, 0.7), _math(tree, 'MULTIPLY', fine, 0.3))
    shade = _math(tree, 'ADD', 1.0, _math(tree, 'MULTIPLY', _math(tree, 'SUBTRACT', value, 0.5), 0.9))
    tint = tree.nodes.new('ShaderNodeVectorMath')
    tint.operation = 'SCALE'
    tint.inputs[0].default_value = (albedo, albedo, albedo)
    tree.links.new(shade, tint.inputs['Scale'])
    tree.links.new(tint.outputs['Vector'], bsdf.inputs['Base Color'])
    return material


def attribute_material(name, rough, metal=0.0, coat=0.0, spec=0.5):
    """Matière des boîtes : couleur lue dans l'attribut « Col » des faces."""
    material = kit.principled(PRE + name, (0.5, 0.5, 0.5), rough=rough, metal=metal, coat=coat, spec=spec)
    tree = material.node_tree
    attribute = tree.nodes.new('ShaderNodeAttribute')
    attribute.attribute_type = 'GEOMETRY'
    attribute.attribute_name = 'Col'
    tree.links.new(attribute.outputs['Color'], _bsdf(material).inputs['Base Color'])
    if coat:
        _bsdf(material).inputs['Coat Roughness'].default_value = 0.06
    return material


def dot_material(name):
    """Pastille d'un blanc pur : 1,0 exactement pour la caméra (255 à l'image),
    papier blanc ordinaire pour la lumière qui rebondit (aucune lueur)."""
    material = bpy.data.materials.new(kit.PREFIX + PRE + name)
    tree = material.node_tree
    for node in list(tree.nodes):
        if node.type != 'OUTPUT_MATERIAL':
            tree.nodes.remove(node)
    output = next(n for n in tree.nodes if n.type == 'OUTPUT_MATERIAL')
    path = tree.nodes.new('ShaderNodeLightPath')
    diffuse = tree.nodes.new('ShaderNodeBsdfDiffuse')
    diffuse.inputs['Color'].default_value = (0.8, 0.8, 0.8, 1.0)
    emit = tree.nodes.new('ShaderNodeEmission')
    emit.inputs['Color'].default_value = (1.0, 1.0, 1.0, 1.0)
    emit.inputs['Strength'].default_value = 1.0
    mix = tree.nodes.new('ShaderNodeMixShader')
    tree.links.new(path.outputs['Is Camera Ray'], mix.inputs['Fac'])
    tree.links.new(diffuse.outputs['BSDF'], mix.inputs[1])
    tree.links.new(emit.outputs['Emission'], mix.inputs[2])
    tree.links.new(mix.outputs['Shader'], output.inputs['Surface'])
    return material


def materials():
    lay = layout()
    m = {}
    m['wood'] = wood('Wood', SHELF_TILE / SCALE, SHELF_ENDS[0] / SCALE)
    m['rail'] = kit.principled(PRE + 'Rail', (0.34, 0.35, 0.36), rough=0.3, coat=0.25, spec=0.5)
    _bsdf(m['rail']).inputs['Coat Roughness'].default_value = 0.05
    m['rail_cap'] = kit.principled(PRE + 'RailCap', (0.30, 0.31, 0.32), rough=0.35, spec=0.5)
    m['paper'] = kit.principled(PRE + 'Paper', (0.56, 0.56, 0.56), rough=0.8, spec=0.3)
    m['paper_line'] = kit.principled(PRE + 'PaperLine', (0.22, 0.22, 0.22), rough=0.8, spec=0.3)
    m['paper_old'] = kit.principled(PRE + 'PaperOld', (0.5, 0.5, 0.5), rough=0.8, spec=0.3)
    m['box_paper'] = attribute_material('BoxPaper', rough=0.55, spec=0.4)
    m['box_plastic'] = attribute_material('BoxPlastic', rough=0.24, coat=0.25, spec=0.5)
    m['box_silver'] = attribute_material('BoxSilver', rough=0.32, metal=0.85)
    m['box_gloss'] = attribute_material('BoxGloss', rough=0.5, coat=0.6, spec=0.4)
    m['box_dot'] = dot_material('BoxDot')
    # Attrape-ombres : gris neutres (la bande des tranches doit rester grise).
    m['catch_wall'] = kit.principled(PRE + 'CatchWall', (0.05, 0.05, 0.05), rough=0.6)
    m['catch_top'] = kit.principled(PRE + 'CatchTop', (0.07, 0.07, 0.07), rough=0.5)
    wall_h = lay['wall']['size'][1]
    m['melamine'] = melamine('Melamine', WALL_WIDTH / SCALE, wall_h / SCALE_V, 0.035)
    m['alu'] = kit.principled(PRE + 'Alu', (0.55, 0.56, 0.57), rough=0.38, metal=0.9)
    m['groove'] = kit.principled(PRE + 'Groove', (0.012, 0.012, 0.012), rough=0.7, spec=0.2)
    return m


# ─── Géométrie ───────────────────────────────────────────────────────────────

def _add_box(bm, xs, ys, zs, material=0):
    """Pavé (bornes en mm) ajouté à `bm`."""
    made = bmesh.ops.create_cube(bm, size=1.0)
    size = Vector((xs[1] - xs[0], ys[1] - ys[0], zs[1] - zs[0])) * MM
    center = Vector(((xs[0] + xs[1]) / 2, (ys[0] + ys[1]) / 2, (zs[0] + zs[1]) / 2)) * MM
    bmesh.ops.scale(bm, vec=size, verts=made['verts'])
    bmesh.ops.translate(bm, vec=center, verts=made['verts'])
    faces = {f for v in made['verts'] for f in v.link_faces}
    for face in faces:
        face.material_index = material
    return faces


def plank_profile():
    """Section de la planche (y, z en mm) : bord avant arrondi dessus et dessous."""
    pts = [(0.0, 0.0)]
    for k in range(9):
        a = math.radians(90 + 90 * k / 8)
        pts.append((-SHELF_DEPTH + NOSE_TOP + NOSE_TOP * math.cos(a), -NOSE_TOP + NOSE_TOP * math.sin(a)))
    for k in range(5):
        a = math.radians(180 + 90 * k / 4)
        pts.append((-SHELF_DEPTH + NOSE_BOTTOM + NOSE_BOTTOM * math.cos(a),
                    -SHELF_THICK + NOSE_BOTTOM + NOSE_BOTTOM * math.sin(a)))
    pts.append((0.0, -SHELF_THICK))
    return pts


def plank_bm(x0, x1):
    """Planche de x0 à x1 (mm), section `plank_profile`, bouts plats."""
    bm = bmesh.new()
    profile = plank_profile()
    a = [bm.verts.new((x0 * MM, y * MM, z * MM)) for y, z in profile]
    b = [bm.verts.new((x1 * MM, y * MM, z * MM)) for y, z in profile]
    n = len(profile)
    for i in range(n):
        j = (i + 1) % n
        bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.faces.new(list(reversed(a)))
    bm.faces.new(b)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    for face in bm.faces:
        face.smooth = True
    return bm


def rail_bm(x0, x1, caps):
    """Réglette porte-prix de x0 à x1 (mm) ; `caps` ajoute un embout à chaque bout."""
    bm = bmesh.new()
    for ys, zs in RAIL_PARTS:
        _add_box(bm, (x0, x1), ys, zs, 0)
    if caps:
        for xs in ((x0 - RAIL_CAP, x0), (x1, x1 + RAIL_CAP)):
            _add_box(bm, xs, *RAIL_CAP_BOX, material=1)
    return bm


def labels_bm(x_min, x_max):
    """Étiquettes de papier blanc vierges dans la réglette, entre x_min et x_max (mm).

    Deux par tuile ; un jour de LABEL_GAP mm est centré sur le début de la
    tuile (colonne L de shelf.webp), si bien qu'une coupe à n'importe quelle
    colonne ressemble à une étiquette qui finit ou qui commence. Chaque
    étiquette porte un fin filet gris, rien d'autre ; une sur deux est d'un
    papier à peine plus jauni (matière 2). Matière 0 : papier, 1 : filet.
    """
    bm = bmesh.new()
    pitch = SHELF_TILE / LABELS_PER_TILE / SCALE
    start = SHELF_ENDS[0] / SCALE
    first = math.floor((x_min - start) / pitch) - 1
    last = math.ceil((x_max - start) / pitch) + 1

    def quad(u0, u1, z0, z1, y, material):
        face = bm.faces.new([bm.verts.new((u * MM, y * MM, z * MM)) for u, z in ((u0, z0), (u1, z0), (u1, z1), (u0, z1))])
        face.material_index = material

    for n in range(first, last):
        u0 = max(x_min, start + n * pitch + LABEL_GAP / 2)
        u1 = min(x_max, start + (n + 1) * pitch - LABEL_GAP / 2)
        if u1 - u0 < 1.0:
            continue
        quad(u0, u1, PAPER_Z[0], PAPER_Z[1], PAPER_Y, 0 if n % 2 == 0 else 2)   # une sur deux, papier un peu jauni
        l0 = max(u0, start + n * pitch + LABEL_GAP / 2 + 2.5)
        l1 = min(u1, start + (n + 1) * pitch - LABEL_GAP / 2 - 2.5)
        if l1 - l0 > 1.0:
            quad(l0, l1, PAPER_LINE[0], PAPER_LINE[1], PAPER_Y - 0.08, 1)
    return bm


def slatwall_bm(x0, x1, rows):
    """Panneau à rainures horizontales, une rainure par période de WALL_PERIOD px.

    Le milieu de chaque rainure tombe sur la ligne 49 + 98 k de l'image du
    mur (bords de l'image au milieu d'une bande pleine). Profil vu de côté :
    face mélaminée, rebord alu, canal alu au fond sombre, rebord alu.
    Matière 0 : mélaminé, 1 : alu, 2 : fond de la rainure. Les faces
    regardent la caméra (−Y).
    """
    bm = bmesh.new()
    pts = []   # (y, z, matière du segment qui part de ce point)
    half = GROOVE_OPEN / 2
    for k in range(rows[0], rows[1]):
        top = -(WALL_PERIOD * k) / SCALE_V
        mid = -(WALL_PERIOD * k + WALL_PERIOD / 2) / SCALE_V
        pts += [(0.0, top, 0), (0.0, mid + half + GROOVE_FLANGE, 1), (-GROOVE_PROUD, mid + half + GROOVE_FLANGE, 1),
                (-GROOVE_PROUD, mid + half, 1), (GROOVE_DEPTH, mid + half, 2), (GROOVE_DEPTH, mid - half, 1),
                (-GROOVE_PROUD, mid - half, 1), (-GROOVE_PROUD, mid - half - GROOVE_FLANGE, 1),
                (0.0, mid - half - GROOVE_FLANGE, 0)]
    pts.append((0.0, -(WALL_PERIOD * rows[1]) / SCALE_V, 0))
    a = [bm.verts.new((x0 * MM, y * MM, z * MM)) for y, z, _ in pts]
    b = [bm.verts.new((x1 * MM, y * MM, z * MM)) for y, z, _ in pts]
    for i in range(len(pts) - 1):
        face = bm.faces.new((a[i + 1], b[i + 1], b[i], a[i]))
        face.material_index = pts[i][2]
        face.smooth = False
    return bm


def plane_bm(xs, ys, zs):
    """Rectangle plat (une des trois bornes est un seul nombre), normale vers la caméra ou le haut."""
    bm = bmesh.new()
    if not isinstance(ys, tuple):   # plan vertical y = ys, face vers −Y
        corners = [(xs[0], ys, zs[0]), (xs[1], ys, zs[0]), (xs[1], ys, zs[1]), (xs[0], ys, zs[1])]
    else:                           # plan horizontal z = zs, face vers +Z
        corners = [(xs[0], ys[0], zs), (xs[1], ys[0], zs), (xs[1], ys[1], zs), (xs[0], ys[1], zs)]
    bm.faces.new([bm.verts.new(Vector(c) * MM) for c in corners])
    return bm


# ─── Construction ────────────────────────────────────────────────────────────

def _world(scene):
    """Ciel uniforme en x, plus clair en haut qu'en bas (dégradé selon la direction)."""
    world = bpy.data.worlds.new(NAME + '_World')
    tree = world.node_tree
    background = next(n for n in tree.nodes if n.type == 'BACKGROUND')
    background.inputs['Color'].default_value = (1.0, 1.0, 1.0, 1.0)
    coords = tree.nodes.new('ShaderNodeTexCoord')
    split = tree.nodes.new('ShaderNodeSeparateXYZ')
    tree.links.new(coords.outputs['Generated'], split.inputs['Vector'])
    remap = tree.nodes.new('ShaderNodeMapRange')
    remap.inputs['From Min'].default_value = -1.0
    remap.inputs['From Max'].default_value = 1.0
    remap.inputs['To Min'].default_value = SKY[0]
    remap.inputs['To Max'].default_value = SKY[1]
    tree.links.new(split.outputs['Z'], remap.inputs['Value'])
    tree.links.new(remap.outputs['Result'], background.inputs['Strength'])
    scene.world = world
    return world


def build(scene):
    """Construit les trois pièces dans `scene` (supposée vide : appeler reset() avant)."""
    started = time.time()
    lay = layout()
    root = bpy.data.collections.new(NAME)
    scene.collection.children.link(root)
    shelf_coll = _collection('Shelf', root)
    spines_coll = _collection('Spines', root)
    wall_coll = _collection('Wall', root)
    catchers = _collection('Catchers', root)
    lights = _collection('Lights', root)
    m = materials()
    _world(scene)

    # ── Étagère : planche sans fin (tuile) et planche à deux bouts (bouts).
    shelf_w = lay['shelf']['size'][0]
    x_left, x_right = SHELF_END_INSET / SCALE, (shelf_w - SHELF_END_INSET) / SCALE
    far = (-1500.0, 2500.0)
    for variant, (x0, x1) in (('mid', far), ('ends', (x_left, x_right))):
        part = f'shelf-{variant}'
        plank = _mesh_object(f'Plank_{variant}', plank_bm(x0, x1), [m['wood']], shelf_coll, part)
        kit.finish_mesh(plank.data, 35)
        if variant == 'ends':
            kit.add_bevel(plank, 1.2 * MM, 2)
        r0, r1 = (x0 + RAIL_INSET + RAIL_CAP, x1 - RAIL_INSET - RAIL_CAP) if variant == 'ends' else far
        _mesh_object(f'Rail_{variant}', rail_bm(r0, r1, variant == 'ends'), [m['rail'], m['rail_cap']], shelf_coll, part)
        _mesh_object(f'Labels_{variant}', labels_bm(r0 + 0.4, r1 - 0.4), [m['paper'], m['paper_line'], m['paper_old']],
                     shelf_coll, part)

    # ── Attrape-ombres. Celui du mur de l'étagère ne reçoit pas le soleil
    # (liaison de lumière) : l'ombre de la planche y reste une ombre douce de
    # contact, au lieu d'une longue traînée qui couvrirait le rayon du dessous.
    wall_shelf = _mesh_object('CatchWallShelf', plane_bm((-2000.0, 3000.0), 0.0, (-1500.0, 600.0)),
                              [m['catch_wall']], catchers, 'shelf-mid,shelf-ends')
    wall_spines = _mesh_object('CatchWallSpines', plane_bm((-2000.0, 3000.0), 0.0, (-1500.0, 800.0)),
                               [m['catch_wall']], catchers, 'spines')
    top = _mesh_object('CatchTop', plane_bm((-2000.0, 3000.0), (-SHELF_DEPTH, 0.0), 0.0),
                       [m['catch_top']], catchers, 'spines')
    for obj in (wall_shelf, wall_spines, top):
        obj.is_shadow_catcher = True

    # ── Tranches : la bande de 40 boîtes, en trois exemplaires côte à côte.
    box_mats = [m['box_paper'], m['box_plastic'], m['box_silver'], m['box_gloss'], m['box_dot']]
    meshes = []
    for design in spine_designs():
        mesh = bpy.data.meshes.new(f'{NAME}_Box{design["index"]:02d}')
        bm = box_mesh_bm(design)
        bm.to_mesh(mesh)
        bm.free()
        for material in box_mats:
            mesh.materials.append(material)
        meshes.append((design, mesh))
    cell = SPINE_PITCH / SCALE
    for copy in (-1, 0, 1):
        for design, mesh in meshes:
            k = copy * SPINE_COUNT + design['index']
            obj = _instance(f'Box{design["index"]:02d}_{copy + 1}', mesh, spines_coll, 'spines')
            obj.location = Vector(((k + 0.5) * cell, BOX_FRONT + design['front'], 0.0)) * MM
            obj.rotation_euler = (0.0, 0.0, math.radians(design['yaw']))
            obj['vc_box'] = design['index']

    # ── Mur à rainures, large et haut assez pour le cadre et ses marges.
    wall_bm = slatwall_bm(-1500.0, 2500.0, (-3, WALL_PERIODS + 3))
    _mesh_object('Slatwall', wall_bm, [m['melamine'], m['alu'], m['groove']], wall_coll, 'wall')

    # ── Lumières : le soleil large des néons, qui n'éclaire pas l'attrape-ombre
    # du mur de l'étagère, et la lumière de face qui n'éclaire que lui.
    e = math.radians(SUN_ELEVATION)
    sun_data = bpy.data.lights.new(NAME + '_Sun', 'SUN')
    sun_data.energy = SUN_SHARE * math.pi / math.cos(e)   # face verticale blanche : SUN_SHARE
    sun_data.angle = math.radians(SUN_ANGLE)
    sun_data.color = (1.0, 1.0, 1.0)
    sun = bpy.data.objects.new(NAME + '_Sun', sun_data)
    lights.objects.link(sun)
    sun.rotation_euler = Vector((0.0, -math.cos(e), math.sin(e))).to_track_quat('Z', 'Y').to_euler()
    no_sun = bpy.data.collections.new(NAME + '_NoSun')
    no_sun.objects.link(wall_shelf)
    for entry in no_sun.collection_objects:
        entry.light_linking.link_state = 'EXCLUDE'
    sun.light_linking.receiver_collection = no_sun
    ew = math.radians(WASH_ELEVATION)
    wash_data = bpy.data.lights.new(NAME + '_Wash', 'SUN')
    wash_data.energy = WASH_SHARE * math.pi / math.cos(ew)
    wash_data.angle = math.radians(WASH_ANGLE)
    wash = bpy.data.objects.new(NAME + '_Wash', wash_data)
    lights.objects.link(wash)
    wash.rotation_euler = Vector((0.0, -math.cos(ew), math.sin(ew))).to_track_quat('Z', 'Y').to_euler()
    only_wall = bpy.data.collections.new(NAME + '_WashReceivers')
    only_wall.objects.link(wall_shelf)
    for entry in only_wall.collection_objects:
        entry.light_linking.link_state = 'INCLUDE'
    wash.light_linking.receiver_collection = only_wall

    # ── Caméra orthographique.
    cam_data = bpy.data.cameras.new(NAME + '_Cam')
    cam_data.type = 'ORTHO'
    cam_data.sensor_fit = 'HORIZONTAL'
    cam_data.clip_start = 0.05
    cam_data.clip_end = 20.0
    cam = bpy.data.objects.new(NAME + '_Cam', cam_data)
    root.objects.link(cam)
    scene.camera = cam
    print(f'BUILT {len(videoclub_objects())} objets en {time.time() - started:.1f} s ; échelle {SCALE:.5f} px/mm ; '
          f'étagère {lay["shelf"]["size"]} (stand {lay["shelf"]["stand"]}), tranches {lay["spines"]["size"]} '
          f'(base {lay["spines"]["base"]}), mur {lay["wall"]["size"]}')
    return scene


# ─── Rendu ───────────────────────────────────────────────────────────────────

def frame_camera(scene, key, scale):
    """Cadre la caméra sur la pièce `key` et ses marges ; renvoie la taille du rendu (px)."""
    part = key.split('-')[0]
    x0, u0, w, h = layout()[part]['frame']
    width, height = w + 2 * MARGIN, h + 2 * MARGIN
    xc = x0 + (width / 2 - MARGIN) / SCALE
    uc = u0 - (height / 2 - MARGIN) / SCALE
    cam = scene.camera
    cam.location = Vector((xc, uc * SIN_T - CAM_DISTANCE * COS_T, uc * COS_T + CAM_DISTANCE * SIN_T)) * MM
    cam.rotation_euler = (math.radians(90.0 - TILT), 0.0, 0.0)
    cam.data.type = 'ORTHO'
    cam.data.sensor_fit = 'HORIZONTAL'
    cam.data.ortho_scale = width / SCALE * MM
    cam.data.shift_x = cam.data.shift_y = 0.0
    return width * scale, height * scale


def settings(scene, key, scale, samples):
    width, height = frame_camera(scene, key, scale)
    kit.setup_render(scene, width, height, samples)
    cycles = scene.cycles
    cycles.seed = SEED
    cycles.use_animated_seed = False
    cycles.adaptive_threshold = 0.005
    cycles.filter_width = 1.5
    render = scene.render
    render.film_transparent = key != 'wall'
    render.use_border = False
    render.dither_intensity = 0.0
    render.image_settings.file_format = 'PNG'
    render.image_settings.color_mode = 'RGB' if key == 'wall' else 'RGBA'
    render.image_settings.color_depth = '8'
    view = scene.view_settings
    view.view_transform = 'Standard'
    view.look = 'None'
    view.exposure = 0.0
    view.gamma = 1.0
    view.use_curve_mapping = False
    scene.display_settings.display_device = 'sRGB'


def render(scene, part, out_dir, variant=None, scale=SUPER, samples=None, name=None):
    """Rend une pièce dans out_dir/<pièce>.png (`shelf` demande `variant` = 'mid' ou 'ends').

    Le rendu est en `scale` fois la taille finale, marges comprises ; il est
    accompagné de videoclub-render.json (mise en page, échelle, marges) que
    lit encode.py. `samples` et `name` servent aux essais.
    """
    if part not in ('shelf', 'spines', 'wall'):
        raise ValueError(f'pièce inconnue : {part}')
    if part == 'shelf' and variant not in ('mid', 'ends'):
        raise ValueError("l'étagère se rend en deux fois : variant='mid' puis variant='ends'")
    key = f'shelf-{variant}' if part == 'shelf' else part
    os.makedirs(out_dir, exist_ok=True)
    for obj in videoclub_objects():
        parts = obj.get('vc_parts')
        if parts is not None:
            obj.hide_render = key not in parts.split(',')
    samples = samples or SAMPLES[part]
    settings(scene, key, scale, samples)
    path = os.path.join(out_dir, name or f'{key}.png')
    scene.render.filepath = path
    started = time.time()
    bpy.ops.render.render(write_still=True, scene=scene.name)
    elapsed = time.time() - started

    meta_path = os.path.join(out_dir, 'videoclub-render.json')
    lay = layout()
    meta = {'scale': SCALE, 'tilt': TILT, 'box': BOX, 'margin': MARGIN, 'renders': {}}
    if os.path.exists(meta_path):
        with open(meta_path, encoding='utf-8') as handle:
            meta['renders'] = json.load(handle).get('renders', {})
    meta['layout'] = {k: {kk: vv for kk, vv in v.items() if kk != 'frame'} for k, v in lay.items()}
    meta['renders'][os.path.basename(path)] = {'part': key, 'super': scale, 'samples': samples,
                                               'size': [scene.render.resolution_x, scene.render.resolution_y],
                                               'seconds': round(elapsed, 1)}
    with open(meta_path, 'w', encoding='utf-8') as handle:
        json.dump(meta, handle, ensure_ascii=False, indent=1)
    print(f'RENDERED {key} {scene.render.resolution_x}x{scene.render.resolution_y} {samples} éch. '
          f'en {elapsed:.1f} s → {path}')
    return path
