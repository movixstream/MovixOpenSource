"""Recettes des images du thème Noël en 3D (voir sprite.py et manifest.json).

Une recette modélise une scène et rend les images qui en sortent : l'image
elle-même (ou ses calques, pour les coins du bas) et les passes d'ampoules
dont encode.py tire les lueurs. Mêmes compositions que les anciens dessins
canvas (scripts/christmas/) : les images gardent leur nom, leur taille et la
place de chaque élément, le site n'a rien à recaler.

    assets.render("garland-mid")              # modélise et rend
    assets.render("garland-mid", shoot=False)  # modélise seulement (pour regarder)
"""
import math
import random

import bmesh
import bpy
from mathutils import Vector

import parts as P
import sleigh
import sprite
import village
from sprite import bn, deco

TAU = math.tau


# --- Outils -----------------------------------------------------------------

def outputs(recipe):
    return [name for name, s in sprite.IMAGES.items() if s["recipe"] == recipe]


def frame(recipe):
    """Taille (px CSS), échelle de rendu et coin (dans la scène) des images
    de la recette. `overscan` : marge rendue de chaque côté en largeur, que
    encode.py recoupe (le débruitage assombrit les bords d'une image, ce qui
    marquerait la couture d'une bande qui se répète)."""
    base = [n for n in outputs(recipe) if "glow" not in sprite.spec(n)]
    s = sprite.spec(base[0])
    o = s.get("overscan", 0)
    ox, oy = s.get("origin", (0, 0))
    return s["w"] + 2 * o, s["h"], max(sprite.spec(n)["scale"] for n in base), (ox - o, oy)


# Recette en cours qui change selon le jour (coins du bas : sucre d'orge
# grignoté) : fonction jour → scène du jour, posée par la recette.
_day_hook = None


def shoot_all(recipe):
    """Rend chaque image (ou calque) de la recette, puis les passes de lueur demandées."""
    passes = set()
    for name in outputs(recipe):
        s = sprite.spec(name)
        if "glow" in s:
            passes.add(s["glow"]["src"])
            continue
        if "halo" in s:
            passes.add(s["halo"]["src"])
        if "day" in s:
            _day_hook(s["day"])
        sprite.shoot(sprite.out_path(name), layer=s.get("layer"))
    for src in sorted(passes):
        group = src.split("__glow-")[1]
        sprite.shoot(sprite.OUT / f"{src}.png", glow=group if group == "all" else int(group))


def replicate(period, copies=(-1, 1)):
    """Bandes qui se répètent : chaque objet est doublé (copies liées) une
    période plus loin de chaque côté ; la caméra cadre la période du milieu."""
    for ob in list(sprite.objects()):
        for k in copies:
            dup = ob.copy()
            bn.collection().objects.link(dup)
            dup.location = ob.location + Vector((k * period, 0.0, 0.0))


def flat_snow_on(path, rnd, fractions, size, lift=2.5, front=-3.0):
    """Paquets de neige posés sur le dessus d'une branche (le long de sa tige)."""
    spots = []
    for f in fractions:
        p, t = P.point_at(path, f)
        spots.append((p.x, p.y + front, p.z + lift + size * 0.5))
    return P.snow_tufts(spots, rnd, size)


# --- Fil d'ampoules de l'en-tête -----------------------------------------------

def build_string():
    """Un feston de fil vert et six ampoules C9 par période de 240 px ; une
    sur deux scintille (groupe 1 → string-glow)."""
    W = 240
    rnd = random.Random(5)
    path = [Vector((W * k / 60, 0.0, 3.0 - 19.0 * math.sin(math.pi * k / 60))) for k in range(61)]
    specs = []
    for i in range(6):
        p, _ = P.point_at(path, (i + 0.5 + rnd.uniform(-0.15, 0.15)) / 6)
        d = Vector((rnd.uniform(-0.28, 0.28), -0.25, -1.0)).normalized()
        specs.append((p, d, 12.0 * rnd.uniform(0.94, 1.06), i % 2))
    P.bulbs_at("String", specs, P.C9)
    P.wire_curve("StringWire", path, 0.9)
    replicate(W)


# --- Bouquets des coins de l'en-tête ---------------------------------------------

