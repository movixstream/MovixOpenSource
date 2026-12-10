"""Pièces 3D du thème Noël, en px CSS de l'image (voir sprite.py).

Sapin (aiguilles en goupillon, rameaux, branches plates, guirlande), fil et
ampoules, boules, baies, houx, pommes de pin, cadeaux, sucre d'orge, neige.
Le hasard est fixé par des graines : un même appel redonne le même dessin.
"""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

from sprite import bn, deco, tag

TAU = math.tau
GOLDEN = math.radians(137.508)


# --- Outils -----------------------------------------------------------------

def v3(x, y, z):
    return Vector((x, y, z))


def css(x, y, depth=0.0):
    """Point (x, y) du CSS de l'image, à la profondeur `depth` (vers le fond si positive)."""
    return Vector((x, depth, -y))


def bent_path(start, direction, length, bend=(0.0, 0.0, 0.0), steps=6):
    """Tige droite qui s'infléchit peu à peu vers `bend` (gravité, courbure)."""
    d = Vector(direction).normalized()
    bend = Vector(bend)
    start = Vector(start)
    return [start + d * (length * k / steps) + bend * (length * (k / steps) ** 2) for k in range(steps + 1)]


def sag_path(a, b, sag, n=24):
    """Fil tendu de a à b qui pend de `sag` en son milieu (en Z)."""
    a, b = Vector(a), Vector(b)
    return [a.lerp(b, k / n) - Vector((0, 0, sag * math.sin(math.pi * k / n))) for k in range(n + 1)]


def along(path, every, first=0.0):
    """Points tous les `every` px le long de path, à partir de l'abscisse `first` : [(abscisse, point, tangente)]."""
    path = [Vector(p) for p in path]
    out = []
    acc = 0.0
    target = first
    for a, b in zip(path, path[1:]):
        seg = (b - a).length
        while seg > 0 and target <= acc + seg:
            out.append((target, a.lerp(b, (target - acc) / seg), (b - a).normalized()))
            target += every
        acc += seg
    return out, acc


def point_at(path, fraction):
    """Point et tangente à une fraction de la longueur de path."""
    total = total_length(path)
    samples, _ = along(path, total, fraction * total)
    if samples:
        return samples[0][1], samples[0][2]
    return Vector(path[-1]), (Vector(path[-1]) - Vector(path[-2])).normalized()


def total_length(path):
    return sum((Vector(b) - Vector(a)).length for a, b in zip(path, path[1:]))


def obj(name, bm, materials, layer=None, glow=None, smooth=False):
    ob = bn.add(name, bn.mesh_from_bmesh(name, bm, materials, smooth=smooth))
    return tag(ob, layer, glow)


# --- Matériaux --------------------------------------------------------------

NEEDLE_DARK, NEEDLE_MID, NEEDLE_LIGHT, NEEDLE_FROST = range(4)


def needle_materials():
    return [
        bn.principled("NoelThemeNeedleDark", "#134A28", Roughness=0.5, Specular_IOR_Level=0.45),
        bn.principled("NoelThemeNeedle", "#22733C", Roughness=0.45, Specular_IOR_Level=0.5),
        bn.principled("NoelThemeNeedleLight", "#3F9E55", Roughness=0.42, Specular_IOR_Level=0.5),
        bn.snow_material("NoelThemeFrost", sparkle=True),
    ]


def needle_tone(rnd, d, frost):
    """Teinte d'une aiguille ; la neige reste sur celles qui pointent vers le haut."""
    if d.z > 0.3 and rnd.random() < frost:
        return NEEDLE_FROST
    r = rnd.random()
    return NEEDLE_DARK if r < 0.34 else (NEEDLE_MID if r < 0.78 else NEEDLE_LIGHT)


def wood_material():
    return bn.principled("NoelThemeWood", "#3B2414", Roughness=0.7)


def plastic_material(name="NoelThemeWire", color="#0D2315"):
    return bn.principled(name, color, Roughness=0.42, Specular_IOR_Level=0.6, Coat_Weight=0.3)


def bulb_glass(name="NoelThemeBulb", core="#FFE7A0", mid="#FFA526", edge="#B8400A", strength=2.4):
    """Verre d'ampoule allumée : cœur presque blanc, ambre autour, bords
    orangés plus sombres, vernis brillant. L'émission reste modérée : le
    halo vient de encode.py, et le rendu ne délave pas la couleur."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    nt = bn._fresh_tree(mat)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = bn.srgb("#7A3A0C")
    bsdf.inputs["Roughness"].default_value = 0.1
    bsdf.inputs["Coat Weight"].default_value = 1.0
    bsdf.inputs["Coat Roughness"].default_value = 0.02
    layer = nt.nodes.new("ShaderNodeLayerWeight")
    layer.inputs["Blend"].default_value = 0.4
    tint = nt.nodes.new("ShaderNodeValToRGB")
    els = tint.color_ramp.elements
    els[0].position = 0.0
    els[0].color = bn.srgb(core)
    els[1].position = 1.0
    els[1].color = bn.srgb(edge)
    middle = els.new(0.3)
    middle.color = bn.srgb(mid)
    nt.links.new(layer.outputs["Facing"], tint.inputs["Fac"])
    nt.links.new(tint.outputs["Color"], bsdf.inputs["Emission Color"])
    inv = nt.nodes.new("ShaderNodeMath")
    inv.operation = "SUBTRACT"
    inv.inputs[0].default_value = 1.0
    sq = nt.nodes.new("ShaderNodeMath")
    sq.operation = "POWER"
    sq.inputs[1].default_value = 2.0
    ramp = nt.nodes.new("ShaderNodeMath")
    ramp.operation = "MULTIPLY_ADD"
    ramp.inputs[1].default_value = 0.75
    ramp.inputs[2].default_value = 0.25
    gain = nt.nodes.new("ShaderNodeMath")
    gain.operation = "MULTIPLY"
    gain.inputs[1].default_value = strength
    nt.links.new(layer.outputs["Facing"], inv.inputs[1])
    nt.links.new(inv.outputs[0], sq.inputs[0])
    nt.links.new(sq.outputs[0], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], gain.inputs[0])
    nt.links.new(gain.outputs[0], bsdf.inputs["Emission Strength"])
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def gold_material(name="NoelThemeGold", color="#D9A441", roughness=0.24):
    return bn.principled(name, color, Metallic=1.0, Roughness=roughness)


def glossy(name, color, metallic=0.3, roughness=0.12):
    return bn.principled(name, color, Metallic=metallic, Roughness=roughness, Coat_Weight=1.0, Coat_Roughness=0.03)


def satin(name, color, metallic=0.0):
    """Ruban de satin sans liseré (bandes des cadeaux)."""
    return bn.principled(name, color, Metallic=metallic, Roughness=0.3, Sheen_Weight=0.6, Anisotropic=0.6,
                         Coat_Weight=0.2)


# --- Sapin ------------------------------------------------------------------

def brush(bm, pts, rnd, length=(7.0, 11.0), width=0.45, per_px=2.6, lean=(0.5, 0.95), taper=0.5, frost=0.3,
          sag=0.0):
    """Rameau en goupillon : aiguilles en spirale autour d'une tige, plus
    courtes vers la pointe, couchées vers l'avant."""
    samples, total = deco.resample([Vector(p) for p in pts], 1.0 / per_px)
    if not samples or total <= 0:
        return
    for i, (s, p, t) in enumerate(samples):
        if t.length < 1e-6:
            continue
        u = s / total
        a = i * GOLDEN + rnd.uniform(-0.35, 0.35)
        _, n1, n2 = deco.frame_from(t)
        radial = n1 * math.cos(a) + n2 * math.sin(a)
        b = rnd.uniform(*lean)
        d = radial * math.cos(b) + t * math.sin(b)
        if sag:
            d = d + Vector((0.0, 0.0, -sag))
        d.normalize()
        size = rnd.uniform(*length) * (1.0 - taper * u ** 2)
        base = p + radial * 0.3
        deco.needle(bm, base, base + d * size, width, needle_tone(rnd, d, frost))


