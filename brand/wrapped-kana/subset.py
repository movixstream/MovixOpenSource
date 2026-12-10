"""Lecture japonaise du nom sur l'enseigne du cinéma (page « Ton rythme » du Wrapped).

Extrait les six signes de « ムービックス » de Noto Sans JP Bold (licence SIL OFL 1.1)
et écrit une petite police WOFF2 : le néon est alors le même sur tous les appareils,
sans dépendre de la police japonaise de chacun.

    python brand/wrapped-kana/subset.py <NotoSansJP-Bold.ttf> src/assets/wrapped/fonts/movix-kana.woff2

Demande fontTools et brotli. Le fichier d'origine n'est pas dans le dépôt : Noto Sans JP
se trouve sur Google Fonts et dans les polices de Windows 11.
"""
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

TEXT = 'ムービックス'
# Auteur et licence restent écrits dans la police : la licence OFL le demande.
NAME_IDS = [0, 1, 2, 3, 4, 5, 6, 13, 14]


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    source, target = Path(sys.argv[1]), Path(sys.argv[2])
    font = TTFont(source)
    cmap = font.getBestCmap()
    missing = [char for char in TEXT if ord(char) not in cmap]
    if missing:
        sys.exit(f'Signes absents de {source.name} : {"".join(missing)}')

    options = subset.Options()
    options.flavor = 'woff2'
    options.name_IDs = NAME_IDS
    # Six signes sur une ligne : ni ligatures, ni crénage, ni formes verticales, ni hinting (l'enseigne est en perspective).
    options.layout_features = []
    options.hinting = False
    options.notdef_outline = False
    options.glyph_names = False
    options.drop_tables += ['DSIG', 'vhea', 'vmtx', 'VORG', 'BASE', 'STAT', 'meta']

    subsetter = subset.Subsetter(options)
    subsetter.populate(text=TEXT)
    subsetter.subset(font)
    target.parent.mkdir(parents=True, exist_ok=True)
    subset.save_font(font, str(target), options)

    names = {record.nameID: record.toUnicode() for record in TTFont(target)['name'].names}
    print(f'{target} : {target.stat().st_size} octets, {len(TEXT)} signes')
    for name_id in (0, 1, 13, 14):
        print(f'  nom {name_id} : {names.get(name_id, "(absent)")[:160]}')


if __name__ == '__main__':
    main()
