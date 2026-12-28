# Movix Apple TV native : notes de recherche (2026-12-27)

Base de la [spécification](spec.md). Ce que l'Apple TV permet ou non, et les
choix qui en découlent. Le contrat du backend est celui d'Android TV :
[notes de recherche](../../app-tv/docs/recherche.md) et
[comptes et synchronisation](../../app-tv/docs/backend-compte.md).

## Choix de fond

- Appli **100 % native** : Swift, SwiftUI, AVKit. Aucun code repris du site ni
  d'Android ; les règles métier sont portées une à une depuis le Kotlin
  (sélection des sources, restriction d'âge, synchro, préférences).
- **Pas de WebView sur tvOS** : ni moteur caché pour le userscript, ni page
  embed, ni lecteur YouTube intégré. Le userscript tourne dans
  JavaScriptCore ; la phase 6 (embed, souris, bloqueur) est abandonnée.
- **Pas de distribution hors App Store** : pas d'équivalent de l'APK. On
  installe avec Xcode ; l'appli peut seulement signaler une nouvelle version.
- Cible : tvOS 17 ou plus, Apple TV HD et toutes les Apple TV 4K.

## Lecteur

- `AVPlayerViewController` plutôt qu'un lecteur maison : télécommande Siri,
  barre de lecture, pistes et « À l'écran » sans code. Les ajouts passent par
  `transportBarCustomMenuItems` (Source, Sous-titres, Épisodes),
  `contextualActions` (Passer l'intro, Épisode suivant) et `speeds`.
- Formats : HLS, MP4, AAC, AC-3, E-AC-3. Pas de MKV ni de DTS : ces sources
  sont marquées « illisible sur cette télé » au lieu d'échouer en silence.
- AVPlayer n'a pas de `DataSource` à brancher comme Media3. Un **relais HTTP
  local** dans l'appli joue ce rôle : en-têtes par hôte, déballage des
  segments PNG+TS, réécriture des playlists, sous-titres externes.
- Langue audio préférée : `setMediaSelectionCriteria` sur le lecteur ; un
  changement de piste fait par l'utilisateur est observé et retenu.
- Sous-titres externes dessinés par l'appli dans `contentOverlayView`, pour
  appliquer le style choisi (police, taille, fond, contour, position).

## Extraction locale (userscript)

- JavaScriptCore remplace QuickJS. Sur l'Apple TV il tourne **sans JIT** :
  assez rapide pour le userscript, pas pour du WebAssembly lourd.
- Le bac à sable des scripts de pages d'hébergeurs utilise, lui, un QuickJS
  compilé dans l'appli. JavaScriptCore n'a aucune API publique pour arrêter un
  script ni borner sa mémoire : la limite de temps est une fonction privée, et
  un fil abandonné occupe un cœur sans fin. QuickJS fait les deux, et c'est
  l'API que le userscript attend.
- Les fichiers `movix.user.js`, `host.js` et `polyfills.js` sont ceux
  d'Android, recopiés tels quels ; les retouches au chargement sont les mêmes
  (`UserscriptPatcher`).
- Réseau : `URLSession` présente l'empreinte TLS de Safari, sans équivalent à
  curl-impersonate. Certains hébergeurs refusent ; ils sont marqués « ne
  répond pas » dans le menu Source.
- Manquent par rapport à Android : zstd, AES-GCM avec étiquette autre que
  128 bits.

## Bandes-annonces sans WebView

- L'API interne « player » de YouTube, appelée avec l'identité du client
  visionOS et un `visitorData` frais, rend un **manifeste HLS** (H.264
  jusqu'en 1080p) sans jeton ni signature à déchiffrer. AVPlayer le lit tel
  quel ; c'est le même procédé que `YouTubeClient.kt` d'Android.
- Les adresses rendues sont liées à l'adresse IP : l'appel doit partir de la
  télé, pas d'un serveur.
- Le repli d'Android (vidéo et audio MP4 séparés) ne marche pas avec AVPlayer :
  le CDN refuse les plages ouvertes. Si YouTube retire ce HLS, il faudra un
  relais qui découpe les requêtes.

## Compte, stockage et Top Shelf

- Jeton du compte dans le Trousseau ; réglages dans UserDefaults ;
  bibliothèque en JSON dans Caches, que tvOS peut vider : la synchro avec le
  compte est la vraie sauvegarde.
- Les **équipes de développement gratuites n'ont pas droit aux App Groups**.
  L'appli et l'extension Top Shelf partagent donc leurs données par un
  **groupe de trousseau**, permis à ces équipes.
- L'extension Top Shelf doit être du type `app-extension` (point d'entrée
  `_NSExtensionMain`), comme le modèle de Xcode. L'ancien type
  `tv-app-extension` (`_TVExtensionMain`) quitte dès son lancement, sans
  message ni rapport de plantage : tvOS garde alors l'image fixe.
- tvOS ne relit le Top Shelf que si on le prévient
  (`topShelfContentDidChange`) : l'appli le fait à chaque passage en
  arrière-plan.

## Focus et télécommande (pièges)

- Sans indication, tvOS donne le focus à l'élément le plus en haut à gauche,
  le rail. Un seul `@FocusState` à la racine désigne l'élément principal de
  chaque écran, et le reprend quand un écran plein se ferme.
- `.searchable` laisse le clavier hors de portée du rail, et aucune API ne
  permet de viser le clavier du système (`searchFocused` n'existe pas sur
  tvOS). La recherche utilise `UISearchContainerViewController` ; choisie dans
  le rail, l'entrée est recréée hors d'atteinte un instant pour que le système
  donne le focus au clavier. Avant tvOS 27, ce contrôleur doit être l'enfant
  d'un contrôleur ordinaire : rendu tel quel à SwiftUI, son clavier et ses
  résultats sont invisibles du moteur de focus.
- Les tests de parcours à la télécommande (`XCUIRemote`) ne voient pas le
  clavier du système : ils vérifient où le focus *n'est pas*.

## Pile retenue

| Besoin | Choix |
| --- | --- |
| Interface | SwiftUI, quelques vues UIKit (recherche, lecteur) |
| Lecteur | AVKit `AVPlayerViewController` + relais HTTP local |
| JavaScript | JavaScriptCore ; QuickJS embarqué pour le bac à sable |
| Réseau | Une seule `URLSession` |
| Tests | Swift Testing (unitaires), XCUITest (télécommande) |
| Dépendances | Aucune à installer ; quickjs-ng inclus dans le dépôt |