def fir_branch(bm, rnd, start, direction, length, plane=(0.0, -1.0, 0.0), twig=0.42, gap=7.0,
               needle=(8.0, 12.0), frost=0.3, droop=0.12, width=0.5, profile=None, up=1.0):
    """Branche de sapin plate : une tige maîtresse et ses rameaux en épi,
    étalés dans le plan dont `plane` est la normale (face à la caméra).
    `profile(u)` donne la longueur des rameaux le long de la branche (u de 0
    à 1 ; par défaut, plus longs à la base) ; `up` raccourcit ceux qui
    montent (bouquet qui s'étale vers le bas). Rend la tige maîtresse (pour
    y poser de la neige)."""
    d = Vector(direction).normalized()
    plane = Vector(plane).normalized()
    side = plane.cross(d)
    if side.length < 1e-6:
        side = d.orthogonal()
    side.normalize()
    main = bent_path(start, d, length, (0.0, 0.0, -droop))
    brush(bm, main, rnd, length=needle, frost=frost, width=width)
    samples, total = deco.resample(main, gap)
    for k, (s, p, t) in enumerate(samples[1:-1], start=1):
        u = s / total
        sgn = 1 if k % 2 else -1
        shape = profile(u) if profile else 1.0 - 0.7 * u
        tl = length * twig * shape * rnd.uniform(0.8, 1.15)
        if tl < 5.0:
            continue
        td = (t * 0.6 + side * sgn * 0.8 + plane * rnd.uniform(-0.3, 0.12)
              + Vector((0.0, 0.0, rnd.uniform(-0.12, 0.12)))).normalized()
        if up != 1.0 and td.z > 0.15:
            tl *= up
            if tl < 5.0:
                continue
        brush(bm, bent_path(p, td, tl, (0.0, 0.0, -droop * 0.7), steps=4), rnd,
              length=(needle[0] * 0.82, needle[1] * 0.82), frost=frost, width=width * 0.9)
    return main


def night_needle_materials():
    """Aiguilles des sapins du fond : vert bleu de nuit, que la lune teinte
    de bleu (comme l'ancien dessin) ; la neige, elle, ressort."""
    return [
        bn.principled("NoelThemeNightNeedleDark", "#142C3D", Roughness=0.55, Specular_IOR_Level=0.4),
        bn.principled("NoelThemeNightNeedle", "#244C68", Roughness=0.5, Specular_IOR_Level=0.45),
        bn.principled("NoelThemeNightNeedleLight", "#3A6A86", Roughness=0.48, Specular_IOR_Level=0.45),
        bn.snow_material("NoelThemeFrost", sparkle=True),
    ]


def fir_tree(bm, rnd, x, base, h, depth=0.0, reach=0.225, density=1.0, needle=(7.0, 10.5), frost=0.06,
             gap=5.0, half=None, min_branch=3.5):
    """Sapin vu de face, pied en (x, base) (px CSS), hauteur h : étages de
    branches plates tout autour du tronc, qui plongent puis se relèvent au
    bout, plus longues vers le bas (un cône fin en haut), d'une longueur qui
    varie d'un étage à l'autre (bord dentelé), et une flèche droite.
    `density` règle le nombre d'étages ; `half` borne la demi-largeur vue de
    face (cadre de l'image) ; `min_branch` : branches plus courtes omises
    (plus petit pour les petits sapins, sinon leur cime reste nue). Rend
    [(tige maîtresse, longueur)] pour la neige."""
    top = base - h
    crown_bottom = base - h * 0.07
    reach_px = h * reach
    tiers = max(7, round(h / 11.5 * density))
    stems = []
    for i in range(tiers):
        t = min(1.0, max(0.0, (i + 0.55 + (rnd.random() - 0.5) * 0.45) / tiers))
        y = top + h * 0.025 + (crown_bottom - top - h * 0.025) * t
        span = reach_px * (0.06 + 0.94 * t ** 1.05) * rnd.uniform(0.88, 1.12)
        n = 5 + round(t * 4) + (1 if rnd.random() < 0.5 else 0)
        az0 = rnd.random() * TAU
        for k in range(n):
            az = az0 + (k + (rnd.random() - 0.5) * 0.55) * TAU / n
            length = span * (0.72 + rnd.random() * 0.4)
            if half:
                # Pointe (et ses aiguilles) dans le cadre, sans bord droit.
                room = (half - needle[1] * 1.3) / (0.92 * max(0.25, abs(math.cos(az))))
                length = min(length, room * rnd.uniform(0.9, 1.0))
            if length < min_branch:
                continue
            out = Vector((math.cos(az), math.sin(az), 0.0))
            d = out + Vector((0.0, 0.0, -0.5 - 0.14 * t + rnd.uniform(-0.12, 0.12)))
            start = css(x, y + (rnd.random() - 0.5) * h * 0.022, depth) + out * h * 0.01
            main = fir_branch(bm, rnd, start, d, length, plane=(0.0, 0.0, 1.0), twig=0.4, gap=gap, needle=needle,
                              frost=frost, droop=-0.36 + rnd.uniform(-0.1, 0.1), width=0.5)
            stems.append((main, length))
    leader = bent_path(css(x, top + h * 0.06, depth), (0.0, 0.0, 1.0), h * 0.06, steps=4)
    # Pointe en petit cône : aiguilles longues au pied, très courtes au bout.
    brush(bm, leader, rnd, length=(needle[0] * 0.9, needle[1] * 0.9), frost=frost, width=0.45, lean=(0.25, 0.7),
          taper=0.85)
    return stems


def fir_trunk(name, x, base, h, depth=0.0, layer=None):
    """Tronc du sapin : un cône brun sombre, du pied à la flèche (à peine visible entre les branches)."""
    bm = bmesh.new()
    geom = bmesh.ops.create_cone(bm, cap_ends=True, segments=12, radius1=h * 0.013, radius2=h * 0.002,
                                 depth=h * 0.92)
    bmesh.ops.translate(bm, verts=geom["verts"], vec=css(x, base - h * 0.46, depth))
    return obj(name, bm, [bn.principled("NoelThemeNightBark", "#140D09", Roughness=0.8)], layer=layer)


# Rayon visible d'un élément de metaball / son rayon (seuil 0.6, raideur 1.4).
META_K = 0.5


