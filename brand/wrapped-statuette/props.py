"""Outils des trophées de la statuette (page « Ton profil » du Wrapped).

Un trophée = le même corps doré, et un objet différent levé au-dessus de la
tête : un par profil de spectateur. Chaque objet est une fonction décorée par
`@trophy(...)` (fichiers `t_*.py`). Elle reçoit un `Trophy`, dont les méthodes
(`lathe`, `plate`, `tube`, `ball`, `box`, `ring`…) fabriquent des pièces déjà
rangées dans la collection du trophée et attachées à l'axe qui tourne.

Repères d'un objet : x vers la droite de l'image, y vers le fond (la caméra
regarde vers +y), z la hauteur depuis le pied de la figure. Le haut de la tête
est à z = 0,738 ; l'objet tient entre LOW et TOP, à moins de REACH de l'axe.

Règle de symétrie, à tenir par tous les objets : l'objet doit être identique à
lui-même tourné d'un demi-tour autour de l'axe vertical. La planche du site ne
couvre en effet qu'un demi-tour (voir statuette.py) : un objet qui ne tient
pas la règle « sauterait » à chaque demi-tour. Le plus simple : une forme
symétrique gauche-droite et avant-arrière, centrée sur l'axe. Un détail posé
sur la face avant (un œil, une vitre, des rayures) reçoit son jumeau à
l'arrière avec `janus()`.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector, geometry

# Enveloppe d'un objet (hauteurs depuis le pied de la figure).
LOW = 0.752          # au-dessus de la tête (0,738)
MID = 0.884          # centre de l'enveloppe
TOP = 1.019          # jamais plus haut : c'est le haut de l'image
RADIUS = 0.135       # rayon confortable autour de (0, 0, MID)
REACH = 0.150        # jamais plus loin de l'axe, bras et mains compris

TROPHIES = {}


def trophy(ident, grip, elbow=None, hand=None):
    """Déclare un trophée.

    - `grip` : (x, z) du poignet droit, là où la main touche l'objet (le bras gauche est son miroir) ;
    - `elbow` : (x, z) du point qui écarte le coude (par défaut, un coude ouvert comme celui de la bobine) ;
    - `hand` : demi-axes (x, y, z) de la main, si l'objet se tient autrement que par le bord.
    """
    def register(build):
        TROPHIES[ident] = {'id': ident, 'build': build, 'grip': grip, 'elbow': elbow, 'hand': hand}
        return build
    return register


# ─── Tracés (suites de points (x, z), vus de face) ───────────────────────────

def circle(cx, cz, radius, count=64, start=0.0):
    return ellipse(cx, cz, radius, radius, count, start)


def ellipse(cx, cz, rx, rz, count=64, start=0.0):
    first = math.radians(start)
    return [(cx + rx * math.cos(first + 2 * math.pi * k / count), cz + rz * math.sin(first + 2 * math.pi * k / count)) for k in range(count)]


def arc(cx, cz, radius, start, end, count=24):
    """Arc ouvert, de l'angle `start` à l'angle `end` (degrés, sens trigonométrique si end > start)."""
    return [(cx + radius * math.cos(math.radians(start + (end - start) * k / (count - 1))),
             cz + radius * math.sin(math.radians(start + (end - start) * k / (count - 1)))) for k in range(count)]


def star(cx, cz, outer, inner, points=5, phase=90.0):
    """Étoile à `points` branches, la première vers le haut (phase 90°)."""
    out = []
    for k in range(points * 2):
        angle = math.radians(phase) + math.pi * k / points
        radius = outer if k % 2 == 0 else inner
        out.append((cx + radius * math.cos(angle), cz + radius * math.sin(angle)))
    return out


def rounded_rect(cx, cz, width, height, radius, count=8):
    radius = min(radius, width / 2, height / 2)
    out = []
    for sx, sz, first in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        px, pz = cx + sx * (width / 2 - radius), cz + sz * (height / 2 - radius)
        if radius <= 0:
            out.append((px, pz))
            continue
        for k in range(count + 1):
            angle = math.radians(first + 90 * k / count)
            out.append((px + radius * math.cos(angle), pz + radius * math.sin(angle)))
    return out


def heart(cx, cz, width, count=120):
    """Cœur plein, centré en (cx, cz) (milieu de sa hauteur), large de `width`."""
    raw = []
    for k in range(count):
        t = 2 * math.pi * k / count
        raw.append((16 * math.sin(t) ** 3, 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)))
    scale = width / 32.0
    zs = [p[1] for p in raw]
    middle = (max(zs) + min(zs)) / 2
    return [(cx + x * scale, cz + (z - middle) * scale) for x, z in raw]


def gear(cx, cz, outer, root, teeth, duty=0.5, phase=90.0):
    """Roue dentée : `teeth` dents carrées entre les rayons `root` et `outer`, une dent vers le haut."""
    out = []
    pitch = 360.0 / teeth
    for k in range(teeth):
        middle = phase + k * pitch
        for angle, radius in ((middle - pitch * duty / 2, root), (middle - pitch * duty / 2.6, outer), (middle + pitch * duty / 2.6, outer), (middle + pitch * duty / 2, root)):
            out.append((cx + radius * math.cos(math.radians(angle)), cz + radius * math.sin(math.radians(angle))))
    return out


def mirrored(half):
    """Tracé fermé symétrique gauche-droite. `half` : la moitié droite (x ≥ 0), de bas en haut ;
    les points posés sur l'axe (x = 0) ne sont pas doublés."""
    left = [(-x, z) for x, z in reversed(half) if abs(x) > 1e-9]
    return list(half) + left


