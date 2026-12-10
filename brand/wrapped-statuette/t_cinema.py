"""Trophées des profils de cinéma, de séries et d'anime : le critique, le cinéphile,
l'amoureux du cinéma, le dévoreur de séries, l'accro aux séries, le passionné de séries,
le téléspectateur, l'anime fan, l'otaku, le passionné d'anime, le grignoteur.
Outils et règles : props.py."""
import math
import random

from props import heart, mirrored, rounded_rect, smooth, star, trophy


@trophy('critic', grip=(0.078, 0.776))
def critic(t):
    """Le critique : trois étoiles taillées à facettes, la plus grande au milieu."""
    middle = t.facet('Star', star(0.0, 0.925, 0.092, 0.039), depth=0.058, rim=0.006)
    side = t.facet('Side', star(0.078, 0.826, 0.056, 0.024), depth=0.040, rim=0.005)
    t.calm(middle, side, t.janus(side))


@trophy('cinephile', grip=(0.070, 0.772))
def cinephile(t):
    """Le cinéphile : un ruban de pellicule qui se déroule de son rouleau et vrille en montant."""
    low, high = 0.775, 1.016
    windows = [rounded_rect(0.0, 0.830 + 0.052 * k, 0.066, 0.038, 0.004, count=3) for k in range(4)]
    holes = [rounded_rect(sx * 0.0475, 0.8127 + 0.01733 * k, 0.0085, 0.0105, 0.002, count=2) for sx in (-1, 1) for k in range(12)]
    strip = t.plate('Strip', [(-0.059, low), (0.059, low), (0.059, high), (-0.059, high)], depth=0.008, bevel=0.0025,
                    holes=windows + holes, grid=0.005)

    def twist(x, y, z):
        turn = math.radians(90.0) * max(0.0, min(1.0, (z - 0.800) / 0.214))
        return (x * math.cos(turn) - y * math.sin(turn), x * math.sin(turn) + y * math.cos(turn), z)
    t.warp(strip, twist)
    # Le rouleau, en bas : c'est lui que tiennent les mains.
    t.lathe('Roll', [(0.0, -0.062), (0.0215, -0.062), (0.0215, 0.062), (0.0, 0.062)], material='satin', axis='x', at=(0.0, 0.0, 0.776), segments=48, cap=False)
    for sx in (-1, 1):
        t.lathe(f'Cheek{sx}', [(0.0, sx * 0.0610), (0.0245, sx * 0.0610), (0.0260, sx * 0.0635), (0.0245, sx * 0.0660), (0.0, sx * 0.0660)],
                axis='x', at=(0.0, 0.0, 0.776), segments=48, cap=False)


@trophy('movie-lover', grip=(0.108, 0.798))
def movie_lover(t):
    """L'amoureux du cinéma : un clap, ses rayures en biais, ses cases à remplir."""
    up = 0.020
    t.box('Slate', (0.236, 0.032, 0.148), (0.0, 0.0, 0.838 + up), 'satin', bevel=0.004)
    t.box('Hinge', (0.228, 0.022, 0.010), (0.0, 0.0, 0.915 + up), 'dark', bevel=0.001)
    t.calm(t.box('Stick', (0.236, 0.036, 0.036), (0.0, 0.0, 0.936 + up), 'gold', bevel=0.004))

    def stripes(name, z0, z1, slant, y):
        made = []
        for k in range(5):
            x0 = -0.106 + 0.044 * k + (0.0 if slant > 0 else 0.018)
            made.append(t.plate(f'{name}{k}', [(x0, z0), (x0 + 0.022, z0), (x0 + 0.022 + slant, z1), (x0 + slant, z1)],
                                depth=0.003, bevel=0.0008, y=y, material='dark'))
        t.janus(t.join(*made))
    stripes('StickStripe', 0.921 + up, 0.951 + up, 0.018, -0.0185)
    stripes('SlateStripe', 0.886 + up, 0.909 + up, -0.018, -0.0165)
    lines = [t.box('LineA', (0.214, 0.0025, 0.0028), (0.0, -0.0162, 0.866 + up), 'dark', bevel=0.0),
             t.box('LineB', (0.214, 0.0025, 0.0028), (0.0, -0.0162, 0.822 + up), 'dark', bevel=0.0),
             t.box('LineC', (0.0028, 0.0025, 0.044), (-0.036, -0.0162, 0.844 + up), 'dark', bevel=0.0),
             t.box('LineD', (0.0028, 0.0025, 0.044), (0.040, -0.0162, 0.844 + up), 'dark', bevel=0.0),
             t.box('LineE', (0.0028, 0.0025, 0.052), (0.0, -0.0162, 0.796 + up), 'dark', bevel=0.0)]
    t.janus(t.join(*lines))