def fir_snow(stems, rnd, box=None, needle=8.75, cover=0.92, thick=(1.7, 3.0), min_length=10.0):
    """Neige couchée sur le dessus des branches : des paquets plats, étirés
    dans le sens de la branche, qui se touchent en un bourrelet plus mince
    vers la pointe, posés sur les aiguilles. Tailles visibles en px CSS.
    `cover` : part des branches enneigées ; `box` : (x0, x1) que la neige
    ne dépasse pas ; `thick` : demi-épaisseur visible (mini, maxi) ;
    `min_length` : branches plus courtes laissées nues."""
    blobs = []
    up = Vector((0.0, 0.0, 1.0))
    for path, length in stems:
        if length < min_length or rnd.random() > cover:
            continue
        count = max(2, min(7, round(length / 15.0)))
        step = 0.72 * length / (count - 1)
        for j in range(count):
            u = 0.12 + 0.72 * (j + rnd.uniform(-0.15, 0.15)) / (count - 1)
            p, tangent = point_at(path, u)
            xa = tangent.normalized()
            ya = up.cross(xa)
            if ya.length < 1e-6:
                continue
            ya.normalize()
            za = xa.cross(ya)
            ht = min(thick[1], max(thick[0], length * 0.032)) * (1.0 - 0.4 * u) * rnd.uniform(0.8, 1.2)
            hw = ht * rnd.uniform(2.0, 2.8)
            hl = max(step * 0.7, hw * 1.2)
            c = p + za * (needle * 0.42 + ht)
            if box and not (box[0] + hl + 2.0 < c.x < box[1] - hl - 2.0):
                continue
            rot = Matrix((xa, ya, za)).transposed().to_quaternion()
            blobs.append((c, hw / META_K, (hl / hw, 1.0, ht / hw), rot))
    return blobs


# --- Rien de coupé au bord de l'image -----------------------------------------
# Une aiguille qui dépasse du cadre de l'image y serait tranchée net : le
# bord du dessin deviendrait une ligne droite. Les branches sont donc
# raccourcies jusqu'à tenir dans le cadre, et les aiguilles qui dépassent
# encore sont retirées entières (le bord reste fait de pointes).

def inside(bm, box):
    """Tous les sommets de `bm` sont dans `box` = (x0, y0, x1, y1), en px CSS de l'image."""
    x0, y0, x1, y1 = box
    return all(x0 <= v.co.x <= x1 and y0 <= -v.co.z <= y1 for v in bm.verts)


def trim_needles(bm, box):
    """Retire les aiguilles entières qui sortent de `box`. `bm` ne doit
    contenir que des aiguilles (deco.needle : 4 sommets chacune, créés à la
    suite) et n'avoir encore rien perdu. Rend le nombre d'aiguilles retirées."""
    x0, y0, x1, y1 = box
    bm.verts.ensure_lookup_table()
    verts = bm.verts
    doomed = []
    for i in range(0, len(verts) - 3, 4):
        needle_verts = [verts[i + j] for j in range(4)]
        if not all(x0 <= v.co.x <= x1 and y0 <= -v.co.z <= y1 for v in needle_verts):
            doomed.extend(needle_verts)
    if doomed:
        bmesh.ops.delete(bm, geom=doomed, context="VERTS")
    return len(doomed) // 4


def append_bmesh(bm, part):
    """Ajoute la géométrie de `part` (matériaux compris) à `bm`, puis libère `part`."""
    me = bpy.data.meshes.new("_NoelThemePart")
    part.to_mesh(me)
    part.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def fitted_branch(bm, seed, box, start, direction, length, shrink=0.93, tries=14, **kw):
    """Branche de sapin (fir_branch) raccourcie jusqu'à tenir dans `box`,
    puis ajoutée à `bm`. Rend (tige maîtresse, longueur gardée)."""
    for attempt in range(tries + 1):
        part = bmesh.new()
        main = fir_branch(part, random.Random(seed), start, direction, length, **kw)
        if attempt == tries:
            trim_needles(part, box)
        elif not inside(part, box):
            part.free()
            length *= shrink
            continue
        append_bmesh(bm, part)
        return main, length


def garland_brush(bm, rnd, path, radius=24.0, gap=2.4, needle=(6.5, 10.0), frost=0.28, droop=0.16, back=0.3,
                  width=0.42, taper=None):
    """Guirlande de sapin : une corde garnie de rameaux dans tous les sens
    (peu vers l'arrière, qu'on ne voit pas). `taper(u)` amincit le bout."""
    samples, total = deco.resample([Vector(p) for p in path], gap)
    for s, p, t in samples:
        if t.length < 1e-6:
            continue
        k = taper(s / total) if taper else 1.0
        _, n1, n2 = deco.frame_from(t)
        for _ in range(8):
            a = rnd.uniform(0.0, TAU)
            radial = n1 * math.cos(a) + n2 * math.sin(a)
            if radial.y < 0.25 or rnd.random() < back:
                break
        d = (radial + t * rnd.uniform(-0.6, 0.6)).normalized()
        tl = radius * k * rnd.uniform(0.55, 1.0)
        start = p + radial * 1.5 * k
        brush(bm, bent_path(start, d, tl, (0.0, 0.0, -droop), steps=4), rnd,
              length=(needle[0] * (0.6 + 0.4 * k), needle[1] * (0.6 + 0.4 * k)), frost=frost, per_px=2.2,
              width=width)


# --- Fil et ampoules --------------------------------------------------------

def lathe(bm, profile, origin, axis, segments=14, mat=0):
    """Surface de révolution le long de `axis` : profile = [(distance, rayon)], fermée aux deux bouts."""
    d, u, w = deco.frame_from(Vector(axis))
    origin = Vector(origin)
    rings = []
    for h, r in profile:
        rings.append([bm.verts.new(origin + d * h + (u * math.cos(a) + w * math.sin(a)) * r)
                      for a in (TAU * k / segments for k in range(segments))])
    faces = []
    for r0, r1 in zip(rings, rings[1:]):
        for k in range(segments):
            faces.append(bm.faces.new((r0[k], r0[(k + 1) % segments], r1[(k + 1) % segments], r1[k])))
    # Bouchons : celui du départ est retourné, pour que les deux regardent vers l'extérieur.
    for ring, h, first in ((rings[0], profile[0][0], True), (rings[-1], profile[-1][0], False)):
        center = bm.verts.new(origin + d * h)
        for k in range(segments):
            a, b = ring[k], ring[(k + 1) % segments]
            faces.append(bm.faces.new((b, a, center) if first else (a, b, center)))
    for f in faces:
        f.material_index = mat
        f.smooth = True
    return faces


# Ampoule C9 « fraise » (fil d'ampoules de l'en-tête) et petite ampoule ovale (guirlandes).
C9 = [(0.0, 0.3), (0.06, 0.34), (0.18, 0.43), (0.34, 0.5), (0.52, 0.48), (0.7, 0.38), (0.84, 0.25),
      (0.94, 0.12), (1.0, 0.03)]
MINI = [(0.0, 0.22), (0.12, 0.34), (0.35, 0.42), (0.62, 0.38), (0.85, 0.22), (1.0, 0.04)]


def bulb(bm, root, direction, size, shape=C9):
    """Douille (index 1) clipsée au fil en `root`, verre (index 0) vers `direction`."""
    d = Vector(direction).normalized()
    socket = [(-0.42, 0.24), (-0.36, 0.3), (-0.24, 0.31), (-0.2, 0.28), (-0.12, 0.31), (-0.04, 0.32), (0.02, 0.3)]
    lathe(bm, [(h * size, r * size) for h, r in socket], root + d * (0.4 * size), d, segments=12, mat=1)
    lathe(bm, [(h * size, r * size) for h, r in shape], root + d * (0.42 * size), d, segments=16, mat=0)


