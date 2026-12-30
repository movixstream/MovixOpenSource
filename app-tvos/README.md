# Movix Apple TV

Appli Apple TV native de Movix (tvOS 17 ou plus) : Swift, SwiftUI et le
lecteur de l'Apple TV. Elle reprend l'[appli Android TV](../app-tv/README.md),
sans le lecteur web : tvOS n'a pas de WebView.

- Catalogue TMDB : accueil, Films, Séries, Animés, « Voir tout », fiches avec
  saisons, épisodes et distribution, filmographie des acteurs.
- Ma liste, favoris, titres déjà vus et listes perso, depuis la fiche ou un
  appui long sur une carte ; un épisode ou une saison se cochent de la même façon.
- Explorer : Top 10 de Movix, sagas, calendrier des sorties, titre au hasard,
  filtres par genre, année, note, plateforme et origine.
- CinéGraph : la carte de ce qui est lié à un titre ou à un artiste, et pourquoi.
- Listes partagées par les membres, à parcourir, à ouvrir par leur code et à copier dans les siennes.
- Bilan de l'année du profil, relevé par le site.
- Avis et commentaires des membres sur la fiche, en lecture.
- Demandes de titres absents de Movix : leur état et leur historique.
- Alerte dans l'appli le jour de sortie d'un épisode, et anti-spoiler.
- TV en direct : chaînes par pays et par genre, recherche, favoris réunis dans
  leur liste, choix du serveur, changement de chaîne et décalage du son sans
  quitter le lecteur ; rencontres sportives avec une clé VIP.
- Recherche au clavier ou à la voix, avec suggestions et recherches récentes.
- Lecteur natif avec les sources du serveur Movix et la clé VIP ; lecteurs
  embed extraits directement sur la télé par le userscript Movix, sans WebView.
- Qualité réelle des sources mesurée à la demande, vitesse, liste des
  épisodes, passage de l'intro, épisode suivant ; langue audio, version et
  sous-titres retenus par profil.
- Qualité d'image au choix quand le flux en propose plusieurs ; sous-titres
  décalables et traduisibles pendant la lecture.
- Bandes-annonces YouTube en plein écran depuis la fiche, ou muettes dans le
  bandeau de l'accueil.
- Liaison au compte Movix par un code ou un QR affiché sur la télé ; listes,
  reprise et « Déjà vu » synchronisés avec le site.
- Profils gérés depuis « Qui regarde ? » : création, avatar, nom, limite
  d'âge, suppression. Mode enfant réglable sur la télé, avec ou sans compte,
  et code parental facultatif.
- WatchParty : regarder à plusieurs avec les salons du site ; lecture
  synchronisée, messages et réactions.
- Réglages : style des sous-titres (dont OpenDyslexic), couleur d'accent,
  rangées de l'accueil, entrées du menu.
- Rangée « Reprendre » dans le Top Shelf de l'écran d'accueil ; appui long
  sur une carte pour lire, la ranger dans une liste ou la retirer de « Reprendre ».
- DNS chiffré de Cloudflare (1.1.1.1) pour l'appli, au choix dans les réglages.
- Français et anglais, réglables dans l'appli.

Choix techniques et écarts avec Android TV : [docs/spec.md](docs/spec.md).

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

L'appli n'est publiée ni sur l'App Store ni sur TestFlight. Dans les deux cas,
elle est signée avec un compte Apple, gratuit ou payant.

### Avec atvloadly (le plus simple)

