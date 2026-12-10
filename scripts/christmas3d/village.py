"""Village du pied de page en 3D (recette « village » de assets.py).

Une bande de W × H px CSS que le site répète en largeur (repeat-x). De
l'arrière vers l'avant : colline lointaine et sa forêt, plateau du village
(chalets, église, sapins, réverbères, grand sapin illuminé de la place,
bonshommes de neige), talus de neige au premier plan.

Raccord : le sol et les crêtes reviennent à l'identique tous les W px (sinus
dont la période divise W, bruit enroulé sur un cylindre). Chaque objet est
doublé une période plus loin de chaque côté, les lampes aussi : aucune
couture ne se voit. encode.py ajoute le ciel, le halo des fenêtres et le
fondu du bas.
"""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Quaternion, Vector, noise

import parts as P
import sprite
from sprite import bn, deco

W, H = 2400, 170
RING = W / math.tau  # rayon du cylindre qui rend le bruit périodique en x

# Lumière chaude des fenêtres, portes et réverbères (couleur, puissance en W).
WARM = (1.0, 0.56, 0.24)
POWER = {"window": 0.14, "door": 0.12, "lamp": 0.3}

# Sols vus de face : (bas en px CSS, profondeur avant, profondeur arrière).
FAR = (172.0, 420.0, 560.0)
MID = (178.0, 40.0, 300.0)
FRONT = (186.0, -40.0, 60.0)


# --- Sol périodique -----------------------------------------------------------

def ring_noise(x, depth, scale, seed):
    """Bruit (environ −1..1) qui revient à l'identique tous les W px en x."""
    a = math.tau * x / W
    p = Vector((RING * math.cos(a), RING * math.sin(a), depth)) * scale
    return noise.fractal(p + Vector((seed * 7.1, seed * 3.3, seed * 5.7)), 0.6, 2.0, 3)


def crest_wave(seed, base, amp, harmonics=(1, 2, 3, 5, 8)):
    """Hauteur (px) qui ondule et revient à l'identique tous les W px."""
    rnd = random.Random(seed)
    terms = [(k, rnd.uniform(0.0, math.tau), rnd.uniform(0.5, 1.0) / k ** 0.7) for k in harmonics]
    norm = sum(a for _, _, a in terms)
    return lambda x: base + amp * sum(a * math.sin(math.tau * k * x / W + ph) for k, ph, a in terms) / norm


def ground_y(crest, layer, x, depth):
    """Hauteur (px CSS depuis le haut) du sol `layer` = (bas, y0, y1) en (x, depth), sans grumeaux."""
    bottom, y0, y1 = layer
    v = min(1.0, max(0.0, (depth - y0) / (y1 - y0)))
    rise = 1.0 - (1.0 - v) ** 2.6
    return bottom + 8.0 - (crest(x % W) + 8.0) * rise


def bank(name, crest, layer, seed, material, step=4.0, rows=18, lumps=(0.9, 0.25), margin=160.0):
    """Nappe de neige vue de face (comme P.snow_bank) : elle sort de sous le
    sol au bord avant, s'arrondit et monte jusqu'à sa crête. D'un seul tenant,
    `margin` px plus large que la bande de chaque côté, jamais doublée : une
    neige coupée au raccord y perdrait de la lumière (diffusion sous la
    surface) et marquerait la couture. Sa forme étant périodique, le bord
    droit de l'image prolonge exactement le bord gauche."""
    bottom, y0, y1 = layer

    def height(x, depth):
        z = -ground_y(crest, layer, x, depth)
        return z + lumps[0] * ring_noise(x, depth, 0.035, seed) + lumps[1] * ring_noise(x, depth, 0.14, seed + 1)

    bm = bmesh.new()
    nx = int((W + 2 * margin) / step)
    grid = []
    normals = []
    ex, ed = step * 0.5, (y1 - y0) / rows * 0.5
    for j in range(rows + 1):
        depth = y0 + (y1 - y0) * j / rows
        row = []
        for i in range(nx + 1):
            x = -margin + (W + 2 * margin) * i / nx
            row.append(bm.verts.new((x, depth, height(x, depth))))
            # Normale tirée de la surface elle-même (périodique) : au bord,
            # la copie voisine a exactement la même, pas de ligne d'ombre.
            dx = (height(x + ex, depth) - height(x - ex, depth)) / (2 * ex)
            dd = (height(x, depth + ed) - height(x, depth - ed)) / (2 * ed)
            normals.append(Vector((-dx, -dd, 1.0)).normalized())
        grid.append(row)
    for j in range(rows):
        for i in range(nx):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    ob = P.obj(name, bm, [material], smooth=True)
    ob.data.normals_split_custom_set_from_vertices(normals)
    ob["noel_single"] = True
    return ob


# --- Matériaux ----------------------------------------------------------------

def planks_material(name, dark, light, scale=0.09):
    """Bois en planches (ou rondins) horizontales : bandes en creux."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    nt = bn._fresh_tree(mat)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Roughness"].default_value = 0.78
    coord = nt.nodes.new("ShaderNodeTexCoord")
    wave = nt.nodes.new("ShaderNodeTexWave")
    try:
        wave.wave_type = "BANDS"
        wave.bands_direction = "Z"
    except TypeError as error:
        print(error)
    wave.inputs["Scale"].default_value = scale
    wave.inputs["Distortion"].default_value = 0.0
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = bn.srgb(dark)
    ramp.color_ramp.elements[1].color = bn.srgb(light)
    ramp.color_ramp.elements[0].position = 0.15
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.55
    bump.inputs["Distance"].default_value = 0.6
    nt.links.new(coord.outputs["Object"], wave.inputs["Vector"])
    nt.links.new(wave.outputs["Fac"], ramp.inputs["Fac"])
    nt.links.new(wave.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def glow_material(name, color, strength, base="#2A1606"):
    """Verre éclairé de l'intérieur (fenêtre, lanterne) : couleur franche, pas de blanc brûlé."""
    return bn.principled(name, base, Roughness=0.25, Emission_Color=color, Emission_Strength=strength)


