"""Trophées des profils d'habitudes : la légende, le marathonien, le super spectateur,
l'oiseau de nuit, le lève-tôt, les deux explorateurs, le fidèle au rendez-vous, le superfan,
l'amateur de classiques, le touche-à-tout. Outils et règles : props.py."""
import math

import bmesh

from props import _bridge, gear, rounded_rect, smooth, star, trophy


@trophy('legend', grip=(0.094, 0.790))
def legend(t):
    """La légende vivante : une couronne à huit pointes, une perle sur chacune."""
    points, per, low = 8, 16, 0.774

    def flare(z):
        return 0.094 + 0.150 * (z - low)
    bm = bmesh.new()
    rings = {key: [] for key in ('out_low', 'out_top', 'in_top', 'in_low')}
    for k in range(points * per):
        a = 2 * math.pi * k / (points * per)
        top = 0.868 + 0.118 * abs(1 - 2 * (k % per) / per) ** 1.15
        for key, radius, z in (('out_low', flare(low), low), ('out_top', flare(top), top), ('in_top', flare(top) - 0.006, top), ('in_low', flare(low) - 0.006, low)):
            rings[key].append(bm.verts.new((radius * math.cos(a), radius * math.sin(a), z)))
    for a, b in (('out_low', 'out_top'), ('out_top', 'in_top'), ('in_top', 'in_low'), ('in_low', 'out_low')):
        _bridge(bm, rings[a], rings[b])
    t.mesh('Band', bm, 'gold', 40.0)
    t.ring('Hem', flare(0.778) + 0.001, 0.0056, (0.0, 0.0, 0.778), axis='z', around=14)
    t.ring('Girdle', flare(0.846) + 0.001, 0.0044, (0.0, 0.0, 0.846), axis='z', around=12)
    pearl = t.ball('Pearl', 0.0115, (flare(0.986) - 0.003, 0.0, 0.990), segments=24)
    gem = t.ball('Gem', (0.0065, 0.0095, 0.0125), (flare(0.812) + 0.0005, 0.0, 0.812), 'dark', segments=24)
    for k in range(1, points):
        t.copy(pearl, 45.0 * k)
        t.copy(gem, 45.0 * k)


@trophy('marathon', grip=(0.030, 0.770), elbow=(0.150, 0.650))
def marathon(t):
    """Le marathonien : un flambeau de relais, sa flamme qui vrille."""
    t.lathe('Shaft', [(0.0, 0.753), (0.010, 0.753), (0.013, 0.760), (0.016, 0.800), (0.024, 0.850), (0.040, 0.892), (0.052, 0.905),
                       (0.054, 0.910), (0.050, 0.913), (0.0, 0.909)], material='satin', segments=64, cap=False)
    for k, (z, major) in enumerate(((0.800, 0.0170), (0.852, 0.0255), (0.9085, 0.0530))):
        t.ring(f'Ring{k}', major, 0.0034, (0.0, 0.0, z), axis='z', around=10, segments=64)
    profile = smooth([(0.0, 0.906), (0.034, 0.914), (0.047, 0.938), (0.041, 0.966), (0.023, 0.991), (0.008, 1.008), (0.0, 1.017)], per=8, closed=False)
    flame = t.lathe('Flame', [(r, z, 0.26) for r, z in profile], segments=96, lobes=2, cap=False)

    def twist(x, y, z):
        turn = math.radians(110.0) * (z - 0.906) / 0.111
        return (x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn), z)
    t.warp(flame, twist)


