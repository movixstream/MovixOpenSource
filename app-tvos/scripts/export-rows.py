#!/usr/bin/env python3
"""Reprend les noms français de la liste commune des rangées dans l'appli Apple TV.

Source : src/data/rows.json, lue par le site, Android TV et LG. Sortie :
app-tvos/MovixTV/Resources/rows.json, lu par RowRegistry.swift. Apple TV garde
son choix de rangées : seul le nom de celles qui existent des deux côtés est
repris. À relancer après chaque changement de nom.

Usage : python3 app-tvos/scripts/export-rows.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "src/data/rows.json"
DST = ROOT / "app-tvos/MovixTV/Resources/rows.json"


def main() -> None:
    shared = json.loads(SRC.read_text(encoding="utf-8"))["rows"]
    data = json.loads(DST.read_text(encoding="utf-8"))
    data["source"] = str(SRC.relative_to(ROOT))
    common = [row for row in data["rows"] if row["id"] in shared]
    assert common, "aucune rangée commune : identifiants ou format changés"
    for row in common:
        row["title"] = shared[row["id"]]["fr"]
    DST.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(common)} noms repris de {data['source']} sur {len(data['rows'])} rangées")


if __name__ == "__main__":
    main()