def snow_tinted(name, color):
    """Neige d'arrière-plan : même matière, plus sombre et sans paillettes (le lointain)."""
    mat = bn.snow_material(name, sparkle=False)
    bsdf = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
    bsdf.inputs["Base Color"].default_value = color
    return mat


def far_needle_materials():
    """Aiguilles de la forêt lointaine : bleu nuit sombre."""
    return [
        bn.principled("NoelThemeFarNeedleDark", "#08121C", Roughness=0.6),
        bn.principled("NoelThemeFarNeedle", "#0F1F2E", Roughness=0.6),
        bn.principled("NoelThemeFarNeedleLight", "#193044", Roughness=0.55),
        snow_tinted("NoelThemeFarFrost", (0.5, 0.58, 0.72, 1.0)),
    ]


# Index des matériaux du corps des bâtiments (BODY_MATS, dans cet ordre).
(LOGS, FALU, CREAM, PLASTER, SHINGLE, FRAME, TRIM, DOOR, STONE, DARK_GLASS, SHUTTER, SLATE, IRON, GOLD,
 WREATH, RED, CLOCK, COAL, CARROT, SNOW_BODY) = range(20)


def body_materials():
    return [
        planks_material("NoelThemeLogs", "#22130A", "#6A4327"),
        planks_material("NoelThemeFalu", "#3E100C", "#8E2F24", scale=0.12),
        bn.principled("NoelThemeCream", "#B9A98C", Roughness=0.85),
        bn.principled("NoelThemePlaster", "#9C968C", Roughness=0.9),
        bn.principled("NoelThemeShingle", "#2A1F1B", Roughness=0.8),
        bn.principled("NoelThemeFrame", "#2B1A10", Roughness=0.7),
        bn.principled("NoelThemeTrim", "#E2DDD2", Roughness=0.6),
        bn.principled("NoelThemeDoor", "#4A2416", Roughness=0.6),
        bn.principled("NoelThemeStone", "#4E423D", Roughness=0.9),
        bn.principled("NoelThemeDarkGlass", "#141D29", Roughness=0.12, Coat_Weight=0.8),
        bn.principled("NoelThemeShutter", "#2C4A36", Roughness=0.6),
        bn.principled("NoelThemeSlate", "#2A323F", Roughness=0.55),
        bn.principled("NoelThemeIron", "#17191D", Roughness=0.45, Metallic=0.6),
        P.gold_material(),
        bn.principled("NoelThemeWreath", "#1D5A2B", Roughness=0.55),
        P.glossy("NoelThemeVillageRed", "#B3121F", metallic=0.1),
        bn.principled("NoelThemeClock", "#F2E6C8", Roughness=0.4, Emission_Color="#FFE2A8",
                      Emission_Strength=0.6),
        bn.principled("NoelThemeCoal", "#0A0A0B", Roughness=0.5),
        bn.principled("NoelThemeCarrot", "#E0701E", Roughness=0.5),
        bn.snow_material("NoelThemeSnow", sparkle=True),
    ]


# Verres allumés (calque de lueur) : index dans LIT_MATS.
WINDOW, LANTERN, STAR = range(3)


def lit_materials():
    return [
        glow_material("NoelThemeWindowLit", "#FFB04E", 3.2),
        glow_material("NoelThemeLanternLit", "#FFC36A", 4.5),
        bn.principled("NoelThemeStarLit", "#E2A93B", Metallic=0.6, Roughness=0.25, Emission_Color="#FFD27A",
                      Emission_Strength=4.0),
    ]


# --- Formes simples -----------------------------------------------------------

def _place(verts, M):
    for v in verts:
        v.co = M @ v.co


def _faces_of(verts):
    return {f for v in verts for f in v.link_faces}


def _box(bm, lo, hi, mat, M):
    """Pavé de lo à hi (coins, repère local), posé dans la scène par M."""
    lo, hi = Vector(lo), Vector(hi)
    verts = bmesh.ops.create_cube(bm, size=1.0)["verts"]
    c, s = (lo + hi) / 2, hi - lo
    for v in verts:
        v.co = M @ Vector((c.x + v.co.x * s.x, c.y + v.co.y * s.y, c.z + v.co.z * s.z))
    for f in _faces_of(verts):
        f.material_index = mat


def _prism(bm, profile, y0, y1, mat, M):
    """Profil (x, z) fermé, extrudé de y0 à y1 (repère local), posé par M."""
    front = [bm.verts.new(M @ Vector((x, y0, z))) for x, z in profile]
    back = [bm.verts.new(M @ Vector((x, y1, z))) for x, z in profile]
    n = len(profile)
    faces = [bm.faces.new(front[::-1]), bm.faces.new(back)]
    for k in range(n):
        faces.append(bm.faces.new((front[k], front[(k + 1) % n], back[(k + 1) % n], back[k])))
    for f in faces:
        f.material_index = mat