@trophy('elite-1pct', grip=(0.062, 0.852))
def elite(t):
    """Le super spectateur : un diamant taillé en brillant, la pointe en bas."""
    table_z, girdle_top, girdle_low, culet_z, table_r, girdle_r = 1.010, 0.957, 0.949, 0.778, 0.070, 0.126
    bm = bmesh.new()

    def ring(count, radius, z, phase=0.0):
        return [bm.verts.new((radius * math.cos(math.radians(phase + 360.0 * k / count)), radius * math.sin(math.radians(phase + 360.0 * k / count)), z)) for k in range(count)]
    table, upper, lower = ring(8, table_r, table_z, 22.5), ring(16, girdle_r, girdle_top), ring(16, girdle_r, girdle_low)
    culet = bm.verts.new((0.0, 0.0, culet_z))
    bm.faces.new(table)
    for k in range(8):
        a, b, c = upper[2 * k], upper[2 * k + 1], upper[(2 * k + 2) % 16]
        bm.faces.new((table[k], a, b))
        bm.faces.new((table[k], b, c))
        bm.faces.new((table[k], c, table[(k + 1) % 8]))
    for k in range(16):
        after = (k + 1) % 16
        bm.faces.new((upper[k], upper[after], lower[after], lower[k]))
    t.mesh('Crown', bm, 'gold', 1.0)
    # La culasse (le dessous) regarde le sol, noir : polie, elle serait noire aussi. Satinée, ses facettes se lisent.
    bm = bmesh.new()
    lower = ring(16, girdle_r, girdle_low)
    culet = bm.verts.new((0.0, 0.0, culet_z))
    for k in range(16):
        bm.faces.new((lower[k], lower[(k + 1) % 16], culet))
    bm.faces.new(lower)
    t.mesh('Pavilion', bm, 'satin', 1.0)


@trophy('night-owl', grip=(0.105, 0.762))
def night_owl(t):
    """L'oiseau de nuit : une chouette sur sa branche, ses grands yeux ronds, ses aigrettes."""
    t.ball('Body', (0.078, 0.066, 0.092), (0.0, 0.0, 0.872), segments=64)
    t.tube('Perch', [(-0.118, 0.0, 0.770), (0.118, 0.0, 0.770)], 0.0105, 'satin', around=20)
    tuft = t.lathe('Tuft', [(0.022, 0.0), (0.013, 0.022), (0.0, 0.046)], at=(0.045, 0.0, 0.944), segments=32)
    t.rotate(tuft, 22.0, 'y', (0.045, 0.0, 0.944))
    t.janus(tuft)
    wing = t.ball('Wing', (0.022, 0.050, 0.068), (0.070, 0.0, 0.852), 'satin', segments=40)
    t.rotate(wing, -8.0, 'y', (0.070, 0.0, 0.900))
    t.janus(wing)
    # Le visage, devant ; ses jumeaux le répètent derrière.
    eye = (0.033, -0.0560, 0.906)
    rim = t.ring('EyeRim', 0.0270, 0.0058, eye, axis='y', around=14, segments=64)
    disc = t.lathe('EyeDisc', [(0.0, -0.0635), (0.014, -0.0620), (0.027, -0.0560)], material='dark', axis='y', at=(eye[0], 0.0, eye[2]), segments=48, cap=False)
    pupil = t.ball('Pupil', (0.0105, 0.006, 0.0105), (eye[0], -0.0650, eye[2]), segments=24)
    for part in (rim, disc, pupil):
        t.four(part)
    beak = t.lathe('Beak', [(0.0, -0.0790), (0.0075, -0.0690), (0.0110, -0.0580)], axis='y', at=(0.0, 0.0, 0.878), segments=24, cap=False)
    t.janus(beak)
    feathers = t.join(*[t.ring(f'Feather{k}', 0.0125, 0.0026, (x, y, z), axis='y', arc=(200.0, 340.0), around=8)
                        for k, (x, y, z) in enumerate(((-0.024, -0.0645, 0.842), (0.0, -0.0665, 0.842), (0.024, -0.0645, 0.842),
                                                       (-0.012, -0.0655, 0.818), (0.012, -0.0655, 0.818)))])
    t.janus(feathers)
    toes = t.balls('Toes', [(sx * (0.026 + dx), -0.012, 0.7835, 0.0068) for sx in (-1, 1) for dx in (-0.009, 0.0, 0.009)], segments=14)
    t.janus(toes)


