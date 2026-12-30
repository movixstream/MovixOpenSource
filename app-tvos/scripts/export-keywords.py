#!/usr/bin/env python3
"""Exporte les mots-clés du CinéGraph du site vers l'appli.

Source : src/services/cineGraph/keywords.ts, qui reste la référence. Sortie :
app-tvos/MovixTV/Resources/keywords.json, lu par CineKeywords.swift. À relancer
après chaque changement du fichier du site.

Usage : python3 app-tvos/scripts/export-keywords.py
"""
import ast
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "src/services/cineGraph/keywords.ts"
DST = ROOT / "app-tvos/MovixTV/Resources/keywords.json"

STRING = r"""'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*\""""


def block(text: str, name: str, end: str) -> str:
    start = re.search(rf"const {name}\b[^=]*=", text).end()
    # Sans les commentaires de ligne, qui peuvent contenir des apostrophes.
    return re.sub(r"^\s*//.*$", "", text[start : text.index(end, start)], flags=re.M)


def main() -> None:
    text = SRC.read_text(encoding="utf-8")
    ignored = []
    for name in ("PRODUCTION_KEYWORDS", "GENRE_ECHO_KEYWORDS", "TONE_KEYWORDS"):
        ignored += [ast.literal_eval(s) for s in re.findall(STRING, block(text, name, "\n];"))]
    labels = {
        ast.literal_eval(key): ast.literal_eval(value)
        for key, value in re.findall(rf"\[({STRING}),\s*({STRING})\]", block(text, "FR_LABELS", "\n]);"))
    }
    out = {"ignored": sorted(set(ignored)), "fr": dict(sorted(labels.items()))}
    DST.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(out['ignored'])} mots-clés ignorés, {len(labels)} libellés")


if __name__ == "__main__":
    main()