def _slab(bm, quad, normal, thick, mat, M):
    """Plaque : le quadrilatère `quad` (repère local) épaissi de `thick` le long de `normal`."""
    lo = [Vector(p) for p in quad]
    hi = [p + Vector(normal) * thick for p in lo]
    a, b, c, d, e, f, g, h = [bm.verts.new(M @ p) for p in lo + hi]
    for q in ((d, c, b, a), (e, f, g, h), (a, b, f, e), (b, c, g, f), (c, d, h, g), (d, a, e, h)):
        bm.faces.new(q).material_index = mat


def _cylinder(bm, base, height, radius, mat, M, segments=10, radius_top=None):
    verts = bmesh.ops.create_cone(bm, cap_ends=True, segments=segments, radius1=radius,
                                  radius2=radius if radius_top is None else radius_top, depth=height)["verts"]
    _place(verts, M @ Matrix.Translation(Vector(base) + Vector((0.0, 0.0, height / 2))))
    for f in _faces_of(verts):
        f.material_index = mat


def _pyramid(bm, base, half, height, mat, M):
    """Pyramide à base carrée (côtés alignés sur les axes locaux)."""
    verts = bmesh.ops.create_cone(bm, cap_ends=True, segments=4, radius1=half * math.sqrt(2), radius2=0.0,
                                  depth=height)["verts"]
    _place(verts, M @ Matrix.Translation(Vector(base) + Vector((0.0, 0.0, height / 2)))
           @ Matrix.Rotation(math.pi / 4, 4, "Z"))
    for f in _faces_of(verts):
        f.material_index = mat


def _sphere(bm, center, radius, mat, M, segments=(12, 8)):
    verts = bmesh.ops.create_uvsphere(bm, u_segments=segments[0], v_segments=segments[1], radius=radius)["verts"]
    _place(verts, M @ Matrix.Translation(center))
    for f in _faces_of(verts):
        f.material_index = mat
        f.smooth = True


def _torus(bm, center, axis_matrix, major, minor, mat, M, seg=(16, 6)):
    """Anneau dans le plan (x, y) de axis_matrix, centré en `center` (repère local)."""
    rings = []
    for i in range(seg[0]):
        a = math.tau * i / seg[0]
        ring = []
        for j in range(seg[1]):
            b = math.tau * j / seg[1]
            r = major + minor * math.cos(b)
            p = Vector((r * math.cos(a), r * math.sin(a), minor * math.sin(b)))
            ring.append(bm.verts.new(M @ (Vector(center) + axis_matrix @ p)))
        rings.append(ring)
    for i in range(seg[0]):
        for j in range(seg[1]):
            a, b = rings[i], rings[(i + 1) % seg[0]]
            f = bm.faces.new((a[j], b[j], b[(j + 1) % seg[1]], a[(j + 1) % seg[1]]))
            f.material_index = mat
            f.smooth = True


def _frame(c, n):
    """Repère d'une ouverture dans un mur : x le long du mur, y vers le haut, z vers l'extérieur."""
    up = Vector((0.0, 0.0, 1.0))
    n = Vector(n).normalized()
    t = up.cross(n)
    B = Matrix((t, up, n)).transposed().to_4x4()
    return Matrix.Translation(Vector(c)) @ B


# --- Le chantier ------------------------------------------------------------

class Village:
    """Ce qui s'accumule pendant la construction, avant d'en faire des objets."""

    def __init__(self):
        self.body = bmesh.new()      # murs, toits, cadres… (BODY_MATS)
        self.lit = bmesh.new()       # verres allumés (LIT_MATS), calque de lueur
        self.ice = bmesh.new()       # glaçons
        self.roof_snow = []          # blobs de neige des toits
        self.snow = []               # petits paquets (appuis, cheminées, lanternes, pieds de murs)
        self.lights = []             # (position px, sorte)
        self.mid = MID_CREST

    def drift(self, p, radius=6.5, flat=0.5):
        """Petit tas de neige au sol, posé sur le plateau du village en p (px)."""
        y = ground_y(self.mid, MID, p.x, p.y)
        self.snow.append((Vector((p.x, p.y, -y + radius * 0.12)), radius, (1.25, 1.25, flat), Quaternion()))


MID_CREST = crest_wave(43, 44.0, 7.0)


def opening(v, M, c, n, ww, wh, lit, rnd, trim=FRAME, shutters=False, arch=False, sill=True):
    """Fenêtre (repère local de la maison) : vitre, cadre et croisillon, appui
    enneigé, volets s'il y en a ; allumée, elle a sa lampe au-dehors."""
    F = M @ _frame(c, n)
    if arch:
        k = 8
        r = ww / 2
        pts = [(-r, -wh / 2), (r, -wh / 2)]
        pts += [(r * math.cos(math.pi * i / k), wh / 2 - r + r * math.sin(math.pi * i / k)) for i in range(k + 1)]
    else:
        pts = [(-ww / 2, -wh / 2), (ww / 2, -wh / 2), (ww / 2, wh / 2), (-ww / 2, wh / 2)]
    target = v.lit if lit else v.body
    face = target.faces.new([target.verts.new(F @ Vector((x, y, 0.12))) for x, y in pts])
    face.material_index = WINDOW if lit else DARK_GLASS
    fw, fd = 0.85, 0.9
    _box(v.body, (-ww / 2 - fw, -wh / 2 - fw, 0.0), (-ww / 2, wh / 2 - (ww / 2 if arch else -fw), fd), trim, F)
    _box(v.body, (ww / 2, -wh / 2 - fw, 0.0), (ww / 2 + fw, wh / 2 - (ww / 2 if arch else -fw), fd), trim, F)
    _box(v.body, (-0.3, -wh / 2, 0.0), (0.3, wh / 2 - (ww * 0.1 if arch else 0.0), fd * 0.7), trim, F)
    if not arch:
        _box(v.body, (-ww / 2, wh / 2, 0.0), (ww / 2, wh / 2 + fw, fd), trim, F)
        _box(v.body, (-ww / 2, -0.3, 0.0), (ww / 2, 0.3, fd * 0.7), trim, F)
    if sill:
        _box(v.body, (-ww / 2 - 1.4, -wh / 2 - fw - 0.8, 0.0), (ww / 2 + 1.4, -wh / 2 - fw, 2.0), trim, F)
        q = (F.to_3x3().normalized()).to_quaternion()
        rr = (ww / 2 + 1.8) / P.META_K
        v.snow.append((F @ Vector((0.0, -wh / 2 - fw + 0.5, 1.2)), rr, (1.0, 1.4 / (rr * P.META_K), 1.5 / (rr * P.META_K)), q))
    if shutters:
        for s in (-1, 1):
            x0 = s * (ww / 2 + fw + 0.3)
            x1 = s * (ww / 2 + fw + 0.3 + ww * 0.48)
            _box(v.body, (min(x0, x1), -wh / 2, 0.0), (max(x0, x1), wh / 2, 0.55), SHUTTER, F)
    if lit:
        v.lights.append((F @ Vector((0.0, 0.0, 9.0)), "window"))


