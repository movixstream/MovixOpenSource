# Movix Apple TV : spécification

Date : 2026-12-27. Statut : phases 0 à 5 et 7 faites, parité avec Android TV hors écran de veille.
Modèle : la spécification Android TV, [../../app-tv/docs/spec.md](../../app-tv/docs/spec.md),
et sa maquette [../../app-tv/maquette/](../../app-tv/maquette/). Ce document ne
reprend que ce qui change sur Apple TV ; le reste (écrans, données, routes
serveur) est identique.

## 1. But

Une appli tvOS **100 % native**, sœur de `app-tv/` : mêmes écrans, mêmes
sources, même compte Movix. Elle se pilote à la télécommande Siri et lit les
vidéos dans le lecteur du système.

Hors périmètre : iPhone, iPad, Mac, App Store.

## 2. Contraintes propres à tvOS

| Sujet | Android TV | Apple TV | Conséquence |
| --- | --- | --- | --- |
| Page web | WebView | **aucune WebView sur tvOS** | Pas de mode embed (phase 6 supprimée) ; bandes-annonces par le HLS de YouTube |
| Lecteur | Media3 ExoPlayer | AVPlayer : HLS, MP4, AAC, AC-3, E-AC-3 | MKV et DTS : lecteur de secours ou message clair |
| JavaScript | QuickJS | JavaScriptCore | Même userscript, autre hôte |
| Réseau | OkHttp, curl-impersonate | URLSession | Empreinte TLS de Safari ; certains hébergeurs à revoir |
| Secrets | Android Keystore | Trousseau (Keychain) | |
| Stockage | DataStore | Bibliothèque en JSON dans Caches, réglages dans UserDefaults | tvOS peut vider le cache : la synchro du compte est essentielle |
| Installation | APK et mise à jour dans l'appli | Xcode | L'appli **signale** une nouvelle version, sans l'installer |

## 3. Choix techniques

- Swift 6, SwiftUI, isolation `MainActor` par défaut. tvOS 17 minimum
  (Apple TV HD et toutes les Apple TV 4K).
- Paquet `com.movix.tvos`. Langues : français (par défaut) et anglais, dans un
  catalogue `Localizable.xcstrings`.
- Une seule `URLSession` pour toute l'appli. Aucun `Origin` ni `Referer` vers
  la Main API.
- Clé TMDB : celle du site (déjà publique dans son JavaScript), intégrée au
  build par `scripts/embed-tmdb-key.sh` comme sur Android, jamais écrite dans
  le dépôt. Une clé saisie dans les réglages passe devant.
- Projet Xcode à dossiers synchronisés : un fichier ajouté à `MovixTV/` ou
  `MovixTVTests/` est compilé sans toucher au projet.
- Identité visuelle de la maquette : fond `#0A0A0A`, texte `#F4F4F0`, rouge
  `#DC2626`, Bricolage Grotesque et Instrument Sans, logo [M]. Le focus d'une
  carte garde les crochets rouges et le léger zoom ; l'effet de survol de tvOS
  peut s'y ajouter.

## 4. Écrans

Ceux de la spécification Android, avec ces différences :

| Écran | Changement sur Apple TV |
| --- | --- |
| Recherche | Clavier et dictée du système |
| Lecteur | Glisser ou cliquer à gauche/droite = ±10 s, clic central = pause ; infos « À l'écran » du système |
| Réglages du lecteur | Pas de choix « Format » propre au lecteur web |
| Embed avec souris | Supprimé ; remplacé par l'écran « Aucune source lisible sur Apple TV » avec un QR vers le site |
| Mise à jour | Fenêtre « Nouvelle version » avec les notes et la marche à suivre, sans téléchargement |

## 5. Phases

Ordre conseillé : 0 → 1 → 4 → 2 → 5 → 3 → 3 bis → 7. Le compte passe avant le
lecteur, car le stockage local peut disparaître.