# Branches du bouquet, parties du coin (hors champ) : (plan, angle, longueur
# en px CSS). Angle 0 : vers la droite ; positif : vers le bas.
SPRAY_FANS = [
    ("deep", -0.08, 118), ("deep", 0.26, 138), ("deep", 0.6, 128), ("deep", 0.94, 112), ("deep", 1.26, 96),
    ("deep", 1.56, 80),
    ("mid", 0.06, 112), ("mid", 0.4, 128), ("mid", 0.74, 120), ("mid", 1.08, 102), ("mid", 1.4, 84),
    ("lit", 0.16, 96), ("lit", 0.5, 108), ("lit", 0.84, 96), ("lit", 1.18, 80),
]
DEPTH = {"deep": 20.0, "mid": 6.0, "lit": -8.0}


def build_spray(flip, seed):
    """Bouquet de sapin noué d'un ruban rouge, accroché dans un coin du haut :
    les branches partent du coin de l'écran (hors champ) et s'étalent en
    éventail ; petit fil d'ampoules, baies et houx, une boule rouge et une
    dorée, deux pommes de pin, neige sur le dessus. Les bords de l'image
    collés au coin de l'écran sont couverts ; les deux autres restent vides :
    aucune aiguille n'y est tranchée."""
    w = 190
    rnd = random.Random(seed)
    X = (lambda x: w - x) if flip else (lambda x: x)
    sx = -1.0 if flip else 1.0
    # Seuls le bord intérieur et le bas comptent ; l'autre côté est l'écran.
    box = (4.0, -60.0, 260.0, 136.0) if flip else (-70.0, -60.0, 186.0, 136.0)
    sprite.night_lights(key=3.4, fill=1.2, rim=2.6)
    bm = bmesh.new()
    tops = []
    for i, (tone, a, length) in enumerate(SPRAY_FANS):
        a += rnd.uniform(-0.05, 0.05)
        d = Vector((math.cos(a) * sx, rnd.uniform(-0.08, 0.08), -math.sin(a))).normalized()
        start = P.css(X(-8 + rnd.random() * 10), -8 + rnd.random() * 10, DEPTH[tone])
        wanted = length * rnd.uniform(0.94, 1.06)
        path, kept = P.fitted_branch(bm, seed * 100 + i, box, start, d, wanted, needle=(8.0, 12.0), twig=0.42,
                                     gap=5.5, frost=0.06, width=0.55)
        if kept < wanted * 0.85:
            print(f"bouquet : branche {i} raccourcie à {kept / wanted:.0%}")
        if tone == "lit":
            tops.append((path, (0.4, 0.75)))
        elif a < 0.15:
            tops.append((path, (0.35, 0.62, 0.86)))
    P.obj("SprayFir", bm, P.needle_materials())
    blobs = []
    for path, spots in tops:
        blobs += flat_snow_on(path, rnd, spots, 9.0, front=-8.0)
    P.snow_blobs("SpraySnow", blobs, seed, resolution=0.55, lumps=(0.8, 0.2))
    # Le fil part du coin, festonne et rejoint le haut, comme celui de l'en-tête.
    path = P.sag_path(P.css(X(-4), 30, -22), P.css(X(128), 10, -22), 22)
    P.light_string("Spray", path, 30.0, rnd, size=(12.0, 13.5), shape=P.MINI, first=16.0, hang=(0, -0.45, -1),
                   swing=0.6, groups=1, wire_radius=0.75)
    P.holly("SprayHolly", P.css(X(50), 34, -30), 300 if not flip else 240, seed + 2, scale=2.1)
    P.berries("SprayBerries", [P.css(X(46), 34, -33), P.css(X(96), 54, -24)], rnd, radius=4.2)
    P.bauble("SprayBauble", P.css(X(80), 30, -16), 10.0, 10.5, P.glossy("NoelThemeBaubleRed", "#B5121D"))
    P.bauble("SprayBaubleGold", P.css(X(44), 58, -14), 6.0, 8.0,
             P.glossy("NoelThemeBaubleGold", "#D9A441", metallic=0.5, roughness=0.22))
    P.pine_cone("SprayCone", P.css(X(20), 44, -18), Vector((0.35 * sx, -0.25, -1.0)), 26.0, 9.5, seed + 5)
    P.pine_cone("SprayCone2", P.css(X(112), 40, -14), Vector((0.25 * sx, -0.3, -1.0)), 21.0, 8.0, seed + 6)
    deco.bow("SprayBow", P.css(X(24), 18, -36), seed + 9, size=3.0)