def front_door(v, M, c, n, dw, dh, rnd, wreath=False, lamp=True, trim=FRAME):
    """Porte (c : milieu du bas, sur le mur) avec son encadrement, une
    couronne parfois et une petite lanterne allumée à côté."""
    F = M @ _frame(Vector(c) + Vector((0.0, 0.0, dh / 2)), n)
    _box(v.body, (-dw / 2, -dh / 2, 0.0), (dw / 2, dh / 2, 0.6), DOOR, F)
    _box(v.body, (-dw / 2 - 0.9, -dh / 2, 0.0), (-dw / 2, dh / 2 + 0.9, 1.0), trim, F)
    _box(v.body, (dw / 2, -dh / 2, 0.0), (dw / 2 + 0.9, dh / 2 + 0.9, 1.0), trim, F)
    _box(v.body, (-dw / 2, dh / 2, 0.0), (dw / 2, dh / 2 + 0.9, 1.0), trim, F)
    if wreath:
        _torus(v.body, (0.0, dh * 0.16, 1.2), Matrix.Identity(3), 1.9, 0.75, WREATH, F)
        _sphere(v.body, Vector((0.0, dh * 0.16 - 1.9, 1.7)), 0.6, RED, F, (8, 6))
    if lamp:
        x = dw / 2 + 2.6
        _box(v.lit, (x - 0.9, dh * 0.22, 0.9), (x + 0.9, dh * 0.22 + 2.4, 2.7), LANTERN, F)
        _box(v.body, (x - 1.2, dh * 0.22 + 2.4, 0.6), (x + 1.2, dh * 0.22 + 3.0, 3.0), IRON, F)
        v.lights.append((F @ Vector((x, dh * 0.2, 6.0)), "door"))


def roof(v, M, R, hw, hl, wall, rh, rnd, ov=3.5, ovg=3.0, th=1.6, snow=1.0):
    """Toit à deux pans (faîtage le long de y) et sa couche de neige, qui
    déborde en bourrelet arrondi aux égouts et aux pignons."""
    s = rh / hw
    ridge = wall + rh
    for sgn in (-1.0, 1.0):
        eave = Vector((sgn * (hw + ov), 0.0, wall - ov * s))
        quad = [Vector((0.0, -hl - ovg, ridge)), Vector((eave.x, -hl - ovg, eave.z)),
                Vector((eave.x, hl + ovg, eave.z)), Vector((0.0, hl + ovg, ridge))]
        if sgn < 0:
            quad = quad[::-1]
        n = Vector((sgn * s, 0.0, 1.0)).normalized()
        _slab(v.body, quad, n, th, SHINGLE, M)
        if not snow:
            continue
        d = eave - Vector((0.0, 0.0, ridge))
        run = d.length
        d.normalize()
        q = (R.to_3x3() @ Matrix((d, Vector((0.0, sgn, 0.0)), n)).transposed()).to_quaternion()
        span = 2 * (hl + ovg)
        nu = max(2, round(run / 5.0))
        nv = max(2, round(span / 5.0))
        for i in range(nu + 1):
            for j in range(nv + 1):
                p = Vector((0.0, -hl - ovg + span * j / nv, ridge)) + d * (run * i / nu) + n * (th + 1.8)
                p += Vector((rnd.uniform(-0.6, 0.6), rnd.uniform(-0.6, 0.6), 0.0))
                v.roof_snow.append((M @ p, 7.5 * snow * rnd.uniform(0.92, 1.08), (1.0, 1.0, 0.55), q))
    return ridge


def icicles(v, M, a, b, rnd, count):
    """Glaçons pendus le long de l'égout, de a à b (repère local)."""
    for k in range(count):
        p = Vector(a).lerp(Vector(b), (k + rnd.uniform(0.2, 0.8)) / count)
        L = rnd.uniform(1.6, 4.4)
        verts = bmesh.ops.create_cone(v.ice, cap_ends=False, segments=8, radius1=0.03,
                                      radius2=rnd.uniform(0.45, 0.65), depth=L)["verts"]
        _place(verts, M @ Matrix.Translation(p - Vector((0.0, 0.0, L / 2))))


