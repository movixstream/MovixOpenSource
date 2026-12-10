"""Traîneau du Père Noël en 3D : la caisse et le Père Noël, les rennes (un
corps et des pattes en morceaux), les rênes.

Chaque image garde la boîte, les articulations et les points d'attache de
l'ancien dessin (scripts/christmas/sleigh.js) : ChristmasSleighFlight.tsx et
ChristmasDeer.tsx (aussi sur la page 404) les assemblent sans changement.
Toutes les coordonnées ci-dessous sont celles de l'ancien dessin.

Les volumes partent de ses silhouettes, « gonflées » : la silhouette est
maillée, on résout ∇²u = -1 (u = 0 sur le bord) et la hauteur vaut √(2u) ;
un disque devient une demi-sphère, une bande un demi-tube. Les pièces sont
posées en couches, dans l'ordre de l'ancien dessin, devant une caméra
orthographique : elle ne voit pas la profondeur, la lumière si.
"""
import math
import random
import re

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt

import parts as P
from sprite import U, bn, deco

TAU = math.tau
css = P.css


# --- Tracés de l'ancien dessin ---------------------------------------------------

_TOKEN = re.compile(r"[MLCQZ]|-?\d*\.?\d+(?:[eE][-+]?\d+)?")
_ARGS = {"M": 2, "L": 2, "C": 6, "Q": 4}


def _bezier(ctrl, t):
    """Point d'une courbe de Bézier (de Casteljau) : segment, quadratique ou cubique."""
    pts = list(ctrl)
    while len(pts) > 1:
        pts = [((1 - t) * a[0] + t * b[0], (1 - t) * a[1] + t * b[1]) for a, b in zip(pts, pts[1:])]
    return pts[0]


def svg(d, step=0.5):
    """Chemin SVG (commandes absolues M, L, C, Q, Z) → polylignes [[(x, y), …]],
    un point tous les `step` px environ."""
    tokens = _TOKEN.findall(d)
    paths, pts = [], []
    i, cmd = 0, None
    while i < len(tokens):
        if tokens[i] in _ARGS or tokens[i] == "Z":
            cmd = tokens[i]
            i += 1
            if cmd == "Z":
                if pts:
                    paths.append(pts)
                pts = []
                continue
        vals = [float(v) for v in tokens[i:i + _ARGS[cmd]]]
        i += len(vals)
        if cmd == "M":
            if pts:
                paths.append(pts)
            pts = [(vals[0], vals[1])]
            cmd = "L"
            continue
        ctrl = [pts[-1]] + [(vals[k], vals[k + 1]) for k in range(0, len(vals), 2)]
        length = sum(math.dist(a, b) for a, b in zip(ctrl, ctrl[1:]))
        n = max(1 if cmd == "L" else 2, math.ceil(length / step))
        pts += [_bezier(ctrl, k / n) for k in range(1, n + 1)]
    if pts:
        paths.append(pts)
    return paths


def shape(d, step=0.5):
    """Silhouette fermée : premier contour du chemin."""
    pts = svg(d, step)[0]
    return pts[:-1] if math.dist(pts[0], pts[-1]) < 1e-6 else pts


def line(d, step=0.5):
    """Tracé ouvert : premier contour du chemin."""
    return svg(d, step)[0]


def ellipse(cx, cy, rx, ry, rot=0.0, n=40):
    c, s = math.cos(rot), math.sin(rot)
    return [(cx + rx * math.cos(a) * c - ry * math.sin(a) * s, cy + rx * math.cos(a) * s + ry * math.sin(a) * c)
            for a in (TAU * k / n for k in range(n))]


def catmull(rows, per=8):
    """Catmull-Rom (celle de l'ancien ribbon()) par des lignes (x, y, …) :
    toutes les colonnes sont interpolées."""
    p = np.asarray(rows, float)
    if per <= 1 or len(p) < 2:
        return p
    out = []
    for i in range(len(p) - 1):
        p0, p1, p2, p3 = p[max(i - 1, 0)], p[i], p[i + 1], p[min(i + 2, len(p) - 1)]
        for k in range(per):
            t = k / per
            out.append(0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                              + (3 * p1 - p0 - 3 * p2 + p3) * t ** 3))
    out.append(p[-1])
    return np.array(out)


def ribbon(points, widths, per=10):
    """Contour d'une bande d'épaisseur variable (comme l'ancien ribbon()),
    bouts arrondis : silhouette d'une sangle, d'un collier."""
    sm = catmull([(x, y, w) for (x, y), w in zip(points, widths)], per)
    left, right, angles = [], [], []
    for i in range(len(sm)):
        a, b = sm[max(i - 1, 0)], sm[min(i + 1, len(sm) - 1)]
        ang = math.atan2(b[1] - a[1], b[0] - a[0])
        hw = sm[i][2] / 2
        angles.append(ang)
        left.append((sm[i][0] - math.sin(ang) * hw, sm[i][1] + math.cos(ang) * hw))
        right.append((sm[i][0] + math.sin(ang) * hw, sm[i][1] - math.cos(ang) * hw))

    def cap(k, start):
        c, hw, ang = sm[k], sm[k][2] / 2, angles[k]
        a0 = ang - math.pi / 2 if start else ang + math.pi / 2
        return [(c[0] + math.cos(a0 - math.pi * j / 8) * hw, c[1] + math.sin(a0 - math.pi * j / 8) * hw)
                for j in range(1, 8)]

    return left + cap(len(sm) - 1, False) + right[::-1] + cap(0, True)


def star(cx, cy, outer, inner, points=5):
    return [(cx + math.cos(-math.pi / 2 + k * math.pi / points) * (inner if k % 2 else outer),
             cy + math.sin(-math.pi / 2 + k * math.pi / points) * (inner if k % 2 else outer))
            for k in range(2 * points)]


# --- Géométrie plane ---------------------------------------------------------

def _clean(poly, closed):
    p = np.asarray(poly, float)
    keep = np.ones(len(p), bool)
    keep[1:] = np.hypot(*(p[1:] - p[:-1]).T) > 1e-9
    p = p[keep]
    if closed and len(p) > 2 and math.dist(p[0], p[-1]) < 1e-9:
        p = p[:-1]
    return p


def resample(poly, step, closed=True):
    """Points régulièrement espacés (environ `step`) le long d'un contour fermé ou d'une ligne."""
    p = _clean(poly, closed)
    q = np.vstack([p, p[:1]]) if closed else p
    seg = q[1:] - q[:-1]
    length = np.hypot(seg[:, 0], seg[:, 1])
    cum = np.concatenate([[0.0], np.cumsum(length)])
    total = cum[-1]
    if closed:
        n = max(3, int(round(total / step)))
        s = np.arange(n) * total / n
    else:
        n = max(2, int(round(total / step)) + 1)
        s = np.linspace(0.0, total, n)
    i = np.clip(np.searchsorted(cum, s, side="right") - 1, 0, len(seg) - 1)
    t = (s - cum[i]) / np.maximum(length[i], 1e-12)
    return q[i] + seg[i] * t[:, None]


def inside(points, poly):
    """Points (n, 2) dans le polygone (règle pair-impair)."""
    pts = np.asarray(points, float)
    poly = np.asarray(poly, float)
    x1, y1 = poly[:, 0], poly[:, 1]
    x2, y2 = np.roll(x1, -1), np.roll(y1, -1)
    dy = np.where(y2 == y1, 1e-12, y2 - y1)
    out = np.zeros(len(pts), bool)
    for s in range(0, len(pts), 2048):
        x, y = pts[s:s + 2048, :1], pts[s:s + 2048, 1:2]
        cross = (y1 > y) != (y2 > y)
        xs = x1 + (y - y1) * (x2 - x1) / dy
        out[s:s + 2048] = (np.count_nonzero(cross & (x < xs), axis=1) % 2) == 1
    return out


def seg_dist(points, a, b):
    """Distance de chaque point (n, 2) au plus proche des segments a[k]–b[k]."""
    pts = np.asarray(points, float)
    ab = b - a
    l2 = np.maximum((ab ** 2).sum(1), 1e-12)
    out = np.empty(len(pts))
    for s in range(0, len(pts), 1024):
        q = pts[s:s + 1024, None, :]
        t = np.clip(((q - a) * ab).sum(2) / l2, 0.0, 1.0)
        d = q - (a + t[..., None] * ab)
        out[s:s + 1024] = np.sqrt((d ** 2).sum(2).min(1))
    return out


def poly_dist(points, poly, closed=True):
    p = _clean(poly, closed)
    q = np.vstack([p, p[:1]]) if closed else p
    return seg_dist(points, q[:-1], q[1:])


def _nearest(points, refs):
    out = np.empty(len(points))
    for s in range(0, len(points), 1024):
        out[s:s + 1024] = np.sqrt(((points[s:s + 1024, None, :] - refs[None]) ** 2).sum(2).min(1))
    return out


