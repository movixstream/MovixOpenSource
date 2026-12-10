"""Salle « Une salle de ciné rien que pour toi » (thème electric).

Petite salle de quartier, la nuit : gradins de velours rouge, rideaux,
plafond étoilé et faisceau du projecteur. Le n°1 passe à l'écran, les n°2 à
n°5 sont dans des caissons lumineux sur les murs latéraux.
"""
import math
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

from kit import *  # noqa: F401,F403


# ─── Fauteuil de cinéma (un seul maillage, copié rang par rang) ─────────────

def cinema_seat_mesh(velvet, frame, wood):
    """Fauteuil tourné vers +Y : assise, dossier incliné, joue latérale et accoudoir."""
    mesh = bpy.data.meshes.new(PREFIX + 'SeatMesh')
    bm = bmesh.new()

    def add_box(size, center, mat_index, tilt_deg=0.0):
        geom = bmesh.ops.create_cube(bm, size=1.0)
        verts = geom['verts']
        bmesh.ops.scale(bm, vec=Vector(size), verts=verts)
        if tilt_deg:
            bmesh.ops.rotate(bm, verts=verts, cent=Vector((0, 0, 0)),
                             matrix=Matrix.Rotation(math.radians(tilt_deg), 3, 'X'))
        bmesh.ops.translate(bm, vec=Vector(center), verts=verts)
        faces = {f for v in verts for f in v.link_faces}
        for face in faces:
            face.material_index = mat_index

    add_box((0.50, 0.50, 0.13), (0, 0.03, 0.45), 0)                 # assise
    add_box((0.52, 0.11, 0.66), (0, -0.25, 0.80), 0, 13)            # dossier
    add_box((0.05, 0.56, 0.62), (0.285, -0.02, 0.31), 1)            # joue métal
    add_box((0.075, 0.46, 0.045), (0.285, 0.01, 0.645), 2)          # accoudoir bois
    bm.to_mesh(mesh)
    bm.free()
    finish_mesh(mesh, 30)
    for mat in (velvet, frame, wood):
        mesh.materials.append(mat)
    return mesh