| Phase | Contenu | Différence avec Android TV |
| --- | --- | --- |
| 0 | Projet Xcode, thème, polices, logo, CI | — |
| 1 | Socle et catalogue : rail, accueil, Films/Séries/Animés, fiche, recherche, Ma liste, progression, réglages | Icônes en couches et image du haut d'écran |
| 2 | Lecteur et sources serveur (VIP) | Proxy HTTP local dans l'appli pour les en-têtes par hôte, le déballage PNG+TS et les sous-titres externes |
| 3 | Extraction sur la télé : `movix.user.js` sans modification | JavaScriptCore au lieu de QuickJS ; empreinte réseau de Safari |
| 3 bis | Adresse Movix et avis de mise à jour | `app-tvos/version.json`, sans installation dans l'appli |
| 4 | Compte : code de liaison, profils, VIP, synchro `/api/sync` | Aucune route nouvelle ; `deviceName` du type « Apple TV salon » |
| 5 | SwiftFlux : `POST /api/swiftflow/tv/mp4/resolve`, MP4 lu directement | — |
| 6 | Embed | Supprimée |
| 7 | Finition : Top Shelf « Reprendre », liens `movix://`, traductions | Pas de publication : installation par Xcode, comme l'appli iPhone |

Chaque phase commence par un petit prototype quand elle touche au lecteur ou à
l'extraction : une source de chaque type lue de bout en bout avant l'écran
complet.

## 6. Phase 1 : ce qui diffère d'Android TV

- Rangées : `MovixTV/Resources/rows.json`, exporté du registre Kotlin par
  `scripts/export-rows.py`. Android reste la référence ; la CI vérifie que
  l'export est à jour.
- Absent pour l'instant, à reprendre avec la phase indiquée :
  - suggestions IMDb de la recherche, ordre personnalisé des rangées de
    l'accueil, écran d'un acteur ;
  - bande-annonce : pas de lecteur YouTube sans WebView, à revoir avec le
    lecteur (phase 2).
