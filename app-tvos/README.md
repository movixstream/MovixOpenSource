# Movix Apple TV

Appli tvOS native de Movix : Swift, SwiftUI et AVPlayer. En cours de
construction ; la feuille de route est dans [docs/spec.md](docs/spec.md).

- Catalogue TMDB : accueil, Films, Séries, Animés, fiche avec saisons,
  épisodes et distribution, fiche d'un acteur, recherche au clavier ou à la
  voix avec suggestions et recherches récentes, « Voir tout ».
- Bandes-annonces YouTube lues par le lecteur de l'Apple TV, en plein écran
  ou muettes dans le bandeau de l'accueil.
- Ma liste et reprise au format du site, synchronisées avec le compte Movix.
- Compte : liaison par code ou QR depuis le site, « Qui regarde ? »,
  création, modification et suppression des profils, restriction d'âge.
- Lecture avec le lecteur de l'Apple TV : sources du serveur Movix, clé VIP,
  lecteurs extraits sur la télé par le userscript Movix, vérification de la
  qualité, vitesse, liste des épisodes, sous-titres, passage de l'intro,
  épisode suivant.
- Réglages : préférences de lecture, style des sous-titres, couleur
  d'accent, rangées de l'accueil, entrées du menu.
- Rangée « Reprendre » dans le Top Shelf de l'écran d'accueil.
- Avis quand une nouvelle version est publiée (`version.json`).
- Français et anglais, réglables dans l'appli.

## Construire

Il faut un Mac avec Xcode 26 ou plus et le simulateur tvOS.

```bash
cd app-tvos
xcodebuild test -project MovixTV.xcodeproj -scheme MovixTV \
  -destination 'platform=tvOS Simulator,name=Apple TV 4K (4th generation)' \
  CODE_SIGNING_ALLOWED=NO
```

Les parcours à la télécommande (focus, clavier) ont leur schéma, plus lent :
`-scheme MovixTVUITests`.

Le catalogue vient de TMDB. Comme pour l'appli Android TV, la clé du site
est intégrée au build : `MOVIX_TMDB_KEY` si elle est définie, sinon
`VITE_TMDB_API_KEY` du `.env` à la racine du dépôt. Elle n'est jamais
écrite dans le dépôt. Une archive sans clé est refusée ; chaque utilisateur
peut aussi mettre sa propre clé dans les réglages.

## Installer sur une Apple TV

L'appli n'est publiée ni sur l'App Store ni sur TestFlight : on l'installe
avec Xcode, comme l'appli iPhone.

1. Jumeler l'Apple TV avec le Mac (*Réglages > Télécommandes et appareils >
   App Remote et appareils* sur la télé, puis *Window > Devices and
   Simulators* dans Xcode).
2. Ouvrir `MovixTV.xcodeproj` et choisir son équipe dans *Signing &
   Capabilities* pour les cibles `MovixTV` et `MovixTVTopShelf`. Si
   `com.movix.tvos` est déjà pris, changer l'identifiant des deux cibles
   (celui de l'extension commence par celui de l'appli).
3. Lancer sur l'Apple TV. Avec une équipe gratuite, l'appli est à réinstaller
   tous les 7 jours.

## Organisation

| Dossier | Contenu |
| --- | --- |
| `MovixTV/` | Code de l'appli, polices, images, traductions |
| `MovixTV/Player/` | Relais HTTP local du lecteur (en-têtes, segments) |
| `MovixTV/Extract/` | Extraction des lecteurs embed (userscript dans JavaScriptCore) |
| `MovixTVTests/` | Tests unitaires (Swift Testing) |
| `MovixTVUITests/` | Parcours à la télécommande dans le simulateur (XCUITest) |
| `MovixTVTopShelf/` | Extension Top Shelf (« Reprendre » sur l'écran d'accueil) |
| `Shared/` | Code commun à l'appli et à l'extension |
| `Config/` | Clés ajoutées aux Info.plist générés, droits (trousseau partagé) |
| `scripts/build-icons.swift` | Génère l'icône en couches et l'image Top Shelf à partir du logo d'`app-tv/` |
| `scripts/build-fonts.py` | Copie les polices d'`app-tv/` avec des noms utilisables sur tvOS |
| `scripts/export-rows.py` | Exporte le registre des rangées d'`app-tv/` vers `MovixTV/Resources/rows.json` |
| `scripts/embed-tmdb-key.sh` | Étape de build : intègre la clé TMDB du site à l'appli compilée |
| `scripts/sync-extract.sh` | Recopie le userscript et l'hôte JavaScript de l'extraction depuis `app-tv/` |
| `scripts/check-strings.py` | Vérifie que chaque texte a sa traduction anglaise (après un build) |

## Polices

Bricolage Grotesque et Instrument Sans, sous licence SIL Open Font License
1.1, reprises d'`app-tv/` et renommées par `scripts/build-fonts.py`
(fontTools requis). Atkinson Hyperlegible, Lexend et OpenDyslexic (sous-titres),
sous la même licence, sont copiées sans modification.
