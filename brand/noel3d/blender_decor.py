"""Décor de Noël des logos 3D (utilisé par blender_noel.py).

Tout est modélisé ici, sans bibliothèque d'objets : aiguilles de sapin une à
une, ampoules, boules suspendues, feuilles de houx, nœuds en ruban, bonnet
à fourrure, confettis et flocons. Le hasard est fixé par des graines : un
même appel donne toujours le même dessin.
"""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

import blender_noel as bn

TAU = math.tau


# --- Matériaux --------------------------------------------------------------

def mat_needles():
    return [
        bn.principled("NoelNeedleDark", "#123D20", Roughness=0.42, Specular_IOR_Level=0.6),
        bn.principled("NoelNeedle", "#1E5A2C", Roughness=0.4, Specular_IOR_Level=0.6),
        bn.principled("NoelNeedleLight", "#2F7A3A", Roughness=0.38, Specular_IOR_Level=0.6),
        bn.snow_material("NoelFrost", sparkle=True),
    ]


BULB_COLORS = ["#FF3B30", "#FFC531", "#2BD46A", "#2F86FF", "#FF8A1F", "#FF4FA3"]


def mat_bulbs():
    mats = []
    for i, color in enumerate(BULB_COLORS):
        mats.append(bn.principled(f"NoelBulb{i}", color, Roughness=0.15, Emission_Color=color,
                                  Emission_Strength=13.0, Transmission_Weight=0.3))
    mats.append(bn.principled("NoelBulbSocket", "#183A22", Roughness=0.5))
    return mats


def mat_gold(name="NoelGold", color="#E2A93B", roughness=0.2):
    return bn.principled(name, color, Metallic=1.0, Roughness=roughness)


def mat_glossy(name, color):
    return bn.principled(name, color, Metallic=0.35, Roughness=0.1, Coat_Weight=1.0, Coat_Roughness=0.03)


def mat_ribbon(name, main, edge):
    """Satin du ruban, liseré doré sur les deux bords (coordonnée v des UV)."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    satin = nt.nodes.new("ShaderNodeBsdfPrincipled")
    satin.inputs["Base Color"].default_value = bn.srgb(main)
    satin.inputs["Roughness"].default_value = 0.3
    satin.inputs["Sheen Weight"].default_value = 0.7
    satin.inputs["Anisotropic"].default_value = 0.75
    tangent = nt.nodes.new("ShaderNodeTangent")
    tangent.direction_type = "UV_MAP"
    tangent.uv_map = "UVMap"
    nt.links.new(tangent.outputs["Tangent"], satin.inputs["Tangent"])
    trim = nt.nodes.new("ShaderNodeBsdfPrincipled")
    trim.inputs["Base Color"].default_value = bn.srgb(edge)
    trim.inputs["Metallic"].default_value = 1.0
    trim.inputs["Roughness"].default_value = 0.22
    uv = nt.nodes.new("ShaderNodeUVMap")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    sub = nt.nodes.new("ShaderNodeMath")
    sub.operation = "SUBTRACT"
    sub.inputs[1].default_value = 0.5
    absn = nt.nodes.new("ShaderNodeMath")
    absn.operation = "ABSOLUTE"
    gt = nt.nodes.new("ShaderNodeMath")
    gt.operation = "GREATER_THAN"
    gt.inputs[1].default_value = 0.39
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(uv.outputs["UV"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Y"], sub.inputs[0])
    nt.links.new(sub.outputs[0], absn.inputs[0])
    nt.links.new(absn.outputs[0], gt.inputs[0])
    nt.links.new(gt.outputs[0], mix.inputs["Fac"])
    nt.links.new(satin.outputs[0], mix.inputs[1])
    nt.links.new(trim.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    return mat


# --- Outils -----------------------------------------------------------------

def frame_from(direction):
    d = direction.normalized()
    u = d.orthogonal().normalized()
    w = d.cross(u).normalized()
    return d, u, w


def resample(points, step):
    """Points régulièrement espacés le long d'une polyligne (abscisse, point, tangente)."""
    out = []
    acc = 0.0
    target = 0.0
    for a, b in zip(points, points[1:]):
        seg = (b - a).length
        while target <= acc + seg:
            t = (target - acc) / seg if seg else 0
            out.append((target, a.lerp(b, t), (b - a).normalized()))
            target += step
        acc += seg
    return out, acc


