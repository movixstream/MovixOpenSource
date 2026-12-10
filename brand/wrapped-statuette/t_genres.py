"""Trophées des profils de genre : frissons, enquête, romance, rire, voyage, curiosité,
adrénaline, émotion, enfance. Outils et règles : props.py."""
import math

from props import MID, TOP, heart, mirrored, rounded_rect, smooth, trophy


def run(*pieces):
    """Met bout à bout des morceaux de tracé. Un morceau de plus de deux points est adouci ;
    deux morceaux se rejoignent en angle vif (le premier point de l'un est le dernier de l'autre)."""
    out = []
    for piece in pieces:
        points = smooth(piece, per=6, closed=False) if len(piece) > 2 else list(piece)
        out += points if not out else points[1:]
    return out


@trophy('horror', grip=(0.094, 0.812))
def horror(t):
    """L'accro aux frissons : un fantôme, son drap qui tombe en godets, deux yeux et une bouche percés."""
    profile = smooth([(0.0, 1.014), (0.030, 1.008), (0.062, 0.985), (0.080, 0.945), (0.084, 0.900), (0.088, 0.850), (0.097, 0.800), (0.106, 0.766)], per=8, closed=False)
    drape = []
    for radius, z in profile:
        # Les godets naissent à mi-hauteur et se creusent vers l'ourlet.
        drape.append((radius, z, 0.13 * max(0.0, min(1.0, (0.900 - z) / 0.134)) ** 1.5))
    body = t.lathe('Sheet', drape + [(0.060, 0.760, 0.13)], lobes=8, segments=128)
    for sx in (-1, 1):
        t.cut(body, t.ball(f'Eye{sx}', (0.019, 0.2, 0.027), (sx * 0.034, 0.0, 0.942)))
    t.cut(body, t.ball('Mouth', (0.016, 0.2, 0.023), (0.0, 0.0, 0.880)))


@trophy('thriller', grip=(0.034, 0.772))
def thriller(t):
    """Le profiler : une loupe, tenue par le manche."""
    lens = (0.0, 0.0, 0.918)
    t.ring('Rim', 0.084, 0.0125, lens, axis='y', around=24, segments=128)
    t.lathe('Lens', [(0.0, -0.0075), (0.040, -0.0060), (0.070, -0.0020), (0.0735, 0.0), (0.070, 0.0020), (0.040, 0.0060), (0.0, 0.0075)],
            material='dark', axis='y', at=lens, cap=False)
    t.lathe('Ferrule', [(0.0, 0.812), (0.0135, 0.812), (0.0150, 0.816), (0.0150, 0.832), (0.0, 0.832)], material='satin', segments=48)
    handle = smooth([(0.0, 0.7535), (0.010, 0.7545), (0.0165, 0.764), (0.0185, 0.782), (0.0150, 0.802), (0.0115, 0.813)], per=6, closed=False)
    t.lathe('Grip', handle + [(0.0, 0.813)], segments=48, cap=False)
    t.ring('Band', 0.0155, 0.0030, (0.0, 0.0, 0.824), axis='z', around=10, segments=48)


@trophy('romance', grip=(0.086, 0.862))
def romance(t):
    """Le grand romantique : un cœur plein, bombé comme un coussin."""
    t.plate('Heart', heart(0.0, MID + 0.002, 0.252), depth=0.090, bevel=0.040, resolution=8, soft=True)