# --- Guirlande de la grande image ------------------------------------------------

GARLAND_W = 480
GARLAND_TOP = 46


def build_garland_mid():
    """Bande de guirlande qui se répète tous les 480 px : sapin touffu, fil
    qui serpente devant avec huit petites ampoules (deux groupes qui
    scintillent à contretemps), baies et houx, pommes de pin, petites
    boules rouges, neige sur le dessus."""
    W, TOP = GARLAND_W, GARLAND_TOP
    rnd = random.Random(11)
    sprite.night_lights(key=3.4, fill=1.1, rim=2.6)
    bm = bmesh.new()
    P.garland_brush(bm, rnd, [P.css(0, TOP), P.css(W, TOP)], radius=40.0, gap=1.9, needle=(10.0, 15.0),
                    width=0.55, frost=0.06)
    P.obj("GarlandFir", bm, P.needle_materials())
    wave = [Vector((x, -22.0 - 6.0 * math.cos(TAU * x / 80), -TOP - 6.0 + 10.0 * math.sin(TAU * x / 80)))
            for x in range(0, W + 1, 2)]
    P.light_string("Garland", wave, 60.0, rnd, size=(12.5, 14.0), shape=P.MINI, first=30.0,
                   hang=(0.0, -0.6, -0.8), swing=0.45, groups=2, wire_radius=0.8)
    P.berries("GarlandBerries", [P.css(x, TOP - 4, -34) for x in (80, 240, 400)], rnd, radius=4.4)
    for i, x in enumerate((80, 240, 400)):
        P.holly(f"GarlandHolly{i}", P.css(x + 2, TOP - 3, -32), 90 + rnd.uniform(-25, 25), 50 + i, scale=2.4)
    for i, x in enumerate((160, 330)):
        P.pine_cone(f"GarlandCone{i}", P.css(x, TOP + 12, -26), Vector((0.9, -0.3, -0.5 + 0.3 * i)), 30.0, 11.0,
                    60 + i)
    red = P.glossy("NoelThemeBaubleRed", "#B5121D")
    # Or à demi métallique : tout métal, la boule ne refléterait que la nuit et paraîtrait noire.
    gold = P.glossy("NoelThemeBaubleGold", "#D9A441", metallic=0.5, roughness=0.22)
    for i, (x, mat) in enumerate(((30, red), (275, gold), (445, red))):
        P.bauble(f"GarlandBauble{i}", P.css(x, TOP + 12, -22), 0.0, 11.0, mat, thread=False)
    # Neige : des plaques de un à trois paquets, posées dans les aiguilles du dessus.
    spots = []
    x = 12.0
    while x < W - 12:
        for j in range(rnd.choice((1, 2, 2, 3))):
            spots.append((x + j * rnd.uniform(11, 15), -14.0 + rnd.uniform(-5, 5), -TOP + 26.0 + rnd.uniform(-3, 3)))
        x += rnd.uniform(70, 105)
    P.snow_blobs("GarlandSnow", P.snow_tufts(spots, rnd, 13.0), 37, resolution=0.7, lumps=(1.0, 0.25))
    replicate(W)


# Cadre du bout de guirlande que rien ne dépasse (px CSS) : son bord gauche
# tombe dans la page, à côté du cadre de la grande image.
END_BOX = (4.0, 4.0, 166.0, 246.0)