def smoothstep(e0, e1, x):
    t = np.clip((np.asarray(x, float) - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def soft(xy, poly, feather):
    """Masque d'un polygone : 1 au cœur, 0 dehors, fondu sur `feather` px en dedans du bord."""
    return np.where(inside(xy, poly), smoothstep(0.0, feather, poly_dist(xy, poly)), 0.0)


class Puff:
    """Silhouette (union de polygones) maillée en petits triangles, prête à
    gonfler. `lines` : tracés intérieurs gardés comme arêtes (limite nette
    entre deux matériaux)."""

    def __init__(self, polys, step=1.0, lines=()):
        rings = [resample(p, step) for p in polys]
        cuts = [resample(c, step, closed=False) for c in lines]
        border = np.vstack(rings)
        lo, hi = border.min(0), border.max(0)
        dy = step * math.sqrt(3.0) / 2.0
        rows = []
        for j, y in enumerate(np.arange(lo[1] + dy / 2, hi[1], dy)):
            xs = np.arange(lo[0] + step * (0.75 if j % 2 else 0.25), hi[0], step)
            rows.append(np.column_stack([xs, np.full(len(xs), y)]))
        grid = np.vstack(rows) if rows else np.zeros((0, 2))
        if len(grid):
            keep = np.zeros(len(grid), bool)
            for r in rings:
                keep |= inside(grid, r)
            grid = grid[keep]
        if len(grid):
            grid = grid[_nearest(grid, np.vstack(rings + cuts)) > step * 0.55]
        coords = [Vector((float(x), float(y))) for x, y in np.vstack(rings + cuts + [grid])]
        faces, k = [], 0
        for r in rings:
            faces.append(list(range(k, k + len(r))))
            k += len(r)
        edges = []
        for c in cuts:
            edges += [(k + i, k + i + 1) for i in range(len(c) - 1)]
            k += len(c)
        out = delaunay_2d_cdt(coords, edges, faces, 1, step * 0.01)
        self.xy = np.array([(v.x, v.y) for v in out[0]])
        self.tris = np.array([f for f in out[2] if len(f) == 3], dtype=np.int64)
        e = np.sort(np.vstack([self.tris[:, [0, 1]], self.tris[:, [1, 2]], self.tris[:, [2, 0]]]), axis=1)
        self.edges, counts = np.unique(e, axis=0, return_counts=True)
        self.rim = self.edges[counts == 1]
        self.boundary = np.zeros(len(self.xy), bool)
        self.boundary[self.rim.ravel()] = True
        self._u = None
        self._d = None

    @property
    def u(self):
        """Solution de ∇²u = -1, nulle sur le bord (gradient conjugué)."""
        if self._u is None:
            n = len(self.xy)
            I = np.concatenate([self.edges[:, 0], self.edges[:, 1]])
            J = np.concatenate([self.edges[:, 1], self.edges[:, 0]])
            deg = np.bincount(I, minlength=n).astype(float)
            s2 = np.bincount(I, weights=((self.xy[I] - self.xy[J]) ** 2).sum(1), minlength=n) / np.maximum(deg, 1)
            free = ~self.boundary

            def apply(v):
                v = np.where(free, v, 0.0)
                return np.where(free, deg * v - np.bincount(I, weights=v[J], minlength=n), 0.0)

            b = np.where(free, deg * s2 / 4.0, 0.0)
            x = np.zeros(n)
            r = b.copy()
            p = r.copy()
            rs = r @ r
            tol = rs * 1e-14
            for _ in range(20000):
                if rs <= tol or rs == 0.0:
                    break
                ap = apply(p)
                alpha = rs / (p @ ap)
                x += alpha * p
                r -= alpha * ap
                new = r @ r
                p = r + (new / rs) * p
                rs = new
            self._u = np.maximum(x, 0.0)
        return self._u

    @property
    def d(self):
        """Distance de chaque sommet au bord de la silhouette."""
        if self._d is None:
            self._d = seg_dist(self.xy, self.xy[self.rim[:, 0]], self.xy[self.rim[:, 1]])
        return self._d

    def round(self, k=1.0):
        """Gonflé : demi-sphère pour un disque, demi-tube pour une bande (× k)."""
        return k * np.sqrt(2.0 * self.u)

    def board(self, radius, bulge=0.0):
        """Planche aux bords arrondis en quart de cercle (`radius`), un peu bombée au milieu."""
        t = np.minimum(self.d / radius, 1.0)
        h = radius * np.sqrt(np.maximum(1.0 - (1.0 - t) ** 2, 0.0))
        if bulge:
            h = h + bulge * np.sqrt(self.u / max(self.u.max(), 1e-9))
        return h

    def centroids(self):
        return self.xy[self.tris].mean(axis=1)


# --- Pièces 3D ---------------------------------------------------------------

def _coat_layer(bm):
    return bm.verts.layers.float_color.get("coat") or bm.verts.layers.float_color.new("coat")


def solid(bm, puff, h, depth=0.0, back=1.0, mats=0, colors=None):
    """Volume fermé d'une silhouette : face avant (vers la caméra) à depth - h,
    face arrière à depth + back·h, bord commun. `depth` : nombre ou valeur par
    sommet ; `mats` : un matériau ou un par triangle ; `colors` : couleur
    linéaire de chaque sommet (calque « coat »). Rend (sommets avant, triangles)."""
    n = len(puff.xy)
    # Le calque de couleur avant les sommets : en ajouter un les invalide.
    layer = _coat_layer(bm) if colors is not None else None
    h = np.where(puff.boundary, 0.0, np.maximum(np.asarray(h, float), 0.0))
    depth = np.broadcast_to(np.asarray(depth, float), (n,))
    front_co = [css(x, y, dz - hz) for (x, y), dz, hz in zip(puff.xy, depth, h)]
    front = [bm.verts.new(c) for c in front_co]
    rear = [front[i] if puff.boundary[i] else bm.verts.new(css(puff.xy[i][0], puff.xy[i][1], depth[i] + back * h[i]))
            for i in range(n)]
    if layer is not None:
        for i, c in enumerate(colors):
            front[i][layer] = tuple(c)
            rear[i][layer] = tuple(c)
    mats = np.broadcast_to(np.asarray(mats), (len(puff.tris),))
    x, y = puff.xy[:, 0], puff.xy[:, 1]
    for t, (a, b, c) in enumerate(puff.tris):
        if (x[b] - x[a]) * (y[c] - y[a]) - (x[c] - x[a]) * (y[b] - y[a]) > 0:
            b, c = c, b
        for verts, tri in ((front, (a, b, c)), (rear, (a, c, b))):
            try:
                f = bm.faces.new((verts[tri[0]], verts[tri[1]], verts[tri[2]]))
            except ValueError:
                continue
            f.material_index = int(mats[t])
            f.smooth = True
    return front_co, puff.tris


class Surface:
    """Faces avant de pièces déjà posées : d'autres pièces (tapis, collier,
    ceinture, cordon) s'y posent en suivant leur relief."""

    def __init__(self, *pieces):
        coords, polys = [], []
        for co, tris in pieces:
            k = len(coords)
            coords += [Vector(c) for c in co]
            polys += [(int(a) + k, int(b) + k, int(c) + k) for a, b, c in tris]
        self.bvh = BVHTree.FromPolygons(coords, polys)

    def hit(self, x, y):
        """Profondeur de la surface sous (x, y), ou None si elle n'y passe pas."""
        hit = self.bvh.ray_cast(Vector((x, -1e5, -y)), Vector((0.0, 1.0, 0.0)))[0]
        return None if hit is None else hit.y

    def depth(self, x, y, plane=0.0):
        """Comme hit(), mais à côté de la surface : profondeur de son point le plus proche."""
        z = self.hit(x, y)
        if z is None:
            near = self.bvh.find_nearest(css(x, y, plane))[0]
            z = near.y if near is not None else plane
        return z

    def on(self, pts, lift=0.0, plane=0.0):
        """Points 2D → points 3D posés sur la surface, `lift` px devant elle."""
        return [css(x, y, self.depth(x, y, plane) - lift) for x, y in pts]


def shell(bm, outline, surf, lift=0.3, thick=0.8, edge=0.8, step=0.5, mats=0, colors=None, plane=0.0):
    """Pièce mince posée sur une surface (tapis de selle, collier, ceinture,
    pièce cousue), bords arrondis. `colors` : fonction (xy) → couleurs.
    Rend (sommets avant, triangles)."""
    puff = Puff([outline], step)
    h = puff.board(edge) * (thick / edge)
    depth = np.array([surf.depth(x, y, plane) - lift for x, y in puff.xy])
    return solid(bm, puff, h, depth, back=0.2, mats=mats, colors=colors(puff.xy) if colors else None)


def _frame(t):
    """Repère d'une section de tube : u dans le plan de l'image, w en profondeur."""
    u = Vector((0.0, 1.0, 0.0)).cross(t)
    if u.length < 1e-6:
        u = Vector((1.0, 0.0, 0.0)).cross(t)
    u.normalize()
    return u, t.cross(u).normalized()


def capsule(bm, pts, radii, mat=0, sides=18, squash=1.0, per=8, colors=None, cap_rings=6):
    """Tube lisse par des points 3D, de rayon variable, bouts en demi-sphère.
    Section : rayon r dans le plan de l'image, r·squash en profondeur.
    `colors` : couleur (linéaire, RGBA) à chaque point de passage."""
    cols = [np.asarray(pts, float), np.asarray(radii, float).reshape(-1, 1)]
    if colors is not None:
        cols.append(np.asarray(colors, float))
    sm = catmull(np.hstack(cols), per)
    pos, rad = sm[:, :3], sm[:, 3]
    col = sm[:, 4:8] if colors is not None else None
    tan = np.gradient(pos, axis=0) if len(pos) > 1 else np.array([[1.0, 0.0, 0.0]])
    tan /= np.maximum(np.linalg.norm(tan, axis=1, keepdims=True), 1e-9)
    last = len(pos) - 1
    layer = _coat_layer(bm) if col is not None else None
    rings = []
    for j in range(cap_rings - 1, 0, -1):
        phi = math.pi / 2 * j / cap_rings
        rings.append((pos[0] - tan[0] * rad[0] * math.sin(phi), rad[0] * math.cos(phi), tan[0], 0))
    rings += [(pos[k], rad[k], tan[k], k) for k in range(len(pos))]
    for j in range(1, cap_rings):
        phi = math.pi / 2 * j / cap_rings
        rings.append((pos[last] + tan[last] * rad[last] * math.sin(phi), rad[last] * math.cos(phi), tan[last], last))
    grid = []
    for c, r, t, k in rings:
        c, (u, w) = Vector(c), _frame(Vector(t))
        ring = [bm.verts.new(c + (u * math.cos(a) + w * (math.sin(a) * squash)) * r)
                for a in (TAU * s / sides for s in range(sides))]
        if layer is not None:
            for v in ring:
                v[layer] = tuple(col[k])
        grid.append(ring)
    poles = [bm.verts.new(Vector(pos[0]) - Vector(tan[0]) * rad[0]),
             bm.verts.new(Vector(pos[last]) + Vector(tan[last]) * rad[last])]
    if layer is not None:
        poles[0][layer] = tuple(col[0])
        poles[1][layer] = tuple(col[last])
    faces = []
    for r0, r1 in zip(grid, grid[1:]):
        for s in range(sides):
            faces.append(bm.faces.new((r0[s], r0[(s + 1) % sides], r1[(s + 1) % sides], r1[s])))
    for s in range(sides):
        faces.append(bm.faces.new((grid[0][(s + 1) % sides], grid[0][s], poles[0])))
        faces.append(bm.faces.new((grid[-1][s], grid[-1][(s + 1) % sides], poles[1])))
    for f in faces:
        f.material_index = mat
        f.smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=faces)
    return faces


def ball(bm, center, radii, mat=0, rot=None):
    P._blob(bm, center, radii, mat, rot, segments=(24, 16))


def fluff(name, chains, seed, material, scale=1.35, resolution=0.3, lumps=(0.1, 0.05)):
    """Fourrure en boules serrées (bord du manteau, bonnet, barbe, manchette),
    comme l'ancien dessin : chains = [(points 3D, rayon)], une boule tous les
    r/2, de taille un peu variable."""
    rnd = random.Random(seed)
    mb = bpy.data.metaballs.new(name + "Meta")
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = 0.6
    for pts, rad in chains:
        path = [Vector(p) for p in pts]
        spots = [path[0]] if len(path) == 1 else [p for _, p, _ in P.along(path, rad * 0.55)[0]] + [path[-1]]
        for p in spots:
            el = mb.elements.new()
            el.type = "BALL"
            el.co = p + Vector((rnd.uniform(-1, 1), rnd.uniform(-0.4, 0.4), rnd.uniform(-1, 1))) * rad * 0.2
            el.radius = rad * rnd.uniform(0.82, 1.18) * scale
            el.stiffness = 1.4
    bm = bn.meta_to_mesh(mb, name)
    if not bm.verts:
        bm.free()
        return None
    bn.lumpy(bm, seed, big=lumps[0], small=lumps[1])
    return bn.add(name, bn.mesh_from_bmesh(name, bm, material))


def path3d(d, depth, step=1.0):
    """Tracé de l'ancien dessin → points 3D à profondeur fixe."""
    return [css(x, y, depth) for x, y in resample(line(d, 0.3), step, closed=False)]


# --- Matériaux -----------------------------------------------------------------

def lin(hex_color):
    return np.array(bn.srgb(hex_color))


def _tree(name):
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    return mat, bn._fresh_tree(mat)


def _bump(nt, bsdf, scale, strength, stretch=(1.0, 1.0, 1.0)):
    coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    mapping.inputs["Scale"].default_value = stretch
    tex = nt.nodes.new("ShaderNodeTexNoise")
    tex.inputs["Scale"].default_value = scale
    tex.inputs["Detail"].default_value = 6.0
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = strength
    nt.links.new(coord.outputs["Object"], mapping.inputs["Vector"])
    nt.links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])