@trophy('comedy', grip=(0.070, 0.770))
def comedy(t):
    """Le roi du rire : un bonnet de fou à trois cornes, un grelot au bout de chacune."""
    t.lathe('Cap', [(0.060, 0.772), (0.066, 0.800), (0.061, 0.828), (0.046, 0.851), (0.0, 0.862)], segments=64)
    t.lathe('Band', [(0.058, 0.756), (0.067, 0.759), (0.0705, 0.775), (0.067, 0.791), (0.058, 0.794)], material='satin', segments=64)
    t.balls('Studs', [(0.0712 * math.cos(math.radians(30 * k + 15)), 0.0712 * math.sin(math.radians(30 * k + 15)), 0.775, 0.0056) for k in range(12)], segments=14)
    t.tube('Horn', [(0.0, 0.0, 0.838), (0.0, 0.0, 0.900), (0.0, 0.0, 0.950), (0.0, 0.0, 0.984)], [0.035, 0.025, 0.015, 0.007], around=28)
    t.ball('Bell', 0.0150, (0.0, 0.0, 0.9955), segments=28)
    # Les deux cornes des côtés retombent, la pointe vers le bas : c'est ce qui en fait un bonnet, pas une couronne.
    curve = smooth([(0.028, 0.0, 0.832), (0.060, 0.0, 0.888), (0.090, 0.0, 0.924), (0.112, 0.0, 0.926), (0.125, 0.0, 0.902), (0.127, 0.0, 0.874)], per=6, closed=False)
    widths = [0.033 + (0.0065 - 0.033) * (k / (len(curve) - 1)) ** 0.8 for k in range(len(curve))]
    horn = t.tube('SideHorn', curve, widths, around=28)
    bell = t.ball('SideBell', 0.0135, (0.127, 0.0, 0.861), segments=28)
    t.janus(horn)
    t.janus(bell)


@trophy('scifi', grip=(0.083, 0.800), elbow=(0.156, 0.668))
def scifi(t):
    """Le voyageur : une fusée de bande dessinée, quatre ailerons, un hublot."""
    body = smooth([(0.0, TOP - 0.002), (0.016, 0.992), (0.036, 0.950), (0.048, 0.900), (0.047, 0.855), (0.036, 0.812), (0.027, 0.792)], per=8, closed=False)
    t.lathe('Body', [(r, z) for r, z in body], segments=72)
    # Tuyère évasée, sous le corps.
    t.lathe('Nozzle', [(0.020, 0.794), (0.022, 0.786), (0.034, 0.762), (0.030, 0.760), (0.018, 0.782)], material='satin', segments=48)
    # Bague à la taille du corps : elle sépare l'ogive du réservoir.
    t.ring('Band', 0.0485, 0.0045, (0.0, 0.0, 0.905), axis='z')
    # Ailerons en flèche : une plaque gauche-droite, et sa copie tournée d'un quart de tour.
    fin = [(0.034, 0.868), (0.062, 0.835), (0.098, 0.772), (0.098, 0.756), (0.074, 0.772), (0.036, 0.800)]
    fins = t.plate('Fins', mirrored([(0.0, 0.800)] + list(reversed(fin)) + [(0.0, 0.868)]), depth=0.012, bevel=0.004)
    t.copy(fins, 90.0)
    # Hublot : un jonc et sa vitre sombre, devant et derrière.
    porthole = t.ring('Porthole', 0.0165, 0.0045, (0.0, -0.0395, 0.938), axis='y', around=14, segments=48)
    glass = t.lathe('Glass', [(0.0, -0.0465), (0.010, -0.0445), (0.0165, -0.0385)], material='dark', axis='y', at=(0.0, 0.0, 0.938), segments=40, cap=False)
    t.janus(porthole)
    t.janus(glass)


@trophy('documentary', grip=(0.094, 0.812))
def documentary(t):
    """L'éternel curieux : un globe terrestre, ses méridiens et ses parallèles, sur son pied."""
    centre, radius = (0.0, 0.0, 0.890), 0.098
    t.ball('Sphere', radius, centre, 'satin', segments=64)
    meridian = t.ring('Meridian', radius + 0.001, 0.0032, centre, axis='y', around=10, segments=128)
    for turn in (45.0, 90.0, 135.0):
        t.copy(meridian, turn)
    for latitude in (-60, -30, 0, 30, 60):
        angle = math.radians(latitude)
        t.ring(f'Parallel{latitude}', (radius + 0.001) * math.cos(angle), 0.0042 if latitude == 0 else 0.0032,
               (0.0, 0.0, centre[2] + (radius + 0.001) * math.sin(angle)), axis='z', around=10)
    # La monture : un grand cercle autour du globe, l'axe des pôles qui le traverse, et le pied.
    t.ring('Mount', radius + 0.016, 0.0052, centre, axis='y', around=16, segments=128)
    t.tube('Axis', [(0.0, 0.0, centre[2] - radius - 0.016), (0.0, 0.0, centre[2] + radius + 0.016)], 0.0045, ends='flat')
    t.lathe('Stand', [(0.0, 0.752), (0.040, 0.752), (0.043, 0.757), (0.030, 0.763), (0.012, 0.770), (0.010, 0.778), (0.0, 0.778)], segments=64, cap=False)