def build_garland_end():
    """Bout gauche de la guirlande : touffe au coin du cadre et retombée le
    long de son bord, avec ses ampoules (le site retourne l'image pour le
    bout droit). La bande du haut (garland-mid) fond sous la touffe ; le
    bout, lui, tient tout entier dans son image (END_BOX)."""
    TOP = GARLAND_TOP
    rnd = random.Random(5)
    sprite.night_lights(key=3.4, fill=1.1, rim=2.6)
    tail = [P.css(46 - 10 * k / 16, TOP - 6 + 182 * k / 16) for k in range(17)]
    # Même épaisseur que la guirlande du haut, qui s'amincit en retombant.
    part = bmesh.new()
    P.garland_brush(part, rnd, tail, radius=36.0, gap=1.9, needle=(9.5, 14.0), width=0.55, frost=0.06,
                    taper=lambda u: 1.0 - 0.45 * u)
    print("bout de guirlande : aiguilles retirées au bord :", P.trim_needles(part, END_BOX))
    bm = bmesh.new()
    P.append_bmesh(bm, part)
    tops = []
    for i, (tone, a, length) in enumerate((("deep", 2.4, 66), ("deep", 3.4, 62), ("deep", 0.4, 64),
                                           ("mid", 2.0, 58), ("mid", 2.9, 62), ("mid", 3.9, 54), ("mid", 0.1, 60),
                                           ("lit", 2.5, 50), ("lit", 3.3, 48), ("lit", 0.3, 50))):
        start = P.css(46 + rnd.uniform(-4, 4), TOP + rnd.uniform(-4, 4), DEPTH[tone] * 0.6)
        d = Vector((math.cos(a), rnd.uniform(-0.1, 0.1), -math.sin(a)))
        path, kept = P.fitted_branch(bm, 500 + i, END_BOX, start, d, length, needle=(8.5, 12.5), twig=0.42,
                                     gap=5.5, frost=0.08, width=0.55)
        if kept < length * 0.85:
            print(f"bout de guirlande : branche {i} raccourcie à {kept / length:.0%}")
        if tone == "lit":
            tops.append(path)
    P.obj("GarlandEndFir", bm, P.needle_materials())
    wave = []
    samples, total = P.along(tail, 2.0)
    for s, p, t in samples:
        wave.append(p + Vector((6.0 * math.sin(TAU * s / 60), -20.0, 0.0)))
    P.light_string("GarlandEnd", wave, 40.0, rnd, size=(12.5, 14.0), shape=P.MINI, first=26.0,
                   hang=(0.0, -0.6, -0.8), swing=0.5, groups=1, wire_radius=0.8)
    P.berries("GarlandEndBerries", [P.css(54, TOP + 12, -30), P.css(40, TOP + 104, -28)], rnd, radius=4.4)
    P.holly("GarlandEndHolly", P.css(56, TOP + 14, -28), 20, 71, scale=2.4)
    P.pine_cone("GarlandEndCone", P.css(28, TOP + 62, -26), Vector((-0.2, -0.3, -1.0)), 28.0, 10.0, 72)
    red = P.glossy("NoelThemeBaubleRed", "#B5121D")
    P.bauble("GarlandEndBauble", P.css(50, TOP + 150, -24), 0.0, 10.0, red, thread=False)
    # Neige : paquets sur le dessus de la touffe et sur les branches éclairées.
    spots = [(40.0, -12.0, -TOP + 16.0), (66.0, -10.0, -TOP + 10.0), (18.0, -10.0, -TOP + 6.0)]
    blobs = P.snow_tufts(spots, rnd, 12.0)
    for path in tops:
        blobs += flat_snow_on(path, rnd, (0.35, 0.7), 7.0, front=-6.0)
    P.snow_blobs("GarlandEndSnow", blobs, 17, resolution=0.6, lumps=(0.9, 0.22))


# --- Nœuds ---------------------------------------------------------------------

def build_bow(gold):
    """Gros nœud de satin posé au milieu du haut de la grande image (rouge à
    liseré doré), ou nœud doré du bouton « Regarder » des fiches."""
    main, edge = ("#E0AE4B", "#F8DC93") if gold else ("#C8102E", "#E2A93B")
    sprite.night_lights(key=3.2, fill=1.4, rim=2.4)
    ob = deco.bow("Bow", P.css(100, 58, 0.0), 41, size=15.0, main=main, edge=edge)
    if gold:
        # Satin doré : le ruban lui-même a l'éclat du métal.
        mat = ob.data.materials[0]
        for node in mat.node_tree.nodes:
            if node.type == "BSDF_PRINCIPLED" and node.inputs["Anisotropic"].default_value > 0.5:
                node.inputs["Metallic"].default_value = 0.8
                node.inputs["Roughness"].default_value = 0.26


# --- Coins du bas ----------------------------------------------------------------

# Jours de décembre où la souris mange le sucre d'orge (un bout de plus chaque jour).
CANE_DAYS = 24
# Points de la souris dans l'image du coin (px), pour le site : voir render().
MOUSE_SPOTS = {}

