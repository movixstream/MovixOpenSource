#!/usr/bin/env python3
"""Copie les polices de l'appli Android TV vers l'appli Apple TV.

Les fichiers d'app-tv sont des instances statiques dont la table `name` garde
le nom de l'instance d'origine : toutes les graisses d'une famille portent le
même nom PostScript. Android s'en moque, mais iOS et tvOS n'enregistrent qu'une
police par nom PostScript. Ce script réécrit les noms (famille, style, nom
complet, PostScript) pour que chaque graisse soit adressable.

Les polices de lisibilité des sous-titres (Atkinson Hyperlegible, Lexend,
OpenDyslexic) ont déjà des noms distincts : elles sont copiées telles quelles,
ce qui respecte aussi le nom réservé d'OpenDyslexic (OFL).

Usage : python3 app-tvos/scripts/build-fonts.py   (fontTools requis)
"""
from pathlib import Path

from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "app-tv/app/src/main/res/font"
DST = ROOT / "app-tvos/MovixTV/Resources/Fonts"

# fichier Android -> (famille, style, nom PostScript)
FONTS = {
    "bricolage_700.ttf": ("Bricolage Grotesque", "Bold", "BricolageGrotesque-Bold"),
    "bricolage_800.ttf": ("Bricolage Grotesque", "ExtraBold", "BricolageGrotesque-ExtraBold"),
    "instrument_400.ttf": ("Instrument Sans", "Regular", "InstrumentSans-Regular"),
    "instrument_500.ttf": ("Instrument Sans", "Medium", "InstrumentSans-Medium"),
    "instrument_600.ttf": ("Instrument Sans", "SemiBold", "InstrumentSans-SemiBold"),
    "instrument_700.ttf": ("Instrument Sans", "Bold", "InstrumentSans-Bold"),
}

# fichier Android -> nom de la copie, sans modification (sous-titres)
COPIED = {
    "atkinson_700.ttf": "AtkinsonHyperlegible-Bold.ttf",
    "lexend_600.ttf": "Lexend-SemiBold.ttf",
    "opendyslexic_700.otf": "OpenDyslexic-Bold.otf",
}


def rename(font: TTFont, family: str, style: str, postscript: str) -> None:
    name = font["name"]
    # Les styles autres que Regular/Bold vont dans la famille typographique
    # (16/17) ; la famille « héritée » (1/2) reste à quatre styles maximum.
    legacy_family = family if style in ("Regular", "Bold") else f"{family} {style}"
    legacy_style = style if style in ("Regular", "Bold") else "Regular"
    values = {
        1: legacy_family,
        2: legacy_style,
        3: f"{postscript};movix-tvos",
        4: f"{family} {style}",
        6: postscript,
        16: family,
        17: style,
    }
    for record in list(name.names):
        if record.nameID in (1, 2, 3, 4, 6, 16, 17, 21, 22, 25):
            name.removeNames(nameID=record.nameID)
    for name_id, value in values.items():
        name.setName(value, name_id, 3, 1, 0x409)  # Windows, Unicode, en-US
        name.setName(value, name_id, 1, 0, 0)      # Mac, Roman, English


def main() -> None:
    DST.mkdir(parents=True, exist_ok=True)
    for filename, (family, style, postscript) in FONTS.items():
        font = TTFont(SRC / filename)
        rename(font, family, style, postscript)
        out = DST / f"{postscript}.ttf"
        font.save(out)
        print(f"{filename} -> {out.relative_to(ROOT)}")
    for filename, target in COPIED.items():
        out = DST / target
        out.write_bytes((SRC / filename).read_bytes())
        print(f"{filename} -> {out.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