def plush(name, color=None, roughness=0.7, sheen=1.0, tint=(1.0, 0.9, 0.8), bump=0.2, grain=1.4,
          subsurface=0.0, stretch=(1.0, 1.0, 1.0)):
    """Velours, pelage, feutrine, fourrure : reflet doux sur les bords
    (sheen), fin relief. Sans `color`, la couleur vient du calque « coat »."""
    mat, nt = _tree(name)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    if color is None:
        attr = nt.nodes.new("ShaderNodeAttribute")
        attr.attribute_name = "coat"
        nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = bn.srgb(color)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Sheen Weight"].default_value = sheen
    bsdf.inputs["Sheen Roughness"].default_value = 0.4
    bsdf.inputs["Sheen Tint"].default_value = (*tint, 1.0)
    if subsurface:
        bsdf.inputs["Subsurface Weight"].default_value = subsurface
        bsdf.inputs["Subsurface Scale"].default_value = 0.012
    if bump:
        _bump(nt, bsdf, grain, bump, stretch)
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def leather(name, color, roughness=0.38):
    return bn.principled(name, color, Roughness=roughness, Coat_Weight=0.45, Coat_Roughness=0.2)


def gold():
    return P.gold_material("NoelThemeSleighGold", "#E2AC45", 0.22)


