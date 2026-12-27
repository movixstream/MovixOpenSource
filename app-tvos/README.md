# Movix Apple TV

Appli tvOS native de Movix : Swift, SwiftUI et AVPlayer. En cours de
construction ; la feuille de route est dans [docs/spec.md](docs/spec.md).

- Catalogue TMDB : accueil, Films, Séries, Animés, fiche avec saisons et
  épisodes, recherche au clavier ou à la voix, « Voir tout ».
- Ma liste et reprise en local, au format du site.
- Français et anglais, réglables dans l'appli.
- Pas encore de lecture vidéo.

## Construire

Il faut un Mac avec Xcode 26 ou plus et le simulateur tvOS.

```bash
cd app-tvos
xcodebuild test -project MovixTV.xcodeproj -scheme MovixTV \
  -destination 'platform=tvOS Simulator,name=Apple TV 4K (4th generation)' \
  CODE_SIGNING_ALLOWED=NO
```

Le catalogue demande une clé TMDB (API v3), saisie dans les réglages de
l'appli. En développement, la variable `MOVIX_TMDB_KEY` passée au lancement
la remplace.

Pour installer sur une vraie Apple TV, ouvrir `MovixTV.xcodeproj`, choisir
son équipe dans *Signing & Capabilities*, puis lancer sur l'appareil.

## Organisation

| Dossier | Contenu |
| --- | --- |
| `MovixTV/` | Code de l'appli, polices, images, traductions |
| `MovixTVTests/` | Tests unitaires (Swift Testing) |
| `Config/Info.plist` | Clés ajoutées à l'Info.plist généré (polices) |
| `scripts/build-fonts.py` | Copie les polices d'`app-tv/` avec des noms utilisables sur tvOS |
| `scripts/export-rows.py` | Exporte le registre des rangées d'`app-tv/` vers `MovixTV/Resources/rows.json` |
| `scripts/check-strings.py` | Vérifie que chaque texte a sa traduction anglaise (après un build) |

## Polices

Bricolage Grotesque et Instrument Sans, sous licence SIL Open Font License
1.1, reprises d'`app-tv/` et renommées par `scripts/build-fonts.py`
(fontTools requis).