@trophy('binger', grip=(0.068, 0.778))
def binger(t):
    """Le dévoreur de séries : le signe de l'infini, un jonc épais qui se croise sans fin."""
    path = []
    for k in range(160):
        a = 2 * math.pi * k / 160
        s, c = math.sin(a), math.cos(a)
        path.append((0.108 * c / (1 + s * s), 0.016 * s, 0.875 + 1.45 * 0.108 * s * c / (1 + s * s)))
    t.tube('Loop', path, 0.024, around=28, closed=True)


@trophy('series-addict', grip=(0.118, 0.812))
def series_addict(t):
    """L'accro aux séries : un écran plat sur son pied, un cœur au milieu de l'image."""
    centre = 0.880
    t.calm(t.plate('Frame', rounded_rect(0.0, centre, 0.256, 0.160, 0.012), depth=0.020, bevel=0.005,
                   holes=[rounded_rect(0.0, centre, 0.236, 0.140, 0.006)]))
    t.plate('Screen', rounded_rect(0.0, centre, 0.238, 0.142, 0.006), depth=0.010, bevel=0.002, material='dark')
    t.plate('Heart', heart(0.0, centre + 0.002, 0.086), depth=0.034, bevel=0.014, resolution=6, soft=True)
    t.box('Neck', (0.030, 0.012, 0.040), (0.0, 0.0, 0.782), 'gold', bevel=0.003)
    t.box('Foot', (0.124, 0.052, 0.009), (0.0, 0.0, 0.7585), 'gold', bevel=0.003)


@trophy('tv-enthusiast', grip=(0.100, 0.800))
def tv_enthusiast(t):
    """Le passionné de séries : un vieux poste de télévision, son écran bombé, ses boutons, ses antennes."""
    t.calm(t.box('Body', (0.200, 0.110, 0.150), (0.0, 0.0, 0.850), 'gold', bevel=0.016))
    screen = t.plate('Screen', rounded_rect(-0.022, 0.853, 0.118, 0.100, 0.018), depth=0.016, bevel=0.012, y=-0.0555, material='dark', resolution=5)
    bezel = t.plate('Bezel', rounded_rect(-0.022, 0.853, 0.136, 0.118, 0.024), depth=0.010, bevel=0.004, y=-0.0555,
                    holes=[rounded_rect(-0.022, 0.853, 0.116, 0.098, 0.016)])
    knobs = t.join(*[t.lathe(f'Knob{k}', [(0.0, -0.0650), (0.0095, -0.0650), (0.0115, -0.0625), (0.0115, -0.0540)], axis='y',
                             at=(0.068, 0.0, z), segments=32) for k, z in enumerate((0.886, 0.850))])
    slots = t.join(*[t.box(f'Slot{k}', (0.026, 0.003, 0.0032), (0.068, -0.0555, 0.800 + 0.009 * k), 'dark', bevel=0.0) for k in range(3)])
    for part in (screen, bezel, knobs, slots):
        t.janus(part)
    # Les antennes en V, et quatre petits pieds.
    t.ball('AntennaBase', (0.017, 0.017, 0.009), (0.0, 0.0, 0.927))
    rod = t.tube('Rod', [(0.004, 0.0, 0.930), (0.085, 0.0, 1.006)], 0.0034)
    tip = t.ball('RodTip', 0.0072, (0.085, 0.0, 1.006), segments=24)
    t.janus(rod)
    t.janus(tip)
    foot = t.lathe('Foot', [(0.011, 0.777), (0.0065, 0.757)], at=(0.072, 0.036, 0.0), segments=24)
    t.four(foot)