def build(scene):
    """Petite salle de quartier, la nuit : rien que pour le membre.

    Repères : X gauche-droite, Y vers l'écran, Z en haut. La salle va de
    x = -5,6 à 5,6, y = -7 à 9,5, z = 0 à 7,6.
    """
    W2, Y_BACK, Y_FRONT, H = 5.6, -7.0, 9.5, 7.6
    rng = random.Random(7)

    navy = (0.012, 0.02, 0.055)
    carpet = add_noise_bump(principled('Carpet', (0.03, 0.04, 0.10), rough=1.0, sheen=0.4), 220, 0.25)
    add_color_variation(carpet, (0.025, 0.03, 0.085), (0.04, 0.05, 0.12), 3)
    velvet_red = add_noise_bump(principled('SeatVelvet', (0.32, 0.012, 0.02), rough=0.85, sheen=1.0,
                                           sheen_tint=(1.0, 0.55, 0.55)), 300, 0.08)
    seat_frame = principled('SeatFrame', (0.012, 0.012, 0.014), rough=0.35, metal=0.7)
    dark_wood = principled('DarkWood', (0.07, 0.032, 0.016), rough=0.32, coat=0.4)
    wall_fabric = add_noise_bump(principled('WallFabric', navy, rough=0.95, sheen=0.6,
                                            sheen_tint=(0.6, 0.7, 1.0)), 180, 0.12)
    wainscot = principled('Wainscot', (0.06, 0.028, 0.014), rough=0.3, coat=0.5)
    gold = principled('Gold', (0.85, 0.58, 0.28), rough=0.28, metal=1.0)
    brass = principled('Plate', (0.75, 0.55, 0.3), rough=0.42, metal=1.0)
    curtain_velvet = add_noise_bump(principled('CurtainVelvet', (0.30, 0.008, 0.018), rough=0.9, sheen=1.0,
                                               sheen_tint=(1.0, 0.5, 0.5)), 150, 0.06)
    # Velours de cache tout à fait mat : il borde l'écran, le moindre reflet y ferait un cadre gris.
    black_velvet = principled('Masking', (0.004, 0.004, 0.005), rough=1.0, sheen=0.0)
    stage_black = principled('Stage', (0.02, 0.018, 0.02), rough=0.45, coat=0.3)
    ceiling = starry_ceiling('Ceiling', (0.006, 0.008, 0.02), density=4.0)
    # L'écran et les caissons sont rendus en lumière blanche : le site y
    # multiplie l'image du n°1 et les affiches, qui prennent ainsi la lumière.
    screen_light = emissive('Screen', (0.78, 0.86, 1.0), 3.2)
    poster_light = emissive('PosterBox', (1.0, 0.94, 0.86), 1.6)
    step_led = emissive('StepLed', (1.0, 0.62, 0.3), 6.0)
    cove_led = emissive('CoveLed', (0.09, 0.42, 1.0), 9.0)
    sconce_glow = emissive('SconceGlow', (1.0, 0.7, 0.42), 14.0)
    exit_green = emissive('ExitGreen', (0.05, 1.0, 0.3), 5.0)
    exit_white = emissive('ExitWhite', (0.95, 1.0, 0.96), 8.0)

    # Gradins : 7 rangs de 2 × 6 fauteuils, de l'écran vers le fond.
    rows, row_depth, riser, y_first = 7, 1.0, 0.24, 2.9
    aisle, per_block, pitch = 0.55, 6, 0.56
    block_edge = aisle + 0.28 + (per_block - 1) * pitch + 0.34
    box('FloorFront', (2 * W2, Y_FRONT - (y_first - 0.5), 0.1), (0, (Y_FRONT + y_first - 0.5) / 2, -0.05), carpet)
    for r in range(rows + 2):
        y = y_first - r * row_depth
        z = r * riser
        if r > 0:
            box(f'Riser{r}', (2 * W2, row_depth, z), (0, y, z / 2), carpet)
            # Nez de marche lumineux dans les trois allées.
            for x0, x1 in ((-W2, -block_edge), (-aisle, aisle), (block_edge, W2)):
                box(f'StepLed{r}_{x0}', (x1 - x0 - 0.1, 0.03, 0.02), ((x0 + x1) / 2, y + row_depth / 2 - 0.02, z + 0.01),
                    step_led)
    back_z = (rows + 1) * riser
    box('FloorBack', (2 * W2, abs(Y_BACK - (y_first - (rows + 1.5) * row_depth)), back_z),
        (0, (Y_BACK + y_first - (rows + 1.5) * row_depth) / 2, back_z / 2), carpet)

    seat = cinema_seat_mesh(velvet_red, seat_frame, dark_wood)
    seats = bpy.data.collections.new(PREFIX + 'Seats')
    scene.collection.children.link(seats)
    for r in range(rows):
        y = y_first - r * row_depth
        z = r * riser
        for side in (-1, 1):
            for k in range(per_block):
                obj = bpy.data.objects.new(f'{PREFIX}Seat{r}_{side}_{k}', seat)
                seats.objects.link(obj)
                obj.location = (side * (aisle + 0.28 + k * pitch), y - 0.1, z)
                obj.rotation_euler = (0, 0, math.radians(rng.uniform(-0.8, 0.8)))
                add_bevel(obj, 0.035, 3)

    # Scène et écran (format 2,35:1).
    box('Stage', (2 * W2, 1.8, 0.7), (0, Y_FRONT - 0.9, 0.35), stage_black, bevel=0.01)
    box('StageLip', (2 * W2, 0.06, 0.08), (0, Y_FRONT - 1.83, 0.66), gold, bevel=0.01)
    box('FrontWall', (2 * W2, 0.2, H), (0, Y_FRONT + 0.1, H / 2), black_velvet)
    screen_w, screen_z = 8.6, 1.95
    screen_h = screen_w / 2.35
    sy = Y_FRONT - 0.02
    screen_corners = [(-screen_w / 2, sy, screen_z + screen_h), (screen_w / 2, sy, screen_z + screen_h),
                      (screen_w / 2, sy, screen_z), (-screen_w / 2, sy, screen_z)]
    quad('Screen', screen_corners, screen_light)
    box('MaskBottom', (screen_w + 0.5, 0.06, 0.2), (0, sy - 0.03, screen_z - 0.1), black_velvet)
    # Cache noir en caisson, de l'écran jusqu'au plan des rideaux, comme dans une vraie salle : la
    # lumière de l'écran n'atteint ni le dessous du lambrequin ni le bord des rideaux. Sinon, pendant
    # le film, chaque pli gardait une crête rouge vive au-dessus d'une salle noire.
    top_z, valance_z = screen_z + screen_h, screen_z + screen_h + 0.55
    mask_front = Y_FRONT - 0.58
    box('MaskTop', (2 * W2, sy - mask_front, valance_z + 0.06 - top_z), (0, (sy + mask_front) / 2, (top_z + valance_z + 0.06) / 2),
        black_velvet)
    side_front, side_out = Y_FRONT - 0.5, screen_w / 2 + 0.45
    for name, sign in (('MaskLeft', -1), ('MaskRight', 1)):
        box(name, (side_out - screen_w / 2, sy - side_front, valance_z + 0.06 - 0.7),
            (sign * (screen_w / 2 + side_out) / 2, (sy + side_front) / 2, (0.7 + valance_z + 0.06) / 2), black_velvet)

    # Rideaux de velours de part et d'autre, et lambrequin en haut.
    folded_curtain('CurtainL', -W2, -screen_w / 2 - 0.3, Y_FRONT - 0.35, 0.0, H, curtain_velvet)
    folded_curtain('CurtainR', screen_w / 2 + 0.3, W2, Y_FRONT - 0.35, 0.0, H, curtain_velvet)
    folded_curtain('Valance', -W2, W2, Y_FRONT - 0.55, screen_z + screen_h + 0.55, H, curtain_velvet, wave=0.45, depth=0.12)
    box('ValanceFringe', (2 * W2, 0.05, 0.07), (0, Y_FRONT - 0.62, screen_z + screen_h + 0.55), gold)

    # Les quatre affiches (n°2 à n°5) : caissons lumineux, deux par mur.
    poster_w, poster_h, poster_z = 1.2, 1.8, 3.85
    poster_ys = {'near': -0.6, 'far': 3.4}
    # Rangs : la visite va de l'écran au n°2 tout à gauche, puis balaie vers la droite.
    ranks = {'left-near': 2, 'left-far': 3, 'right-far': 4, 'right-near': 5}
    frames = {'screen': screen_corners}

    # Murs latéraux : lambris, tissu tendu à baguettes, corniche dorée, gorge bleue.
    for side, wall in ((-1, 'left'), (1, 'right')):
        wx = side * W2
        length = Y_FRONT - Y_BACK
        mid_y = (Y_FRONT + Y_BACK) / 2
        box(f'Wall_{wall}', (0.2, length, H), (wx + side * 0.1, mid_y, H / 2), wall_fabric)
        # Le sol monte vers le fond : le lambris part du bas et s'arrête à hauteur fixe.
        box(f'Wainscot_{wall}', (0.06, length, 2.4), (wx - side * 0.03, mid_y, 1.2), wainscot, bevel=0.01)
        box(f'Rail_{wall}', (0.08, length, 0.06), (wx - side * 0.04, mid_y, 2.43), gold, bevel=0.01)
        box(f'Cornice_{wall}', (0.14, length, 0.16), (wx - side * 0.07, mid_y, H - 0.5), gold, bevel=0.02)
        box(f'Cove_{wall}', (0.03, length, 0.04), (wx - side * 0.16, mid_y, H - 0.62), cove_led)
        batten_h = (H - 0.58) - 2.46
        y = Y_BACK + 0.6
        while y < Y_FRONT - 1.0:
            if all(abs(y - py) > poster_w / 2 + 0.15 for py in poster_ys.values()):
                box(f'Batten_{wall}{y:.1f}', (0.05, 0.06, batten_h), (wx - side * 0.025, y, 2.46 + batten_h / 2),
                    wainscot, bevel=0.008)
            y += 1.15
        # Appliques : abat-jour doré, lueur chaude, halo vers le haut sur le tissu.
        for k, sconce_y in enumerate((-4.4, 1.4, 6.0)):
            base = Vector((wx - side * 0.12, sconce_y, 4.3))
            cylinder(f'Sconce_{wall}{k}', 0.16, 0.34, base, gold, verts=24)
            cylinder(f'SconceGlow_{wall}{k}', 0.135, 0.36, base, sconce_glow, verts=24)
            spot_light(f'SconceUp_{wall}{k}', base + Vector((-side * 0.05, 0, 0.2)), base + Vector((side * 0.3, 0, 3)),
                       180, 95, 0.9, (1.0, 0.66, 0.36), 0.08)
            spot_light(f'SconceDown_{wall}{k}', base + Vector((-side * 0.05, 0, -0.2)), base + Vector((side * 0.25, 0, -3)),
                       70, 80, 0.9, (1.0, 0.66, 0.36), 0.08)

        for place, cy in poster_ys.items():
            slot = f'{wall}-{place}'
            corners = side_wall_rect(side, side * (W2 - 0.09), cy, poster_z, poster_w, poster_h)
            quad(f'Poster_{slot}', corners, poster_light)
            frames[f'poster{ranks[slot]}'] = corners
            depth = 0.1
            frame_x = side * (W2 - depth / 2)
            for name, size, offset in (('Top', (depth, poster_w + 0.2, 0.1), (0, poster_h / 2 + 0.05)),
                                       ('Bottom', (depth, poster_w + 0.2, 0.1), (0, -poster_h / 2 - 0.05)),
                                       ('A', (depth, 0.1, poster_h + 0.2), (poster_w / 2 + 0.05, 0)),
                                       ('B', (depth, 0.1, poster_h + 0.2), (-poster_w / 2 - 0.05, 0))):
                box(f'PosterFrame_{slot}{name}', size, (frame_x, cy + offset[0], poster_z + offset[1]), gold, bevel=0.012)
            # Plaque de laiton sous le caisson : le site y grave le rang.
            plate_w, plate_h, plate_z = 1.1, 0.26, poster_z - poster_h / 2 - 0.29
            box(f'Plate_{slot}', (0.03, plate_w, plate_h), (side * (W2 - 0.015), cy, plate_z), brass, bevel=0.006)
            frames[f'plate{ranks[slot]}'] = side_wall_rect(side, side * (W2 - 0.031), cy, plate_z,
                                                           plate_w - 0.04, plate_h - 0.04)

    # Sortie de secours, à gauche près de la scène (flèche blanche, sans texte).
    box('ExitDoor', (0.06, 1.3, 2.3), (-W2 + 0.04, 6.4, 1.15), principled('Door', (0.02, 0.02, 0.025), rough=0.5))
    box('ExitSign', (0.08, 0.7, 0.24), (-W2 + 0.06, 6.4, 2.65), exit_green, bevel=0.01)
    arrow_x = -W2 + 0.105
    box('ExitArrowShaft', (0.01, 0.3, 0.045), (arrow_x, 6.4, 2.65), exit_white)
    for sign in (-1, 1):
        box(f'ExitArrowHead{sign}', (0.01, 0.15, 0.045), (arrow_x, 6.51, 2.65 + sign * 0.045), exit_white,
            rot=(-40 * sign, 0, 0))

    # Plafond étoilé.
    box('Ceiling', (2 * W2, Y_FRONT - Y_BACK, 0.1), (0, (Y_FRONT + Y_BACK) / 2, H + 0.05), ceiling)

    # Cabine de projection derrière le mur du fond : la lampe éclaire la salle
    # par une petite fenêtre, d'où un faisceau rectangulaire calé sur l'écran.
    lamp = Vector((0, Y_BACK - 0.8, 6.0))
    reach = (Y_BACK - lamp.y) / (sy - lamp.y)  # part du trajet faite à la face du mur
    shrink = 0.96
    half_w = screen_w / 2 * reach * shrink
    port_lo = lamp.z + (screen_z - lamp.z) * reach
    port_hi = lamp.z + (screen_z + screen_h - lamp.z) * reach
    port_mid, half_h = (port_lo + port_hi) / 2, (port_hi - port_lo) / 2 * shrink
    port_lo, port_hi = port_mid - half_h, port_mid + half_h
    wall_y = Y_BACK - 0.1
    box('BackWallL', (W2 - half_w, 0.2, H), (-(W2 + half_w) / 2, wall_y, H / 2), wall_fabric)
    box('BackWallR', (W2 - half_w, 0.2, H), ((W2 + half_w) / 2, wall_y, H / 2), wall_fabric)
    box('BackWallB', (2 * half_w, 0.2, port_lo), (0, wall_y, port_lo / 2), wall_fabric)
    box('BackWallT', (2 * half_w, 0.2, H - port_hi), (0, wall_y, (H + port_hi) / 2), wall_fabric)
    screen_center = Vector((0, sy, screen_z + screen_h / 2))
    spot_light('Projector', lamp, screen_center, 20000, 40, 0.0, (0.82, 0.9, 1.0), 0.02)
    point_light('ScreenBounce', (0, Y_FRONT - 2.5, 3.4), 250, (0.7, 0.8, 1.0), 1.5)
    haze_box('Haze', (-W2 + 0.05, Y_BACK + 0.05, 0.0), (W2 - 0.05, Y_FRONT - 0.6, H - 0.05), 0.012, anisotropy=0.3)
    # Le faisceau : brume plus dense autour du cône de lumière, qui s'éteint
    # avant l'écran pour ne pas voiler l'image.
    pad = 1.25
    near = [(sx * half_w * pad, Y_BACK + 0.03, port_mid + sz * half_h * pad)
            for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    end = 0.92
    far_y = lamp.y + (sy - lamp.y) * end
    far = [(lamp.x + (sx * screen_w / 2 * 1.08 - lamp.x) * end, far_y,
            lamp.z + (screen_z + screen_h / 2 + sz * screen_h / 2 * 1.08 - lamp.z) * end)
           for sx, sz in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    # Peu dense juste au-dessus du spectateur (sinon, un brouillard dans l'œil),
    # pleine au milieu de la salle, éteinte avant l'écran.
    light_shaft('Beam', near, far, 0.024, anisotropy=-0.25, noise_scale=5.0, contrast=0.45,
                ramps=((-4.5, 1.5, 0.05, 1.0), (far_y - 5.0, far_y, 1.0, 0.0)))

    return frames


SPEC = {
    'theme': 'electric',
    'build': build,
    'camera': (0.0, -3.7, 3.05),
    'yaw': 0.0,
    'u_range': (-85.0, 85.0),
    'v_range': (-0.9, 1.0),
    'world': (0.002, 0.003, 0.007),
    'exposure': 0.45,
}