@trophy('action', grip=(0.062, 0.790))
def action(t):
    """L'accro à l'adrénaline : un éclat d'explosion de bande dessinée, taillé à facettes."""
    def burst(spikes):
        return mirrored([(radius * math.cos(math.radians(angle)), MID + radius * math.sin(math.radians(angle))) for angle, radius in spikes])
    rays = t.facet('Burst', burst([(-90, 0.108), (-74, 0.058), (-56, 0.120), (-39, 0.062), (-20, 0.134), (-3, 0.066), (15, 0.122),
                                   (32, 0.062), (50, 0.134), (70, 0.064), (90, 0.130)]), depth=0.050, rim=0.010, apex=(0.0, MID))
    t.calm(rays)
    t.facet('Core', burst([(-90, 0.036), (-72, 0.068), (-54, 0.038), (-36, 0.074), (-18, 0.040), (0, 0.076), (18, 0.040),
                           (36, 0.074), (54, 0.038), (72, 0.068), (90, 0.036)]), depth=0.090, material='satin', apex=(0.0, MID))


@trophy('drama', grip=(0.066, 0.800))
def drama(t):
    """L'âme sensible : un masque de tragédie, les yeux tombants, la bouche à l'envers, une larme."""
    face = mirrored(smooth([(0.0, 0.760), (0.036, 0.770), (0.072, 0.822), (0.097, 0.900), (0.095, 0.962), (0.068, 1.000), (0.032, 1.013), (0.0, 1.016)], per=8, closed=False))
    eye = smooth([(0.024, 0.934), (0.046, 0.940), (0.066, 0.924), (0.071, 0.907), (0.050, 0.911), (0.031, 0.919)], per=6)
    mouth = smooth([(-0.046, 0.812), (-0.026, 0.836), (0.0, 0.844), (0.026, 0.836), (0.046, 0.812), (0.026, 0.824), (0.0, 0.830), (-0.026, 0.824)], per=6)
    t.plate('Mask', face, depth=0.066, bevel=0.022, holes=[eye, [(-x, z) for x, z in eye], mouth], resolution=6, soft=True)
    brow = t.tube('Brow', [(0.016, -0.030, 0.970), (0.046, -0.031, 0.968), (0.078, -0.026, 0.946)], 0.0050)
    t.four(brow)
    # La larme : sur une joue, devant ; son jumeau est derrière, de l'autre côté de l'axe.
    tear = t.lathe('Tear', [(0.0, 0.898), (0.0045, 0.888), (0.0110, 0.871), (0.0105, 0.861), (0.0, 0.854)], at=(0.058, -0.031, 0.0), segments=24, cap=False)
    t.janus(tear)


@trophy('animation', grip=(0.022, 0.768), elbow=(0.150, 0.650))
def animation(t):
    """Le grand enfant : trois ballons de baudruche, tenus par leurs ficelles."""
    knot = (0.0, 0.0, 0.770)

    def balloon(name, length, radius):
        body = smooth([(0.0045, 0.030), (0.016, 0.046), (radius * 0.62, 0.30 * length + 0.030), (radius, 0.60 * length),
                       (radius * 0.93, 0.78 * length), (radius * 0.58, 0.94 * length), (radius * 0.26, 0.992 * length), (0.0, length)], per=8, closed=False)
        neck = [(0.0, 0.020), (0.009, 0.018), (0.010, 0.024)]
        return t.lathe(name, [(r, knot[2] + z) for r, z in neck + body], segments=64, cap=False)

    balloon('Middle', 0.246, 0.060)
    side = balloon('Side', 0.196, 0.050)
    t.rotate(side, 34.0, 'y', knot)
    t.janus(side)
    t.tube('Strings', [(0.0, 0.0, 0.792), (0.0, 0.0, 0.753)], 0.0045, ends='flat')