@trophy('early-bird', grip=(0.084, 0.815))
def early_bird(t):
    """Le lève-tôt : un réveil à deux cloches, son marteau, ses aiguilles sur dix heures dix."""
    centre = (0.0, 0.0, 0.866)
    t.lathe('Case', [(0.0, -0.032), (0.070, -0.032), (0.084, -0.026), (0.088, -0.018), (0.088, 0.018), (0.084, 0.026), (0.070, 0.032), (0.0, 0.032)],
            axis='y', at=centre, segments=96, cap=False)
    dial = t.lathe('Dial', [(0.0, -0.0336), (0.0690, -0.0336), (0.0705, -0.0326)], material='satin', axis='y', at=centre, segments=96, cap=False)
    marks = []
    for k in range(12):
        a = math.radians(30.0 * k)
        marks.append(t.box(f'Mark{k}', (0.0042, 0.0030, 0.013 if k % 3 == 0 else 0.007), (0.057 * math.sin(a), -0.0345, centre[2] + 0.057 * math.cos(a)),
                           'dark', bevel=0.0, tilt=30.0 * k))
    hands = [t.box('Hour', (0.0070, 0.0034, 0.038), (0.019 * math.sin(math.radians(-60)), -0.0352, centre[2] + 0.019 * math.cos(math.radians(-60))), 'gold', bevel=0.001, tilt=-60.0),
             t.box('Minute', (0.0055, 0.0034, 0.052), (0.026 * math.sin(math.radians(60)), -0.0358, centre[2] + 0.026 * math.cos(math.radians(60))), 'gold', bevel=0.001, tilt=60.0),
             t.lathe('Pin', [(0.0, -0.0400), (0.0050, -0.0385), (0.0065, -0.0340)], axis='y', at=centre, segments=20, cap=False)]
    for part in (dial, t.join(*marks), t.join(*hands)):
        t.janus(part)
    # Les deux cloches, penchées vers l'extérieur, leur bouton, et le marteau entre elles.
    bell = t.ball('Bell', (0.034, 0.034, 0.026), (0.052, 0.0, 0.972), segments=40)
    cap = t.ball('BellCap', 0.0062, (0.052, 0.0, 1.000), segments=16)
    leg = t.tube('Leg', [(0.046, 0.0, 0.796), (0.070, 0.0, 0.758)], 0.0068, around=14)
    for part in (bell, cap):
        t.rotate(part, 28.0, 'y', (0.052, 0.0, 0.972))
    for part in (bell, cap, leg):
        t.janus(part)
    t.tube('Stem', [(0.0, 0.0, 0.950), (0.0, 0.0, 0.990)], 0.0036, ends='flat')
    t.ball('Hammer', 0.0092, (0.0, 0.0, 0.993), segments=20)


@trophy('explorer-elite', grip=(0.086, 0.795))
def explorer_elite(t):
    """L'explorateur d'élite : une boussole de poche, sa rose des vents, son anneau."""
    centre = (0.0, 0.0, 0.868)
    t.lathe('Case', [(0.0, -0.020), (0.090, -0.020), (0.104, -0.014), (0.108, -0.006), (0.108, 0.006), (0.104, 0.014), (0.090, 0.020), (0.0, 0.020)],
            axis='y', at=centre, segments=128, cap=False)
    dial = t.lathe('Dial', [(0.0, -0.0212), (0.0885, -0.0212)], material='dark', axis='y', at=centre, segments=96, cap=False)
    rim = t.ring('Rim', 0.0955, 0.0058, (0.0, -0.0185, centre[2]), axis='y', around=14, segments=128)

    def rose(long, short, waist, phase=0.0):
        points = []
        for k in range(8):
            radius = waist if k % 2 else (long if k % 4 == 0 else short)
            a = math.radians(phase + 45.0 * k)
            points.append((radius * math.sin(a), centre[2] + radius * math.cos(a)))
        return points
    needle = t.facet('Needle', rose(0.078, 0.050, 0.013), depth=0.022, y=-0.0225)
    wind = t.facet('Wind', rose(0.044, 0.044, 0.010, 45.0), depth=0.012, y=-0.0215, material='satin')
    ticks = t.join(*[t.box(f'Tick{k}', (0.0034, 0.0030, 0.009), (0.082 * math.sin(math.radians(30.0 * k)), -0.0215, centre[2] + 0.082 * math.cos(math.radians(30.0 * k))),
                           'gold', bevel=0.0, tilt=30.0 * k) for k in range(12)])
    for part in (dial, rim, needle, wind, ticks):
        t.janus(part)
    t.lathe('Crown', [(0.0105, 0.972), (0.0105, 0.984), (0.0145, 0.984), (0.0145, 0.990), (0.0, 0.990)], segments=32)
    t.ring('Bow', 0.0125, 0.0040, (0.0, 0.0, 0.9995), axis='y', around=12, segments=48)