@trophy('live-watcher', grip=(0.043, 0.790), elbow=(0.154, 0.660))
def live_watcher(t):
    """Le téléspectateur : un pylône d'émetteur, ses ondes qui partent des deux côtés."""
    foot, head, low, high = 0.052, 0.006, 0.756, 0.925

    def half(z):
        return foot + (head - foot) * (z - low) / (high - low)
    leg = t.tube('Leg', [(foot, foot, low), (head, head, high)], 0.0058, ends='flat')
    t.four(leg)
    for k, z in enumerate((0.800, 0.848, 0.892)):
        s = half(z)
        t.tube(f'Brace{k}', [(s, s, z), (-s, s, z), (-s, -s, z), (s, -s, z)], 0.0040, around=10, closed=True)
    # Croisillons du premier étage, sur les quatre faces.
    s0, s1 = half(0.756), half(0.800)
    cross = t.tube('Cross', [(s0, -s0, 0.756), (-s1, -s1, 0.800)], 0.0030, around=8, ends='flat')
    back = t.mirror(cross, 'x')
    for part in (cross, back):
        for turn in (90.0, 180.0, 270.0):
            t.copy(part, turn)
    centre = (0.0, 0.0, 0.940)
    t.ball('Beacon', 0.0125, centre, segments=32)
    t.tube('Dipole', [(-0.121, 0.0, 0.940), (0.121, 0.0, 0.940)], 0.0030, around=10)
    for k, radius in enumerate((0.050, 0.085, 0.120)):
        wave = t.ring(f'Wave{k}', radius, 0.0055, centre, axis='y', arc=(-33.0, 33.0), around=14)
        t.janus(wave)


def sakura(cx, cz, radius, core, count=220):
    """Fleur de cerisier : cinq pétales échancrés, un pétale vers le haut."""
    out = []
    for k in range(count):
        theta = 2 * math.pi * k / count
        phi = ((math.degrees(theta) + 36.0) % 72.0) - 36.0
        shape = max(0.0, math.cos(math.radians(phi * 90.0 / 36.0))) ** 0.45
        notch = 1.0 - 0.17 * math.exp(-(phi / 5.5) ** 2)
        r = core + (radius - core) * shape * notch
        out.append((cx + r * math.sin(theta), cz + r * math.cos(theta)))
    return out


@trophy('anime-fan', grip=(0.070, 0.778))
def anime_fan(t):
    """L'anime fan : une fleur de cerisier, cinq pétales échancrés autour d'un cœur d'étamines."""
    centre = 0.888
    t.plate('Petals', sakura(0.0, centre, 0.122, 0.030), depth=0.040, bevel=0.016, resolution=6, soft=True)
    t.lathe('Heart', [(0.0, -0.0235), (0.012, -0.0225), (0.021, -0.0185), (0.024, -0.012), (0.024, 0.012), (0.021, 0.0185), (0.012, 0.0225), (0.0, 0.0235)],
            material='satin', axis='y', at=(0.0, 0.0, centre), segments=40, cap=False)
    stamens = t.balls('Stamens', [(0.040 * math.sin(math.radians(72 * k)), -0.0205, centre + 0.040 * math.cos(math.radians(72 * k)), 0.0058) for k in range(5)], segments=16)
    threads = t.join(*[t.tube(f'Thread{k}', [(0.018 * math.sin(math.radians(72 * k)), -0.0215, centre + 0.018 * math.cos(math.radians(72 * k))),
                                             (0.040 * math.sin(math.radians(72 * k)), -0.0205, centre + 0.040 * math.cos(math.radians(72 * k)))], 0.0020, around=8) for k in range(5)])
    t.janus(stamens)
    t.janus(threads)