def smooth(points, per=8, closed=True):
    """Courbe douce passant par les points (Catmull-Rom) : `per` points par segment."""
    pts = [Vector((p[0], p[1], p[2] if len(p) > 2 else 0.0)) for p in points]
    count = len(pts)
    flat = len(points[0]) == 2
    out = []
    last = count if closed else count - 1
    for i in range(last):
        p0 = pts[(i - 1) % count] if (closed or i > 0) else pts[0] * 2 - pts[1]
        p1, p2 = pts[i], pts[(i + 1) % count]
        p3 = pts[(i + 2) % count] if (closed or i + 2 < count) else pts[-1] * 2 - pts[-2]
        for k in range(per):
            t = k / per
            p = 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3)
            out.append((p.x, p.y) if flat else (p.x, p.y, p.z))
    if not closed:
        out.append(tuple(points[-1]))
    return out


# ─── Maillages ───────────────────────────────────────────────────────────────

def shade(mesh, angle=40.0):
    for poly in mesh.polygons:
        poly.use_smooth = True
    try:
        mesh.set_sharp_from_angle(angle=math.radians(angle))
    except (AttributeError, TypeError):
        pass


def _bridge(bm, a, b, closed=True):
    """Relie deux anneaux (listes de sommets) ; un anneau réduit à un point est un sommet seul.
    `closed` faux : les anneaux sont des arcs, le dernier point ne rejoint pas le premier."""
    a_ring, b_ring = isinstance(a, list), isinstance(b, list)
    count = len(a) if a_ring else len(b) if b_ring else 0
    for k in range(count if closed else count - 1):
        after = (k + 1) % count
        if a_ring and b_ring:
            bm.faces.new((a[k], a[after], b[after], b[k]))
        elif a_ring:
            bm.faces.new((a[k], a[after], b))
        elif b_ring:
            bm.faces.new((a, b[after], b[k]))


# ─── Plaques : tracés nettoyés, distance au bord ─────────────────────────────

def _clean(loop):
    """Tracé fermé sans point doublé."""
    out = []
    for point in loop:
        q = (float(point[0]), float(point[1]))
        if not out or math.hypot(q[0] - out[-1][0], q[1] - out[-1][1]) > 1e-6:
            out.append(q)
    if len(out) > 1 and math.hypot(out[0][0] - out[-1][0], out[0][1] - out[-1][1]) <= 1e-6:
        out.pop()
    return out


def _area(loop):
    """Aire signée : positive si le tracé tourne dans le sens trigonométrique."""
    return sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(loop, loop[1:] + loop[:1])) / 2


