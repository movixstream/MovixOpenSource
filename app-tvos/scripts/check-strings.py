#!/usr/bin/env python3
"""Vérifie que chaque texte de l'appli a sa traduction anglaise.

Le compilateur extrait les chaînes localisables de chaque fichier Swift dans
des fichiers `.stringsdata` (réglage SWIFT_EMIT_LOC_STRINGS). Ce script les
compare au catalogue `Localizable.xcstrings` et échoue si une clé manque ou
n'a pas de valeur anglaise. Les clés du catalogue que le code n'utilise plus
sont signalées sans échec.

Usage : python3 app-tvos/scripts/check-strings.py <DerivedData du build>
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / "app-tvos/MovixTV/Resources/Localizable.xcstrings"


def extracted_keys(derived: Path) -> set[str]:
    keys = set()
    files = [p for p in derived.rglob("*.stringsdata")
             if "MovixTV.build" in p.parts and "Debug-appletvsimulator" in str(p) and "Tests" not in str(p)]
    if not files:
        files = [p for p in derived.rglob("*.stringsdata") if "MovixTVTests" not in str(p)]
    for path in files:
        data = json.loads(path.read_text(encoding="utf-8"))
        for entries in data.get("tables", {}).values():
            keys.update(entry["key"] for entry in entries)
    return keys


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    used = extracted_keys(Path(sys.argv[1]))
    if not used:
        print("Aucun fichier .stringsdata : lancer d'abord un build Debug pour le simulateur.")
        return 2
    strings = json.loads(CATALOG.read_text(encoding="utf-8"))["strings"]
    missing = sorted(k for k in used if k not in strings)
    untranslated = sorted(
        k for k in used if k in strings
        and not strings[k].get("localizations", {}).get("en", {}).get("stringUnit", {}).get("value")
        and not strings[k].get("shouldTranslate") is False
    )
    stale = sorted(k for k in strings if k not in used)
    for k in missing:
        print(f"absente du catalogue : {k!r}")
    for k in untranslated:
        print(f"sans anglais : {k!r}")
    for k in stale:
        print(f"inutilisée (avertissement) : {k!r}")
    if missing or untranslated:
        return 1
    print(f"{len(used)} chaînes, toutes traduites.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