def bulbs_at(name, specs, shape=C9, layer=None):
    """Ampoules posées une à une : specs = [(attache, direction, taille, groupe)].
    Chaque groupe forme un objet à part (`noel_glow` = son numéro) : leurs
    lueurs scintillent ensemble sur le site."""
    glass = bulb_glass()
    socket = plastic_material("NoelThemeSocket", "#123020")
    meshes = {}
    for root, d, size, group in specs:
        bm = meshes.setdefault(group, bmesh.new())
        bulb(bm, Vector(root), Vector(d), size, shape)
    return [obj(f"{name}Bulbs{g}", bm, [glass, socket], layer=layer, glow=g) for g, bm in sorted(meshes.items())]


def light_string(name, path, every, rnd, size=(14.0, 16.0), shape=C9, first=None, hang=(0.0, -0.35, -1.0),
                 swing=0.35, groups=2, layer=None, wire=True, wire_radius=0.8):
    """Fil (s'il est demandé) et ampoules tous les `every` px le long de
    `path`, en alternant les groupes de lueurs. Rend les specs des ampoules."""
    samples, total = along(path, every, every / 2 if first is None else first)
    specs = []
    for i, (s, p, t) in enumerate(samples):
        if s > total - 1.0:
            break
        swing_ = Vector((rnd.uniform(-swing, swing), rnd.uniform(-0.15, 0.1), 0.0))
        specs.append((p, (Vector(hang) + swing_).normalized(), rnd.uniform(*size), i % groups))
    bulbs_at(name, specs, shape, layer)
    if wire:
        wire_curve(f"{name}Wire", path, wire_radius, layer=layer)
    return specs


def wire_curve(name, pts, radius=0.8, layer=None, material=None):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = radius
    cu.bevel_resolution = 2
    cu.use_fill_caps = True
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for point, v in zip(sp.points, pts):
        point.co = (v.x, v.y, v.z, 1.0)
    cu.materials.append(material or plastic_material())
    return tag(bn.add(name, cu), layer)


# --- Boules, baies, houx, pommes de pin --------------------------------------

def bauble(name, hook, drop, radius, material, layer=None, thread=True):
    """Boule pendue à `hook` par un fil de longueur `drop` : attache dorée, sphère vernie."""
    hook = Vector(hook)
    gold = gold_material()
    bm = bmesh.new()
    cap_top = hook - Vector((0, 0, drop))
    if thread and drop > 0.5:
        geom = bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.35, radius2=0.35, depth=drop)
        bmesh.ops.translate(bm, verts=geom["verts"], vec=hook - Vector((0, 0, drop / 2)))
    geom = bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=radius * 0.3, radius2=radius * 0.26,
                                 depth=radius * 0.32)
    bmesh.ops.translate(bm, verts=geom["verts"], vec=cap_top - Vector((0, 0, radius * 0.16)))
    for f in bm.faces:
        f.material_index = 0
        f.smooth = True
    geom = bmesh.ops.create_uvsphere(bm, u_segments=40, v_segments=28, radius=radius)
    bmesh.ops.translate(bm, verts=geom["verts"], vec=cap_top - Vector((0, 0, radius * 0.25 + radius)))
    for f in {f for v in geom["verts"] for f in v.link_faces}:
        f.material_index = 1
        f.smooth = True
    return obj(name, bm, [gold, material], layer=layer)


def berries(name, spots, rnd, radius=3.6, layer=None):
    """Grappes de baies de houx : `spots` = centres des grappes ; 3 ou 4 baies chacune."""
    bm = bmesh.new()
    for c in spots:
        c = Vector(c)
        for k in range(rnd.choice((3, 3, 4))):
            a = TAU * k / 3 + rnd.uniform(-0.4, 0.4)
            r = radius * rnd.uniform(0.85, 1.1)
            p = c + Vector((math.cos(a) * radius * 0.95, -rnd.uniform(0.5, 1.5), math.sin(a) * radius * 0.85))
            geom = bmesh.ops.create_uvsphere(bm, u_segments=20, v_segments=14, radius=r)
            bmesh.ops.translate(bm, verts=geom["verts"], vec=p)
    for f in bm.faces:
        f.smooth = True
    return obj(name, bm, [glossy("NoelThemeBerry", "#B0101C", metallic=0.1, roughness=0.1)], layer=layer)


def holly(name, center, angle, seed, scale=2.2, layer=None):
    """Brin de houx des logos (4 feuilles en éventail), sans leurs baies : les nôtres sont posées à part."""
    ob = deco.holly(name, center, angle, seed, scale=scale, berries=0)
    return tag(ob, layer)


def pine_cone(name, base, axis, length, radius, seed, layer=None, frost=0.35):
    """Pomme de pin : écailles en spirale (angle d'or), tournées vers la queue,
    bout des écailles givré quand il regarde vers le haut."""
    rnd = random.Random(seed)
    base = Vector(base)
    a_dir, u_dir, w_dir = deco.frame_from(Vector(axis))
    wood = bn.principled("NoelThemeCone", "#6B4423", Roughness=0.62)
    dark = bn.principled("NoelThemeConeDark", "#2E1A0C", Roughness=0.7)
    snow = bn.snow_material("NoelThemeFrost", sparkle=True)
    bm = bmesh.new()
    n = 64
    for i in range(n):
        t = (i + 0.5) / n
        h = length * (0.05 + 0.92 * t)
        ring = radius * math.sin(math.pi * (0.12 + 0.82 * t)) ** 0.7 * (1.0 - 0.3 * t)
        ang = i * GOLDEN
        out_ = u_dir * math.cos(ang) + w_dir * math.sin(ang)
        tan_ = a_dir.cross(out_).normalized()
        center = base + a_dir * h + out_ * ring * 0.55
        sw = ring * 0.62
        sh = ring * 0.75
        # Écaille : plaque bombée qui s'écarte vers l'extérieur et la queue.
        tip_dir = (out_ * 0.85 - a_dir * 0.55).normalized()
        grid = []
        for row in range(4):
            v = row / 3
            line = []
            for col in range(4):
                uu = col / 3 - 0.5
                p = (center + tan_ * uu * sw * (1.0 - 0.35 * v) + tip_dir * v * sh
                     + out_ * (0.18 * sh * (1 - (2 * uu) ** 2)))
                line.append(bm.verts.new(p))
            grid.append(line)
        top_facing = tip_dir.z > 0.25 and rnd.random() < frost
        for row in range(3):
            for col in range(3):
                f = bm.faces.new((grid[row][col], grid[row][col + 1], grid[row + 1][col + 1], grid[row + 1][col]))
                f.smooth = True
                f.material_index = 2 if (top_facing and row == 2) else (1 if row == 0 else 0)
    ob = obj(name, bm, [wood, dark, snow], layer=layer)
    mod = ob.modifiers.new("Epaisseur", "SOLIDIFY")
    mod.thickness = 0.6
    return ob


# --- Neige ------------------------------------------------------------------

def snow_blobs(name, blobs, seed, resolution=0.5, lumps=(0.25, 0.1), layer=None, sparkle=True):
    """Neige en paquets : blobs = [(centre, rayon, (sx, sy, sz)[, rotation])], fondus ensemble."""
    mb = bpy.data.metaballs.new(name + "Meta")
    # La conversion en maillage (bn.meta_to_mesh) prend la résolution d'affichage.
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = 0.6
    for blob in blobs:
        c, r, (sx, sy, sz) = blob[:3]
        el = mb.elements.new()
        el.type = "ELLIPSOID"
        el.co = Vector(c)
        el.radius = r
        el.size_x, el.size_y, el.size_z = sx, sy, sz
        if len(blob) > 3:
            el.rotation = blob[3]
        el.stiffness = 1.4
    bm = bn.meta_to_mesh(mb, name)
    if not bm.verts:
        bm.free()
        return None
    bn.lumpy(bm, seed, big=lumps[0], small=lumps[1])
    material = bn.snow_material("NoelThemeSnow" if sparkle else "NoelThemeSnowMatte", sparkle=sparkle)
    ob = bn.add(name, bn.mesh_from_bmesh(name, bm, material))
    return tag(ob, layer)