def catmull(points, per=24):
    """Courbe lisse passant par les points (Catmull-Rom), pour éviter les cassures."""
    pts = [points[0]] + list(points) + [points[-1]]
    out = []
    for i in range(1, len(pts) - 2):
        p0, p1, p2, p3 = pts[i - 1], pts[i], pts[i + 1], pts[i + 2]
        for k in range(per):
            t = k / per
            t2, t3 = t * t, t * t * t
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t3))
    out.append(points[-1])
    return out


def needle(bm, base, tip, width, mat_index):
    d = tip - base
    _, u, w = frame_from(d)
    corners = [base + (u * math.cos(a) + w * math.sin(a)) * width for a in (0, TAU / 3, 2 * TAU / 3)]
    vs = [bm.verts.new(c) for c in corners] + [bm.verts.new(tip)]
    for i in range(3):
        f = bm.faces.new((vs[i], vs[(i + 1) % 3], vs[3]))
        f.material_index = mat_index
        f.smooth = True


# --- Guirlande de sapin et ampoules -----------------------------------------

def helix(cx, z0, z1, rx, ry, pitch, phase):
    turns = abs(z0 - z1) / pitch
    n = max(8, int(turns * 72))
    pts = []
    for i in range(n + 1):
        t = i / n
        th = phase + TAU * turns * t
        pts.append(Vector((cx + rx * math.cos(th), ry * math.sin(th), z0 + (z1 - z0) * t)))
    return pts


def laced_path(cx, holes, outer, top, bottom, front=-8.5, back=8.5):
    """Chemin d'une guirlande lacée dans les trous d'un montant.

    Elle entre dans chaque trou par l'avant, ressort derrière, fait le tour
    du montant par l'extérieur (`outer` = -1 à gauche, +1 à droite) et
    revient devant le trou suivant. `holes` = hauteurs Z des trous, du haut
    vers le bas ; `top` et `bottom` = points de départ et d'arrivée.
    """
    side = cx + outer * 10.0
    pts = [Vector(top)]
    for i, z in enumerate(holes):
        pts += [Vector((cx + outer * 1.5, front, z + 1.6)), Vector((cx, 0, z)),
                Vector((cx - outer * 0.5, back, z - 1.2))]
        step = (holes[i + 1] - z) if i + 1 < len(holes) else -9.0
        pts += [Vector((cx + outer * 7.0, back - 0.5, z + step * 0.28)),
                Vector((side, 0, z + step * 0.5)),
                Vector((cx + outer * 7.0, front + 0.5, z + step * 0.74))]
    pts.append(Vector(bottom))
    return catmull(pts, per=20)


def squeeze_factor(p, pinch, radius=4.5, least=0.22):
    """Près d'un trou, les aiguilles se couchent : la guirlande s'amincit."""
    if not pinch:
        return 1.0
    d = min((p - c).length for c in pinch)
    if d >= radius:
        return 1.0
    t = d / radius
    return least + (1 - least) * t * t * (3 - 2 * t)


def fir_garland(name, path, seed, density=120, core=1.4, length=(2.0, 3.5), frost=0.07, pinch=()):
    rnd = random.Random(seed)
    samples, total = resample(path, 0.05)
    bm = bmesh.new()
    count = int(total * density)
    for _ in range(count):
        _, p, t = samples[rnd.randrange(len(samples))]
        k = squeeze_factor(p, pinch)
        a = rnd.random() * TAU
        _, n1, n2 = frame_from(t)
        radial = n1 * math.cos(a) + n2 * math.sin(a)
        jitter = Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))) * 0.22
        d = (radial + t * rnd.uniform(0.25, 0.65) + jitter).normalized()
        if k < 1.0:
            d = (d + t * (1.6 * (1 - k))).normalized()  # couchées dans le sens du passage
        base = p + radial * core * k * rnd.uniform(0.0, 0.8)
        tip = base + d * rnd.uniform(*length) * k
        r = rnd.random()
        # La neige reste sur le dessus des branches.
        if d.z > 0.3 and rnd.random() < 0.42 + frost:
            idx = 3
        else:
            idx = 0 if r < 0.4 else (1 if r < 0.8 else 2)
        needle(bm, base, tip, 0.12, idx)
    return bn.add(name, bn.mesh_from_bmesh(name, bm, mat_needles(), smooth=False))