@trophy('explorer', grip=(0.114, 0.776))
def explorer(t):
    """L'explorateur : un coffre au trésor, son couvercle bombé, ses ferrures, sa serrure."""
    half_w, half_d, low, seam = 0.112, 0.062, 0.760, 0.858
    t.box('Body', (half_w * 2, half_d * 2, seam - low), (0.0, 0.0, (seam + low) / 2), 'satin', bevel=0.005)
    t.lathe('Lid', [(0.0, -half_w), (half_d, -half_w), (half_d, half_w), (0.0, half_w)], material='satin', axis='x', at=(0.0, 0.0, seam + 0.002),
            segments=96, sweep=(0.0, 180.0))
    t.box('Seam', (half_w * 2 + 0.004, half_d * 2 + 0.004, 0.008), (0.0, 0.0, seam + 0.001), 'gold', bevel=0.002)
    for sx in (-1, 1):
        t.box(f'Strap{sx}', (0.018, half_d * 2 + 0.005, seam - low + 0.003), (sx * 0.062, 0.0, (seam + low) / 2), 'gold', bevel=0.001)
        t.lathe(f'Hoop{sx}', [(half_d - 0.001, sx * 0.062 - 0.009), (half_d + 0.0028, sx * 0.062 - 0.009), (half_d + 0.0028, sx * 0.062 + 0.009), (half_d - 0.001, sx * 0.062 + 0.009)],
                axis='x', at=(0.0, 0.0, seam + 0.002), segments=96, sweep=(0.0, 180.0))
    lock = t.plate('Lock', rounded_rect(0.0, seam - 0.014, 0.036, 0.046, 0.009), depth=0.007, bevel=0.002, y=-half_d - 0.0015)
    hole = t.join(t.ball('Keyhole', (0.0048, 0.0020, 0.0048), (0.0, -half_d - 0.0052, seam - 0.010), 'dark', segments=16),
                  t.box('KeySlot', (0.0034, 0.0020, 0.011), (0.0, -half_d - 0.0050, seam - 0.019), 'dark', bevel=0.0))
    studs = t.balls('Studs', [(sx * 0.062, -half_d - 0.003, z, 0.0042) for sx in (-1, 1) for z in (0.782, 0.812, 0.842)], segments=12)
    for part in (lock, hole, studs):
        t.janus(part)
    foot = t.box('Foot', (0.022, 0.022, 0.010), (half_w - 0.014, half_d - 0.014, low - 0.003), 'gold', bevel=0.002)
    t.four(foot)


@trophy('streak-machine', grip=(0.094, 0.782))
def streak_machine(t):
    """Le fidèle au rendez-vous : un calendrier, ses deux anneaux, la case du jour cochée."""
    t.plate('Page', rounded_rect(0.0, 0.862, 0.200, 0.196, 0.014), depth=0.026, bevel=0.005, material='satin')
    t.calm(t.box('Header', (0.200, 0.031, 0.046), (0.0, 0.0, 0.945), 'gold', bevel=0.006))
    loop = t.ring('Loop', 0.0165, 0.0046, (0.050, 0.0, 0.972), axis='x', around=12, segments=48)
    t.janus(loop)
    check = t.tube('Check', [(-0.050, -0.0150, 0.866), (-0.016, -0.0150, 0.822), (0.052, -0.0150, 0.906)], 0.0115, around=18)
    t.janus(check)


@trophy('superfan', grip=(0.076, 0.836))
def superfan(t):
    """Le superfan : une cocarde de premier prix, son étoile au milieu, ses deux rubans."""
    centre = 0.905
    pleats = [((0.094 + 0.007 * math.cos(20 * a)) * math.cos(a), centre + (0.094 + 0.007 * math.cos(20 * a)) * math.sin(a))
              for a in (2 * math.pi * k / 240 for k in range(240))]
    t.plate('Pleats', pleats, depth=0.022, bevel=0.008, material='satin')
    hoop = t.ring('Hoop', 0.066, 0.0058, (0.0, -0.0105, centre), axis='y', around=12, segments=96)
    t.lathe('Medal', [(0.0, -0.0200), (0.045, -0.0180), (0.058, -0.0110), (0.058, 0.0110), (0.045, 0.0180), (0.0, 0.0200)], axis='y', at=(0.0, 0.0, centre), segments=96, cap=False)
    emblem = t.facet('Star', star(0.0, centre, 0.034, 0.014), depth=0.016, y=-0.0215, material='satin')
    t.janus(hoop)
    t.janus(emblem)
    tail = t.plate('Tail', [(0.006, 0.836), (0.050, 0.840), (0.086, 0.764), (0.062, 0.776), (0.044, 0.7545)], depth=0.008, bevel=0.002)
    t.janus(tail)