def chimney(v, M, R, hw, hl, wall, rh, rnd, size=2.4):
    sgn = rnd.choice((-1.0, 1.0))
    cx = sgn * hw * rnd.uniform(0.35, 0.55)
    cy = rnd.uniform(-0.3, 0.3) * hl
    ridge = wall + rh
    roof_z = ridge - abs(cx) * rh / hw
    top = ridge + rnd.uniform(2.0, 6.0)
    _box(v.body, (cx - size, cy - size, roof_z - 3.0), (cx + size, cy + size, top), STONE, M)
    _box(v.body, (cx - size - 0.5, cy - size - 0.5, top - 1.0), (cx + size + 0.5, cy + size + 0.5, top + 0.4), STONE, M)
    v.snow.append((M @ Vector((cx, cy, top + 1.4)), (size + 0.9) / P.META_K, (1.0, 1.0, 0.42),
                   R.to_3x3().to_quaternion()))


def cottage(v, x, depth, width, wall, length, yaw, rnd, style, lit=0.85):
    """Chalet vu de trois quarts : pignon vers l'avant, un long pan visible.
    style : (matériau des murs, matériau des cadres, volets)."""
    walls, trim, shutters = style
    hw, hl = width / 2.0, length / 2.0
    rh = hw * rnd.uniform(0.82, 1.05)
    R = Matrix.Rotation(math.radians(yaw), 4, "Z")
    # Posé au niveau du sol de sa façade avant (le reste s'enfonce).
    front = R @ Vector((0.0, -hl, 0.0))
    base_y = ground_y(v.mid, MID, x + front.x, depth + front.y)
    M = Matrix.Translation(P.css(x, base_y, depth)) @ R
    _prism(v.body, [(-hw, -14.0), (hw, -14.0), (hw, wall), (0.0, wall + rh), (-hw, wall)], -hl, hl, walls, M)
    ridge = roof(v, M, R, hw, hl, wall, rh, rnd)
    if rnd.random() < 0.85:
        chimney(v, M, R, hw, hl, wall, rh, rnd)
    side = -1.0 if yaw > 0 else 1.0
    ww = max(5.2, min(7.6, width * 0.15))
    wh = ww * 1.25
    # Pignon avant : une ou deux fenêtres, une lucarne sous le faîtage.
    gable = [0.0] if width < 40 else [-width * 0.22, width * 0.22]
    for gx in gable:
        opening(v, M, (gx, -hl, wall * 0.48), (0.0, -1.0, 0.0), ww, wh, rnd.random() < lit, rnd, trim, shutters)
    opening(v, M, (0.0, -hl, wall + rh * 0.36), (0.0, -1.0, 0.0), ww * 0.7, ww * 0.7, rnd.random() < lit * 0.8,
            rnd, trim, sill=False)
    # Long pan visible : fenêtres et porte.
    slots = max(2, int(length / 15))
    door_slot = rnd.randrange(slots)
    for k in range(slots):
        yy = -hl + length * (k + 0.5) / slots
        c = (side * hw, yy, 0.0)
        if k == door_slot:
            front_door(v, M, c, (side, 0.0, 0.0), ww * 1.0, wall * 0.58, rnd, wreath=rnd.random() < 0.6, trim=trim)
        else:
            opening(v, M, (side * hw, yy, wall * 0.48), (side, 0.0, 0.0), ww, wh, rnd.random() < lit, rnd, trim,
                    shutters)
    # Glaçons sous l'égout visible et neige au pied des murs vus.
    s = rh / hw
    ez = wall - 3.5 * s - 1.2
    icicles(v, M, (side * (hw + 3.2), -hl - 2.5, ez), (side * (hw + 3.2), hl + 2.5, ez), rnd,
            max(3, int(length / 7)))
    for k in range(int(width / 5) + 1):
        v.drift(M @ Vector((-hw + width * k / int(width / 5), -hl - 1.5, 0.0)), rnd.uniform(5.0, 7.0))
    for k in range(int(length / 5) + 1):
        v.drift(M @ Vector((side * (hw + 1.5), -hl + length * k / int(length / 5), 0.0)), rnd.uniform(5.0, 7.0))
    return ridge