[atvloadly](https://github.com/bitxeno/atvloadly) signe l'IPA, l'installe et
renouvelle la signature tout seul. Il tourne sur un Mac, un PC Windows ou un
serveur Linux (Docker), sur le même réseau que l'Apple TV.

1. Installer atvloadly en suivant [son guide](https://github.com/bitxeno/atvloadly#installation),
   et télécharger [`movix-tvos.ipa`](movix-tvos.ipa).
2. Sur la télé, ouvrir *Réglages > Télécommandes et appareils > App Remote et
   appareils*, puis jumeler l'Apple TV depuis la page d'atvloadly.
3. Choisir l'Apple TV, puis l'IPA, et lancer l'installation.

À savoir :

- atvloadly demande un identifiant Apple ; son auteur conseille d'en créer un
  réservé à cet usage. Un compte gratuit est limité à 3 applis actives.
- Il doit rester allumé pour renouveler l'appli, et n'a pas de mot de passe :
  ne pas l'exposer sur Internet.
- Selon la signature, la rangée « Reprendre » de l'écran d'accueil peut rester
  vide.

### Avec Xcode, sur un Mac

1. Jumeler l'Apple TV avec le Mac (*Réglages > Télécommandes et appareils >
   App Remote et appareils* sur la télé, puis *Window > Devices and
   Simulators* dans Xcode).
2. Ouvrir `MovixTV.xcodeproj` et choisir son équipe dans *Signing &
   Capabilities* pour les cibles `MovixTV` et `MovixTVTopShelf`. Si
   `com.movix.tvos` est déjà pris, changer l'identifiant des deux cibles
   (celui de l'extension commence par celui de l'appli).
3. Lancer sur l'Apple TV. Avec une équipe gratuite, l'appli est à réinstaller
   tous les 7 jours.

## Mises à jour

L'appli lit [`version.json`](version.json) dans ce dépôt et prévient quand le
`versionCode` est plus grand que le sien. Elle ne s'installe pas toute seule :
tvOS ne le permet pas hors App Store, il faut la réinstaller.

Pour publier : augmenter `CURRENT_PROJECT_VERSION` et `MARKETING_VERSION` des
cibles `MovixTV` et `MovixTVTopShelf`, puis reporter les mêmes valeurs et les
notes en français et en anglais dans `version.json`. Pousser ensuite un tag
`tvos-v<version>` : GitHub compile l'IPA, la dépose ici et crée la release.

## Organisation

| Dossier | Contenu |
| --- | --- |
| `MovixTV/` | Code de l'appli, polices, images, traductions |
| `MovixTV/Player/` | Relais HTTP local du lecteur (en-têtes, segments) |
| `MovixTV/Extract/` | Extraction des lecteurs embed (userscript dans JavaScriptCore) |
| `QuickJS/` | Moteur QuickJS embarqué : bac à sable des scripts de pages d'hébergeurs |
| `MovixTVTests/` | Tests unitaires (Swift Testing) |
| `MovixTVUITests/` | Parcours à la télécommande dans le simulateur (XCUITest) |
| `MovixTVTopShelf/` | Extension Top Shelf (« Reprendre » sur l'écran d'accueil) |
| `Shared/` | Code commun à l'appli et à l'extension |
| `Config/` | Clés ajoutées aux Info.plist générés, droits (trousseau partagé) |
| `scripts/build-icons.swift` | Génère l'icône en couches et l'image Top Shelf à partir du logo d'`app-tv/` |
| `scripts/build-fonts.py` | Copie les polices d'`app-tv/` avec des noms utilisables sur tvOS |
| `scripts/export-rows.py` | Exporte le registre des rangées d'`app-tv/` vers `MovixTV/Resources/rows.json` |
| `scripts/export-keywords.py` | Exporte les mots-clés du CinéGraph du site vers `MovixTV/Resources/keywords.json` |
| `scripts/embed-tmdb-key.sh` | Étape de build : intègre la clé TMDB du site à l'appli compilée |
| `scripts/sync-extract.sh` | Recopie l'hôte JavaScript de l'extraction depuis `app-tv/` (le userscript vient directement de `userscript/`) |
| `scripts/check-strings.py` | Vérifie que chaque texte a sa traduction anglaise (après un build) |

## Polices

Bricolage Grotesque et Instrument Sans, sous licence SIL Open Font License
1.1, reprises d'`app-tv/` et renommées par `scripts/build-fonts.py`
(fontTools requis). Atkinson Hyperlegible, Lexend et OpenDyslexic (sous-titres),
sous la même licence, sont copiées sans modification.

## Code tiers

[quickjs-ng](https://github.com/quickjs-ng/quickjs), sous licence MIT, est
inclus sans modification dans [`QuickJS/`](QuickJS/README.md).