@trophy('comfort-watcher', grip=(0.114, 0.792))
def comfort_watcher(t):
    """L'amateur de classiques : une cassette vidéo, ses deux bobines derrière la fenêtre, son étiquette."""
    t.box('Shell', (0.250, 0.036, 0.150), (0.0, 0.0, 0.850), 'satin', bevel=0.005)
    window = t.plate('Window', rounded_rect(0.0, 0.842, 0.176, 0.060, 0.012), depth=0.004, bevel=0.0015, y=-0.0185, material='dark')
    hubs = t.join(*[t.ring(f'Hub{sx}', 0.0195, 0.0038, (sx * 0.049, -0.0200, 0.842), axis='y', around=10, segments=48) for sx in (-1, 1)])
    cogs = t.join(*[t.plate(f'Cog{sx}', gear(sx * 0.049, 0.842, 0.0125, 0.0085, 6), depth=0.007, bevel=0.0015, y=-0.0200,
                            holes=[[(sx * 0.049 + 0.0042 * math.cos(a), 0.842 + 0.0042 * math.sin(a)) for a in (2 * math.pi * k / 16 for k in range(16))]]) for sx in (-1, 1)])
    label = t.plate('Label', rounded_rect(0.0, 0.897, 0.204, 0.034, 0.004), depth=0.003, bevel=0.001, y=-0.0185)
    lines = t.join(*[t.box(f'Line{k}', (0.150, 0.0022, 0.0024), (-0.018, -0.0202, 0.903 - 0.011 * k), 'dark', bevel=0.0) for k in range(2)])
    grips = t.join(*[t.box(f'Grip{k}', (0.0030, 0.0022, 0.022), (-0.020 + 0.008 * k, -0.0190, 0.790), 'dark', bevel=0.0) for k in range(6)])
    for part in (window, hubs, cogs, label, lines, grips):
        t.janus(part)


@trophy('omnivore', grip=(0.088, 0.800))
def omnivore(t):
    """Le touche-à-tout : un cube casse-tête à neuf cases par face, toutes les finitions mélangées."""
    centre, half, pitch, side = (0.0, 0.0, 0.868), 0.0830, 0.0535, 0.0465
    t.box('Core', (half * 2, half * 2, half * 2), centre, 'dark', bevel=0.007)
    finishes = ('gold', 'satin', 'flange')
    # Motifs : une finition par case (ligne du haut d'abord). Celui du dessus est identique à lui-même tourné d'un demi-tour.
    front = ((0, 1, 2), (1, 0, 0), (2, 1, 0))
    right = ((1, 0, 1), (2, 2, 0), (0, 1, 2))
    top = ((0, 2, 1), (1, 0, 1), (1, 2, 0))

    def face(name, pattern):
        """Les neuf cases d'une face, posées devant ; rendues triées par finition."""
        made = {}
        for row in range(3):
            for col in range(3):
                x, z = (col - 1) * pitch, centre[2] + (1 - row) * pitch
                tile = t.plate(f'{name}{row}{col}', rounded_rect(x, z, side, side, 0.007, count=3), depth=0.007, bevel=0.0022,
                               y=-half - 0.0010, material=finishes[pattern[row][col]])
                made.setdefault(pattern[row][col], []).append(tile)
        # Une case polie est un petit miroir plat : la lumière principale ne l'éclaire pas (voir `calm`).
        return [t.join(*tiles) if finish == 1 else t.calm(t.join(*tiles)) for finish, tiles in made.items()]

    for part in face('Front', front):
        twin = t.janus(part)
        if part in t.soft:
            t.calm(twin)
    for part in face('Right', right):
        t.rotate(part, 90.0, 'z')
        twin = t.janus(part)
        if part in t.soft:
            t.calm(twin)
    for part in face('Top', top):
        t.rotate(part, -90.0, 'x', centre)
    for part in face('Under', top):
        t.rotate(part, 90.0, 'x', centre)
