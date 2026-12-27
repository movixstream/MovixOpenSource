# Movix Apple TV

Appli tvOS native de Movix : Swift, SwiftUI et AVPlayer. En cours de
construction ; la feuille de route est dans [docs/spec.md](docs/spec.md).

## Construire

Il faut un Mac avec Xcode 26 ou plus et le simulateur tvOS.

```bash
cd app-tvos
xcodebuild test -project MovixTV.xcodeproj -scheme MovixTV \
  -destination 'platform=tvOS Simulator,name=Apple TV 4K (4th generation)' \
  CODE_SIGNING_ALLOWED=NO
```

Pour installer sur une vraie Apple TV, ouvrir `MovixTV.xcodeproj`, choisir
son équipe dans *Signing & Capabilities*, puis lancer sur l'appareil.

## Organisation

| Dossier | Contenu |
| --- | --- |
| `MovixTV/` | Code de l'appli, polices, images, traductions |
| `MovixTVTests/` | Tests unitaires (Swift Testing) |
| `Config/Info.plist` | Clés ajoutées à l'Info.plist généré (polices) |
| `scripts/build-fonts.py` | Copie les polices d'`app-tv/` avec des noms utilisables sur tvOS |

## Polices

Bricolage Grotesque et Instrument Sans, sous licence SIL Open Font License
1.1, reprises d'`app-tv/` et renommées par `scripts/build-fonts.py`
(fontTools requis).