- Focus : un seul `@FocusState` à la racine (rail ou élément principal de
  l'écran). Sans lui, tvOS donne le focus au rail, en haut à gauche.
- Recherche : écran de recherche du système (`UISearchContainerViewController`)
  plutôt que `.searchable`, dont le clavier restait hors de portée du rail.
  Les parcours à la télécommande sont vérifiés par `MovixTVUITests`.

## 7. Phase 4 : ce qui diffère d'Android TV

- Adresse de l'API : même recherche qu'Android (rentry, `address.json`,
  domaines de secours), avancée de la phase 3 bis. Les domaines sont sondés en
  parallèle ; le premier de la liste qui répond est gardé.
- Le compte (jeton compris) est dans le Trousseau ; les derniers profils
  connus dans UserDefaults.
- La file d'envoi de la synchro est rangée avec la bibliothèque : si tvOS vide
  le cache, les deux disparaissent ensemble, et le tirage suivant rapatrie tout
  du compte sans rien effacer sur le serveur. L'envoi au passage en
  arrière-plan demande un délai au système.
- Restriction d'âge des profils : mêmes règles qu'Android (`AgeRules`,
  `KidCatalog`, cache des âges), appliquées par le catalogue à chaque liste,
  à la recherche, à « Reprendre », à Ma liste et à la fiche.
- « Qui regarde ? » permet de choisir un profil ; créer, modifier ou supprimer
  un profil reste sur le site pour l'instant.
- Mode enfant dans les réglages : restriction du profil relié (enregistrée sur
  le serveur), ou réglage gardé sur la télé sans compte.

## 8. Phase 2 : ce qui diffère d'Android TV

- Lecteur du système (`AVPlayerViewController`) : barre de lecture, pistes
  audio et sous-titres intégrés au flux, Siri Remote. Le menu « Source » et
  les boutons « Passer l'intro » et « Épisode suivant » y sont ajoutés.
- Sources lues sans extraction : MiamMiam (VoltaFlux), Vodix (par le relais
  local), SwiftFlux (phase 5, MP4 par le relais pour son Referer), et avec une
  clé VIP celles que le serveur relaie (Bravo, Purstream, KissKH). Les
  lecteurs embed passent par la phase 3 ; si rien ne marche, l'écran
  « Aucune source lisible » propose le site par QR code.
- Relais HTTP local (`MovixTV/Player/`) pour les en-têtes par hôte et le
  déballage des segments. Sans écran HDR, les flux 2160p passent après les
  autres.
- Sous-titres externes (ceux de la source, Shegu, OpenSubtitles) : lus par
  l'appli et dessinés au-dessus de l'image, choisis dans le menu
  « Sous-titres » ; français d'office pour une VOSTFR.
- Clé VIP : saisie dans les réglages, partagée avec le profil du compte comme
  sur Android.
- L'écran de liaison propose aussi « Utiliser une clé VIP », sans compte.

## 9. Phase 3 : ce qui diffère d'Android TV

- `movix.user.js`, `host.js` et `polyfills.js` sont ceux d'Android TV,
  recopiés par `scripts/sync-extract.sh`, et tournent dans JavaScriptCore
  (sans JIT sur l'Apple TV) au lieu de QuickJS. Même ordre qu'Android : seuls
  les lecteurs que le userscript reconnaît sont gardés ; sans source serveur
  lisible, ils sont extraits trois à la fois, le premier qui marche est lancé ;
  les autres s'extraient pendant la lecture et rejoignent le menu « Source ».
- Les flux extraits passent par le relais local pour leurs en-têtes.
- Limites connues : pas de zstd, AES-GCM avec étiquette de 128 bits seulement.

## 10. Phase 3 bis : ce qui diffère d'Android TV

- `app-tvos/version.json`, lu sur la branche principale du dépôt : au
  lancement puis une fois par jour, un avis signale une nouvelle version avec
  un QR code vers la page d'installation. Rien ne s'installe depuis l'appli.
- Rangées du catalogue d'anime-sama sur la page Animés, filtrées comme les
  autres pour un profil limité.

## 11. Phase 7 : finition

- Top Shelf : extension `MovixTVTopShelf`, rangée « Reprendre » du profil en
  cours (restriction d'âge comprise), écrite par l'appli quand elle passe en
  arrière-plan. Elle passe par un groupe de trousseau partagé : les équipes de
  développement gratuites n'ont pas droit aux App Groups. Sans liste, l'image
  fixe de l'appli.
- Liens `movix://title/<movie|tv>/<id>` (fiche) et
  `movix://play/<movie|tv>/<id>[/<saison>/<épisode>]` (lecture).
- Pas de publication (App Store, TestFlight) : chacun installe l'appli avec
  Xcode et sa propre équipe.
- L'extension est du type `app-extension` (point d'entrée `_NSExtensionMain`),
  comme le modèle de Xcode ; l'ancien type `tv-app-extension` quitte aussitôt.

Repris ensuite d'Android TV, avec les mêmes clés UserDefaults :

| Sujet | Apple TV |
| --- | --- |
| Préférences de lecture | Langue audio, version, sous-titres selon la version, par profil relié |
| Style des sous-titres | Taille, couleur, police (dont OpenDyslexic), fond, contour, position |
| Lecteur | Vitesse (`speeds` d'AVPlayerViewController), menu « Épisodes », « Vérifier la qualité », état de chaque lecteur extrait dans « Source » |
| Accueil et menu | Ordre et masquage des rangées, entrées du rail cachées, couleur d'accent |
| Écrans | Fiche d'un acteur, rangée « Distribution », recherches récentes et suggestions IMDb dans les suggestions natives du clavier |
| Profils | Création, modification, suppression avec les règles de `routes/profiles.js` ; avatars du site (`avatars.json`) |
| Bandes-annonces | API « player » de YouTube avec l'identité VISIONOS : manifeste HLS lu par AVPlayer, sans WebView ; plein écran depuis la fiche, muette dans le bandeau |

## 12. Données locales

Même format que le site et l'appli Android, pour que la synchronisation soit
une simple copie : `progress_*`, `watchlist_movie`, `watchlist_tv`,
`watched_episodes_tv_*` (voir la section 5 de la spécification Android).