CORNER_FANS = [
    ("deep", -1.5, 150), ("deep", -1.2, 170), ("deep", -0.86, 160), ("deep", -0.5, 150), ("deep", -0.2, 150),
    ("mid", -1.38, 130), ("mid", -1.02, 150), ("mid", -0.66, 140), ("mid", -0.32, 150),
    ("lit", -1.2, 110), ("lit", -0.8, 120), ("lit", -0.44, 120),
]


def build_corner(flip, seed):
    """Coin du bas en quatre calques (le site les anime à part) :
    - back : branches qui montent du coin, fil d'ampoules, neige dessus ;
    - cane : sucre d'orge, une image par jour (grignoté par la souris) ;
    - mid : congère, grand cadeau rouge à ruban doré ;
    - mouse / mouse-asleep : la souris, réveillée ou endormie ;
    - gift : petit cadeau crème à ruban rouge (il sautille) ;
    - front : rameaux, baies et bourrelet de neige au premier plan."""
    w, h = 300, 276
    rnd = random.Random(seed)
    k = w / 310
    base = h - 6
    X = (lambda x: w - x) if flip else (lambda x: x)
    sx = -1.0 if flip else 1.0
    turn = -20.0 if flip else 20.0

    sprite.night_lights(key=3.4, fill=1.2, rim=2.6)
    bm = bmesh.new()
    tops = []
    for tone, a, length in CORNER_FANS:
        a += rnd.uniform(-0.06, 0.06)
        start = P.css(X(-6 + rnd.random() * 16), base - 4 - rnd.random() * 24, 26.0 + DEPTH[tone])
        d = Vector((math.cos(a) * sx, rnd.uniform(-0.08, 0.08), -math.sin(a)))
        path = P.fir_branch(bm, rnd, start, d, length * k * rnd.uniform(0.9, 1.1), needle=(9.0, 13.5), twig=0.42,
                            gap=6.0, frost=0.06, droop=0.05, width=0.55)
        if tone == "lit":
            tops.append(path)
    P.obj("CornerFir", bm, P.needle_materials(), layer="back")
    blobs = []
    for path in tops:
        blobs += flat_snow_on(path, rnd, (0.4, 0.75), 10.0, front=-8.0)
    P.snow_blobs("CornerBranchSnow", blobs, seed, resolution=0.6, lumps=(0.9, 0.22), layer="back")
    # Fil derrière le sucre d'orge (dessiné sous lui) : pas d'ombre de fil sur la canne.
    path = P.sag_path(P.css(X(4 * k), base - 150 * k, 16.0), P.css(X(150 * k), base - 96 * k, 16.0), 22 * k)
    P.light_string("Corner", path, 42 * k, rnd, size=(12.5, 14.0), shape=P.MINI, first=20.0,
                   hang=(0.0, -0.6, -0.8), swing=0.6, groups=1, layer="back", wire_radius=0.8)

    # Sucre d'orge : son propre calque, une image par jour de décembre (la
    # souris en mange un peu plus chaque jour). Appuyé devant le grand
    # cadeau, pour qu'on le voie raccourcir ; le pied est dans la neige du
    # premier plan. Il n'ombre pas les autres calques, qui restent les mêmes
    # tout le mois.
    def set_day(day):
        for ob in list(bn.collection().objects):
            if ob.get("noel_cane"):
                bpy.data.objects.remove(ob, do_unlink=True)
        cane = P.candy_cane("CornerCane", (X(40 * k), base - 8), 180 * k, 9.0 * k, lean=0.1, hook_right=not flip,
                            depth=-36.0, layer="cane", eaten=day / CANE_DAYS, seed=seed * 100 + day)
        cane.visible_shadow = False

    global _day_hook
    _day_hook = set_day
    set_day(1)

    def bank(name, x0, x1, crest, **kw):
        """Neige au sol du coin gauche ; le coin droit en reçoit le miroir."""
        if flip:
            P.snow_bank(name, w - x1, w - x0, h, lambda x: crest(w - x), **kw)
        else:
            P.snow_bank(name, x0, x1, h, crest, **kw)

    # Congère du fond : haute dans le coin, elle descend vers le milieu ; les cadeaux s'y enfoncent.
    bank("CornerDrift", -30.0, w + 10.0,
         P.mounds(rnd, -30.0, w + 10.0, 44 * k, lambda t: (1 - t) ** 0.8 * 0.85 + 0.15, count=7, wobble=0.3),
         seed=seed + 1, y0=-20.0, y1=50.0, layer="mid")
    P.gift("CornerGiftBig", X(110 * k), base - 10 * k, 6.0, 96 * k, 78 * k, 70.0, "red", "gold", seed + 2,
           turn=turn, pitch=10.0, bow_size=96 * k / 90 * 8.5, layer="mid")
    P.gift("CornerGiftSmall", X(209 * k), base - 4 * k, -24.0, 66 * k, 58 * k, 50.0, "cream", "red", seed + 3,
           turn=-turn * 0.8, pitch=10.0, bow_size=66 * k / 90 * 8.5, layer="gift")

    # Souris : réveillée (elle grignote) jusqu'au 23, endormie le ventre rond ensuite.
    MOUSE_SPOTS.clear()
    for layer, asleep, heading in (("mouse", False, -135.0), ("mouse-asleep", True, -142.0)):
        _, spots = P.mouse("CornerMouse" + ("Asleep" if asleep else ""), P.css(X(90 * k), base - 8, -50.0),
                           heading if not flip else -180.0 - heading, size=1.35, asleep=asleep, layer=layer)
        MOUSE_SPOTS[layer] = spots

    # Rameaux du premier plan : devant le petit cadeau, pas dedans.
    bm = bmesh.new()
    P.fir_branch(bm, rnd, P.css(X(150 * k), base + 6, -70.0), Vector((math.cos(-0.5) * sx, 0, math.sin(0.5))),
                 70 * k, needle=(8.5, 12.5), twig=0.4, gap=5.5, frost=0.06, droop=0.05, width=0.55)
    P.fir_branch(bm, rnd, P.css(X(250 * k), base + 8, -70.0), Vector((math.cos(-2.5) * sx, 0, math.sin(2.5))),
                 60 * k, needle=(8.5, 12.5), twig=0.4, gap=5.5, frost=0.06, droop=0.05, width=0.55)
    P.obj("CornerFrontFir", bm, P.needle_materials(), layer="front")
    P.berries("CornerBerries", [P.css(X(160 * k), base - 12 * k, -76.0), P.css(X(236 * k), base - 6 * k, -76.0)],
              rnd, radius=3.8, layer="front")
    P.holly("CornerHolly", P.css(X(166 * k), base - 10 * k, -74.0), 60 if not flip else 120, seed + 4, scale=2.0,
            layer="front")
    # Bourrelet de neige au ras du bas, derrière les rameaux du premier plan ;
    # il ne fait pas d'ombre aux calques de derrière (ils bougent à part).
    bank("CornerFrontDrift", -30.0, w * 0.92,
         P.mounds(rnd, -30.0, w * 0.92, 15 * k, lambda t: 0.6 + 0.4 * math.sin(math.pi * (t * 0.9 + 0.05)),
                  count=6, wobble=0.4),
         seed=seed + 5, y0=-40.0, y1=-28.0, layer="front", shadow=False)