def bone(name, low, high, z0, z1):
    """Bois de renne : plus clair vers les pointes (hauteur z0 → z1, en px)."""
    mat, nt = _tree(name)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    ramp_in = nt.nodes.new("ShaderNodeMapRange")
    ramp_in.inputs["From Min"].default_value = z0
    ramp_in.inputs["From Max"].default_value = z1
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.elements[0].color = bn.srgb(low)
    ramp.color_ramp.elements[1].color = bn.srgb(high)
    nt.links.new(coord.outputs["Object"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp_in.inputs["Value"])
    nt.links.new(ramp_in.outputs["Result"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.5
    bsdf.inputs["Subsurface Weight"].default_value = 0.1
    bsdf.inputs["Subsurface Scale"].default_value = 0.01
    _bump(nt, bsdf, 2.2, 0.12)
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def burlap(name, color):
    """Toile de jute : deux séries de fils croisés en biais, en relief."""
    mat, nt = _tree(name)
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = bn.srgb(color)
    bsdf.inputs["Roughness"].default_value = 0.95
    bsdf.inputs["Sheen Weight"].default_value = 0.5
    bsdf.inputs["Sheen Tint"].default_value = (1.0, 0.85, 0.6, 1.0)
    coord = nt.nodes.new("ShaderNodeTexCoord")
    weave = nt.nodes.new("ShaderNodeMath")
    weave.operation = "MULTIPLY"
    for k, angle in enumerate((45.0, -45.0)):
        mapping = nt.nodes.new("ShaderNodeMapping")
        mapping.inputs["Rotation"].default_value = (0.0, math.radians(angle), 0.0)
        wave = nt.nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.bands_direction = "X"
        wave.inputs["Scale"].default_value = 0.2
        wave.inputs["Distortion"].default_value = 0.6
        wave.inputs["Detail"].default_value = 1.0
        nt.links.new(coord.outputs["Object"], mapping.inputs["Vector"])
        nt.links.new(mapping.outputs["Vector"], wave.inputs["Vector"])
        nt.links.new(wave.outputs["Fac"], weave.inputs[k])
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.35
    nt.links.new(weave.outputs[0], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def rope_material():
    """Corde torsadée : rainures en hélice le long du tube (coordonnées UV)."""
    mat, nt = _tree("NoelThemeRope")
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = bn.srgb("#DDBB80")
    bsdf.inputs["Roughness"].default_value = 0.85
    bsdf.inputs["Sheen Weight"].default_value = 0.5
    uv = nt.nodes.new("ShaderNodeUVMap")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    twist = nt.nodes.new("ShaderNodeMath")
    twist.operation = "MULTIPLY_ADD"
    twist.inputs[1].default_value = 30.0
    turns = nt.nodes.new("ShaderNodeMath")
    turns.operation = "MULTIPLY"
    turns.inputs[1].default_value = 3.0
    wave = nt.nodes.new("ShaderNodeMath")
    wave.operation = "SINE"
    radians = nt.nodes.new("ShaderNodeMath")
    radians.operation = "MULTIPLY"
    radians.inputs[1].default_value = TAU
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.6
    nt.links.new(uv.outputs["UV"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Y"], turns.inputs[0])
    nt.links.new(sep.outputs["X"], twist.inputs[0])
    nt.links.new(turns.outputs[0], twist.inputs[2])
    nt.links.new(twist.outputs[0], radians.inputs[0])
    nt.links.new(radians.outputs[0], wave.inputs[0])
    nt.links.new(wave.outputs[0], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def glossy_black(name, color="#0B0806", roughness=0.06):
    return P.glossy(name, color, metallic=0.0, roughness=roughness)


# --- Rennes ------------------------------------------------------------------------

# Pelage : mêmes teintes que l'ancien dessin (COAT de sleigh.js).
FUR = {
    "coat": "#A06C3C", "lit": "#BC8A56", "low": "#6E4424", "cream": "#EFDDB8", "mid": "#774C29",
    "far": "#5B3A1E", "far_deep": "#38220F", "shin": "#A9865C", "fetlock": "#C9AE86", "far_shin": "#5E4A34",
    "tail": "#FFF6E2", "tail_base": "#C2A377",
}

DEER_BODY = ("M 15 51 C 14 42 23 36 37 36 C 53 36.5 70 38 85 33.5 C 96 35 103 43 102 52 C 101 61 96 67 87 68 "
             "C 73 71 58 67.5 45 66 C 34 67 23 67 17 61 C 14.5 58 14.5 54 15 51 Z")
DEER_NECK = "M 81 37 C 87 28 95 18 101 9.5 C 105 7 112 9 114.5 13.5 C 110.5 24 106.5 38 101.5 55 C 96 50.5 88 44.5 81 37 Z"
DEER_HEAD = ("M 99.5 8.5 C 101.5 1 110.5 -1.5 117 3.5 C 123 7.5 130.5 12.5 131.5 17.5 C 132.5 21.5 128.5 25 123.5 24.3 "
             "C 117.5 24.2 110 22.2 105 19.2 C 100.8 16.2 98.7 12.3 99.5 8.5 Z")
DEER_TAIL = "M 16.5 50 C 9.5 46 7 40 9 34 C 15 37 18.5 42 19.5 48 Z"
DEER_EAR = "M 102.5 6.5 C 97 -0.5 92.5 -2.5 89 -0.5 C 90.5 4.5 95.5 8.5 101.5 9.5 Z"
DEER_EAR_IN = "M 100.5 6.2 C 96.5 1.6 93.6 0.3 91.6 1 C 93 4.2 96.5 6.8 100.2 7.7 Z"
DEER_EAR_FAR = "M 106.5 5 C 101 -2 96.5 -4 93 -2 C 94.5 3 99.5 7 105.5 8 Z"
DEER_BIB = "M 104.5 19 C 109.5 32 108 46 100.5 59 C 95.5 51 96.5 34 104.5 19 Z"
DEER_MUZZLE = "M 117 13 C 123 14 129 16.5 131.6 18.5 C 131.9 22 128.5 25 123.5 24.3 C 120 22.5 117.5 18 117 13 Z"
DEER_MOUTH = "M 123.6 22.6 C 126.4 23.4 129 23 130.8 21.6"
SADDLE = "M 49 36.8 C 58 36.3 68 36.6 78 35 L 79.6 49.4 C 69 52 58 52 50.4 50.4 Z"
STRAP = ([(63, 49), (63.6, 59), (66, 68.4)], [3.6, 3.4, 3.2])
COLLAR = ([(84.5, 31.5), (92, 37.5), (98, 45.5), (101.6, 55.6)], [5.4, 5.8, 5.8, 5.2])
COLLAR_STITCH = "M 83.4 33.6 C 89.8 38.6 95.6 46 99.2 56.4"
COLLAR_BELLS = [(84.6, 37.8), (89.6, 42.6), (93.6, 48.4), (96.4, 55.0)]
# Bois : (points, épaisseurs, avancée en profondeur de chaque point) ; les
# andouillers partent du merrain, leur pointe vient un peu vers la caméra.
ANTLER = [
    ([(104, 3), (102, -9), (95, -20), (84, -27)], [3.4, 3.0, 2.3, 1.1], [0.0, 1.0, 2.0, 3.0]),
    ([(104.5, 1), (110, -4.5), (118, -7)], [2.5, 1.9, 0.9], [0.1, -1.2, -2.4]),
    ([(102, -9), (105.5, -17), (108.5, -25)], [2.4, 1.8, 0.9], [1.0, -0.2, -1.4]),
    ([(97.5, -17), (99, -25), (98, -33)], [2.2, 1.7, 0.8], [1.6, 0.6, -0.6]),
    ([(91, -23), (86, -29), (79, -31)], [2.0, 1.5, 0.8], [2.4, 2.8, 3.4]),
    ([(88, -25), (83, -22), (77, -17)], [1.7, 1.3, 0.7], [2.6, 1.4, 0.4]),
]


def deer_coat(xy):
    """Pelage brun chaud, plus sombre vers le ventre ; crème au plastron, au
    museau, autour de l'œil et en liseré sous le ventre."""
    x, y = xy[:, 0], xy[:, 1]
    col = np.tile(lin(FUR["coat"]), (len(xy), 1))
    top = smoothstep(46.0, 35.0, y) * (x < 100) * 0.55
    col += (lin(FUR["lit"]) - col) * top[:, None]
    low = smoothstep(52.0, 69.0, y) * (x < 100) * 0.75
    col += (lin(FUR["low"]) - col) * low[:, None]
    ring = np.clip((1.0 - (((x - 113.6) / 3.7) ** 2 + ((y - 9.6) / 3.1) ** 2)) / 0.45, 0.0, 1.0) * 0.75
    belly = smoothstep(64.5, 69.0, y) * ((x > 34) & (x < 92)) * 0.5
    cream = np.maximum.reduce([soft(xy, shape(DEER_BIB), 2.5), soft(xy, shape(DEER_MUZZLE), 1.8), ring, belly])
    col += (lin(FUR["cream"]) - col) * cream[:, None]
    return col


def coat_material():
    return plush("NoelThemeDeerCoat", roughness=0.62, sheen=0.9, tint=(1.0, 0.86, 0.66), bump=0.16, grain=1.3,
                 stretch=(0.6, 1.6, 1.6))


def antlers(name, dx, dy, depth, material):
    bm = bmesh.new()
    for pts, widths, lean in ANTLER:
        capsule(bm, [css(x + dx, y + dy, depth + z) for (x, y), z in zip(pts, lean)], [w / 2 for w in widths],
                sides=14, squash=0.9)
    return P.obj(name, bm, [material])


def build_deer(lead):
    """Corps d'un renne, sans ses pattes (images à part) ; `lead` allume le nez rouge."""
    coat = coat_material()
    # Côté caché : bois et oreille derrière la tête, plus sombres.
    antlers("DeerAntlerFar", 5.0, 1.5, 6.0, bone("NoelThemeAntlerFar", "#5E4C33", "#9A845F", -4.0, 34.0))
    bm = bmesh.new()
    ear = Puff([shape(DEER_EAR_FAR)], 0.4)
    solid(bm, ear, ear.round(0.5), 5.0, colors=np.tile(lin(FUR["far_deep"]), (len(ear.xy), 1)))
    P.obj("DeerEarFar", bm, [coat])
    # Queue, derrière la croupe.
    bm = bmesh.new()
    tail = Puff([shape(DEER_TAIL)], 0.4)
    t = smoothstep(46.0, 36.0, tail.xy[:, 1])[:, None]
    solid(bm, tail, tail.round(0.85), 2.5, colors=lin(FUR["tail_base"]) + (lin(FUR["tail"]) - lin(FUR["tail_base"])) * t)
    P.obj("DeerTail", bm, [coat])
    # Corps, cou et tête : une seule silhouette gonflée.
    bm = bmesh.new()
    body = Puff([shape(DEER_BODY), shape(DEER_NECK), shape(DEER_HEAD)], 0.7)
    x, y = body.xy[:, 0], body.xy[:, 1]

    def bump(cx, cy, rx, ry, height):
        return height * np.exp(-(((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2))

    # Croupe et épaule bombées, creux devant la croupe et derrière l'épaule
    # (les ombres de l'ancien dessin) ; rien ne bouge sur le bord.
    relief = (bump(31.0, 50.0, 11.0, 10.0, 2.4) + bump(90.0, 48.0, 8.0, 11.0, 2.0) + bump(116.0, 9.0, 6.0, 5.0, 0.8)
              - bump(47.0, 53.0, 3.4, 13.0, 1.3) - bump(80.0, 52.0, 3.0, 13.0, 1.1))
    h = body.round(0.62) + relief * smoothstep(0.0, 4.0, body.d)
    surf = Surface(solid(bm, body, h, 0.0, colors=deer_coat(body.xy)))
    P.obj("DeerBody", bm, [coat])
    # Oreille du côté visible, posée contre la tête ; creux crème.
    bm = bmesh.new()
    ear = Puff([shape(DEER_EAR)], 0.4)
    inner = soft(ear.xy, shape(DEER_EAR_IN), 1.0)[:, None]
    solid(bm, ear, ear.round(0.45), surf.depth(100.0, 7.5) - 0.8,
          colors=lin(FUR["mid"]) + (lin("#E9CFA9") - lin(FUR["mid"])) * inner)
    P.obj("DeerEar", bm, [coat])
    # Œil, nez, bouche.
    bm = bmesh.new()
    ball(bm, css(113.7, 9.7, surf.depth(113.7, 9.7) + 0.3), (2.1, 1.1, 1.8), 0, P._rot(("Y", math.degrees(0.3))))
    mouth = surf.on(resample(line(DEER_MOUTH), 1.2, closed=False), lift=-0.1)
    capsule(bm, mouth, [0.34] * len(mouth), mat=1, sides=8, per=2)
    P.obj("DeerFace", bm, [glossy_black("NoelThemeDeerEye"), bn.principled("NoelThemeDeerMouth", "#2B1A0E", Roughness=0.6)])
    bm = bmesh.new()
    nose_z = surf.depth(129.0, 18.4)
    if lead:
        ball(bm, css(131.0, 18.2, nose_z - 1.2), (3.5, 3.2, 3.5))
        nose = P.obj("DeerNose", bm, [P.bulb_glass("NoelThemeDeerNoseLit", core="#FFE0D6", mid="#FF4A38",
                                                   edge="#B3130C", strength=3.0)], glow=1)
    else:
        ball(bm, css(130.8, 18.3, nose_z - 0.6), (2.6, 2.0, 2.2), 0, P._rot(("Y", math.degrees(0.2))))
        nose = P.obj("DeerNose", bm, [glossy_black("NoelThemeDeerNose", "#1B110B", 0.18)])
    nose.visible_shadow = False
    # Harnais : sangle sous le ventre, tapis rouge frangé d'or, collier à grelots.
    red = leather("NoelThemeHarness", "#C21A25", 0.34)
    bm = bmesh.new()
    shell(bm, ribbon(*STRAP), surf, lift=0.25, thick=0.7, edge=0.6)
    P.obj("DeerStrap", bm, [red])
    bm = bmesh.new()
    cloth = Surface(shell(bm, shape(SADDLE), surf, lift=0.45, thick=1.3, edge=1.1))
    P.obj("DeerSaddle", bm, [plush("NoelThemeSaddle", "#C81C26", roughness=0.55, sheen=0.9, tint=(1.0, 0.6, 0.6),
                                   bump=0.1, grain=2.0)])
    bm = bmesh.new()
    rim = resample(shape(SADDLE), 0.8)
    capsule(bm, cloth.on(np.vstack([rim, rim[:1]]), lift=0.2, plane=-8.0), [0.75] * (len(rim) + 1), sides=10, per=1)
    for i in range(9):
        t = i / 8
        x, y = 51.4 + 28.0 * t, 51.8 - 1.2 * t + math.sin(t * math.pi) * 1.4
        ball(bm, css(x, y, surf.depth(x, y - 1.6) - 1.0), (0.9, 0.8, 1.7))
    shell(bm, [(64.4, 39.6), (67.4, 43.4), (64.4, 47.2), (61.4, 43.4)], cloth, lift=0.05, thick=0.7, edge=0.6,
          step=0.3)
    P.obj("DeerSaddleGold", bm, [gold()])
    bm = bmesh.new()
    collar = Surface(shell(bm, ribbon(*COLLAR), surf, lift=0.35, thick=1.4, edge=1.2))
    P.obj("DeerCollar", bm, [red])
    bm = bmesh.new()
    stitch = resample(line(COLLAR_STITCH), 0.3, closed=False)
    seam = np.cumsum(np.r_[0.0, np.hypot(*np.diff(stitch, axis=0).T)])
    for start in np.arange(0.0, seam[-1] - 1.2, 3.4):
        dash = stitch[(seam >= start) & (seam <= start + 1.2)]
        if len(dash) >= 2:
            capsule(bm, collar.on(dash, lift=0.05, plane=-6.0), [0.33] * len(dash), sides=8, per=1, cap_rings=3)
    for x, y in COLLAR_BELLS:
        z = collar.depth(x, y, surf.depth(x, y)) - 2.4
        ball(bm, css(x, y, z), (2.7, 2.7, 2.7))
        ball(bm, css(x, y + 0.9, z - 2.45), (1.5, 0.25, 0.32), 1)
    P.obj("DeerBells", bm, [gold(), glossy_black("NoelThemeBellSlit", "#2A1A06", 0.4)])
    # Bois du côté visible, devant tout.
    antlers("DeerAntler", 0.0, 0.0, -2.0, bone("NoelThemeAntler", "#BFA06E", "#F6EAD0", -4.0, 34.0))


# Pattes : longueurs et épaisseurs de l'ancien dessin (DEER_LEG de sleigh.js),
# mêmes longueurs dans ChristmasDeer.tsx.
LEG = {"front": (16.0, 21.0, (9.4, 6.4, 4.3, 3.5)), "hind": (16.0, 25.0, (13.5, 8.6, 4.8, 3.7))}


def build_leg(kind, part, far):
    """Un morceau de patte, pendant vers le bas depuis son articulation en
    (0, 0) ; bouts arrondis, pour que le genou reste couvert quand il plie.
    `far` : patte de l'autre flanc, plus sombre et un peu plus fine."""
    upper, lower, widths = LEG[kind]
    w0, w1, w2, w3 = (w * (0.92 if far else 1.0) for w in widths)
    hind = kind == "hind"
    bm = bmesh.new()
    if part == "upper":
        pts = [(0.0, 0.0), (-0.8 if hind else 0.5, upper * 0.5), (0.0, upper)]
        radii = [w0 / 2, ((w0 + w1) / 2 + (0.8 if hind else 0.0)) / 2, w1 / 2]
        tones = ("far", "far", "far_deep") if far else ("coat", "coat", "mid")
    else:
        pts = [(0.0, 0.0), (-1.4 if hind else -0.6, lower * 0.55), (0.3, lower)]
        radii = [w1 / 2, w2 / 2, w3 / 2]
        tones = ("far_deep", "far_deep", "far_shin") if far else ("mid", "shin", "fetlock")
    capsule(bm, [css(x, y, 0.0) for x, y in pts], radii, sides=20, squash=0.85,
            colors=[lin(FUR[t]) for t in tones])
    P.obj("Leg", bm, [coat_material()])
    if part == "lower":
        # Sabot dans l'axe du canon, un peu vers l'avant.
        a = math.pi / 2 - 0.12
        d = (math.cos(a), math.sin(a))
        x0, y0 = 0.3, lower
        hoof = [(x0 + d[0] * s, y0 + d[1] * s) for s in (-0.4, 2.6, 5.0)]
        bm = bmesh.new()
        capsule(bm, [css(x, y, 0.0) for x, y in hoof], [w3 * 0.54, w3 * 0.64, w3 * 0.7], sides=18, squash=0.9)
        P.obj("Hoof", bm, [glossy_black("NoelThemeHoof", "#0E0906" if far else "#1C130D", 0.25)])


# --- Rênes -------------------------------------------------------------------

REINS_TRACE = "M 192 102 C 240 94 280 84 336 68 C 370 74 420 70 458 60 C 494 66 540 60 580 52"
REINS_LINES = ["M 169 105 C 222 92 282 74 338 66", "M 169 105 C 252 80 400 62 460 58",
               "M 169 105 C 300 70 520 50 582 50"]


def build_reins():
    """Trait de cuir de la caisse aux rennes, et les trois guides tenues par le Père Noël."""
    bm = bmesh.new()
    pts = path3d(REINS_TRACE, 0.0, 1.5)
    capsule(bm, pts, [1.55] * len(pts), sides=12, squash=0.55, per=1)
    P.obj("Reins", bm, [leather("NoelThemeReins", "#7E4C22", 0.42)])
    bm = bmesh.new()
    for k, d in enumerate(REINS_LINES):
        pts = path3d(d, -1.0 - k * 0.6, 2.0)
        capsule(bm, pts, [0.72] * len(pts), sides=10, per=1)
    P.obj("ReinsLines", bm, [leather("NoelThemeReinsLine", "#2E1B0C", 0.5)])
    # Boucles dorées sur le trait, entre la caisse et le dernier renne.
    bm = bmesh.new()
    trace = resample(line(REINS_TRACE, 0.3), 0.5, closed=False)
    for x in (214.0, 246.0):
        k = int(np.argmin(np.abs(trace[:, 0] - x)))
        (ax, ay), (bx, by) = trace[max(k - 2, 0)], trace[min(k + 2, len(trace) - 1)]
        ang = math.atan2(by - ay, bx - ax)
        u = (math.cos(ang), math.sin(ang))
        n = (-u[1], u[0])
        corners = [(trace[k][0] + u[0] * sx * 1.6 + n[0] * sy * 2.6, trace[k][1] + u[1] * sx * 1.6 + n[1] * sy * 2.6)
                   for sx, sy in ((-1, -1), (1, -1), (1, 1), (-1, 1), (-1, -1))]
        capsule(bm, [css(x_, y_, -1.6) for x_, y_ in corners], [0.55] * 5, sides=8, per=1, cap_rings=3)
    P.obj("ReinsBuckles", bm, [gold()])


# --- Caisse, Père Noël et hotte ------------------------------------------------
# Repère de paintSled (l'image « sleigh-sled » est décalée de 38 px vers le bas).

SLED_D = -26.0  # plan de la caisse, devant le Père Noël
SACK_D = 16.0   # plan de la hotte, derrière le Père Noël

RUN = ("M 13 122 C 8 119 3 124 6 129.6 C 8 135.6 12 140 18 140 L 176 140 C 206 140 226 124 221 103 "
       "C 218 91 202 89 199 100 C 197 108 206 113 211 107 C 213 104 211 100 208 100.6")
STRUTS = ["M 46 140 C 40 132 52 130 48 122", "M 100 140 C 94 132 106 130 102 122", "M 154 140 C 148 132 160 130 156 122"]
CURLS = ["M 57 140 C 61 134 57 130 53 131.4", "M 111 140 C 115 134 111 130 107 131.4",
         "M 143 140 C 139 134 143 130 147 131.4"]
SLED_BODY = ("M 24 122 C 6 106 2 68 16 42 C 23 30 39 27 44 39 C 46.6 46 41 51 38.4 57 C 33 74 45 91 66 92.6 "
             "L 138 92.6 C 154 92.6 163 82 167 67 C 169 55 181 49 189.4 57 C 199 74 191 112 166 122 Z")
SLED_PANEL = ("M 36 114 C 24 102 21 82 27 64 C 32 80 45 99 66 101.6 L 138 101.6 C 156 101.6 169 92 175 78 "
              "C 180 93 174 108 160 114 Z")
# Volutes des crosses et rinceaux du panneau : (tracé, épaisseur de l'ancien trait d'or).
SCROLLS = [
    ("M 44 39 C 46 46 38 50 34 45 C 31 41 35 37 38 39.6 C 40 41 39 43 37.6 43", 1.9),
    ("M 189.4 57 C 183 49 173 56 176 63 C 178 68 184.6 67 185 62.6 C 185.2 60 183 59 181.6 60.4", 1.9),
    ("M 91 107.6 C 80 101 64 102.6 56 108.6 C 50 112.6 44 110.6 45 105.6 C 46 101.6 51 101.6 52 104.6", 1.9),
    ("M 109 107.6 C 120 101 136 102.6 144 108.6 C 150 112.6 156 110.6 155 105.6 C 154 101.6 149 101.6 148 104.6", 1.9),
    ("M 74 104 C 71.6 99.4 75.6 97 79 99.4", 1.3),
    ("M 126 104 C 128.4 99.4 124.4 97 121 99.4", 1.3),
    ("M 64 110.6 C 68 112.6 72 112 75 109.6", 1.1),
    ("M 136 110.6 C 132 112.6 128 112 125 109.6", 1.1),
]
BELLS_STRAP = "M 38 123.4 C 80 126.6 130 126.6 168 122.6"
SLED_BELLS = [(58, 128), (78, 129.2), (122, 129.2), (142, 128)]
SACK = ("M 28 68 C 5 50 7 23 25 14.6 C 29 12.6 31 10 30.6 6.2 C 40 13 66 11.6 77.4 2 C 77.6 7 80.6 10.4 85 13.4 "
        "C 101 26 99 52 87 66 C 71 78 44 78 28 68 Z")
SACK_LIP = "M 30.6 6.2 C 40 13 66 11.6 77.4 2"
# Plis de la toile : creux (< 0) et bosses (> 0), comme les ombres et reflets de l'ancien dessin.
SACK_FOLDS = [("M 44 18 C 38 32 34 48 34 66", -1.0), ("M 56 19 C 58 36 60 52 58 72", -0.9),
              ("M 69 17 C 78 30 82 46 80 64", -0.9), ("M 36 19 C 26 30 20 44 20 58", 0.8),
              ("M 50 19 C 49 34 49 50 47 68", 0.6)]
SACK_CORD = "M 27 15.6 C 40 22.4 68 20.4 85 12.4"
SACK_ENDS = ["M 55 20.6 C 50 26 49 32 51.4 38", "M 57 20.6 C 62 25 64.6 30 63.6 36"]
PATCH = [(36.0, 42.0), (50.0, 40.4), (51.6, 53.6), (37.6, 55.0)]
# Cadeaux qui sortent de la hotte : (nom, milieu du bas x, bas y, profondeur
# par rapport à la hotte, largeur, hauteur, épaisseur, papier, ruban, graine,
# rotation, inclinaison dans le plan de l'image, taille du nœud).
SACK_GIFTS = [
    ("SackGiftRed", 59.0, 14.0, 4.0, 20.0, 30.0, 16.0, "red", "gold", 81, -24.0, 0.05, 1.5),
    ("SackGiftGreen", 42.0, 16.0, -1.0, 17.0, 22.0, 14.0, "green", "gold", 82, -18.0, -0.2, 0.0),
    ("SackGiftCream", 69.0, 10.0, -6.0, 16.0, 18.0, 13.0, "cream", "red", 83, -26.0, 0.2, 0.0),
]
HAT_TAIL = "M 117 2.4 C 106 -6 93 -4 87.6 9.6 C 87 11.6 88.4 13.6 90.6 13.6 C 96 8.6 104.4 9.6 112 15.6 Z"
HAT = "M 111 20.6 C 107.6 4 122 -5.4 135.4 1.4 C 140 5 140.6 11.4 138 16.6 C 130 11.6 119 12.8 111 20.6 Z"
TORSO = "M 90 98 C 83 72 91 46 114 42 C 124 40.4 134 42.4 142 48 C 153.6 58 157 78 153.6 98 Z"
BELT = "M 88.4 79 C 108 85.4 132 85.4 154.6 78.6 L 154.8 88 C 132 94.6 108 94.6 89.4 88.4 Z"
BEARD = ("M 112.5 22 C 108.5 34 109.5 49 118 58 C 126 65.5 138.6 63 142 52 C 143.6 46 142 40 137.6 36.4 "
         "C 133 41 124 41.6 117.4 34.6 C 115.4 31 113.6 26.4 112.5 22 Z")
MOUSTACHE = ("M 137.6 32 C 134 30.2 130 31.2 127 33.4 C 123 36.2 119.4 36.6 116.8 34.4 C 117.8 39.8 124 42.2 129.4 40 "
             "C 134 38.2 137.6 35.8 137.6 32 Z")
MITT = "M 157 60.2 C 164.6 57.4 172.2 61 173 67.4 C 173.6 73.6 167 77.6 158.6 75.6 Z"
ARM = ([(117, 53), (127, 63), (141, 66.6), (153, 66)], [15.4, 14.6, 12.8, 11.6])
FACE = (125.0, 27.0, -4.0, 12.4, 12.8, 10.5)  # centre x, y, profondeur ; rayons x, y, profondeur


def skin_material():
    """Peau : couleur du calque « coat » (joues roses), un peu translucide."""
    mat, nt = _tree("NoelThemeSantaSkin")
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    attr = nt.nodes.new("ShaderNodeAttribute")
    attr.attribute_name = "coat"
    nt.links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.45
    bsdf.inputs["Subsurface Weight"].default_value = 0.35
    bsdf.inputs["Subsurface Scale"].default_value = 0.015
    nt.links.new(bsdf.outputs[0], out.inputs["Surface"])
    return mat


def dashes(path, surf, every, length, radius, lift=0.05, plane=0.0):
    """Points de couture (traits courts) le long d'un tracé, posés sur une surface."""
    out = []
    seam = np.cumsum(np.r_[0.0, np.hypot(*np.diff(path, axis=0).T)])
    for start in np.arange(0.0, seam[-1] - length, every):
        dash = path[(seam >= start) & (seam <= start + length)]
        if len(dash) >= 2:
            out.append((surf.on(dash, lift=lift, plane=plane), radius))
    return out


def _teddy(cx, cy, s, depth):
    """Petit ours en peluche qui dépasse de la hotte, tourné vers nous."""
    bm = bmesh.new()

    def at(x, y, z):
        return css(cx + x * s, cy + y * s, depth + z * s)

    ball(bm, at(0.0, 12.0, 1.5), (8.4 * s, 7.0 * s, 7.0 * s))
    ball(bm, at(0.0, 0.0, 0.0), (7.6 * s, 7.6 * s, 7.6 * s))
    for ex in (-5.8, 5.8):
        ball(bm, at(ex, -6.0, 0.5), (3.1 * s, 1.8 * s, 3.1 * s))
        ball(bm, at(ex * 1.02, -6.0, -1.2), (1.5 * s, 0.6 * s, 1.5 * s), 1)
    ball(bm, at(0.6, 2.7, -6.2), (3.7 * s, 2.4 * s, 3.0 * s), 1)
    for ex in (-2.7, 3.5):
        # Œil posé sur la tête (sphère de rayon 7,6), qui dépasse à peine.
        ball(bm, at(ex, -1.4, 0.25 - math.sqrt(7.6 ** 2 - ex ** 2 - 1.4 ** 2)), (0.95 * s, 0.5 * s, 0.95 * s), 2)
    ball(bm, at(0.6, 1.4, -8.5), (1.25 * s, 0.8 * s, 1.0 * s), 2)
    ball(bm, at(0.4, 6.8, -4.6), (4.4 * s, 1.8 * s, 1.6 * s), 3)
    P.obj("Teddy", bm, [plush("NoelThemeTeddy", "#B07A42", roughness=0.85, sheen=1.0, tint=(1.0, 0.85, 0.6),
                              bump=0.3, grain=1.6),
                        plush("NoelThemeTeddyMuzzle", "#F0D6AE", roughness=0.8, sheen=0.8, bump=0.2, grain=1.6),
                        glossy_black("NoelThemeTeddyEye"),
                        P.glossy("NoelThemeTeddyBow", "#D21C28", metallic=0.0, roughness=0.3)])


def _sack():
    """Hotte de toile ouverte : cadeaux, sucre d'orge et ours en sortent. Son
    bord de devant est ramené vers l'avant : ce qui sort de la hotte disparaît
    derrière lui, comme dans l'ancien dessin."""
    rot = -0.087
    c, s = math.cos(rot), math.sin(rot)
    # Fond de l'ouverture, derrière ce qui en sort, et son bord arrière.
    bm = bmesh.new()
    hole = Puff([ellipse(54.0, 4.2, 23.6, 6.6, rot)], 0.6)
    solid(bm, hole, hole.board(1.0) * 0.6, SACK_D + 13.0)
    P.obj("SackHole", bm, [bn.principled("NoelThemeSackInside", "#1E120A", Roughness=1.0)])
    bm = bmesh.new()
    back = [(54.0 + 23.6 * math.cos(a) * c - 6.6 * math.sin(a) * s, 4.2 + 23.6 * math.cos(a) * s + 6.6 * math.sin(a) * c)
            for a in np.linspace(math.pi, TAU, 28)]
    capsule(bm, [css(x, y, SACK_D + 11.5) for x, y in back], [1.6] * len(back), sides=12, per=1)
    P.obj("SackRim", bm, [burlap("NoelThemeBurlapLight", "#C08A50")])
    # Contenu, dans l'ordre de l'ancien dessin : sucre d'orge et ours au fond,
    # cadeau rouge, puis le vert et le crème devant lui.
    P.candy_cane("SackCane", (34.0, 14.0), 44.0, 2.3, lean=-0.3, hook_right=True, depth=SACK_D + 9.0)
    _teddy(77.0, -10.0, 1.1, SACK_D + 7.0)
    for name, cx, bottom, dz, w, h, d, paper, ribbon, seed, turn, roll, bow in SACK_GIFTS:
        box = P.gift(name, cx, bottom, SACK_D + dz, w, h, d, paper, ribbon, seed, turn=turn, pitch=10.0,
                     bow_size=bow, snow=False)
        box.rotation_euler[1] = roll
    # Toile : sac gonflé, plis qui partent du col froncé, creux sous le cordon.
    bm = bmesh.new()
    sack = Puff([shape(SACK)], 0.9)
    lip = line(SACK_LIP)
    depth = SACK_D - 12.0 * (1.0 - smoothstep(0.0, 24.0, poly_dist(sack.xy, lip, closed=False)))
    h = sack.round(0.8)
    keep = smoothstep(0.0, 3.0, sack.d)
    below = smoothstep(14.0, 24.0, sack.xy[:, 1])
    for d, amount in SACK_FOLDS:
        h += amount * 2.2 * np.exp(-(poly_dist(sack.xy, line(d), closed=False) / 2.6) ** 2) * below * keep
    h -= 1.5 * np.exp(-(poly_dist(sack.xy, line(SACK_CORD), closed=False) / 2.2) ** 2) * keep
    surf = Surface(solid(bm, sack, h, depth, back=0.9))
    P.obj("Sack", bm, [burlap("NoelThemeBurlap", "#A26C3A")])
    # Bord roulé de l'ouverture.
    bm = bmesh.new()
    rim = surf.on(resample(lip, 0.8, closed=False), lift=1.2, plane=SACK_D - 12.0)
    capsule(bm, rim, [2.0] * len(rim), sides=14, per=1)
    P.obj("SackLip", bm, [burlap("NoelThemeBurlapLight", "#C08A50")])
    # Cordon desserré, ses deux bouts et son nœud.
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    for d in [SACK_CORD] + SACK_ENDS:
        P.tube(bm, uv, surf.on(resample(line(d), 1.0, closed=False), lift=1.3, plane=SACK_D), 1.45, sides=12,
               u_total=60.0)
    ball(bm, css(56.0, 20.8, surf.depth(56.0, 20.8, SACK_D) - 2.4), (2.6, 2.2, 2.6))
    P.obj("SackRope", bm, [rope_material()])
    # Pièce cousue.
    bm = bmesh.new()
    patch = Surface(shell(bm, PATCH, surf, lift=0.2, thick=0.6, edge=0.6, plane=SACK_D))
    P.obj("SackPatch", bm, [burlap("NoelThemeBurlapPatch", "#5A3618")])
    cx, cy = np.mean(PATCH, axis=0)
    inset = [(cx + (x - cx) * 0.8, cy + (y - cy) * 0.82) for x, y in PATCH]
    seam = resample(inset + inset[:1], 0.3, closed=False)
    bm = bmesh.new()
    for pts, r in dashes(seam, patch, 3.2, 1.6, 0.3, plane=SACK_D):
        capsule(bm, pts, [r] * len(pts), sides=8, per=1, cap_rings=3)
    P.obj("SackStitches", bm, [bn.principled("NoelThemeStitch", "#F7E6C4", Roughness=0.8)])


def _santa(velvet, fur):
    """Père Noël assis, de profil : il tient les rênes."""
    # Pointe du bonnet qui retombe derrière, et son pompon.
    bm = bmesh.new()
    tail = Puff([shape(HAT_TAIL)], 0.6)
    solid(bm, tail, tail.round(0.6), 4.0)
    P.obj("SantaHatTail", bm, [velvet])
    fluff("SantaPompom", [([css(86.4, 13.0, 1.0), css(89.6, 16.6, 0.0), css(91.6, 12.6, 0.5), css(88.2, 11.0, 1.0)],
                           4.4)], 5, fur)
    # Manteau, bord de fourrure (il s'arrête au-dessus de la ceinture), ceinture et boucle, col.
    bm = bmesh.new()
    torso = Puff([shape(TORSO)], 0.9)
    coat = Surface(solid(bm, torso, torso.round(0.7), 0.0, back=0.6))
    P.obj("SantaCoat", bm, [velvet])
    fluff("SantaTrim", [([css(x, y, coat.depth(x, y) - 1.5) for x, y in ((141, 49), (146.4, 62), (148.6, 73))], 4.0)],
          9, fur)
    bm = bmesh.new()
    belt = Surface(shell(bm, shape(BELT), coat, lift=0.4, thick=1.4, edge=1.0))
    P.obj("SantaBelt", bm, [leather("NoelThemeBelt", "#17100B", 0.32)])
    bm = bmesh.new()
    rect = [(138.6, 79.4), (151.0, 79.4), (151.0, 90.8), (138.6, 90.8), (138.6, 79.4)]
    pts = [css(x, y, belt.depth(x, y, -16.0) - 1.0) for x, y in resample(rect, 0.6, closed=False)]
    capsule(bm, pts, [1.05] * len(pts), sides=10, per=1)
    P.obj("SantaBuckle", bm, [gold()])
    fluff("SantaCollar", [([css(x, y, coat.depth(x, y) - 1.5) for x, y in ((105, 47), (109, 42.6), (115, 40.4))],
                           3.6)], 11, fur)
    # Tête : cheveux, visage (joue rose), œil, sourcil.
    fx, fy, fz, rx, ry, rz = FACE

    def face_hit(x, y):
        k = 1.0 - ((x - fx) / rx) ** 2 - ((y - fy) / ry) ** 2
        return fz - rz * math.sqrt(k) if k > 0.0 else None

    def face_depth(x, y):
        z = face_hit(x, y)
        return fz if z is None else z

    fluff("SantaHair", [([css(112.4, 21.0, fz + 1.0), css(110.4, 27.0, fz + 1.0), css(110.6, 33.0, fz + 1.0)], 3.1)],
          12, fur)
    bm = bmesh.new()
    layer = _coat_layer(bm)
    P._blob(bm, css(fx, fy, fz), (rx, rz, ry), 0, None, (32, 22))
    skin, blush = lin("#F3C29F"), lin("#EC8A80")
    for v in bm.verts:
        cheek = max(0.0, 1.0 - ((v.co.x - 130.6) / 4.8) ** 2 - ((-v.co.z - 30.6) / 3.8) ** 2)
        v[layer] = tuple(skin + (blush - skin) * min(1.0, cheek * 1.4) * 0.7)
    P.obj("SantaFace", bm, [skin_material()])
    bm = bmesh.new()
    ball(bm, css(130.6, 23.6, face_depth(130.6, 23.6) + 0.4), (1.5, 1.0, 1.95), 0, P._rot(("Y", 6.0)))
    P.obj("SantaEye", bm, [glossy_black("NoelThemeSantaEye", "#1B120C", 0.05)])
    fluff("SantaBrow", [([css(x, y, face_depth(x, y) - 0.8) for x, y in ((126.6, 19.8), (130.0, 18.8), (133.8, 19.9))],
                         1.5)], 18, fur)
    # Barbe bouclée ; moustache posée sur le visage et la barbe ; nez posé
    # sur le visage, devant le bout de la moustache.
    bm = bmesh.new()
    beard = Puff([shape(BEARD)], 0.6)
    whiskers = Surface(solid(bm, beard, beard.round(0.55), -12.0, back=0.5))
    P.obj("SantaBeard", bm, [fur])
    fluff("SantaCurls", [([css(x, y, -13.0) for x, y in ((110.8, 37), (111.6, 47), (116.6, 56.6), (125, 62),
                                                           (134, 61.2), (140.6, 54.6), (142.6, 46.4))], 3.2)], 15, fur)
    bm = bmesh.new()
    moustache = Puff([shape(MOUSTACHE)], 0.4)
    under = []
    for x, y in moustache.xy:
        hits = [z for z in (face_hit(x, y), whiskers.hit(x, y)) if z is not None]
        under.append(min(hits) if hits else -12.0)
    solid(bm, moustache, moustache.round(0.65), np.array(under) - 0.6, back=0.5)
    P.obj("SantaMoustache", bm, [fur])
    bm = bmesh.new()
    ball(bm, css(137.0, 29.0, face_depth(137.0, 29.0) - 4.0), (3.7, 3.3, 3.7))
    P.obj("SantaNose", bm, [bn.principled("NoelThemeSantaNose", "#EB9A86", Roughness=0.3, Subsurface_Weight=0.3,
                                          Subsurface_Scale=0.015, Coat_Weight=0.4, Coat_Roughness=0.1)])
    # Bonnet et sa bordure de fourrure.
    bm = bmesh.new()
    hat = Puff([shape(HAT)], 0.6)
    solid(bm, hat, hat.round(0.7), -7.0, back=0.6)
    P.obj("SantaHat", bm, [velvet])
    fluff("SantaBrim", [([css(x, y, -15.0) for x, y in ((110.6, 22.4), (114.6, 17.0), (121.6, 13.8), (129.6, 13.6),
                                                         (137.6, 17.4))], 4.3)], 21, fur)
    # Bras plié devant la barbe, manchette de fourrure, moufle verte sur les rênes.
    pts, widths = ARM
    zs = [min(coat.depth(x, y, -8.0) - w * 0.38, -14.0) for (x, y), w in zip(pts, widths)]
    bm = bmesh.new()
    capsule(bm, [css(x, y, z) for (x, y), z in zip(pts, zs)], [w / 2 for w in widths], sides=22, squash=0.9)
    P.obj("SantaArm", bm, [velvet])
    hand = zs[-1]
    fluff("SantaCuff", [([css(154.6, 59.4, hand - 1.0), css(155.4, 66.0, hand - 1.5), css(154.4, 72.8, hand - 1.0)],
                         3.9)], 24, fur)
    bm = bmesh.new()
    mitt = Puff([shape(MITT)], 0.5)
    solid(bm, mitt, mitt.round(0.7), hand - 1.0)
    ball(bm, css(163.0, 59.6, hand - 2.5), (3.2, 2.6, 3.2))
    P.obj("SantaMitt", bm, [plush("NoelThemeMitt", "#1F6E3F", roughness=0.9, sheen=0.7, tint=(0.7, 1.0, 0.8),
                                  bump=0.3, grain=1.8)])


def _holly(x, y, depth):
    """Brin de houx de l'ancien dessin : trois feuilles piquantes, trois baies."""
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    for k, (length, angle) in enumerate(((10.6, -2.5), (10.6, -0.75), (9.6, 1.25))):
        # Angle de l'ancien dessin (y vers le bas) → angle du plan de l'image (z vers le haut).
        deco.holly_leaf(bm, uv, css(x, y, depth - 0.5 * k), -angle, length, length * 0.26, 40 + k)
    leaves = P.obj("SledHolly", bm, [deco.holly_material()])
    thick = leaves.modifiers.new("Epaisseur", "SOLIDIFY")
    thick.thickness = 0.12
    thick.offset = 0
    bm = bmesh.new()
    for dx, dy, r in ((-1.0, -0.4, 2.2), (2.2, 1.4, 2.1), (-0.4, 3.0, 2.0)):
        ball(bm, css(x + dx, y + dy, depth - 1.6 - r), (r, r, r))
    P.obj("SledBerries", bm, [P.glossy("NoelThemeBerry", "#B0101C", metallic=0.1, roughness=0.1)])


def _sled():
    """Caisse laquée (panneau sculpté plus sombre, rinceaux dorés), patins,
    grelots, lanterne allumée, houx."""
    golden = gold()
    body_poly = shape(SLED_BODY)
    panel_poly = shape(SLED_PANEL)
    bm = bmesh.new()
    body = Puff([body_poly], 1.0, lines=[panel_poly + panel_poly[:1]])
    recess = np.where(inside(body.xy, panel_poly), 1.6 * smoothstep(0.0, 1.4, poly_dist(body.xy, panel_poly)), 0.0)
    mats = inside(body.centroids(), panel_poly).astype(int)
    surf = Surface(solid(bm, body, body.board(5.0, bulge=2.5) - recess, SLED_D, back=0.4, mats=mats))
    P.obj("SledBody", bm, [P.glossy("NoelThemeSledLacquer", "#C3121E", metallic=0.0, roughness=0.2),
                           P.glossy("NoelThemeSledPanel", "#6A0710", metallic=0.0, roughness=0.28)])
    # Dorures : jonc du bord, cadre du panneau, volutes, rinceaux, médaillon.
    bm = bmesh.new()
    rim = resample(body_poly, 1.2)
    rim = np.vstack([rim, rim[:1]])
    capsule(bm, [css(x, y, SLED_D - 1.6) for x, y in rim], [1.9] * len(rim), sides=14, per=1)
    frame = resample(panel_poly, 0.8)
    frame = np.vstack([frame, frame[:1]])
    capsule(bm, surf.on(frame, lift=0.25, plane=SLED_D), [0.62] * len(frame), sides=10, per=1)
    for d, width in SCROLLS:
        pts = surf.on(resample(line(d), 0.6, closed=False), lift=0.3, plane=SLED_D)
        capsule(bm, pts, [width / 2] * len(pts), sides=10, per=1)
    ring = ellipse(100.0, 107.4, 6.2, 6.2, 0.0, 48)
    capsule(bm, surf.on(ring + ring[:1], lift=0.4, plane=SLED_D), [0.75] * (len(ring) + 1), sides=10, per=1)
    P.obj("SledGold", bm, [golden])
    bm = bmesh.new()
    medal = Surface(shell(bm, ellipse(100.0, 107.4, 6.0, 6.0), surf, lift=0.1, thick=1.6, edge=3.0, plane=SLED_D))
    P.obj("SledMedal", bm, [P.glossy("NoelThemeSledMedal", "#C21A24", metallic=0.0, roughness=0.18)])
    bm = bmesh.new()
    shell(bm, star(100.0, 107.4, 4.2, 1.7), medal, lift=0.05, thick=0.7, edge=0.6, step=0.25, plane=SLED_D)
    P.obj("SledStar", bm, [golden])
    # Patins, montants en S, petites crosses.
    bm = bmesh.new()
    run = path3d(RUN, SLED_D, 1.0)
    capsule(bm, run, [2.5] * len(run), sides=16, per=1)
    for d in STRUTS:
        pts = path3d(d, SLED_D + 0.5, 0.8)
        capsule(bm, pts, [1.65] * len(pts), sides=12, per=1)
    for d in CURLS:
        pts = path3d(d, SLED_D - 0.5, 0.6)
        capsule(bm, pts, [0.75] * len(pts), sides=10, per=1)
    P.obj("SledRunner", bm, [golden])
    # Rangée de grelots sous la caisse.
    bm = bmesh.new()
    strap = path3d(BELLS_STRAP, SLED_D - 2.0, 1.0)
    capsule(bm, strap, [0.8] * len(strap), sides=10, per=1)
    P.obj("SledBellStrap", bm, [leather("NoelThemeSledStrap", "#8F0F19", 0.35)])
    bm = bmesh.new()
    for x, y in SLED_BELLS:
        ball(bm, css(x, y, SLED_D - 3.5), (3.0, 3.0, 3.0))
        ball(bm, css(x, y + 1.0, SLED_D - 6.3), (1.7, 0.3, 0.35), 1)
    P.obj("SledBells", bm, [golden, glossy_black("NoelThemeBellSlit", "#2A1A06", 0.4)])
    # Houx sur la crosse arrière.
    _holly(25.4, 68.0, surf.depth(25.4, 68.0, SLED_D) - 2.0)
    # Lanterne à l'avant, devant la caisse : verre allumé (lueur), cadre doré
    # qui en cache une partie, petite lampe dedans.
    lx, ly = 189.6, 74.0
    lz = min(surf.depth(x, y, SLED_D) for x, y in ((185.0, 68.0), (194.0, 68.0), (185.0, 81.0), (194.0, 81.0))) - 5.0
    # Verre rond : cœur doré, bords orangés (le verre d'une boîte plate
    # serait blanc partout).
    bm = bmesh.new()
    pane = bmesh.ops.create_cone(bm, cap_ends=True, segments=28, radius1=4.0, radius2=4.0, depth=11.4)
    bmesh.ops.scale(bm, vec=(1.0, 0.85, 1.0), verts=pane["verts"])
    bmesh.ops.translate(bm, vec=css(lx, ly, lz), verts=pane["verts"])
    for f in bm.faces:
        f.smooth = len(f.verts) == 4
    glass = P.obj("LanternGlass", bm, [P.bulb_glass("NoelThemeLantern", core="#FFDF86", mid="#FFAE2E",
                                                    edge="#D9661A", strength=2.4)], glow=1)
    glass.visible_shadow = False
    bm = bmesh.new()
    for sx in (-1, 1):
        for sz in (-1, 1):
            capsule(bm, [css(lx + sx * 4.3, ly - 6.0, lz + sz * 3.5), css(lx + sx * 4.3, ly + 6.0, lz + sz * 3.5)],
                    [0.55, 0.55], sides=8, per=1, cap_rings=3)
    P._box(bm, css(lx, ly - 6.4, lz), (10.6, 8.8, 1.2), 0)
    P._box(bm, css(lx, ly + 6.8, lz), (11.0, 9.0, 1.6), 0)
    roof = bmesh.ops.create_cone(bm, cap_ends=True, segments=4, radius1=7.4, radius2=0.5, depth=3.6)
    bmesh.ops.rotate(bm, cent=(0.0, 0.0, 0.0), matrix=Matrix.Rotation(math.radians(45.0), 3, "Z"),
                     verts=roof["verts"])
    bmesh.ops.translate(bm, vec=css(lx, ly - 8.6, lz), verts=roof["verts"])
    capsule(bm, [css(lx, ly - 13.0, lz), css(lx, ly - 10.2, lz)], [0.6, 0.6], sides=8, per=1)
    frame = P.obj("LanternFrame", bm, [golden])
    frame["noel_occlude"] = True
    light = bpy.data.lights.new("NoelThemeLanternLight", "POINT")
    light.energy = 0.4
    light.color = (1.0, 0.72, 0.38)
    light.shadow_soft_size = 1.5 * U
    bn.add(light.name, light, parent=False).location = css(lx, ly, lz) * U


def build_sled():
    """Hotte, Père Noël, puis caisse devant eux (ordre de l'ancien dessin)."""
    velvet = plush("NoelThemeSantaVelvet", "#B3121E", roughness=0.6, sheen=1.0, tint=(1.0, 0.62, 0.6), bump=0.1,
                   grain=2.2)
    fur = plush("NoelThemeSantaFur", "#F1F3F7", roughness=0.92, sheen=0.9, tint=(1.0, 1.0, 1.0), bump=0.35, grain=1.1,
                subsurface=0.25)
    _sack()
    _santa(velvet, fur)
    _sled()


# --- Recettes ------------------------------------------------------------------

RECIPES = {
    "sleigh-deer": lambda: build_deer(False),
    "sleigh-deer-lead": lambda: build_deer(True),
    "sleigh-reins": build_reins,
    "sleigh-sled": build_sled,
}
for _far in (False, True):
    for _kind in ("front", "hind"):
        for _part in ("upper", "lower"):
            RECIPES[f"sleigh-leg-{'far-' if _far else ''}{_kind}-{_part}"] = (
                lambda k, p, f: lambda: build_leg(k, p, f))(_kind, _part, _far)
