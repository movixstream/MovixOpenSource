#!/usr/bin/env python3
"""Exporte les mots-clés du CinéGraph du site vers l'appli.

Source : src/services/cineGraph/keywords.ts, qui reste la référence ; un test du
site (tests/cineGraphMap.test.ts) échoue si le fichier exporté n'est plus à jour.

Usage : python3 app-tv/scripts/export-keywords.py
"""
import ast
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "src/services/cineGraph/keywords.ts"
DST = ROOT / "app-tv/app/src/main/assets/cinegraph/keywords.json"
STRING = r"""'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*\""""


def block(text: str, name: str, end: str) -> str:
    start = re.search(rf"const {name}\b[^=]*=", text).end()
    # Sans les commentaires de ligne, qui peuvent contenir des apostrophes.
    return re.sub(r"^\s*//.*$", "", text[start : text.index(end, start)], flags=re.M)


text = SRC.read_text(encoding="utf-8")
ignored = [ast.literal_eval(s) for name in ("PRODUCTION_KEYWORDS", "GENRE_ECHO_KEYWORDS", "TONE_KEYWORDS") for s in re.findall(STRING, block(text, name, "\n];"))]
labels = {ast.literal_eval(k): ast.literal_eval(v) for k, v in re.findall(rf"\[({STRING}),\s*({STRING})\]", block(text, "FR_LABELS", "\n]);"))}
DST.parent.mkdir(parents=True, exist_ok=True)
DST.write_text(json.dumps({"ignored": sorted(set(ignored)), "fr": dict(sorted(labels.items()))}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print(f"{len(set(ignored))} mots-clés ignorés, {len(labels)} libellés")