def snow_tufts(spots, rnd, size):
    """Paquets de neige posés sur des branches : spots = [(x, y, z)] (dessus du
    paquet). Un gros paquet bombé et quelques petits autour, à des hauteurs
    différentes ; leur pied s'enfonce dans les aiguilles. Rend les blobs."""
    blobs = []
    for x, y, z in spots:
        s = size * rnd.uniform(0.75, 1.2)
        blobs.append(((x, y, z - s * 0.35), s, (rnd.uniform(1.25, 1.6), 1.15, 0.72)))
        for _ in range(rnd.randint(2, 4)):
            ox = rnd.uniform(-1.0, 1.0) * s * 1.1
            blobs.append(((x + ox, y + rnd.uniform(-0.4, 0.4) * s, z - s * (0.45 + 0.25 * abs(ox) / s)),
                          s * rnd.uniform(0.45, 0.75), (rnd.uniform(1.1, 1.5), 1.1, 0.7)))
    return blobs


def snow_cap(name, x0, x1, top, depth, height, seed, y=0.0, layer=None, overhang=2.0, drips=0):
    """Neige posée sur un dessus plat (cadeau, couvercle) : paquets bombés qui débordent un peu."""
    rnd = random.Random(seed)
    blobs = []
    length = x1 - x0 + 2 * overhang
    count = max(3, int(length / max(4.0, height * 1.1)))
    for i in range(count):
        t = (i + 0.5) / count
        x = x0 - overhang + length * t
        edge = min(t, 1 - t)
        h = height * (0.55 + 0.45 * min(1.0, edge * 4)) * rnd.uniform(0.8, 1.15)
        for row in (-0.3, 0.05, 0.38):
            blobs.append(((x + rnd.uniform(-0.4, 0.4) * height, y + row * depth, top + h * 0.15),
                          h * rnd.uniform(0.95, 1.2), (rnd.uniform(1.1, 1.5), rnd.uniform(1.0, 1.3), 0.62)))
        # Rebord qui avance au-dessus de la face avant.
        blobs.append(((x + rnd.uniform(-0.3, 0.3) * height, y - depth / 2 - 0.4, top - h * 0.05),
                      h * rnd.uniform(0.55, 0.7), (1.3, 0.7, 0.8)))
    for k in range(drips):
        x = x0 + (x1 - x0) * rnd.uniform(0.15, 0.85)
        L = height * rnd.uniform(0.8, 1.5)
        blobs.append(((x, y - depth / 2 - 0.6, top - L * 0.45), height * 0.42, (0.7, 0.6, L / height * 1.6)))
    return snow_blobs(name, blobs, seed, resolution=max(0.35, height / 14), lumps=(height * 0.05, 0.12),
                      layer=layer)


def mounds(rnd, x0, x1, height, profile=lambda t: 1.0, count=7, wobble=0.35):
    """Crête de neige qui ondule : hauteur (px) en fonction de x, `profile(t)`
    (0 → 1 de x0 à x1) donnant l'allure d'ensemble, et quelques bosses au hasard."""
    bumps = [(rnd.uniform(x0, x1), rnd.uniform(16.0, 38.0), rnd.uniform(-wobble, wobble)) for _ in range(count)]

    def crest(x):
        t = min(1.0, max(0.0, (x - x0) / (x1 - x0)))
        b = sum(a * math.exp(-((x - c) / w) ** 2) for c, w, a in bumps)
        return max(1.5, height * profile(t) * (1.0 + b))

    return crest


def snow_bank(name, x0, x1, ground, crest, seed, y0=-30.0, y1=40.0, layer=None, step=2.0, shadow=True):
    """Neige au sol vue de face : une nappe qui sort de sous le sol au bord
    avant (y0), s'arrondit et monte jusqu'à sa crête, crest(x) px au-dessus
    du sol (le bas de l'image est en `ground`, px CSS). Contrairement aux
    boules fondues, sa crête tombe exactement où on la veut.
    `shadow` False : elle n'assombrit pas les calques de derrière."""
    bm = bmesh.new()
    nx = max(2, int((x1 - x0) / step))
    ny = 20
    heights = [crest(x0 + (x1 - x0) * i / nx) for i in range(nx + 1)]
    rows = []
    for j in range(ny + 1):
        v = j / ny
        rise = 1.0 - (1.0 - v) ** 2.6
        y = y0 + (y1 - y0) * v
        rows.append([bm.verts.new((x0 + (x1 - x0) * i / nx, y, -ground - 8.0 + (heights[i] + 8.0) * rise))
                     for i in range(nx + 1)])
    for j in range(ny):
        for i in range(nx):
            bm.faces.new((rows[j][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]))
    bn.lumpy(bm, seed, big=0.7, small=0.22)
    ob = obj(name, bm, [bn.snow_material("NoelThemeSnow", sparkle=True)], layer=layer, smooth=True)
    ob.visible_shadow = shadow
    return ob


def snow_drift(name, x0, x1, base, height, profile, seed, y0=-30.0, y1=40.0, layer=None, resolution=None):
    """Congère au sol de x0 à x1 : `profile(t)` (0 → 1) donne sa hauteur relative."""
    rnd = random.Random(seed)
    blobs = []
    step = max(6.0, height * 0.55)
    n = max(4, int((x1 - x0) / step))
    rows = max(2, int((y1 - y0) / (height * 0.9)))
    for i in range(n + 1):
        t = i / n
        x = x0 + (x1 - x0) * t
        h = max(2.0, height * profile(t)) * rnd.uniform(0.85, 1.12)
        for j in range(rows + 1):
            yy = y0 + (y1 - y0) * j / rows
            blobs.append(((x + rnd.uniform(-0.3, 0.3) * step, yy + rnd.uniform(-3, 3), base + h * 0.1),
                          h * rnd.uniform(1.0, 1.25), (rnd.uniform(1.6, 2.2), 1.6, 0.85)))
    res = resolution or max(0.6, height / 16)
    return snow_blobs(name, blobs, seed, resolution=res, lumps=(height * 0.06, 0.18), layer=layer)


# --- Cadeaux ----------------------------------------------------------------

PAPERS = {
    # fond, rayure, rayure en métal, part de la rayure, période (px)
    "red": ("#9E101B", "#E3B05A", True, 0.12, 11.0),
    "cream": ("#EFE4CC", "#1E6B3A", False, 0.14, 9.0),
    "green": ("#0E472A", "#E1AE52", True, 0.12, 11.0),
    "gold": ("#C89A3F", "#8E2A1E", False, 0.18, 8.0),
}