# --- Petits cadeaux qui tombent du traîneau --------------------------------------

GIFTS = [("gift-1", "red", "gold"), ("gift-2", "cream", "red"), ("gift-3", "green", "gold")]


def render_gifts(shoot=True, only=None):
    for i, (name, paper, ribbon) in enumerate(GIFTS):
        if only and name != only:
            continue
        s = sprite.spec(name)
        sprite.begin()
        sprite.camera(s["w"], s["h"], s["scale"])
        P.gift("Gift", 23.0, 40.0, 0.0, 26.0, 22.0, 22.0, paper, ribbon, 80 + i, turn=28.0, pitch=16.0,
               bow_size=2.3, snow=False)
        if shoot:
            sprite.shoot(sprite.out_path(name))


# --- Sapins du fond ------------------------------------------------------------------

# Rideau de chaque bord (px CSS) ; les sapins ont leur pied juste sous son bas.
FIRS_W, FIRS_H = 380, 720
# Sapins proches : (x du tronc, hauteur), aux places de christmasLayout.ts
# (un sapin par image, qui se balance autour de son pied sur le site).
NEAR_FIRS = {
    "left": [(250, 401), (177, 424), (94, 442), (53, 517)],
    "right": [(186, 355), (135, 400), (260, 437), (350, 484)],
}