def _resample(loop, step):
    """Ajoute des points : aucun segment plus long que `step`. Les points d'origine restent."""
    out = []
    for (ax, az), (bx, bz) in zip(loop, loop[1:] + loop[:1]):
        pieces = max(1, math.ceil(math.hypot(bx - ax, bz - az) / step))
        out += [(ax + (bx - ax) * k / pieces, az + (bz - az) * k / pieces) for k in range(pieces)]
    return out


def _field(loops):
    """Deux fonctions sur des points (x, z) : la distance au bord le plus proche, et « dans la matière ? »."""
    starts = np.array([p for loop in loops for p in loop], dtype=float)
    ends = np.array([q for loop in loops for q in loop[1:] + loop[:1]], dtype=float)
    delta = ends - starts
    length2 = np.maximum((delta ** 2).sum(1), 1e-18)

    def distance(points):
        points = np.asarray(points, dtype=float).reshape(-1, 2)
        out = np.empty(len(points))
        for first in range(0, len(points), 1500):       # par paquets : la mémoire reste petite
            rel = points[first:first + 1500, None, :] - starts[None, :, :]
            along = np.clip((rel * delta[None]).sum(2) / length2[None], 0.0, 1.0)
            gap = rel - along[..., None] * delta[None]
            out[first:first + 1500] = np.sqrt((gap ** 2).sum(2).min(1))
        return out

    def inside(points):
        points = np.asarray(points, dtype=float).reshape(-1, 2)
        out = np.empty(len(points), dtype=bool)
        x1, z1, x2, z2 = starts[None, :, 0], starts[None, :, 1], ends[None, :, 0], ends[None, :, 1]
        for first in range(0, len(points), 1500):
            x, z = points[first:first + 1500, 0, None], points[first:first + 1500, 1, None]
            spans = (z1 > z) != (z2 > z)
            with np.errstate(divide='ignore', invalid='ignore'):
                cross = x1 + (z - z1) * (x2 - x1) / (z2 - z1)
            out[first:first + 1500] = (spans & (x < cross)).sum(1) % 2 == 1
        return out

    length = np.sqrt(length2)
    unit = delta / length[:, None]

    def soft(points):
        """Distance au bord « adoucie » : la vraie distance tout près du bord, mais sans arête là où
        deux bords sont à égale distance (le milieu d'une forme). Somme, sur tout le bord, de
        1 / distance⁴ : chaque segment s'intègre exactement."""
        points = np.asarray(points, dtype=float).reshape(-1, 2)
        out = np.empty(len(points))
        for first in range(0, len(points), 1500):
            rel = starts[None, :, :] - points[first:first + 1500, None, :]
            s0 = (rel * unit[None]).sum(2)
            s1 = s0 + length[None]
            a = np.maximum(np.abs(rel[..., 0] * unit[None, :, 1] - rel[..., 1] * unit[None, :, 0]), 1e-4)
            total = ((s1 / (2 * a * a * (a * a + s1 * s1)) + np.arctan(s1 / a) / (2 * a ** 3))
                     - (s0 / (2 * a * a * (a * a + s0 * s0)) + np.arctan(s0 / a) / (2 * a ** 3))).sum(1)
            out[first:first + 1500] = (total / (math.pi / 2)) ** (-1.0 / 3.0)
        return out

    return distance, inside, soft