def church(v, x, depth, yaw, rnd):
    """Église : nef crépie, clocher contre le pignon avant avec horloge et
    flèche d'ardoise enneigée, fenêtres en arc allumées, porte ouverte."""
    width, wall, length = 50.0, 32.0, 70.0
    hw, hl = width / 2, length / 2
    rh = hw * 1.0
    R = Matrix.Rotation(math.radians(yaw), 4, "Z")
    front = R @ Vector((0.0, -hl - 16.0, 0.0))
    base_y = ground_y(v.mid, MID, x + front.x, depth + front.y)
    M = Matrix.Translation(P.css(x, base_y, depth)) @ R
    _prism(v.body, [(-hw, -14.0), (hw, -14.0), (hw, wall), (0.0, wall + rh), (-hw, wall)], -hl, hl, PLASTER, M)
    roof(v, M, R, hw, hl, wall, rh, rnd, ov=3.0, ovg=2.5)
    side = -1.0 if yaw > 0 else 1.0
    for k in range(3):
        yy = -hl + length * (k + 0.75) / 3.4
        opening(v, M, (side * hw, yy, wall * 0.5), (side, 0.0, 0.0), 6.4, 14.0, True, rnd, TRIM, arch=True)
    # Clocher.
    tw = 9.5
    ty = -hl - tw + 2.0
    top = wall + rh + 8.0
    _box(v.body, (-tw, ty - tw, -14.0), (tw, ty + tw, top), PLASTER, M)
    _box(v.body, (-tw - 1.0, ty - tw - 1.0, top), (tw + 1.0, ty + tw + 1.0, top + 1.6), STONE, M)
    fy = ty - tw
    opening(v, M, (0.0, fy, 7.0), (0.0, -1.0, 0.0), 7.0, 14.0, True, rnd, TRIM, arch=True, sill=False)
    opening(v, M, (0.0, fy, wall * 0.62), (0.0, -1.0, 0.0), 4.4, 9.0, True, rnd, TRIM, arch=True)
    # Horloge.
    C = M @ _frame((0.0, fy, top - 7.0), (0.0, -1.0, 0.0))
    verts = bmesh.ops.create_circle(v.body, cap_ends=True, segments=24, radius=4.6)["verts"]
    _place(verts, C @ Matrix.Translation((0.0, 0.0, 0.35)))
    for f in _faces_of(verts):
        f.material_index = CLOCK
    _torus(v.body, (0.0, 0.0, 0.35), Matrix.Identity(3), 4.8, 0.45, GOLD, C, (24, 6))
    _box(v.body, (-0.3, -0.2, 0.4), (0.3, 3.2, 0.8), IRON, C)
    _box(v.body, (-0.25, -0.2, 0.4), (2.4, 0.25, 0.8), IRON, C)
    # Flèche, neige sur son pied et sur la corniche, boule dorée.
    spire_base = top + 1.6
    spire_h = 34.0
    _pyramid(v.body, (0.0, ty, spire_base), tw + 1.6, spire_h, SLATE, M)
    _sphere(v.body, Vector((0.0, ty, spire_base + spire_h + 1.2)), 1.5, GOLD, M)
    for k in range(int(2 * (tw + 1.0) / 4) + 1):
        for edge_y in (ty - tw - 0.6,):
            p = Vector((-tw - 1.0 + 2 * (tw + 1.0) * k / int(2 * (tw + 1.0) / 4), edge_y, top + 2.4))
            v.snow.append((M @ p, 3.6 / P.META_K, (1.0, 0.7, 0.45), R.to_3x3().to_quaternion()))
    half = tw + 1.6
    for face in range(4):
        a = face * math.pi / 2
        out = Vector((math.sin(a), -math.cos(a), 0.0))
        n = (out * spire_h + Vector((0.0, 0.0, half))).normalized()
        up_slope = (Vector((0.0, 0.0, spire_h)) - out * half).normalized()
        along = up_slope.cross(n)
        q = (R.to_3x3() @ Matrix((along, up_slope, n)).transposed()).to_quaternion()
        for i in range(3):
            u = 0.05 + 0.09 * i
            for j in range(-2, 3):
                w_ = half * (1.0 - u) * 0.8 * j / 2
                p = Vector((0.0, ty, spire_base)) + out * half * (1.0 - u) + Vector((0.0, 0.0, spire_h * u))
                p = p + along * w_ + n * 1.2
                v.roof_snow.append((M @ p, 6.0 * (1.0 - u), (1.0, 1.0, 0.5), q))
    icicles(v, M, (side * (hw + 2.8), -hl - 2.0, wall - 3.0 - 1.2), (side * (hw + 2.8), hl + 2.0, wall - 4.2), rnd,
            int(length / 7))
    for k in range(9):
        v.drift(M @ Vector((-tw + 2 * tw * k / 8, ty - tw - 1.5, 0.0)), rnd.uniform(5.0, 7.0))
    for k in range(int(length / 5) + 1):
        v.drift(M @ Vector((side * (hw + 1.5), -hl + length * k / int(length / 5), 0.0)), rnd.uniform(5.0, 7.0))


def lamp_post(v, x, depth, rnd, h=24.0):
    """Réverbère : mât de fonte, lanterne allumée, chapeau enneigé, lampe au-dehors."""
    base_y = ground_y(v.mid, MID, x, depth)
    M = Matrix.Translation(P.css(x, base_y, depth))
    _cylinder(v.body, (0.0, 0.0, -8.0), h + 8.0, 0.75, IRON, M)
    _cylinder(v.body, (0.0, 0.0, -1.0), 3.0, 1.4, IRON, M, radius_top=0.9)
    _box(v.body, (-2.2, -2.2, h - 0.6), (2.2, 2.2, h + 0.2), IRON, M)
    _box(v.lit, (-1.6, -1.6, h + 0.2), (1.6, 1.6, h + 4.8), LANTERN, M)
    for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
        _box(v.body, (sx * 1.6 - 0.3, sy * 1.6 - 0.3, h + 0.2), (sx * 1.6 + 0.3, sy * 1.6 + 0.3, h + 4.8), IRON, M)
    _pyramid(v.body, (0.0, 0.0, h + 4.8), 2.9, 2.8, IRON, M)
    v.snow.append((M @ Vector((0.0, 0.0, h + 6.6)), 3.4 / P.META_K, (1.0, 1.0, 0.5), Quaternion()))
    v.lights.append((M @ Vector((0.0, -1.5, h + 2.4)), "lamp"))
    v.drift(M @ Vector((0.0, 0.0, 0.0)), 5.0)