def bulbs(name, path, seed, step=4.0, offset=3.2, avoid=(), avoid_radius=5.0):
    rnd = random.Random(seed)
    samples, _ = resample(path, step)
    samples = [smp for smp in samples[1:] if all((smp[1] - c).length > avoid_radius for c in avoid)]
    bm = bmesh.new()
    for i, (_, p, t) in enumerate(samples):
        _, n1, n2 = frame_from(t)
        a = rnd.random() * TAU
        radial = (n1 * math.cos(a) + n2 * math.sin(a)).normalized()
        center = p + radial * offset
        d, u, w = frame_from(radial + Vector((0, 0, -0.3)))
        color = i % len(BULB_COLORS)
        # Ampoule : ovoïde allongé dans sa direction ; culot vert au pied.
        geom = bmesh.ops.create_uvsphere(bm, u_segments=16, v_segments=10, radius=1.0)
        verts = geom["verts"]
        mat = Matrix((u * 0.68, w * 0.68, d * 1.1)).transposed().to_4x4()
        mat.translation = center + d * 0.75
        bmesh.ops.transform(bm, matrix=mat, verts=verts)
        for f in {f for v in verts for f in v.link_faces}:
            f.material_index = color
            f.smooth = True
        geom = bmesh.ops.create_cone(bm, cap_ends=True, segments=10, radius1=0.42, radius2=0.36, depth=0.6)
        verts = geom["verts"]
        mat = Matrix((u, w, d)).transposed().to_4x4()
        mat.translation = center - d * 0.15
        bmesh.ops.transform(bm, matrix=mat, verts=verts)
        for f in {f for v in verts for f in v.link_faces}:
            f.material_index = len(BULB_COLORS)
    ob = bn.add(name, bn.mesh_from_bmesh(name, bm, mat_bulbs(), smooth=False))
    # Les ampoules brillent et se reflètent, mais n'éclairent pas les crochets
    # (sinon le rouge, le bleu ou le violet virent au rose).
    ob.visible_diffuse = False
    ob.visible_shadow = False
    return ob


# --- Boules -----------------------------------------------------------------

def bauble(name, hook, drop, radius, material):
    """Boule pendue à `hook` (X, Y, Z) par un fil de longueur `drop`."""
    hook = Vector(hook)
    gold = mat_gold()
    bm = bmesh.new()
    # Fil.
    geom = bmesh.ops.create_cone(bm, cap_ends=True, segments=8, radius1=0.07, radius2=0.07, depth=drop)
    bmesh.ops.translate(bm, verts=geom["verts"], vec=hook - Vector((0, 0, drop / 2)))
    cap_top = hook - Vector((0, 0, drop))
    # Attache dorée.
    geom = bmesh.ops.create_cone(bm, cap_ends=True, segments=24, radius1=radius * 0.3, radius2=radius * 0.26,
                                 depth=radius * 0.32)
    bmesh.ops.translate(bm, verts=geom["verts"], vec=cap_top - Vector((0, 0, radius * 0.16)))
    for f in bm.faces:
        f.material_index = 0
        f.smooth = True
    geom = bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=32, radius=radius)
    bmesh.ops.translate(bm, verts=geom["verts"], vec=cap_top - Vector((0, 0, radius * 0.25 + radius)))
    for f in {f for v in geom["verts"] for f in v.link_faces}:
        f.material_index = 1
        f.smooth = True
    return bn.add(name, bn.mesh_from_bmesh(name, bm, [gold, material], smooth=False))


# --- Houx -------------------------------------------------------------------