class Trophy:
    """Fabrique les pièces d'un trophée. Toutes les coordonnées sont celles de la figure."""

    def __init__(self, ident, collection, parent, materials, origin, prefix):
        self.ident = ident
        self.collection = collection
        self.parent = parent
        self.materials = materials
        self.origin = origin              # hauteur du pied de la figure dans la scène
        self.prefix = prefix
        self.objects = []
        self.soft = []                    # pièces que la lumière principale n'éclaire pas (voir `calm`)

    # ── rangement ──
    def _name(self, name):
        return f'{self.prefix}_T_{self.ident}_{name}'

    def _material(self, material):
        return self.materials[material] if isinstance(material, str) else material

    def add(self, name, data, material='gold'):
        """Range une forme déjà faite (maillage ou courbe, en coordonnées de la scène) dans le trophée."""
        obj = bpy.data.objects.new(self._name(name), data)
        self.collection.objects.link(obj)
        if material is not None and hasattr(data, 'materials'):
            wanted = self._material(material)
            # Deux pièces peuvent partager une même forme : la matière n'y va qu'une fois.
            if data.materials.find(wanted.name) < 0:
                data.materials.append(wanted)
        obj.parent = self.parent
        obj['statuette_part'] = 'figure'
        self.objects.append(obj)
        return obj

    def mesh(self, name, bm, material='gold', angle=40.0):
        """Pièce à partir d'un bmesh construit en coordonnées de la figure."""
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.translate(bm, vec=Vector((0.0, 0.0, self.origin)), verts=bm.verts)
        data = bpy.data.meshes.new(self._name(name))
        bm.to_mesh(data)
        bm.free()
        shade(data, angle)
        return self.add(name, data, material)

    # ── formes ──
    def lathe(self, name, profile, material='gold', segments=96, axis='z', at=(0.0, 0.0, 0.0), angle=40.0, cap=True, lobes=0, sweep=None):
        """Solide de révolution. `profile` : suite de (rayon, position le long de l'axe).
        `axis` 'z' : axe vertical ; 'y' : l'axe pointe vers la caméra (un disque vu de face) ; 'x' : axe horizontal.
        `at` : où se trouve l'origine de l'axe. Un rayon nul fait une pointe.
        Avec `lobes` (nombre pair, pour la symétrie), un point du profil peut porter une troisième
        valeur : l'ampleur des godrons à cette hauteur (0,1 : le rayon ondule de ±10 % autour de l'axe).
        `sweep` = (début, fin) en degrés : une part de la révolution seulement (une bande, un pan), ouverte."""
        centre = Vector(at)
        bm = bmesh.new()
        if sweep is None:
            angles = [2 * math.pi * k / segments for k in range(segments)]
        else:
            steps = max(2, round(segments * abs(sweep[1] - sweep[0]) / 360.0))
            angles = [math.radians(sweep[0] + (sweep[1] - sweep[0]) * k / steps) for k in range(steps + 1)]
        rings = []
        for entry in profile:
            radius, along = entry[0], entry[1]
            wave = entry[2] if len(entry) > 2 else 0.0

            def place(a, r=radius, h=along, w=wave):
                r = r * (1.0 + w * math.cos(lobes * a)) if lobes and w else r
                c, s = r * math.cos(a), r * math.sin(a)
                local = (c, s, h) if axis == 'z' else (c, h, s) if axis == 'y' else (h, c, s)
                return centre + Vector(local)
            if radius < 1e-7:
                rings.append(bm.verts.new(place(0.0)))
            else:
                rings.append([bm.verts.new(place(a)) for a in angles])
        for a, b in zip(rings, rings[1:]):
            _bridge(bm, a, b, closed=sweep is None)
        if cap and sweep is None:
            for ring in (rings[0], rings[-1]):
                if isinstance(ring, list):
                    bm.faces.new(ring)
        return self.mesh(name, bm, material, angle)

    def tube(self, name, path, radius, material='gold', around=20, closed=False, ends='round', angle=60.0):
        """Tube le long de `path` (suite de (x, y, z)). `radius` : un nombre, ou un rayon par point
        (0 au bout : une pointe). `ends` : 'round' (bouts arrondis) ou 'flat'."""
        pts = [Vector(p) for p in path]
        count = len(pts)
        radii = [float(radius)] * count if isinstance(radius, (int, float)) else [float(r) for r in radius]
        tangents = []
        for i in range(count):
            before = pts[i - 1] if (closed or i > 0) else pts[i]
            after = pts[(i + 1) % count] if (closed or i < count - 1) else pts[i]
            tangents.append((after - before).normalized())
        normal = tangents[0].orthogonal().normalized()
        frames = []
        for i, tangent in enumerate(tangents):
            if i > 0:
                axis = tangents[i - 1].cross(tangent)
                if axis.length > 1e-9:
                    normal = Matrix.Rotation(tangents[i - 1].angle(tangent), 3, axis.normalized()) @ normal
            normal = (normal - tangent * normal.dot(tangent)).normalized()
            frames.append((normal, tangent.cross(normal).normalized()))
        bm = bmesh.new()

        def ring(centre, r, frame):
            if r < 1e-7:
                return bm.verts.new(centre)
            u, v = frame
            return [bm.verts.new(centre + u * (r * math.cos(2 * math.pi * k / around)) + v * (r * math.sin(2 * math.pi * k / around))) for k in range(around)]

        rings = [ring(p, r, f) for p, r, f in zip(pts, radii, frames)]
        if not closed and ends == 'round':
            # Un bout arrondi : deux anneaux qui se referment, puis un sommet.
            for at_start in (True, False):
                index = 0 if at_start else count - 1
                r = radii[index]
                if r < 1e-7:
                    continue
                direction = -tangents[index] if at_start else tangents[index]
                extra = [ring(pts[index] + direction * (r * math.sin(math.radians(a))), r * math.cos(math.radians(a)), frames[index]) for a in (30, 60)]
                extra.append(bm.verts.new(pts[index] + direction * r))
                if at_start:
                    rings = list(reversed(extra)) + rings
                else:
                    rings = rings + extra
        for a, b in zip(rings, rings[1:]):
            _bridge(bm, a, b)
        if closed:
            _bridge(bm, rings[-1], rings[0])
        else:
            for end in (rings[0], rings[-1]):
                if isinstance(end, list):
                    bm.faces.new(end)
        return self.mesh(name, bm, material, angle)

    def ball(self, name, radii, at, material='gold', segments=48):
        """Ellipsoïde : `radii` un rayon ou trois demi-axes (x, y, z), centre `at`."""
        radii = (radii, radii, radii) if isinstance(radii, (int, float)) else radii
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=max(8, segments // 2), radius=1.0)
        bmesh.ops.scale(bm, vec=Vector(radii), verts=bm.verts)
        bmesh.ops.translate(bm, vec=Vector(at), verts=bm.verts)
        return self.mesh(name, bm, material, 60.0)

    def box(self, name, size, at, material='gold', bevel=0.003, turn=0.0, tilt=0.0, angle=35.0):
        """Pavé aux arêtes adoucies. `turn` : degrés autour de l'axe vertical ; `tilt` : degrés
        autour de l'axe y (il penche dans le plan de face)."""
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
        if bevel > 0:
            bmesh.ops.bevel(bm, geom=list(bm.edges), offset=min(bevel, min(size) / 2 * 0.95), segments=3, profile=0.5, affect='EDGES')
        if tilt:
            bmesh.ops.rotate(bm, cent=Vector((0, 0, 0)), matrix=Matrix.Rotation(math.radians(tilt), 3, 'Y'), verts=bm.verts)
        if turn:
            bmesh.ops.rotate(bm, cent=Vector((0, 0, 0)), matrix=Matrix.Rotation(math.radians(turn), 3, 'Z'), verts=bm.verts)
        bmesh.ops.translate(bm, vec=Vector(at), verts=bm.verts)
        return self.mesh(name, bm, material, angle)

    def plate(self, name, outline, depth, material='gold', bevel=0.004, holes=(), y=0.0, angle=35.0, resolution=4, soft=0, grid=None, step=None):
        """Plaque découpée, vue de face. `outline` et chaque tracé de `holes` (des trous) : suites de
        (x, z) ; `depth` : épaisseur totale, centrée sur le plan y. Le bord est arrondi sur une largeur
        `bevel`, en `resolution` crans, sans sortir du tracé.

        `soft` : forme gonflée (un coussin : le cœur, un masque, un pétale). L'épaisseur monte alors
        du bord jusqu'au milieu sans arête ni méplat ; `bevel` règle la largeur de la montée (à peu
        près les deux tiers de la demi-largeur de la forme pour un dôme plein).
        `grid` : pas d'un semis de points dans la partie plate, à donner si la plaque est ensuite
        déformée (`warp`).

        La hauteur de chaque point vient de sa distance au bord : un tracé à pointes, à creux ou à
        trous ne fait jamais de pic."""
        half = depth / 2
        bevel = max(1e-5, bevel)
        rise = half if soft else min(bevel, half)
        wall = half - rise
        loops = [_clean(outline)] + [_clean(hole) for hole in holes]
        # Le tracé extérieur tourne dans le sens trigonométrique, les trous dans l'autre : la matière
        # est alors toujours à gauche du bord.
        loops = [loop if (_area(loop) > 0) == (index == 0) else loop[::-1] for index, loop in enumerate(loops)]
        step = step or max(0.002, min(0.006, bevel * 1.5))
        loops = [_resample(loop, step) for loop in loops]
        distance, inside, softened = _field(loops)
        border = [p for loop in loops for p in loop]
        edges, first = [], 0
        for loop in loops:
            edges += [(first + i, first + (i + 1) % len(loop)) for i in range(len(loop))]
            first += len(loop)
        # Rangs de points parallèles au bord : resserrés là où l'arrondi tourne vite, plus un rang
        # juste après l'arrondi, pour que la partie plate reste plate à l'œil.
        if soft:
            # Forme gonflée : des rangs serrés près du bord, là où elle tourne vite, puis un semis régulier.
            levels = [bevel * 0.5 * (1 - math.cos(math.pi / 2 * k / resolution)) for k in range(1, resolution + 1)]
            grid = grid or max(0.003, min(0.005, bevel * 0.12))
        else:
            levels = [bevel * (1 - math.cos(math.pi / 2 * k / resolution)) for k in range(1, resolution + 1)]
            levels.append(bevel * 1.12 + 0.0006)
        candidates, wanted = [], []
        for loop in loops:
            for i, (bx, bz) in enumerate(loop):
                (ax, az), (cx, cz) = loop[i - 1], loop[(i + 1) % len(loop)]
                before = math.atan2(bx - ax, -(bz - az))
                after = math.atan2(cx - bx, -(cz - bz))
                turn = (after - before + math.pi) % (2 * math.pi) - math.pi
                fan = max(1, math.ceil(abs(turn) / math.radians(20.0)))
                directions = [before + turn / 2] if fan == 1 else [before + turn * k / fan for k in range(fan + 1)]
                for a in directions:
                    for d in levels:
                        candidates.append((bx + d * math.cos(a), bz + d * math.sin(a)))
                        wanted.append(d)
        candidates = np.array(candidates)
        keep = inside(candidates) & (distance(candidates) >= np.array(wanted) * 0.93)
        inner = [tuple(p) for p in candidates[keep]]
        if grid:
            xs = [p[0] for p in border]
            zs = [p[1] for p in border]
            rows = np.arange(min(zs) + grid / 2, max(zs), grid * 0.866)
            # Semis calé sur l'axe (x = 0) : une forme symétrique garde des points symétriques.
            reach = math.ceil(max(abs(min(xs)), abs(max(xs))) / grid) + 1
            sow = np.array([((i + (0.5 if r % 2 else 0.0)) * grid, z) for r, z in enumerate(rows) for i in range(-reach, reach)])
            if len(sow):
                inner += [tuple(p) for p in sow[inside(sow) & (distance(sow) >= levels[-1] + grid * 0.5)]]
        gap = min([levels[0]] + [b - a for a, b in zip(levels, levels[1:])]) * 0.6
        seen, points = set(), list(border)
        for px, pz in inner:
            key = (round(px / gap), round(pz / gap))
            if key not in seen:
                seen.add(key)
                points.append((px, pz))
        result = geometry.delaunay_2d_cdt([Vector(p) for p in points], edges, [], 0, 1e-7)
        flat = np.array([(v.x, v.y) for v in result[0]])
        triangles = [tuple(face) for face in result[2] if len(face) == 3]
        centres = np.array([(flat[a] + flat[b] + flat[c]) / 3 for a, b, c in triangles])
        triangles = [tri for tri, ok in zip(triangles, inside(centres)) if ok]
        away = distance(flat)
        away[away < 1e-7] = 0.0
        along = np.clip((softened(flat) if soft else away) / bevel, 0.0, 1.0)
        along[away == 0.0] = 0.0
        height = rise * np.sqrt(1.0 - (1.0 - along) ** 2)
        used = sorted({index for tri in triangles for index in tri})
        bm = bmesh.new()
        front = {index: bm.verts.new((flat[index][0], y - wall - height[index], flat[index][1])) for index in used}
        thin = wall <= 1e-9
        back = {index: front[index] if thin and away[index] == 0.0 else bm.verts.new((flat[index][0], y + wall + height[index], flat[index][1])) for index in used}
        sides = {}
        for a, b, c in triangles:
            try:
                bm.faces.new((front[a], front[b], front[c]))
                bm.faces.new((back[c], back[b], back[a]))
            except ValueError:
                pass        # trois points du bord sans épaisseur : une seule face suffit
            for p, q in ((a, b), (b, c), (c, a)):
                key = (min(p, q), max(p, q))
                sides[key] = sides.get(key, 0) + 1
        if not thin:
            for (p, q), count in sides.items():
                if count == 1:
                    bm.faces.new((front[p], front[q], back[q], back[p]))
        return self.mesh(name, bm, material, angle)

    def facet(self, name, outline, depth, material='gold', apex=None, rim=0.0, y=0.0):
        """Forme taillée à facettes, vue de face : chaque côté du tracé rejoint une pointe au milieu,
        devant et derrière (une étoile, un éclat, une aiguille de boussole). `depth` : épaisseur à la
        pointe ; `apex` : (x, z) de la pointe (par défaut le milieu du tracé) ; `rim` : épaisseur du chant."""
        loop = _clean(outline)
        count = len(loop)
        ax, az = apex or (sum(p[0] for p in loop) / count, sum(p[1] for p in loop) / count)
        bm = bmesh.new()
        front = [bm.verts.new((px, y - rim / 2, pz)) for px, pz in loop]
        back = front if rim <= 0 else [bm.verts.new((px, y + rim / 2, pz)) for px, pz in loop]
        tips = bm.verts.new((ax, y - depth / 2, az)), bm.verts.new((ax, y + depth / 2, az))
        for k in range(count):
            after = (k + 1) % count
            bm.faces.new((front[k], front[after], tips[0]))
            bm.faces.new((back[after], back[k], tips[1]))
            if rim > 0:
                bm.faces.new((front[k], back[k], back[after], front[after]))
        return self.mesh(name, bm, material, 1.0)

    def ring(self, name, major, minor, at, material='gold', axis='y', arc=None, around=18, segments=96):
        """Jonc (tore) de rayon `major`, d'épaisseur `minor`, centré en `at`. `axis` 'y' : vu de face ;
        'z' : à plat ; 'x' : de profil. `arc` = (début, fin) en degrés pour un arc ouvert."""
        centre = Vector(at)
        start, end = (0.0, 360.0) if arc is None else arc
        steps = segments if arc is None else max(4, round(segments * abs(end - start) / 360.0))
        path = []
        for k in range(steps if arc is None else steps + 1):
            a = math.radians(start + (end - start) * k / steps)
            c, s = major * math.cos(a), major * math.sin(a)
            local = (c, 0.0, s) if axis == 'y' else (c, s, 0.0) if axis == 'z' else (0.0, c, s)
            path.append(centre + Vector(local))
        return self.tube(name, path, minor, material, around, closed=arc is None)

    # ── assemblage ──
    def copy(self, obj, turn=180.0, name=None):
        """Copie de `obj` tournée de `turn` degrés autour de l'axe vertical de la figure."""
        twin = bpy.data.objects.new(name or f'{obj.name}_{round(turn)}', obj.data)
        self.collection.objects.link(twin)
        twin.parent = self.parent
        twin.rotation_euler = (0.0, 0.0, obj.rotation_euler.z + math.radians(turn))
        twin['statuette_part'] = obj.get('statuette_part', 'figure')
        twin.hide_render = obj.hide_render
        twin.display_type = obj.display_type
        self.objects.append(twin)
        return twin

    def janus(self, obj):
        """Le jumeau de `obj` de l'autre côté de l'axe (demi-tour) : un détail de la face avant se
        retrouve à l'arrière, et la règle de symétrie tient."""
        return self.copy(obj, 180.0)

    def balls(self, name, items, material='gold', segments=20):
        """Plusieurs boules dans une seule pièce : `items` = suite de (x, y, z, rayon)."""
        bm = bmesh.new()
        for x, y, z, radius in items:
            made = bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=max(6, segments // 2), radius=radius)
            bmesh.ops.translate(bm, vec=Vector((x, y, z)), verts=made['verts'])
        return self.mesh(name, bm, material, 60.0)

    def join(self, *objs):
        """Fond plusieurs pièces de même matière en une seule (moins d'objets dans la scène).
        À faire avant `janus`, `copy`, `mirror` ou `cut`. Rend la pièce."""
        first = objs[0]
        bm = bmesh.new()
        for obj in objs:
            bm.from_mesh(obj.data)
        bm.to_mesh(first.data)
        bm.free()
        for obj in objs[1:]:
            data = obj.data
            self.objects.remove(obj)
            bpy.data.objects.remove(obj, do_unlink=True)
            if data.users == 0:
                bpy.data.meshes.remove(data)
        first.data.update()
        return first

    def four(self, obj):
        """Répète `obj` aux quatre coins (gauche/droite, devant/derrière) : rend ses trois jumeaux."""
        return [self.mirror(obj, 'x'), self.mirror(obj, 'y'), self.janus(obj)]

    def mirror(self, obj, axis='x'):
        """Le jumeau de `obj` de l'autre côté du plan de face (`axis` 'y' : devant ↔ derrière) ou du
        plan de profil (`axis` 'x' : gauche ↔ droite). Pour une pièce penchée, que `janus` ne suffit
        pas à répéter aux quatre coins."""
        data = obj.data.copy()
        data.transform(Matrix.Scale(-1.0, 4, Vector((1, 0, 0)) if axis == 'x' else Vector((0, 1, 0))))
        data.flip_normals()
        twin = bpy.data.objects.new(f'{obj.name}_M{axis}', data)
        self.collection.objects.link(twin)
        twin.parent = self.parent
        twin.rotation_euler = (0.0, 0.0, -obj.rotation_euler.z)
        twin['statuette_part'] = obj.get('statuette_part', 'figure')
        twin.hide_render = obj.hide_render
        twin.display_type = obj.display_type
        self.objects.append(twin)
        return twin

    def rotate(self, obj, degrees, axis='y', pivot=(0.0, 0.0, 0.0)):
        """Tourne la forme de `obj` autour d'un axe ('x', 'y', 'z') passant par `pivot`.
        Autour de 'y', un angle positif penche le haut vers la droite de l'image."""
        centre = Vector((pivot[0], pivot[1], pivot[2] + self.origin))
        direction = {'x': Vector((1, 0, 0)), 'y': Vector((0, 1, 0)), 'z': Vector((0, 0, 1))}[axis]
        obj.data.transform(Matrix.Translation(centre) @ Matrix.Rotation(math.radians(degrees), 4, direction) @ Matrix.Translation(-centre))
        obj.data.update()
        return obj

    def warp(self, obj, change):
        """Déforme une pièce : `change(x, y, z)` reçoit un point (coordonnées de la figure) et rend
        le point déplacé. Une vrille autour de l'axe vertical garde la règle de symétrie."""
        for vertex in obj.data.vertices:
            x, y, z = change(vertex.co.x, vertex.co.y, vertex.co.z - self.origin)
            vertex.co = (x, y, z + self.origin)
        obj.data.update()
        return obj

    def cut(self, target, cutter):
        """Creuse `target` de la forme de `cutter` (qui ne se voit plus). À faire avant toute copie
        de `target` : une copie ne reprend pas les creux."""
        modifier = target.modifiers.new('Cut', 'BOOLEAN')
        modifier.operation = 'DIFFERENCE'
        modifier.object = cutter
        for solver in ('EXACT', 'MANIFOLD', 'FLOAT', 'FAST'):
            try:
                modifier.solver = solver
                break
            except TypeError:
                continue
        cutter.hide_render = True
        cutter.display_type = 'WIRE'
        cutter['statuette_part'] = 'cutter'
        return target

    def calm(self, *objs):
        """Grande face plate et polie : la lumière principale ne l'éclaire pas. Sans cela, quand elle
        la renvoie vers la caméra, toute la face blanchit d'un coup pendant quelques vues."""
        self.soft.extend(objs)
        return objs[0] if len(objs) == 1 else objs