def snowman(v, x, depth, rnd, size=1.0, turn=0.0):
    """Bonhomme de neige : trois boules, yeux de charbon, nez carotte, écharpe rouge."""
    base_y = ground_y(v.mid, MID, x, depth)
    M = Matrix.Translation(P.css(x, base_y, depth)) @ Matrix.Rotation(math.radians(turn), 4, "Z") \
        @ Matrix.Scale(size, 4)
    z = 0.0
    for r in (4.2, 3.1, 2.2):
        _sphere(v.body, Vector((0.0, 0.0, z + r * 0.85)), r, SNOW_BODY, M, (20, 14))
        z += r * 1.6
    head = Vector((0.0, 0.0, z - 2.2 * 0.75))
    for s in (-1, 1):
        _sphere(v.body, head + Vector((s * 0.8, -1.9, 0.55)), 0.32, COAL, M, (8, 6))
    verts = bmesh.ops.create_cone(v.body, cap_ends=True, segments=8, radius1=0.42, radius2=0.04, depth=2.6)["verts"]
    _place(verts, M @ Matrix.Translation(head + Vector((0.0, -3.2, 0.0))) @ Matrix.Rotation(math.pi / 2, 4, "X"))
    for f in _faces_of(verts):
        f.material_index = CARROT
    _torus(v.body, (0.0, 0.0, z - 2.2 * 1.55), Matrix.Identity(3), 2.2, 0.7, RED, M, (16, 6))
    _box(v.body, (1.2, -2.6, z - 2.2 * 1.55 - 3.6), (2.4, -1.9, z - 2.2 * 1.55), RED, M)


def town_tree(v, x, depth, h, rnd):
    """Grand sapin de la place : guirlande d'ampoules de couleur en spirale,
    boules, étoile dorée au sommet."""
    base_y = ground_y(v.mid, MID, x, depth)
    bm = bmesh.new()
    reach = 0.27
    stems = P.fir_tree(bm, rnd, x, base_y, h, depth=depth, reach=reach, needle=(4.2, 6.4), gap=3.4, frost=0.04,
                       min_branch=1.6)
    P.obj("TownTree", bm, P.needle_materials())
    P.fir_trunk("TownTreeTrunk", x, base_y, h, depth=depth)
    v.tree_snow = P.fir_snow(stems, rnd, needle=5.3, cover=0.5, thick=(1.0, 1.8), min_length=7.0)
    top = base_y - h
    crown_bottom = base_y - h * 0.07

    def spot(t, az, inset):
        span = h * reach * (0.06 + 0.94 * t ** 1.05)
        y = top + h * 0.025 + (crown_bottom - top - h * 0.025) * t + span * 0.28
        r = span * inset
        return Vector((x + r * math.cos(az), depth + r * math.sin(az), -y))

    colors = [P.bulb_glass(), P.bulb_glass("NoelThemeBulbRed", "#FFD6C8", "#FF4636", "#9E0F0F"),
              P.bulb_glass("NoelThemeBulbBlue", "#E6F6FF", "#4FB0FF", "#0E4FB8"),
              P.bulb_glass("NoelThemeBulbGreen", "#E8FFE0", "#5BE07A", "#127A2E")]
    socket = P.plastic_material("NoelThemeSocket", "#123020")
    meshes = [bmesh.new() for _ in colors]
    count = 90
    for k in range(count):
        t = 0.07 + 0.88 * (k + 0.5) / count
        az = 5.0 * math.tau * t + 0.6
        if math.sin(az) > 0.3:
            continue
        p = spot(t, az, 0.8)
        d = Vector((math.cos(az), math.sin(az), -0.35))
        P.bulb(meshes[k % len(colors)], p, d, 2.7, P.MINI)
    for i, (bm_, glass) in enumerate(zip(meshes, colors)):
        P.obj(f"TownTreeBulbs{i}", bm_, [glass, socket], glow=0)
    baubles = bmesh.new()
    for k in range(18):
        t = rnd.uniform(0.2, 0.92)
        az = rnd.uniform(math.pi * 1.1, math.pi * 1.9)
        _sphere(baubles, spot(t, az, 0.84), rnd.uniform(1.5, 2.0), k % 2, Matrix.Identity(4), (14, 10))
    P.obj("TownTreeBaubles", baubles, [P.glossy("NoelThemeVillageRed", "#B3121F", metallic=0.1),
                                        P.gold_material()])
    star = bmesh.new()
    deco.star_shape(star, P.css(x, top - 3.5, depth - 2.0), 5.6, 0.0, STAR, depth=1.0)
    for f in star.faces:
        f.smooth = False
    sm = P.obj("TownTreeStar", star, lit_materials(), glow=0)
    sm["noel_star"] = True


def forest(name, trees, rnd, materials, needle, gap, snow):
    """Des sapins (x, sol, hauteur, profondeur) en un seul objet, et leur neige."""
    bm = bmesh.new()
    blobs = []
    for x, base, h, depth in trees:
        stems = P.fir_tree(bm, rnd, x, base, h, depth=depth, density=0.85, needle=needle, gap=gap, frost=0.05,
                           min_branch=needle[0] * 0.3)
        blobs += P.fir_snow(stems, rnd, needle=sum(needle) / 2, **snow)
    P.obj(name, bm, materials)
    return blobs


# --- Recette ------------------------------------------------------------------

