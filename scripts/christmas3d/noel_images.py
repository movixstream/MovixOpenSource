"""Liste des images du thème Noël en 3D (manifest.json), lue par Blender
(sprite.py) et par encode.py.

Une entrée qui porte `days` (sucre d'orge grignoté jour après jour) donne une
image par jour : son nom contient `{day}`, remplacé par 01, 02… et chaque
image reçoit son numéro de jour dans `day`.
"""
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load():
    data = json.loads((HERE / "manifest.json").read_text(encoding="utf-8"))
    images = {}
    for name, spec in data["images"].items():
        days = spec.get("days")
        if not days:
            images[name] = spec
            continue
        for day in range(1, days + 1):
            images[name.replace("{day}", f"{day:02d}")] = {**spec, "day": day}
    return images