@trophy('otaku', grip=(0.080, 0.792))
def otaku(t):
    """L'otaku assumé : un bol de ramen, ses nouilles, son œuf, son algue, ses baguettes posées en travers."""
    t.lathe('Bowl', [(0.0, 0.756), (0.036, 0.756), (0.036, 0.754), (0.042, 0.754), (0.042, 0.766), (0.056, 0.772), (0.092, 0.812), (0.112, 0.862),
                     (0.118, 0.896), (0.120, 0.902), (0.116, 0.905), (0.110, 0.897), (0.0, 0.894)], material='satin', segments=96, cap=False)
    t.ring('Lip', 0.1185, 0.0040, (0.0, 0.0, 0.9015), axis='z', around=12, segments=128)
    for k, z in enumerate((0.874, 0.884)):
        t.ring(f'Line{k}', 0.1145 + 0.165 * (z - 0.874), 0.0022, (0.0, 0.0, z), 'dark', axis='z', around=8)
    # Les nouilles : des boucles qui se croisent au-dessus du bord.
    for k, (major, turn, minor) in enumerate(((0.060, 0.0, 0.0062), (0.048, 38.0, 0.0058), (0.066, 76.0, 0.0060), (0.040, 112.0, 0.0056), (0.054, 150.0, 0.0060))):
        loop = t.ring(f'Noodle{k}', major, minor, (0.0, 0.0, 0.894), 'satin', axis='y', arc=(0.0, 180.0), around=10)
        loop.rotation_euler = (0.0, 0.0, math.radians(turn))
    # Garnitures : chacune a sa jumelle de l'autre côté de l'axe.
    for part in (t.ball('Egg', (0.023, 0.017, 0.030), (0.066, -0.040, 0.906)),
                 t.box('Nori', (0.052, 0.004, 0.074), (0.064, 0.050, 0.930), 'dark', bevel=0.001, tilt=8.0),
                 t.lathe('Naruto', [(0.0, -0.0045), (0.021, -0.0045, 0.07), (0.021, 0.0045, 0.07), (0.0, 0.0045)], material='satin', axis='y', at=(-0.060, -0.052, 0.918), segments=24, cap=False, lobes=8),
                 t.tube('Stick', [(-0.121, -0.076, 0.9095), (0.121, -0.076, 0.9095)], 0.0046, around=12),
                 t.tube('Stick2', [(-0.121, -0.061, 0.9095), (0.121, -0.061, 0.9095)], 0.0046, around=12)):
        t.janus(part)


@trophy('weeb-supreme', grip=(0.086, 0.790))
def weeb_supreme(t):
    """Le passionné d'anime : un torii, le portail des sanctuaires japonais."""
    pillar = t.tube('Pillar', [(0.082, 0.0, 0.754), (0.070, 0.0, 0.968)], 0.0125, around=28, ends='flat')
    base = t.lathe('Base', [(0.0185, 0.754), (0.0185, 0.768), (0.0150, 0.772)], material='satin', at=(0.082, 0.0, 0.0), segments=32)
    t.janus(pillar)
    t.janus(base)
    t.calm(t.box('Nuki', (0.206, 0.018, 0.021), (0.0, 0.0, 0.915), 'gold', bevel=0.003))
    t.box('Tablet', (0.032, 0.014, 0.038), (0.0, 0.0, 0.943), 'satin', bevel=0.003)
    # Le linteau du haut : il se relève aux deux bouts.
    under = smooth([(0.0, 0.960), (0.060, 0.962), (0.110, 0.971), (0.134, 0.982)], per=6, closed=False)
    over = smooth([(0.131, 1.0165), (0.100, 1.004), (0.050, 0.996), (0.0, 0.994)], per=6, closed=False)
    t.calm(t.plate('Kasagi', mirrored(under + over), depth=0.036, bevel=0.004))
    t.box('Shimagi', (0.224, 0.026, 0.010), (0.0, 0.0, 0.957), 'satin', bevel=0.002)


@trophy('snacker', grip=(0.071, 0.795))
def snacker(t):
    """Le grignoteur : un seau de pop-corn rayé, plein à ras bord."""
    t.lathe('Bucket', [(0.0, 0.754), (0.060, 0.754), (0.064, 0.758), (0.094, 0.900), (0.098, 0.902), (0.098, 0.909), (0.092, 0.909), (0.0, 0.906)], segments=96, cap=False)
    for k in range(8):
        t.lathe(f'Stripe{k}', [(0.0657, 0.763), (0.0947, 0.8975)], material='dark', sweep=(45.0 * k - 11.25, 45.0 * k + 11.25), segments=96)
    t.ring('Rim', 0.0975, 0.0048, (0.0, 0.0, 0.905), axis='z', around=12)
    rng = random.Random(4)
    items = []
    for _ in range(36):
        z = 0.912 + 0.082 * rng.random() ** 1.2
        limit = 0.088 * math.sqrt(max(0.0, 1.0 - ((z - 0.905) / 0.100) ** 2))
        rho, phi = limit * math.sqrt(rng.random()), math.pi * rng.random()
        size = 0.015 + 0.008 * rng.random()
        for _ in range(3):      # un grain éclaté : trois lobes
            dx, dy, dz = (rng.uniform(-0.6, 0.6) * size for _ in range(3))
            radius = size * rng.uniform(0.62, 0.90)
            x, y, zz = rho * math.cos(phi) + dx, rho * math.sin(phi) + dy, min(z + dz, 1.0125 - radius)
            items += [(x, y, zz, radius), (-x, -y, zz, radius)]
    t.balls('Popcorn', items, 'satin', segments=14)