def holly_leaf(bm, uv, origin, angle, length, width, seed):
    """Feuille de houx piquante, pliée le long de la nervure, un peu ondulée."""
    rnd = random.Random(seed)
    n = 40
    spikes = 3.5
    pts_c, pts_l, pts_r = [], [], []
    for i in range(n + 1):
        t = i / n
        prof = math.sin(math.pi * min(1.0, t ** 0.85)) ** 0.75
        phase = t * spikes
        frac = phase - math.floor(phase)
        peak = max(0.0, 1 - abs(2 * frac - 1)) ** 3
        w = width * prof * (0.74 + 0.5 * peak)
        x = length * t
        wave = 0.42 * width * (peak - 0.3) * (1 if int(phase) % 2 else -1)
        pts_c.append(Vector((x, 0, 0)))
        pts_l.append(Vector((x + 0.35 * peak, w, abs(w) * 0.32 + wave)))
        pts_r.append(Vector((x + 0.35 * peak, -w, abs(w) * 0.32 - wave)))
    curl = rnd.uniform(0.05, 0.12)
    twist = rnd.uniform(-0.25, 0.25)

    def place(v, t):
        v = Vector((v.x, v.y, v.z - curl * (v.x ** 2) / length))
        v = Matrix.Rotation(twist * t, 4, "X") @ v
        # Plan local (x, y) → plan du logo (X, Z), normale locale z → -Y.
        world = Vector((v.x, -v.z, v.y))
        world = Matrix.Rotation(-angle, 4, "Y") @ world
        return world + origin

    rows = []
    for i in range(n + 1):
        t = i / n
        rows.append([bm.verts.new(place(p[i], t)) for p in (pts_l, pts_c, pts_r)])
    for i in range(n):
        a, b = rows[i], rows[i + 1]
        for j in range(2):
            f = bm.faces.new((a[j], a[j + 1], b[j + 1], b[j]))
            f.smooth = True
            for loop, (ii, jj) in zip(f.loops, ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j))):
                loop[uv].uv = (ii / n, jj / 2)
    return rows