def build():
    rnd = random.Random(2412)
    # Lune haute (ombres courtes, pas de traînées sur les pentes), assez
    # faible pour que la neige reste bleutée et que les fenêtres ressortent.
    sprite.sun("NoelThemeKey", (-0.35, 0.4, -0.85), 1.9, (0.72, 0.82, 1.0), 14)
    sprite.sun("NoelThemeFill", (0.7, 0.5, -0.3), 0.4, (0.45, 0.56, 0.82), 35)
    # Contre-jour sans ombre : il ourle la neige sans tirer de traînées vers l'avant.
    sprite.sun("NoelThemeRim", (0.15, -0.6, -0.75), 1.2, (0.72, 0.81, 1.0), 8, shadow=False)
    v = Village()

    far_crest = crest_wave(41, 86.0, 18.0)
    front_crest = crest_wave(47, 30.0, 7.0)
    bank("FarHill", far_crest, FAR, 41, snow_tinted("NoelThemeFarSnow", (0.11, 0.16, 0.26, 1.0)), step=6.0)
    bank("VillageGround", MID_CREST, MID, 43, bn.snow_material("NoelThemeSnow", sparkle=True))
    bank("FrontBank", front_crest, FRONT, 47, bn.snow_material("NoelThemeSnow", sparkle=True), step=3.0)

    # Forêt lointaine sur la colline, sapins derrière les maisons.
    # Forêt lointaine en bosquets : plus dense par endroits, des clairières ailleurs.
    far_trees = []
    groves = [(rnd.uniform(0.0, W), rnd.uniform(60.0, 160.0)) for _ in range(14)]
    while len(far_trees) < 120:
        cx, spread = groves[rnd.randrange(len(groves))]
        x = (cx + rnd.gauss(0.0, spread)) % W
        depth = rnd.uniform(468.0, 548.0)
        far_trees.append((x, ground_y(far_crest, FAR, x, depth) + 2.0, rnd.uniform(22.0, 52.0), depth))
    far_trees.sort(key=lambda tree: -tree[3])
    far_snow = forest("FarForest", far_trees, rnd, far_needle_materials(), (2.6, 3.8), 2.2,
                      dict(cover=0.7, thick=(0.6, 1.1), min_length=4.0))

    houses = []
    slots = 18
    tree_x, church_x = 960.0, 1660.0
    for i in range(slots):
        x = (i + 0.2 + rnd.random() * 0.6) * W / slots
        if abs(x - tree_x) < 75 or abs(x - church_x) < 85:
            continue
        houses.append(x)
    mid_trees = []
    for k in range(16):
        x = (k + rnd.random()) * W / 16
        depth = rnd.uniform(262.0, 296.0)
        mid_trees.append((x, ground_y(MID_CREST, MID, x, depth) + 2.0, rnd.uniform(34.0, 66.0), depth))
    mid_snow = forest("VillageFirs", mid_trees, rnd, P.night_needle_materials(), (4.6, 6.8), 3.6,
                      dict(cover=0.85, thick=(1.0, 1.9), min_length=6.0))

    styles = [(LOGS, FRAME, False), (LOGS, FRAME, True), (FALU, TRIM, False), (FALU, TRIM, True),
              (CREAM, FRAME, True)]
    for i, x in enumerate(houses):
        depth = 178.0 + (i % 2) * 46.0 + rnd.uniform(-8.0, 12.0)
        width = rnd.uniform(34.0, 52.0)
        cottage(v, x, depth, width, rnd.uniform(18.0, 26.0), rnd.uniform(32.0, 50.0),
                rnd.choice((-1, 1)) * rnd.uniform(18.0, 36.0), rnd, styles[rnd.randrange(len(styles))])
    church(v, church_x, 236.0, -14.0, rnd)
    town_tree(v, tree_x, 150.0, 100.0, rnd)
    for x in (tree_x - 44.0, tree_x + 46.0):
        lamp_post(v, x, 132.0, rnd)
    for k in range(6):
        x = (k + 0.5) * W / 6 + rnd.uniform(-60.0, 60.0)
        if abs(x - tree_x) > 120 and abs(x - church_x) > 70:
            lamp_post(v, x, rnd.uniform(126.0, 140.0), rnd)
    snowman(v, tree_x + 28.0, 118.0, rnd, 1.0, -20.0)
    snowman(v, 2010.0, 122.0, rnd, 0.9, 25.0)

    # Objets.
    v.body.normal_update()
    bmesh.ops.recalc_face_normals(v.body, faces=v.body.faces)
    P.obj("VillageBuildings", v.body, body_materials())
    P.obj("VillageLit", v.lit, lit_materials(), glow=0)
    P.obj("VillageIcicles", v.ice, [bn.ice_material()])
    P.snow_blobs("VillageRoofSnow", v.roof_snow, 51, resolution=0.6, lumps=(0.5, 0.15))
    P.snow_blobs("VillageSnow", v.snow, 52, resolution=0.5, lumps=(0.35, 0.12))
    P.snow_blobs("VillageTreeSnow", v.tree_snow, 53, resolution=0.4, lumps=(0.2, 0.08))
    P.snow_blobs("VillageFirSnow", mid_snow, 54, resolution=0.5, lumps=(0.3, 0.1))
    far = P.snow_blobs("FarForestSnow", far_snow, 55, resolution=0.4, lumps=(0.15, 0.05), sparkle=False)
    if far is not None:
        far.data.materials[0] = snow_tinted("NoelThemeFarSnow2", (0.5, 0.58, 0.72, 1.0))

    # La bande se répète : tout est doublé une période plus loin de chaque côté.
    for ob in list(sprite.objects()):
        if ob.get("noel_glow") is None:
            ob["noel_occlude"] = True
        if ob.get("noel_single"):
            continue
        for k in (-1, 1):
            dup = ob.copy()
            bn.collection().objects.link(dup)
            dup.location = ob.location + Vector((k * W, 0.0, 0.0))
    for i, (p, kind) in enumerate(v.lights):
        for k in (-1, 0, 1):
            x = p.x + k * W
            if -200.0 < x < W + 200.0:
                data = bpy.data.lights.new(f"NoelThemeVillageLamp{i}_{k + 1}", "POINT")
                data.energy = POWER[kind]
                data.color = WARM
                data.shadow_soft_size = 2.0 * sprite.U
                ob = bn.add(data.name, data, parent=False)
                ob.location = Vector((x, p.y, p.z)) * sprite.U
    print("village :", len(houses), "maisons,", len(v.lights), "lampes")