def build_fir_near(side, i):
    """Un sapin proche du fond, seul dans son image (cadre : manifest.json).
    Aucune aiguille ne dépasse sur les côtés de l'image, qui tombent dans
    la page ; le bas, lui, reste sous l'écran."""
    x, hh = NEAR_FIRS[side][i]
    s = sprite.spec(f"firs-{side}-near-{i}")
    ox = s["origin"][0]
    box = (ox + 3.0, ox + s["w"] - 3.0)
    seed = (4 if side == "left" else 6) * 101 + i * 7
    rnd = random.Random(seed)
    sprite.moon_lights(key=4.4, fill=0.6)
    bm = bmesh.new()
    stems = P.fir_tree(bm, rnd, x, FIRS_H + 4, hh, half=min(x - box[0], box[1] - x))
    print("sapin proche : aiguilles retirées aux bords :", P.trim_needles(bm, (box[0], -1e4, box[1], 1e4)))
    P.obj("Fir", bm, P.night_needle_materials())
    P.fir_trunk("FirTrunk", x, FIRS_H + 4, hh)
    P.snow_blobs("FirSnow", P.fir_snow(stems, rnd, box), seed, resolution=0.9, lumps=(0.6, 0.18))


def build_firs_far(side):
    """Rideau lointain d'un bord : six sapins, les plus grands au bord de
    l'écran. encode.py les voile de brume bleue et les floute un peu."""
    seed = 9 if side == "left" else 12
    rnd = random.Random(seed)
    sprite.moon_lights(key=4.4, fill=0.6)
    trees = []
    for i in range(6):
        t = (i + rnd.random() * 0.7) / 6
        x = t * FIRS_W * 0.86 if side == "left" else FIRS_W - t * FIRS_W * 0.86
        hh = FIRS_H * (0.3 + (1 - t) * 0.34) * (0.82 + rnd.random() * 0.28)
        trees.append((x, hh))
    trees.sort(key=lambda tree: tree[1])
    bm = bmesh.new()
    blobs = []
    for k, (x, hh) in enumerate(trees):
        depth = 60.0 - k * 12.0  # les plus petits derrière
        stems = P.fir_tree(bm, rnd, x, FIRS_H + 4, hh, depth=depth, density=0.75, needle=(8.0, 12.0), gap=6.0)
        P.fir_trunk(f"FarFirTrunk{k}", x, FIRS_H + 4, hh, depth=depth)
        blobs += P.fir_snow(stems, rnd)
    P.obj("FarFirs", bm, P.night_needle_materials())
    P.snow_blobs("FarFirSnow", blobs, seed, resolution=1.0, lumps=(0.6, 0.18))


# --- Entrée ------------------------------------------------------------------------

RECIPES = {
    "string": build_string,
    "spray-left": lambda: build_spray(False, 3),
    "spray-right": lambda: build_spray(True, 8),
    "garland-mid": build_garland_mid,
    "garland-end": build_garland_end,
    "bow": lambda: build_bow(False),
    "bow-gold": lambda: build_bow(True),
    "corner-left": lambda: build_corner(False, 21),
    "corner-right": lambda: build_corner(True, 34),
    "village": village.build,
    "firs-left-far": lambda: build_firs_far("left"),
    "firs-right-far": lambda: build_firs_far("right"),
}
for _side in ("left", "right"):
    for _i in range(4):
        RECIPES[f"firs-{_side}-near-{_i}"] = (lambda side, i: lambda: build_fir_near(side, i))(_side, _i)
RECIPES.update(sleigh.RECIPES)


def render(recipe, shoot=True):
    if recipe == "gifts":
        return render_gifts(shoot)
    global _day_hook
    _day_hook = None
    w, h, scale, origin = frame(recipe)
    sprite.begin()
    sprite.camera(w, h, scale, origin)
    RECIPES[recipe]()
    if shoot:
        shoot_all(recipe)


def render_all():
    for recipe in list(RECIPES) + ["gifts"]:
        render(recipe)