def holly_material():
    """Vert profond verni, nervure claire au milieu (coordonnée v des UV)."""
    mat = bpy.data.materials.get("NoelHolly") or bpy.data.materials.new("NoelHolly")
    nt = bn._fresh_tree(mat)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.22
    bsdf.inputs["Coat Weight"].default_value = 0.8
    bsdf.inputs["Coat Roughness"].default_value = 0.06
    uvn = nt.nodes.new("ShaderNodeUVMap")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    sub = nt.nodes.new("ShaderNodeMath")
    sub.operation = "SUBTRACT"
    sub.inputs[1].default_value = 0.5
    absn = nt.nodes.new("ShaderNodeMath")
    absn.operation = "ABSOLUTE"
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = bn.srgb("#5E9A55")
    ramp.color_ramp.elements[1].position = 0.06
    ramp.color_ramp.elements[1].color = bn.srgb("#0B3E1E")
    edge = ramp.color_ramp.elements.new(0.5)
    edge.color = bn.srgb("#145228")
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.6
    bump.inputs["Distance"].default_value = 0.15
    nt.links.new(uvn.outputs["UV"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Y"], sub.inputs[0])
    nt.links.new(sub.outputs[0], absn.inputs[0])
    nt.links.new(absn.outputs[0], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(absn.outputs[0], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def holly(name, center, base_angle, seed, scale=1.0, berries=3):
    """Bouquet de houx : 4 feuilles en éventail et des baies."""
    rnd = random.Random(seed)
    center = Vector(center)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    spread = [-62, -20, 22, 64]
    for k, delta in enumerate(spread):
        angle = math.radians(base_angle + delta + rnd.uniform(-8, 8))
        origin = center + Vector((0, rnd.uniform(-0.6, 0.6), 0))
        holly_leaf(bm, uv, origin, angle, rnd.uniform(7.2, 8.6) * scale, rnd.uniform(1.9, 2.3) * scale,
                   seed * 7 + k)
    leaf_faces = list(bm.faces)
    for f in leaf_faces:
        f.material_index = 0
    for k in range(berries):
        a = TAU * k / berries + rnd.uniform(-0.3, 0.3)
        pos = center + Vector((math.cos(a) * 1.0, -2.2 - rnd.uniform(0, 0.6), math.sin(a) * 1.0)) * 1.0
        geom = bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=0.95 * scale)
        bmesh.ops.translate(bm, verts=geom["verts"], vec=pos)
        for f in {f for v in geom["verts"] for f in v.link_faces}:
            f.material_index = 1
            f.smooth = True
    leaf = holly_material()
    berry = mat_glossy("NoelBerry", "#B3101C")
    ob = bn.add(name, bn.mesh_from_bmesh(name, bm, [leaf, berry], smooth=False))
    mod = ob.modifiers.new("Epaisseur", "SOLIDIFY")
    mod.thickness = 0.12
    mod.offset = 0
    return ob


# --- Nœud en ruban ----------------------------------------------------------

def ribbon_strip(bm, uv, centers, sides, widths, cup=0.0, cup_dir=None, notch=0.0):
    m = 6
    rows = []
    for i, (c, s, w) in enumerate(zip(centers, sides, widths)):
        row = []
        for j in range(m + 1):
            v = j / m
            off = (v - 0.5) * w
            p = c + s * off
            if cup and cup_dir is not None:
                p = p + cup_dir[i] * cup * (4 * (v - 0.5) ** 2)
            if notch and i == len(centers) - 1:
                p = p + (centers[i] - centers[i - 1]).normalized() * (-notch * (1 - abs(2 * v - 1)))
            row.append(bm.verts.new(p))
        rows.append(row)
    n = len(rows) - 1
    for i in range(n):
        for j in range(m):
            f = bm.faces.new((rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], rows[i + 1][j]))
            f.smooth = True
            for loop, (a, b) in zip(f.loops, ((i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j))):
                loop[uv].uv = (a / n, b / m)


def bow(name, center, seed, size=1.0, main="#C8102E", edge="#E2A93B"):
    """Nœud en satin : deux boucles gonflées et ouvertes, un nœud qui les
    serre, deux pans torsadés coupés en V. Liseré doré sur les bords."""
    rnd = random.Random(seed)
    center = Vector(center)
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    W = 2.5 * size
    L = 5.0 * size
    D = 3.6 * size
    for sgn in (-1, 1):
        roll = Matrix.Rotation(math.radians(40), 3, "X")  # on voit l'intérieur de la boucle
        elev = Matrix.Rotation(-math.radians(rnd.uniform(16, 26)), 3, "Y")  # la boucle monte
        mirror = Matrix.Diagonal((sgn, 1, 1))
        M = mirror @ elev @ roll
        cs, ss, ws, cups = [], [], [], []
        n = 72
        for i in range(n + 1):
            s = i / n
            x = 0.35 * size + L * math.sin(math.pi * s) ** 0.72
            y = -0.5 * D * math.sin(TAU * s) * (0.85 + 0.15 * math.sin(math.pi * s))
            cs.append(center + M @ Vector((x, y, 0)))
            ss.append(M @ Vector((0, 0, 1)))
            ws.append(W * (0.72 + 0.42 * math.sin(math.pi * s)))
            inward = -1.0 if y > 0 else 1.0
            cups.append(M @ Vector((0, inward, 0)))
        ribbon_strip(bm, uv, cs, ss, ws, cup=0.5 * size, cup_dir=cups)
    # Pans : partent sous le nœud, s'écartent et se tordent un peu.
    for sgn in (-1, 1):
        cs, ss, ws = [], [], []
        n = 30
        Lt = rnd.uniform(5.4, 6.4) * size
        spread = rnd.uniform(0.36, 0.48)
        d = Vector((sgn * spread, 0, -1)).normalized()
        side0 = Vector((-d.z, 0, d.x)) * sgn
        for i in range(n + 1):
            s = i / n
            cs.append(center + Vector((sgn * (0.3 * size + Lt * spread * s), -0.7 * size + 0.9 * size
                                       * math.sin(math.pi * s), -0.4 * size - Lt * s)))
            ss.append(Matrix.Rotation(sgn * 0.75 * s, 3, d) @ side0)
            ws.append(W * (0.9 + 0.12 * s))
        ribbon_strip(bm, uv, cs, ss, ws, notch=0.9 * size)
    # Nœud : un tour de ruban qui serre les boucles.
    cs, ss, ws = [], [], []
    n = 40
    for i in range(n + 1):
        phi = -0.2 + (TAU + 0.4) * i / n
        cs.append(center + Vector((0, 1.05 * size * math.sin(phi), 1.2 * size * math.cos(phi))))
        ss.append(Vector((1, 0, 0)))
        ws.append(1.8 * size)
    ribbon_strip(bm, uv, cs, ss, ws, cup=-0.25 * size,
                 cup_dir=[Vector((0, math.sin(-0.2 + (TAU + 0.4) * i / n),
                                  math.cos(-0.2 + (TAU + 0.4) * i / n))) for i in range(n + 1)])
    ob = bn.add(name, bn.mesh_from_bmesh(name, bm, mat_ribbon(f"NoelRibbon{main}", main, edge), smooth=False))
    mod = ob.modifiers.new("Epaisseur", "SOLIDIFY")
    mod.thickness = 0.14
    mod.offset = 0
    return ob


# --- Bonnet -----------------------------------------------------------------

def tapered_tube(bm, pts, radius, rings=90, sides=48):
    samples, total = resample(pts, 0.02)
    picks = [samples[min(len(samples) - 1, int(i / rings * (len(samples) - 1)))] for i in range(rings + 1)]
    prev_u = None
    rows = []
    for i, (_, p, t) in enumerate(picks):
        if prev_u is None:
            u = t.orthogonal().normalized()
        else:
            u = (prev_u - t * prev_u.dot(t)).normalized()
        w = t.cross(u).normalized()
        prev_u = u
        t_ = i / rings
        rows.append([bm.verts.new(p + (u * math.cos(a) + w * math.sin(a)) * radius(t_, a))
                     for a in (TAU * k / sides for k in range(sides))])
    for i in range(rings):
        for k in range(sides):
            f = bm.faces.new((rows[i][k], rows[i][(k + 1) % sides], rows[i + 1][(k + 1) % sides], rows[i + 1][k]))
            f.smooth = True
    return picks[-1][1]


def fur_on(bm, surface_points, seed, count, length=(0.45, 0.85), width=0.05, mat_index=1):
    """Poils blancs plantés sur une surface : (point, normale) au hasard."""
    rnd = random.Random(seed)
    for _ in range(count):
        p, nrm = surface_points(rnd)
        jitter = Vector((rnd.gauss(0, 1), rnd.gauss(0, 1), rnd.gauss(0, 1))) * 0.45
        d = (nrm + jitter).normalized()
        needle(bm, p - nrm * 0.1, p + d * rnd.uniform(*length), width, mat_index)


def velvet_material():
    """Velours rouge : reflet doux sur les bords (sheen), fin grain en relief."""
    mat = bpy.data.materials.get("NoelVelvet") or bpy.data.materials.new("NoelVelvet")
    nt = bn._fresh_tree(mat)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = bn.srgb("#A30E1A")
    bsdf.inputs["Roughness"].default_value = 0.7
    bsdf.inputs["Sheen Weight"].default_value = 1.0
    bsdf.inputs["Sheen Roughness"].default_value = 0.35
    bsdf.inputs["Sheen Tint"].default_value = bn.srgb("#FF8080")
    coord = nt.nodes.new("ShaderNodeTexCoord")
    grain = nt.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 9.0
    grain.inputs["Detail"].default_value = 8
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.18
    nt.links.new(coord.outputs["Object"], grain.inputs["Vector"])
    nt.links.new(grain.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def santa_hat(name, base, scale=1.0, lean=-0.18, seed=5):
    """Bonnet : velours rouge, bande et pompon en fourrure."""
    bm = bmesh.new()
    R = 4.2
    ctrl = [Vector(v) for v in ((0, 0, -0.6), (0, 0, 2.4), (0.55, -0.1, 5.0), (1.9, -0.3, 7.2),
                                 (4.0, -0.6, 8.3), (6.1, -0.9, 7.7), (7.3, -1.2, 5.8))]
    pts = catmull(ctrl)
    def folds(t, a):
        base = 0.4 + (R - 0.15) * (1 - t) ** 1.15
        # Plis doux du tissu, plus marqués en bas, et le froissé de la pliure.
        wave = (0.06 * math.sin(5 * a + 7 * t + 1.3) + 0.035 * math.sin(9 * a - 4 * t)) * (1 - t) ** 0.6
        crease = 0.05 * math.sin(3 * a + 2.0) * math.exp(-((t - 0.45) / 0.12) ** 2)
        return base * (1 + wave + crease)

    tip = tapered_tube(bm, pts, folds)
    for f in bm.faces:
        f.material_index = 0
    # Bande de fourrure : tore + poils.
    major, minor = R + 0.1, 1.35

    def torus_point(r):
        a, b = r.random() * TAU, r.random() * TAU
        center = Vector((major * math.cos(a), major * math.sin(a), 0))
        nrm = Vector((math.cos(a) * math.cos(b), math.sin(a) * math.cos(b), math.sin(b)))
        return center + nrm * minor, nrm

    segs, ring = 64, 16
    grid = []
    for i in range(segs):
        a = TAU * i / segs
        row = []
        for j in range(ring):
            b = TAU * j / ring
            nrm = Vector((math.cos(a) * math.cos(b), math.sin(a) * math.cos(b), math.sin(b)))
            row.append(bm.verts.new(Vector((major * math.cos(a), major * math.sin(a), 0)) + nrm * minor))
        grid.append(row)
    for i in range(segs):
        for j in range(ring):
            f = bm.faces.new((grid[i][j], grid[(i + 1) % segs][j], grid[(i + 1) % segs][(j + 1) % ring],
                              grid[i][(j + 1) % ring]))
            f.material_index = 1
            f.smooth = True
    fur_on(bm, torus_point, seed, 9000)
    # Pompon.
    pr = 1.45
    pom = tip + Vector((0.35, -0.2, -0.9))
    geom = bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=pr)
    bmesh.ops.translate(bm, verts=geom["verts"], vec=pom)
    for f in {f for v in geom["verts"] for f in v.link_faces}:
        f.material_index = 1
        f.smooth = True

    def sphere_point(r):
        v = Vector((r.gauss(0, 1), r.gauss(0, 1), r.gauss(0, 1))).normalized()
        return pom + v * pr, v

    fur_on(bm, sphere_point, seed + 1, 3200, length=(0.35, 0.7))
    velvet = velvet_material()
    fur = bn.principled("NoelFur", "#F7F8FA", Roughness=0.85, Sheen_Weight=0.8, Subsurface_Weight=0.2)
    ob = bn.add(name, bn.mesh_from_bmesh(name, bm, [velvet, fur], smooth=False))
    ob.location = base
    ob.scale = (scale, scale, scale)
    ob.rotation_euler = (0, lean, 0)
    return ob


# --- Fond : confettis, étoiles, flocons ------------------------------------

def star_shape(bm, center, radius, rot, mat_index, depth=0.12):
    pts = []
    for k in range(10):
        a = rot + math.pi / 2 + TAU * k / 10
        r = radius if k % 2 == 0 else radius * 0.45
        pts.append(center + Vector((math.cos(a) * r, 0, math.sin(a) * r)))
    front = [bm.verts.new(p + Vector((0, -depth, 0))) for p in pts]
    back = [bm.verts.new(p + Vector((0, depth, 0))) for p in pts]
    for ring in (front, back[::-1]):
        f = bm.faces.new(ring)
        f.material_index = mat_index
    for k in range(10):
        f = bm.faces.new((front[k], front[(k + 1) % 10], back[(k + 1) % 10], back[k]))
        f.material_index = mat_index


def confetti(name, seed, count=70, stars=26, keep_out=(26, 22)):
    rnd = random.Random(seed)
    bm = bmesh.new()

    def spot():
        while True:
            x, z = rnd.uniform(-60, 60), rnd.uniform(-58, 58)
            if abs(x) > keep_out[0] or abs(z) > keep_out[1]:
                return x, z

    for _ in range(count):
        x, z = spot()
        y = rnd.uniform(-22, 18)
        w, h = rnd.uniform(0.45, 0.8), rnd.uniform(1.2, 2.0)
        geom = bmesh.ops.create_cube(bm, size=1.0)
        m = Matrix.Diagonal((w, 0.06, h, 1))
        rotm = (Matrix.Rotation(rnd.uniform(0, TAU), 4, "Y") @ Matrix.Rotation(rnd.uniform(-1.1, 1.1), 4, "X")
                @ Matrix.Rotation(rnd.uniform(-0.8, 0.8), 4, "Z"))
        full = Matrix.Translation((x, y, z)) @ rotm @ m
        bmesh.ops.transform(bm, matrix=full, verts=geom["verts"])
        idx = 0 if rnd.random() < 0.72 else (1 if rnd.random() < 0.6 else 2)
        for f in {f for v in geom["verts"] for f in v.link_faces}:
            f.material_index = idx
    for _ in range(stars):
        x, z = spot()
        star_shape(bm, Vector((x, rnd.uniform(-15, 18), z)), rnd.uniform(0.7, 1.4), rnd.uniform(0, TAU), 0)
    mats = [mat_gold("NoelConfettiGold", "#E8B04A", 0.25), mat_glossy("NoelConfettiRed", "#D11A2A"),
            mat_glossy("NoelConfettiGreen", "#1C8A44")]
    return bn.add(name, bn.mesh_from_bmesh(name, bm, mats, smooth=False))


def snowflake(bm, center, size, rot):
    """Flocon plat à six branches, posé sur le fond."""
    arm_w = size * 0.055
    for k in range(6):
        a = rot + TAU * k / 6
        d = Vector((math.cos(a), 0, math.sin(a)))
        p = Vector((-d.z, 0, d.x))
        segments = [(Vector((0, 0, 0)), d * size)]
        for f, l in ((0.45, 0.32), (0.7, 0.24)):
            root_ = d * size * f
            for s in (-1, 1):
                b = (d * math.cos(math.radians(50)) + p * s * math.sin(math.radians(50))).normalized()
                segments.append((root_, root_ + b * size * l))
        for a0, a1 in segments:
            dirn = (a1 - a0).normalized()
            side = Vector((-dirn.z, 0, dirn.x)) * arm_w
            vs = [bm.verts.new(center + v) for v in (a0 - side, a1 - side, a1 + side, a0 + side)]
            bm.faces.new(vs)


def snowflakes(name, seed, count=14):
    rnd = random.Random(seed)
    bm = bmesh.new()
    placed = []
    while len(placed) < count:
        x, z = rnd.uniform(-75, 75), rnd.uniform(-75, 75)
        if abs(x) < 42 and abs(z) < 42:
            continue
        if any((x - a) ** 2 + (z - b) ** 2 < 260 for a, b in placed):
            continue
        placed.append((x, z))
        snowflake(bm, Vector((x, 23.4, z)), rnd.uniform(3.5, 7.5), rnd.uniform(0, TAU))
    mat = bn.principled("NoelFlake", "#000000", Roughness=1.0, Specular_IOR_Level=0.0, Emission_Color="#C4D3E7", Emission_Strength=1.0)
    ob = bn.add(name, bn.mesh_from_bmesh(name, bm, mat, smooth=False))
    ob.visible_shadow = False
    return ob


def falling_snow(name, seed, count=90):
    rnd = random.Random(seed)
    bm = bmesh.new()
    for _ in range(count):
        x, z = rnd.uniform(-65, 65), rnd.uniform(-65, 65)
        if abs(x) < 18 and abs(z) < 16:
            continue
        geom = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=rnd.uniform(0.2, 0.55))
        bmesh.ops.translate(bm, verts=geom["verts"], vec=Vector((x, rnd.uniform(-25, 20), z)))
    mat = bn.principled("NoelSnowfall", "#FFFFFF", Roughness=0.7, Emission_Color="#FFFFFF", Emission_Strength=0.6)
    return bn.add(name, bn.mesh_from_bmesh(name, bm, mat, smooth=True))


# --- Neige saupoudrée -------------------------------------------------------

def dust_snow(name, objects, seed, density=0.4, size=(0.4, 0.85), up=0.6, min_area=0.06):
    """Petites mottes de neige sur les faces tournées vers le haut des objets."""
    rnd = random.Random(seed)
    root = bpy.data.objects[bn.ROOT]
    to_root = root.matrix_world.inverted()
    deps = bpy.context.evaluated_depsgraph_get()
    bm = bmesh.new()
    for ob in objects:
        ev = ob.evaluated_get(deps)
        me = ev.to_mesh()
        m = to_root @ ob.matrix_world
        nm = m.to_3x3().inverted().transposed()
        scale = abs(m.to_3x3().determinant()) ** (2 / 3)
        for poly in me.polygons:
            n = (nm @ poly.normal).normalized()
            area = poly.area * scale
            if n.z < up or area < min_area:
                continue
            expected = area * density
            k = int(expected) + (1 if rnd.random() < expected - int(expected) else 0)
            for _ in range(k):
                r = rnd.uniform(*size)
                geom = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0)
                mat = Matrix.Diagonal((r * rnd.uniform(1.0, 1.5), r * rnd.uniform(1.0, 1.4), r * 0.55, 1))
                mat.translation = m @ poly.center + n * r * 0.2
                bmesh.ops.transform(bm, matrix=mat, verts=geom["verts"])
        ev.to_mesh_clear()
    bn.lumpy(bm, seed, big=0.08, small=0.05)
    for f in bm.faces:
        f.smooth = True
    return bn.add(name, bn.mesh_from_bmesh(name, bm, bn.snow_material(), smooth=False))
