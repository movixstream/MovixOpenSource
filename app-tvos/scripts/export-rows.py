#!/usr/bin/env python3
"""Exporte le registre des rangées d'Android TV vers l'appli Apple TV.

Source : app-tv/.../data/tmdb/RowRegistry.kt, qui reste la référence. Sortie :
app-tvos/MovixTV/Resources/rows.json, lu par RowRegistry.swift. À relancer après
chaque changement du registre Kotlin.

Les dates glissantes deviennent des jetons résolus au chargement :
`daysAgo(120)` -> "@daysAgo:120", `today()` -> "@today".

Usage : python3 app-tvos/scripts/export-rows.py
"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "app-tv/app/src/main/kotlin/com/movix/tv/data/tmdb/RowRegistry.kt"
DST = ROOT / "app-tvos/MovixTV/Resources/rows.json"

PAGES = {"home": "home", "movies": "movies", "series": "series", "anime": "anime", "homeExtras": "homeExtras"}


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    return re.sub(r"//[^\n]*", "", text)


def balanced(text: str, start: int) -> str:
    """Contenu entre la parenthèse ouvrante à `start` et sa fermante."""
    depth = 0
    for i in range(start, len(text)):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                return text[start + 1 : i]
    raise ValueError("parenthèses déséquilibrées")


def main() -> None:
    raw = SRC.read_text(encoding="utf-8")
    constants = dict(re.findall(r'const val (\w+): String = "([^"]*)"', raw))
    text = strip_comments(raw)

    rows = []
    for m in re.finditer(r"\bRowSpec\(", text):
        body = balanced(text, m.end() - 1)

        def field(name: str, pattern: str = r'"([^"]*)"'):
            f = re.search(rf"\b{name}\s*=\s*{pattern}", body)
            return f.group(1) if f else None

        params = {}
        for key, value in re.findall(r'"([^"]+)"\s+to\s+("[^"]*"|\w+\([^)]*\)|\w+)', body):
            if value.startswith('"'):
                params[key] = value[1:-1]
            elif value.startswith("daysAgo("):
                params[key] = "@daysAgo:" + re.search(r"\d+", value).group(0)
            elif value == "today()":
                params[key] = "@today"
            elif value.isdigit():
                params[key] = value
            elif value in constants:
                params[key] = constants[value]
            else:
                raise ValueError(f"valeur non gérée pour {key} : {value}")

        row = {
            "id": field("id"),
            "title": field("title"),
            "path": field("path"),
            "type": field("fallbackType", r"MediaType\.(\w+)").lower(),
            "tier": int(field("tier", r"(\d+)")),
            "params": params,
        }
        if (layout := field("layout", r"RowLayout\.(\w+)")):
            row["layout"] = layout.lower()
        if (limit := field("limit", r"(\d+)")):
            row["limit"] = int(limit)
        if field("dedupe", r"(true|false)") == "false":
            row["dedupe"] = False
        if field("collection", r"(true|false)") == "true":
            row["collection"] = True
        if (source := field("source", r"RowSource\.(\w+)")):
            row["source"] = {"TMDB": "tmdb", "ANIME_CATALOGUE": "animeCatalogue"}[source]
        if None in (row["id"], row["title"], row["path"]):
            raise ValueError(f"rangée incomplète : {body[:80]}")
        rows.append(row)

    pages = {}
    for kotlin_name, json_name in PAGES.items():
        m = re.search(rf"\bval {kotlin_name}: List<RowSpec> = resolve\(\s*listOf\(", text)
        if not m:
            raise ValueError(f"page introuvable : {kotlin_name}")
        pages[json_name] = re.findall(r'"([^"]+)"', balanced(text, m.end() - 1))

    known = {r["id"] for r in rows}
    for name, ids in pages.items():
        missing = [i for i in ids if i not in known]
        if missing:
            raise ValueError(f"{name} : rangées inconnues {missing}")

    visible = re.search(r"DEFAULT_VISIBLE_ROWS: Int = (\d+)", text).group(1)
    out = {
        "source": "app-tv/app/src/main/kotlin/com/movix/tv/data/tmdb/RowRegistry.kt",
        "defaultVisibleRows": int(visible),
        "pages": pages,
        "rows": rows,
    }
    DST.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(rows)} rangées, pages {', '.join(f'{k} ({len(v)})' for k, v in pages.items())} -> {DST.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