def paper_material(kind):
    """Papier cadeau à fines rayures en biais (en 3D, elles restent nettes sur
    chaque face) : rouge à filets dorés, crème à filets verts, vert sapin à
    filets dorés, doré rayé de rouge."""
    name = f"NoelThemePaper-{kind}"
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    nt = bn._fresh_tree(mat)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    paper = nt.nodes.new("ShaderNodeBsdfPrincipled")
    paper.inputs["Roughness"].default_value = 0.4
    paper.inputs["Coat Weight"].default_value = 0.3
    paper.inputs["Coat Roughness"].default_value = 0.16
    accent = nt.nodes.new("ShaderNodeBsdfPrincipled")
    coord = nt.nodes.new("ShaderNodeTexCoord")
    mix = nt.nodes.new("ShaderNodeMixShader")
    base_color, accent_color, metal, share, period = PAPERS[kind]
    paper.inputs["Base Color"].default_value = bn.srgb(base_color)
    accent.inputs["Base Color"].default_value = bn.srgb(accent_color)
    accent.inputs["Metallic"].default_value = 1.0 if metal else 0.0
    accent.inputs["Roughness"].default_value = 0.28 if metal else 0.4
    # Rayure : fract((x + z) / période) < part.
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    add = nt.nodes.new("ShaderNodeMath")
    add.operation = "ADD"
    scale = nt.nodes.new("ShaderNodeMath")
    scale.operation = "DIVIDE"
    scale.inputs[1].default_value = period
    frac = nt.nodes.new("ShaderNodeMath")
    frac.operation = "FRACT"
    thin = nt.nodes.new("ShaderNodeMath")
    thin.operation = "LESS_THAN"
    thin.inputs[1].default_value = share
    nt.links.new(coord.outputs["Object"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["X"], add.inputs[0])
    nt.links.new(sep.outputs["Z"], add.inputs[1])
    nt.links.new(add.outputs[0], scale.inputs[0])
    nt.links.new(scale.outputs[0], frac.inputs[0])
    nt.links.new(frac.outputs[0], thin.inputs[0])
    nt.links.new(thin.outputs[0], mix.inputs["Fac"])
    nt.links.new(paper.outputs[0], mix.inputs[1])
    nt.links.new(accent.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    return mat


RIBBONS = {
    "gold": ("#D9A23A", "#F2CE7A", 0.85),
    "red": ("#B5121F", "#E2A93B", 0.0),
    "green": ("#145A32", "#E2A93B", 0.0),
}


def _box(bm, center, size, mat):
    geom = bmesh.ops.create_cube(bm, size=1.0)
    bmesh.ops.scale(bm, vec=Vector(size), verts=geom["verts"])
    bmesh.ops.translate(bm, vec=Vector(center), verts=geom["verts"])
    for f in {f for v in geom["verts"] for f in v.link_faces}:
        f.material_index = mat


def gift(name, cx, bottom, y, width, height, depth, paper, ribbon, seed, turn=-22.0, pitch=8.0, bow_size=None,
         snow=True, layer=None):
    """Cadeau : boîte et couvercle bordés, ruban en croix, nœud sur le dessus,
    neige sur le couvercle. (cx, bottom) = milieu du bas, en px CSS × profondeur
    `y`. `turn` le tourne (on voit un côté), `pitch` le penche vers la caméra
    (on voit le dessus)."""
    rnd = random.Random(seed)
    main, edge, metal = RIBBONS[ribbon]
    lid = height * 0.2
    body = height - lid
    band = max(3.0, width * 0.13)
    bm = bmesh.new()
    _box(bm, (0, 0, body / 2), (width, depth, body), 0)
    over = max(1.2, width * 0.025)
    _box(bm, (0, 0, body + lid / 2 - 0.2), (width + 2 * over, depth + 2 * over, lid), 0)
    eps = 0.35
    _box(bm, (0, 0, body / 2), (band, depth + 2 * eps, body + 0.2), 1)
    _box(bm, (0, 0, body / 2), (width + 2 * eps, band, body + 0.2), 1)
    _box(bm, (0, 0, body + lid / 2 - 0.2), (band, depth + 2 * over + 2 * eps, lid + 2 * eps), 1)
    _box(bm, (0, 0, body + lid / 2 - 0.2), (width + 2 * over + 2 * eps, band, lid + 2 * eps), 1)
    ob = obj(name, bm, [paper_material(paper), satin(f"NoelThemeBand-{ribbon}", main, metal)], layer=layer)
    bevel = ob.modifiers.new("Arrondi", "BEVEL")
    bevel.width = max(0.6, width * 0.012)
    bevel.segments = 3
    pieces = [ob]
    top = height + eps
    if bow_size is None:
        bow_size = width / 90.0 * 6.0
    if bow_size > 0:
        bw = deco.bow(f"{name}Bow", (0.0, -1.0, top + bow_size * 0.9), seed + 7, size=bow_size, main=main, edge=edge)
        bw.parent = None
        pieces.append(tag(bw, layer))
    if snow:
        cap = snow_cap(f"{name}Snow", -width / 2 - over, width / 2 + over, top - 0.4, depth + 2 * over,
                       max(3.0, width * 0.11), seed + 3, layer=layer, drips=rnd.choice((0, 1)))
        if cap is not None:
            cap.parent = None
            pieces.append(cap)
    # Tout l'ensemble tourne et se penche autour du milieu du bas, puis se pose.
    pivot = bpy.data.objects.new(name + "Pivot", None)
    bn.collection().objects.link(pivot)
    pivot.parent = bn.root()
    for piece in pieces:
        piece.parent = pivot
    pivot.rotation_euler = (math.radians(pitch), 0.0, math.radians(turn))
    pivot.location = (cx, y, -bottom)
    return pivot


# --- Sucre d'orge -----------------------------------------------------------

def candy_material():
    """Rayures en hélice (coordonnée u le long du sucre, v autour) : rouge
    large, fil vert fin, sucre blanc légèrement translucide, très vernis."""
    mat = bpy.data.materials.get("NoelThemeCandy") or bpy.data.materials.new("NoelThemeCandy")
    nt = bn._fresh_tree(mat)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.14
    bsdf.inputs["Coat Weight"].default_value = 1.0
    bsdf.inputs["Coat Roughness"].default_value = 0.03
    bsdf.inputs["Subsurface Weight"].default_value = 0.15
    uv = nt.nodes.new("ShaderNodeUVMap")
    uv.uv_map = "UVMap"
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    turns = nt.nodes.new("ShaderNodeMath")
    turns.operation = "MULTIPLY_ADD"
    turns.inputs[1].default_value = 14.0  # tours d'hélice sur toute la longueur
    frac = nt.nodes.new("ShaderNodeMath")
    frac.operation = "FRACT"
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "CONSTANT"
    els = ramp.color_ramp.elements
    els[0].position = 0.0
    els[0].color = bn.srgb("#C8101E")
    els[1].position = 0.36
    els[1].color = bn.srgb("#F7F2EA")
    green = els.new(0.6)
    green.color = bn.srgb("#1E7A3A")
    white = els.new(0.66)
    white.color = bn.srgb("#F7F2EA")
    nt.links.new(uv.outputs["UV"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["X"], turns.inputs[0])
    nt.links.new(sep.outputs["Y"], turns.inputs[2])
    nt.links.new(turns.outputs[0], frac.inputs[0])
    nt.links.new(frac.outputs[0], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def tube(bm, uv, pts, radius, sides=24, mat=0, u_total=None, end_mat=None):
    """Tube lisse le long de pts, coordonnées u (longueur) et v (tour) pour les rayures.
    `u_total` : longueur qui vaut u = 1 (un sucre d'orge raccourci garde ses
    rayures) ; `end_mat` : matériau du bout (le cœur d'un bout croqué)."""
    samples, total = deco.resample([Vector(p) for p in pts], max(total_length(pts) / 160, 0.2))
    unit = u_total or total
    prev = None
    rows = []
    for s, p, t in samples:
        if t.length < 1e-6:
            continue
        u = (prev - t * prev.dot(t)).normalized() if prev is not None else t.orthogonal().normalized()
        w = t.cross(u).normalized()
        prev = u
        rows.append((s / unit, [bm.verts.new(p + (u * math.cos(a) + w * math.sin(a)) * radius)
                                for a in (TAU * k / sides for k in range(sides))]))
    for (u0, r0), (u1, r1) in zip(rows, rows[1:]):
        for k in range(sides):
            f = bm.faces.new((r0[k], r0[(k + 1) % sides], r1[(k + 1) % sides], r1[k]))
            f.smooth = True
            f.material_index = mat
            for loop, (uu, vv) in zip(f.loops, ((u0, k), (u0, k + 1), (u1, k + 1), (u1, k))):
                loop[uv].uv = (uu, vv / sides)
    for (u_, ring), sgn in ((rows[0], -1), (rows[-1], 1)):
        c = bm.verts.new(sum((v.co for v in ring), Vector()) / len(ring))
        for k in range(sides):
            f = bm.faces.new((ring[k], ring[(k + 1) % sides], c) if sgn > 0 else (ring[(k + 1) % sides], ring[k], c))
            f.smooth = sgn < 0
            f.material_index = end_mat if (sgn > 0 and end_mat is not None) else mat
            for loop in f.loops:
                loop[uv].uv = (u_, 0.0)


def cut_path(pts, length):
    """Début de pts, coupé à `length` px le long du chemin."""
    pts = [Vector(p) for p in pts]
    out = [pts[0]]
    acc = 0.0
    for a, b in zip(pts, pts[1:]):
        seg = (b - a).length
        if seg > 0 and acc + seg >= length:
            out.append(a.lerp(b, (length - acc) / seg))
            return out
        out.append(b)
        acc += seg
    return out


def candy_inside_material():
    """Cœur d'un sucre d'orge croqué : sucre blanc nacré, un peu translucide."""
    return bn.principled("NoelThemeCandyInside", "#F7F1EB", Roughness=0.28, Subsurface_Weight=0.3,
                         Coat_Weight=0.5, Coat_Roughness=0.1)


def bite_marks(target, end, tangent, radius, seed, front=Vector((0.0, -1.0, 0.0))):
    """Coups de dents au bout d'un bâton de sucre (repère local de `target`) :
    trois boules creusent des encoches rondes, un peu tournées vers la
    caméra pour montrer le cœur blanc. Les boules ne sont jamais rendues."""
    rnd = random.Random(seed)
    t = Vector(tangent).normalized()
    side = t.cross(Vector((0.0, 1.0, 0.0)))
    if side.length < 1e-4:
        side = t.orthogonal()
    side.normalize()
    f = (front - t * front.dot(t)).normalized()
    j = lambda: rnd.uniform(-0.12, 0.12) * radius  # noqa: E731
    cuts = [
        (end + t * (0.15 * radius + j()) + side * (0.62 * radius + j()) + f * (0.1 * radius), 0.72),
        (end + t * (0.05 * radius + j()) - side * (0.58 * radius + j()) - f * (0.15 * radius), 0.62),
        (end + t * (0.62 * radius + j()) + side * j() * 1.6 + f * (0.35 * radius), 0.8),
    ]
    inside = candy_inside_material()
    for i, (c, r) in enumerate(cuts):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=radius * r * rnd.uniform(0.92, 1.08))
        cutter = bn.add(f"{target.name}Bite{i}", bn.mesh_from_bmesh(f"{target.name}Bite{i}", bm, inside),
                        parent=False)
        cutter.parent = target
        cutter.location = c
        cutter.hide_render = True
        cutter.display_type = "WIRE"
        cutter["noel_cane"] = target.get("noel_cane", False)
        mod = target.modifiers.new(f"Croc{i}", "BOOLEAN")
        mod.operation = "DIFFERENCE"
        mod.solver = "EXACT"
        # Sans « self », certaines coupes sur un bout déjà croqué rendent un maillage vide.
        mod.use_self = True
        mod.object = cutter
        mod.material_mode = "TRANSFER"


def cane_path(height, radius, hook_right=True):
    """Chemin d'un sucre d'orge debout, pied à l'origine : tige, crosse, bout qui retombe."""
    r_hook = height * 0.19
    straight = height - r_hook * 2 - radius
    pts = [Vector((0, 0, z)) for z in (0.0, straight * 0.5, straight)]
    sgn = 1 if hook_right else -1
    for k in range(1, 25):
        a = math.pi * k / 24
        pts.append(Vector((sgn * (r_hook - r_hook * math.cos(a)), 0, straight + r_hook * math.sin(a))))
    pts.append(Vector((sgn * 2 * r_hook, 0, straight - r_hook * 0.45)))
    return pts


def candy_cane(name, foot, height, radius, lean=0.1, hook_right=True, depth=0.0, layer=None, eaten=0.0,
               stub=65.0, seed=0):
    """Sucre d'orge debout : pied en `foot` (x, y du CSS), crosse en haut.
    `eaten` (0 → 1) : part mangée depuis le bout de la crosse, jusqu'à ne
    laisser qu'un bout de `stub` px ; le bout garde des coups de dents."""
    pts = cane_path(height, radius, hook_right)
    full = total_length(pts)
    if eaten > 0:
        pts = cut_path(pts, full - eaten * (full - stub))
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    tube(bm, uv, pts, radius, u_total=full, end_mat=1 if eaten > 0 else None)
    ob = obj(name, bm, [candy_material(), candy_inside_material()], layer=layer)
    ob.location = css(foot[0], foot[1], depth)
    ob.rotation_euler = (0.0, (1 if hook_right else -1) * lean, 0.0)
    ob["noel_cane"] = True
    if eaten > 0:
        bite_marks(ob, pts[-1], pts[-1] - pts[-2], radius, seed)
    return ob


# --- Souris ------------------------------------------------------------------

def _blob(bm, center, radii, mat, rot=None, segments=(28, 18)):
    """Ellipsoïde (rayons en px), tourné par `rot` (matrice 3 × 3)."""
    geom = bmesh.ops.create_uvsphere(bm, u_segments=segments[0], v_segments=segments[1], radius=1.0)
    m = Matrix.Diagonal((*radii, 1.0))
    if rot is not None:
        m = rot.to_4x4() @ m
    bmesh.ops.transform(bm, matrix=Matrix.Translation(Vector(center)) @ m, verts=geom["verts"])
    for f in {f for v in geom["verts"] for f in v.link_faces}:
        f.material_index = mat
        f.smooth = True


def _rot(*turns):
    """Rotations successives (axe, degrés) → matrice 3 × 3."""
    m = Matrix.Identity(3)
    for axis, deg in turns:
        m = Matrix.Rotation(math.radians(deg), 3, axis) @ m
    return m


def mouse_materials():
    return [
        bn.principled("NoelThemeMouseFur", "#9C8C82", Roughness=0.82, Sheen_Weight=0.8, Sheen_Roughness=0.35,
                      Subsurface_Weight=0.06),
        bn.principled("NoelThemeMouseBelly", "#EADFD2", Roughness=0.85, Sheen_Weight=0.7, Sheen_Roughness=0.35),
        bn.principled("NoelThemeMousePink", "#E9A3AC", Roughness=0.5, Subsurface_Weight=0.25, Coat_Weight=0.2),
        bn.principled("NoelThemeMouseEye", "#08080A", Roughness=0.06, Coat_Weight=1.0, Coat_Roughness=0.02),
        bn.principled("NoelThemeMouseScarf", "#1F7A3D", Roughness=0.9, Sheen_Weight=0.6, Sheen_Roughness=0.4),
        bn.principled("NoelThemeMouseNose", "#C9606E", Roughness=0.25, Coat_Weight=0.6),
    ]


FUR, BELLY, PINK, EYE, SCARF, NOSE = range(6)


def _ears(bm, at, tilt_back=0.0):
    for s in (-1, 1):
        rot = _rot(("Y", -tilt_back), ("X", s * 24), ("Z", -s * 14))
        x, y, z = at
        _blob(bm, (x, s * y, z), (1.2, 5.0, 5.3), FUR, rot)
        _blob(bm, (x + 0.75, s * (y + 0.1), z - 0.2), (0.7, 3.7, 3.9), PINK, rot)


def _tail(bm, uv, pts, radius=0.9):
    tube(bm, uv, pts, radius, sides=10, mat=PINK)


def mouse(name, base, heading, size=1.0, asleep=False, layer=None):
    """Petite souris en feutrine, écharpe verte, à `base` (point du sol sous
    elle, repère de l'image) et tournée vers `heading` (angle en degrés
    autour de la verticale : 0 = vers la droite de l'image, 90 = vers le fond).
    Réveillée : assise, elle tient un bout de sucre d'orge croqué contre sa
    bouche. Endormie : roulée en boule, le ventre rond, yeux fermés.
    Elle n'ombre pas les calques voisins (elle change selon les jours).
    Rend l'objet et les points utiles au site (bouche, tête) dans l'image."""
    # Les pièces qui ne sont pas symétriques (queue, pan d'écharpe, bout de
    # sucre) vont du côté de la caméra, quel que soit le sens de la souris.
    fy = -1.0 if math.cos(math.radians(heading)) < 0 else 1.0
    P3 = lambda x, y, z: Vector((x, y * fy, z))  # noqa: E731
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    if not asleep:
        _blob(bm, (0.0, 0.0, 8.5), (9.0, 8.2, 9.0), FUR)
        _blob(bm, (2.2, 0.0, 14.5), (6.6, 6.4, 7.4), FUR)
        _blob(bm, (4.8, 0.0, 11.6), (5.0, 5.6, 7.0), BELLY)
        _blob(bm, (4.0, 0.0, 22.0), (6.8, 6.2, 6.2), FUR)
        _blob(bm, (9.0, 0.0, 20.6), (4.6, 3.3, 3.1), FUR)
        _blob(bm, (13.4, 0.0, 21.0), (1.35, 1.35, 1.25), NOSE)
        for s in (-1, 1):
            _blob(bm, (8.6, s * 3.5, 23.6), (1.25, 1.25, 1.4), EYE)
            _blob(bm, (10.2, s * 2.1, 15.4), (1.8, 1.5, 1.4), PINK)
            _blob(bm, (7.0, s * 4.2, 0.9), (3.4, 1.9, 1.1), PINK)
        _ears(bm, (1.6, 4.6, 28.0))
        _tail(bm, uv, [P3(-8.0, 0.0, 2.0), P3(-13.0, -2.0, 1.2), P3(-17.0, -6.0, 1.0), P3(-17.5, -11.0, 1.2),
                       P3(-14.0, -14.0, 1.6)])
        # Écharpe : un tour de laine et un pan qui pend sur le côté.
        geom = bmesh.ops.create_cone(bm, cap_ends=False, segments=28, radius1=5.9, radius2=5.6, depth=3.0)
        bmesh.ops.transform(bm, matrix=Matrix.Translation((2.8, 0.0, 17.4)) @ _rot(("Y", -12)).to_4x4(),
                            verts=geom["verts"])
        for f in {f for v in geom["verts"] for f in v.link_faces}:
            f.material_index = SCARF
            f.smooth = True
        _blob(bm, P3(5.6, -4.4, 13.2), (1.2, 2.2, 4.6), SCARF, _rot(("X", -14 * fy)))
        mouth, head = P3(12.0, 0.0, 18.4), P3(4.0, 0.0, 30.0)
        piece_pts = [P3(11.6, 0.0, 10.4), P3(12.6, 0.0, 18.6)]
    else:
        _blob(bm, (0.0, 0.0, 7.4), (12.5, 9.8, 8.0), FUR)
        _blob(bm, P3(2.5, -3.0, 6.4), (8.5, 6.6, 6.2), BELLY)
        _blob(bm, P3(11.0, 0.8, 6.2), (6.6, 6.2, 5.6), FUR)
        _blob(bm, P3(16.4, 1.2, 4.9), (4.3, 3.1, 2.8), FUR)
        _blob(bm, P3(20.5, 1.3, 5.1), (1.2, 1.2, 1.15), NOSE)
        for s in (-1, 1):
            # Yeux fermés : deux petits traits sombres.
            _blob(bm, P3(15.4, 1.0 + s * 3.4, 7.7), (1.6, 0.45, 0.32), EYE, _rot(("X", s * fy * 30), ("Y", -18)))
            _blob(bm, P3(15.6, 1.0 + s * 2.6, 1.0), (1.8, 1.4, 1.0), PINK)
        _ears(bm, P3(8.2, 4.4, 11.0), tilt_back=48)
        _tail(bm, uv, [P3(-12.0, 0.0, 2.2), P3(-14.5, -5.0, 1.3), P3(-10.5, -10.0, 1.0), P3(0.0, -11.8, 1.0),
                       P3(9.0, -10.4, 1.2), P3(13.0, -7.6, 1.5)])
        geom = bmesh.ops.create_cone(bm, cap_ends=False, segments=28, radius1=5.6, radius2=5.3, depth=3.0)
        bmesh.ops.transform(bm, matrix=Matrix.Translation(P3(7.2, 0.6, 7.6)) @ _rot(("Y", 72)).to_4x4(),
                            verts=geom["verts"])
        for f in {f for v in geom["verts"] for f in v.link_faces}:
            f.material_index = SCARF
            f.smooth = True
        mouth, head = P3(18.0, 1.2, 4.0), P3(10.0, 0.8, 14.0)
        piece_pts = [P3(-2.0, -15.0, 2.2), P3(8.0, -16.5, 2.4)]
    ob = obj(name, bm, mouse_materials(), layer=layer, smooth=True)
    ob.location = Vector(base)
    ob.rotation_euler = (0.0, 0.0, math.radians(heading))
    ob.scale = (size, size, size)
    ob.visible_shadow = False
    # Bout de sucre d'orge : tenu contre la bouche, ou posé à côté de la dormeuse.
    pm = bmesh.new()
    puv = pm.loops.layers.uv.new("UVMap")
    tube(pm, puv, piece_pts, 2.4, sides=16, u_total=60.0, end_mat=1)
    piece = obj(f"{name}Candy", pm, [candy_material(), candy_inside_material()], layer=layer)
    piece.parent = ob
    piece.visible_shadow = False
    bite_marks(piece, piece_pts[-1], piece_pts[-1] - piece_pts[0], 2.4, 7)
    world = ob.matrix_basis
    to_css = lambda p: (lambda w: (round(w.x, 1), round(-w.z, 1)))(world @ p)  # noqa: E731
    return ob, {"mouth": to_css(mouth), "head": to_css(head), "base": to_css(Vector((0.0, 0.0, 0.0)))}
