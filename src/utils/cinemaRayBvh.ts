/**
 * Lancer de rayon rapide contre un maillage de triangles (une salle du mode
 * « salle 3D » en a des centaines de milliers). Sans cela, viser un endroit
 * sous le pointeur demandait de tester tous les triangles à chaque fois.
 *
 * Arbre de boîtes englobantes : chaque nœud coupe ses triangles en deux au
 * milieu de leur plus grande étendue. Pas de three.js ici : des tableaux.
 */

export interface CinemaRayHit {
    distance: number;
    point: [number, number, number];
    /** Normale géométrique du triangle (sens donné par l'ordre de ses sommets). */
    normal: [number, number, number];
}

export interface CinemaRayBvh {
    /** Premier triangle touché entre `near` et `far` ; `null` si aucun. */
    cast: (origin: readonly number[], direction: readonly number[], near?: number, far?: number) => CinemaRayHit | null;
    triangles: number;
}

const LEAF = 6;

/**
 * `positions` : x, y, z de chaque sommet. `index` : trois sommets par triangle
 * (absent : les sommets vont trois par trois).
 */
export function buildCinemaRayBvh(positions: ArrayLike<number>, index?: ArrayLike<number> | null): CinemaRayBvh {
    const count = Math.floor((index ? index.length : positions.length / 3) / 3);
    // Les triangles sont recopiés à plat : 9 nombres chacun, dans l'ordre de l'arbre à la fin.
    const tri = new Float32Array(count * 9);
    for (let t = 0; t < count; t++) {
        for (let corner = 0; corner < 3; corner++) {
            const vertex = index ? index[t * 3 + corner] : t * 3 + corner;
            tri[t * 9 + corner * 3] = positions[vertex * 3];
            tri[t * 9 + corner * 3 + 1] = positions[vertex * 3 + 1];
            tri[t * 9 + corner * 3 + 2] = positions[vertex * 3 + 2];
        }
    }
    const order = new Uint32Array(count);
    const centers = new Float32Array(count * 3);
    for (let t = 0; t < count; t++) {
        order[t] = t;
        for (let axis = 0; axis < 3; axis++) centers[t * 3 + axis] = (tri[t * 9 + axis] + tri[t * 9 + 3 + axis] + tri[t * 9 + 6 + axis]) / 3;
    }

    // Nœud : boîte (6 nombres) ; puis soit deux enfants (gauche = suivant, droite = `link`), soit une feuille (`start`, `size`).
    const boxes: number[] = [];
    const links: number[] = [];
    const starts: number[] = [];
    const sizes: number[] = [];
    const build = (start: number, end: number): number => {
        const node = links.length;
        let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
        let cMinX = Infinity, cMinY = Infinity, cMinZ = Infinity, cMaxX = -Infinity, cMaxY = -Infinity, cMaxZ = -Infinity;
        for (let i = start; i < end; i++) {
            const t = order[i] * 9;
            for (let corner = 0; corner < 9; corner += 3) {
                const x = tri[t + corner], y = tri[t + corner + 1], z = tri[t + corner + 2];
                if (x < minX) minX = x; if (x > maxX) maxX = x;
                if (y < minY) minY = y; if (y > maxY) maxY = y;
                if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
            }
            const c = order[i] * 3;
            if (centers[c] < cMinX) cMinX = centers[c]; if (centers[c] > cMaxX) cMaxX = centers[c];
            if (centers[c + 1] < cMinY) cMinY = centers[c + 1]; if (centers[c + 1] > cMaxY) cMaxY = centers[c + 1];
            if (centers[c + 2] < cMinZ) cMinZ = centers[c + 2]; if (centers[c + 2] > cMaxZ) cMaxZ = centers[c + 2];
        }
        boxes.push(minX, minY, minZ, maxX, maxY, maxZ);
        links.push(0); starts.push(start); sizes.push(0);
        const dx = cMaxX - cMinX, dy = cMaxY - cMinY, dz = cMaxZ - cMinZ;
        const axis = dx >= dy && dx >= dz ? 0 : dy >= dz ? 1 : 2;
        const extent = Math.max(dx, dy, dz);
        if (end - start <= LEAF || extent <= 1e-7) {
            sizes[node] = end - start;
            return node;
        }
        const middle = (axis === 0 ? cMinX : axis === 1 ? cMinY : cMinZ) + extent / 2;
        let left = start, right = end - 1;
        while (left <= right) {
            if (centers[order[left] * 3 + axis] < middle) left++;
            else { const swap = order[left]; order[left] = order[right]; order[right] = swap; right--; }
        }
        // Tous du même côté (centres confondus à la précision près) : on coupe en deux parts égales.
        const split = left === start || left === end ? (start + end) >> 1 : left;
        build(start, split);
        links[node] = build(split, end);
        return node;
    };
    if (count > 0) build(0, count);

    const box = Float32Array.from(boxes);
    const link = Int32Array.from(links), leafStart = Int32Array.from(starts), leafSize = Int32Array.from(sizes);
    const stack = new Int32Array(96);

    const cast: CinemaRayBvh['cast'] = (origin, direction, near = 0, far = Infinity) => {
        if (count === 0) return null;
        const ox = origin[0], oy = origin[1], oz = origin[2];
        const dx = direction[0], dy = direction[1], dz = direction[2];
        const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
        let best = far, bestTriangle = -1;
        let top = 0;
        stack[top++] = 0;
        while (top > 0) {
            const node = stack[--top];
            const b = node * 6;
            // Le rayon traverse-t-il la boîte avant le meilleur triangle déjà trouvé ?
            let t0 = (box[b] - ox) * ix, t1 = (box[b + 3] - ox) * ix;
            let tMin = Math.min(t0, t1), tMax = Math.max(t0, t1);
            t0 = (box[b + 1] - oy) * iy; t1 = (box[b + 4] - oy) * iy;
            tMin = Math.max(tMin, Math.min(t0, t1)); tMax = Math.min(tMax, Math.max(t0, t1));
            t0 = (box[b + 2] - oz) * iz; t1 = (box[b + 5] - oz) * iz;
            tMin = Math.max(tMin, Math.min(t0, t1)); tMax = Math.min(tMax, Math.max(t0, t1));
            if (!(tMax >= Math.max(tMin, near)) || tMin > best) continue;
            const size = leafSize[node];
            if (size === 0) {
                stack[top++] = link[node];
                stack[top++] = node + 1;
                continue;
            }
            for (let i = leafStart[node], end = i + size; i < end; i++) {
                const t = order[i] * 9;
                // Möller–Trumbore, des deux côtés du triangle.
                const e1x = tri[t + 3] - tri[t], e1y = tri[t + 4] - tri[t + 1], e1z = tri[t + 5] - tri[t + 2];
                const e2x = tri[t + 6] - tri[t], e2y = tri[t + 7] - tri[t + 1], e2z = tri[t + 8] - tri[t + 2];
                const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
                const det = e1x * px + e1y * py + e1z * pz;
                if (Math.abs(det) < 1e-12) continue;
                const inv = 1 / det;
                const sx = ox - tri[t], sy = oy - tri[t + 1], sz = oz - tri[t + 2];
                const u = (sx * px + sy * py + sz * pz) * inv;
                if (u < 0 || u > 1) continue;
                const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
                const v = (dx * qx + dy * qy + dz * qz) * inv;
                if (v < 0 || u + v > 1) continue;
                const distance = (e2x * qx + e2y * qy + e2z * qz) * inv;
                if (distance >= near && distance < best) { best = distance; bestTriangle = order[i]; }
            }
        }
        if (bestTriangle < 0) return null;
        const t = bestTriangle * 9;
        const e1x = tri[t + 3] - tri[t], e1y = tri[t + 4] - tri[t + 1], e1z = tri[t + 5] - tri[t + 2];
        const e2x = tri[t + 6] - tri[t], e2y = tri[t + 7] - tri[t + 1], e2z = tri[t + 8] - tri[t + 2];
        const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
        const length = Math.hypot(nx, ny, nz) || 1;
        return { distance: best, point: [ox + dx * best, oy + dy * best, oz + dz * best], normal: [nx / length, ny / length, nz / length] };
    };

    return { cast, triangles: count };
}
