"""Écrit shapes.json : les tracés des quatre icônes (crochets, trous, lettres).

Les formes viennent de brand/render_logos.py, la source unique du kit :
le rendu 3D (blender_noel.py) les extrude telles quelles.

    python brand/noel3d/export_shapes.py
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import render_logos as rl  # noqa: E402


def rounded(points):
    return [[round(x, 3), round(y, 3)] for x, y in points]


def export(name):
    frame, text, *rest = rl.icon(name)
    holes = []
    for r in frame["rects"]:
        x0 = (r["bar"][0] + r["bar"][1] - r["w"]) / 2 if "bar" in r else r["x"]
        holes.append(rounded(rl.rrect_poly(x0, r["y"], x0 + r["w"], r["y"] + r["h"], r["r"])))
    letters = [rounded(c) for c in text["polys"]]
    for dot in rest:
        for r in dot["rects"]:
            letters.append(rounded([(r["x"], r["y"]), (r["x"] + r["w"], r["y"]),
                                    (r["x"] + r["w"], r["y"] + r["h"]), (r["x"], r["y"] + r["h"])]))
    return {"frame": frame["color"], "brackets": [rounded(b) for b in frame["polys"]],
            "holes": holes, "letters": letters}


data = {name: export(name) for name in ("movix", "loadix", "groupe-ix", "vodix")}
(HERE / "shapes.json").write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
print("shapes.json :", ", ".join(f"{k} ({len(v['brackets'])} crochets, {len(v['holes'])} trous, "
                                   f"{len(v['letters'])} contours)" for k, v in data.items()))
