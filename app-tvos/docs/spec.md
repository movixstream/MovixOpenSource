# Movix Apple TV native : spécification

Date : 2027-01-02. Statut : phases 0 à 5 et 7 faites ; mêmes fonctions que
l'appli Android TV, hors lecteur web et écran de veille.
Notes techniques détaillées : [recherche.md](recherche.md). Modèle : la
[spécification Android TV](../../app-tv/docs/spec.md) et sa
[maquette](../../app-tv/maquette/). Comptes, VIP et synchronisation :
[backend-compte.md](../../app-tv/docs/backend-compte.md) d'Android TV, valable
tel quel (s'y ajoutent le code parental, les votes et les dates de sortie).

## 1. But

Une appli tvOS **100 % native**, sœur de `app-tv/` : mêmes écrans, mêmes
sources, même compte Movix. Elle se pilote à la télécommande Siri, lit les
vidéos dans le lecteur du système et s'installe avec atvloadly ou Xcode
([README](../README.md#installer-sur-une-apple-tv)).

Hors périmètre : iPhone, iPad, Mac, App Store et TestFlight.

## 2. Contraintes globales

- Swift 6, SwiftUI, AVKit. Isolation `MainActor` par défaut, types de données
  `nonisolated` et `Sendable`. Aucune dépendance externe.
- tvOS 17 minimum (Apple TV HD et toutes les Apple TV 4K). Paquet
  `com.movix.tvos`, extension `com.movix.tvos.topshelf`.
- Langues : français (par défaut) et anglais, dans un seul
  `Localizable.xcstrings` ; la CI refuse un texte sans traduction.
- Une seule `URLSession` pour toute l'appli. Aucun `Origin` ni `Referer` vers
  la Main API.
- Clé TMDB : celle du site, intégrée au build comme sur Android
  (`scripts/embed-tmdb-key.sh`), jamais écrite dans le dépôt. Une clé saisie
  dans les réglages passe devant.
- Projet Xcode à dossiers synchronisés : un fichier ajouté à `MovixTV/` ou aux
  tests est compilé sans toucher au projet.
- Identité visuelle de la maquette : fond `#0A0A0A`, texte `#F4F4F0`, rouge
  `#DC2626` (couleur d'accent réglable), Bricolage Grotesque et Instrument
  Sans, logo [M]. Le focus d'une carte = crochets rouges et léger zoom.
- Textes en français avec accents, tutoiement, phrases courtes.

Ce que tvOS change par rapport à Android TV :

| Sujet | Android TV | Apple TV | Conséquence |
| --- | --- | --- | --- |
| Page web | WebView | **aucune WebView** | Pas de mode embed (phase 6 supprimée) ; bandes-annonces par le HLS de YouTube |
| Lecteur | Media3 ExoPlayer | AVPlayer : HLS, MP4, AAC, AC-3, E-AC-3 | MKV et DTS : source marquée illisible |
| JavaScript | QuickJS | JavaScriptCore, sans JIT ; QuickJS pour le bac à sable | Même userscript, autre hôte |
| Réseau | OkHttp, curl-impersonate | URLSession | Empreinte TLS de Safari ; certains hébergeurs refusent |
| Secrets | Android Keystore | Trousseau | Partagé avec le Top Shelf par un groupe de trousseau |
| Stockage | DataStore | Bibliothèque en JSON dans Caches, réglages dans UserDefaults | tvOS peut vider le cache : la synchro du compte est essentielle |
| Installation | APK et mise à jour dans l'appli | atvloadly, qui renouvelle la signature, ou Xcode, à refaire tous les 7 jours avec une équipe gratuite | L'appli **signale** une nouvelle version, sans l'installer |

## 3. Écrans (maquette)

1. **Accueil** : rail d'icônes à gauche (Recherche, Accueil, Films, Séries,
   Animés, Explorer, TV en direct, WatchParty, À voir, Réglages), bannière qui suit la carte sélectionnée avec
   la bande-annonce muette du titre, rangées « Reprendre », plateformes, recommandations du profil,
   titres et sagas, dans l'ordre choisi dans les réglages.
2. **Films, Séries, Animés** : rangées de la liste commune
   `src/data/rows.json` ; rangées d'anime-sama sur Animés. En haut,
   une barre de genres remplace les rangées par la grille du genre choisi.
3. **Fiche** : titre, infos, résumé, boutons Reprendre / À voir / Favori /
   Vu / Listes / J'aime / Je n'aime pas / Bande-annonce, saisons, épisodes avec vignette, vu et
   progression, bandes-annonces et bonus, distribution, titres similaires. Appui long sur un épisode :
   le marquer vu, avec ceux d'avant ou avec sa saison.
4. **Acteur** : photo, biographie, films et séries avec le rôle.
5. **Recherche** : écran de recherche du système (clavier et dictée),
   suggestions et recherches récentes sous le clavier, grille de résultats.
   Au-dessus des films, s'il y en a : les sagas, puis les personnes.
6. **Lecteur** : celui du système (barre de lecture, ±10 s, pistes audio,
   vitesse), avec les menus Sous-titres, Qualité d'image, Source et Épisodes et les boutons
   « Passer l'intro » et « Épisode suivant ». Les choix du site pour passer
   l'intro (rien, bouton ou saut automatique, type par type) sont suivis.
7. **Connexion** : code à 5 caractères + QR, bouton « Utiliser une clé VIP ».
8. **Qui regarde ?** : choix du profil ; « Gérer les profils » pour créer,
   modifier (avatar, nom, limite d'âge) ou supprimer ; « Ne plus demander au
   lancement ».
9. **Réglages** : les sections à gauche, le contenu de celle qui a le focus à
   droite ; compte, mode enfant, apparence, sous-titres, accueil, menu
   de gauche, lecture, clé VIP, clé TMDB, langue, mise à jour, à propos :
   l'ordre et les noms d'Android TV et LG.
10. **Bande-annonce** : vidéo YouTube plein écran dans le lecteur du système.
11. **Mise à jour** : fenêtre « Nouvelle version » avec les notes FR/EN et un
    QR vers la page d'installation, sans téléchargement.
12. **Top Shelf** : rangée « Reprendre » en haut de l'écran d'accueil de
    l'Apple TV quand l'icône Movix a le focus.

**À voir** réunit, en onglets, les trois états d'un titre (À voir, En cours,
Vu ; un seul à la fois, le serveur tient la règle), les Favoris et les listes
perso (créer, renommer, supprimer).

**Explorer** mène au Top 10 des membres, aux sagas (films vus, prochain à
voir), au calendrier des trente prochains jours, au tirage au hasard et à la
grille filtrée ; plateformes, genres et origines y ouvrent la grille déjà
réglée. Les choix d'un filtre s'ouvrent en rangée sous les filtres.

**TV en direct** : listes de `/api/livetv`. Les serveurs et qualités d'une même
chaîne sont réunis ; muet ou coupé, un serveur laisse la place au suivant.
Restent sur le site les listes qui n'ont qu'un lecteur web. Masquée pour un
profil limité en âge. Ces flux sont en HTTP simple sur des adresses IP : l'exception
réseau de `Config/Info.plist` ne couvre qu'elles, les domaines restent en HTTPS.

**France TV** n'est pas repris : ses vidéos sont protégées (DRM), dans un format qu'AVPlayer ne lit pas.

**Alertes** : posées par appui long sur un épisode à venir, ou depuis la fiche d'un film pas encore sorti, au format du site.
tvOS n'affiche pas de notification : l'appli montre un bandeau à l'ouverture.

**Anti-spoiler** : masque titre, image et résumé des épisodes pas encore vus,
sur la fiche et dans le menu du lecteur ; réglage partagé avec le site.

Appui long sur une carte : lire tout de suite, ranger dans une liste, marquer
vu ; sur une carte « Reprendre » : voir la fiche, les mêmes listes, retirer de
« Reprendre ».

**WatchParty** (menu de gauche) : entrer dans un salon du site par son code,
ou dans un salon public. En ouvrir un se fait depuis la barre de lecture
(« Regarder ensemble »), qui affiche le code et un QR. Chacun lit sa propre
source du titre, seule la position est commune. Tout passe par ce menu :
réactions, message, commandes, réglages ; les messages reçus passent un instant
sur l'image. En Fluide et en Synchro, un invité sans les commandes met en pause
pour lui seul ; après une coupure, il garde sa place et peut « Rejoindre » le
salon. En Synchro, le salon attend un lecteur en retard ; qui commande peut « Ne
plus attendre ». Règles communes à toutes les applis :
`tests/fixtures/watchparty-tv.json` et `watchpartySyncPolicy.json`. Un minuteur ou un vote de pause
se lance sur le site ; l'Apple TV peut voter et annuler la pause. Masquée pour
un profil limité.

**DNS chiffré** (Paramètres > Lecture) : l'appli passe par 1.1.1.1 et garde le DNS
du réseau tant que celui-ci ne répond pas (`Data/Net/EncryptedDns.swift`).
AVPlayer n'en profite pas : une source qu'il ne joint pas est reprise par le relais.

**CinéGraph** (Explorer, fiche, artiste) suit les règles du site
(`Data/Tmdb/CineGraph.swift`) : une rangée par raison, à sa couleur, et « Pourquoi
c'est là ? » pour repartir d'un titre. Absent pour un profil limité.

## 4. Phases

Ordre suivi : 0 → 1 → 4 → 2 → 5 → 3 → 3 bis → 7. Le compte passe avant le
lecteur, car le stockage local peut disparaître. Chaque phase touchant au
lecteur ou à l'extraction commence par une source de chaque type lue de bout
en bout.

### Phase 0 : projet
Projet Xcode, thème, polices reprises d'Android (`scripts/build-fonts.py`),
icône en couches et image Top Shelf générées depuis le logo
(`scripts/build-icons.swift`), CI sur simulateur (`.github/workflows/tvos.yml`).

### Phase 1 : socle et catalogue
Rail, accueil, Films / Séries / Animés, fiche, recherche, À voir et
progression locales, réglages. Les rangées viennent de `src/data/rows.json`,
la liste commune à toutes les applis.
- Focus : un seul `@FocusState` à la racine (rail ou élément principal de
  l'écran). Sans lui, tvOS donne le focus au rail, en haut à gauche ; il est
  aussi rendu au contenu quand un écran plein (« Qui regarde ? », liaison,
  avis de version) se ferme.
- Recherche : `UISearchContainerViewController` plutôt que `.searchable`, dont
  le clavier restait hors de portée du rail. Les parcours à la télécommande
  sont vérifiés par `MovixTVUITests`.
- Suggestions IMDb pendant la saisie, comme Android, montrées dans les
  suggestions natives du clavier avec les recherches récentes du profil.

### Phase 2 : lecteur et sources serveur (VIP)
- `AVPlayerViewController` : barre de lecture, pistes audio et sous-titres
  intégrés au flux, Siri Remote. Menus ajoutés : Source, Sous-titres,
  Épisodes ; vitesse par les `speeds` du système.
- Sources lues sans extraction : MiamMiam (VoltaFlux), Vodix, SwiftFlux
  (phase 5), et avec une clé VIP celles que le serveur relaie (Bravo,
  Purstream, KissKH).
- Relais HTTP local (`MovixTV/Player/`) pour les en-têtes par hôte, le
  déballage des segments PNG+TS et les sous-titres externes. Sans écran HDR,
  les flux 2160p passent après les autres.
- Sous-titres externes (source, Shegu, OpenSubtitles) lus par l'appli et
  dessinés au-dessus de l'image, au style choisi dans les réglages.
- Sous-titres externes : décalage de −10 à +10 s, choisi d'un geste (le menu
  du lecteur se ferme après chaque choix), et traduction par les mêmes
  services que le site, en commençant par les répliques à venir.
- « Qualité d'image » : définition à ne pas dépasser, quand le flux en a
  plusieurs. L'amélioration du son et de l'image du site n'est pas reprise :
  AVPlayer n'y donne pas accès sur un flux HLS. tvOS a ses propres réglages
  de dialogues dans le menu audio.
- Préférences par profil relié, au format d'Android : langue audio, version
  préférée, sous-titres selon la version, épisode suivant automatique. S'y
  ajoute le choix de la source au lancement : auto, meilleure ou plus basse.
- Qualité maximale propre à la télé, commune aux profils : les sources plus
  grandes passent en dernier et l'image du flux est bornée ; une définition
  choisie dans le lecteur l'emporte.
- Épisode suivant automatique coupé : sa carte reste à l'écran jusqu'au choix.
  Sans épisode suivant, la vidéo se ferme.
- Son et sous-titres d'office : règle commune (`src/utils/autoTracks.ts`). Les
  sous-titres intégrés au flux restent au menu du système et n'y entrent pas.
- « Vérifier la qualité » : sonde la playlist ou l'en-tête MP4 de chaque
  source, trois à la fois, et affiche la qualité réelle. La même mesure,
  bornée à 4 s, choisit la source lancée, comme Android.
- Une source qui ne démarre pas en 45 s ou se coupe laisse la place à la
  suivante, à la même position. L'attente reste affichée jusqu'à la
  première image.
- Après une veille ou un passage en arrière-plan, la même source repart à
  la même position : ce qui casse pendant l'absence ne compte pas. Un film
  mis en pause avant de partir reste en pause au retour.
- Sources anime-sama des titres d'animation (`AnimeSources`), avec la
  numérotation de TMDB. Une série connue d'anime-sama s'ouvre en mode anime :
  ses saisons et épisodes remplacent ceux de TMDB, le bouton « Mode animés »
  de la fiche revient à ceux de TMDB.
- Si rien n'est lisible, l'écran « Aucune source lisible » propose le site
  par QR code.

### Phase 3 : extraction sur la télé (userscript)
- Le userscript est celui du dépôt (`userscript/movix.user.js`), embarqué par
  le projet Xcode sans copie ; `host.js` et `polyfills.js` sont ceux d'Android
  TV, recopiés par `scripts/sync-extract.sh`. Le tout tourne dans
  JavaScriptCore au lieu de QuickJS. `UserscriptPatcher` retouche le script au
  chargement : QuickJS natif, pas de contrôle du domaine de la page, pas de
  limite de 3 s par lien.
- Les scripts des pages d'hébergeurs (Fsvid, Vidzy) tournent à part, dans un
  QuickJS embarqué (`ScriptSandbox`), bornés en temps, en mémoire et en pile.
- Même ordre qu'Android : seuls les lecteurs que le userscript reconnaît sont
  gardés ; sans source serveur lisible, ils sont extraits trois à la fois et
  le premier qui marche est lancé ; les autres s'extraient pendant la lecture
  et rejoignent le menu « Source », marqués « ne répond pas » en cas d'échec.
- Limites connues : pas de zstd, AES-GCM avec étiquette de 128 bits seulement.

### Phase 3 bis : adresse Movix et avis de mise à jour
- Adresse de l'API : même recherche qu'Android (rentry, `address.json`,
  domaines de secours) ; les domaines sont sondés en parallèle et le premier
  de la liste qui répond est gardé. Un domaine qui redirige vers un autre
  compte comme une panne : la redirection n'est pas suivie.
- Écart avec Android : ces pages ne sont pas signées, donc elles ne font
  qu'ordonner les domaines connus de l'appli (`ApiHostResolver.officialDomains`).
  Un autre domaine n'est utilisé, avec le jeton et la clé VIP, qu'une fois
  accepté à l'écran.
- `app-tvos/version.json`, lu sur la branche principale : au lancement puis
  une fois par jour, un avis signale une version plus récente. Rien ne
  s'installe depuis l'appli.

### Phase 4 : compte, code de liaison, VIP et synchronisation
- Mêmes routes qu'Android ; `deviceName` du type « Apple TV salon ».
- Le compte (jeton compris) est dans le Trousseau ; les derniers profils
  connus dans UserDefaults.
- La file d'envoi de la synchro est rangée avec la bibliothèque : si tvOS
  vide le cache, les deux disparaissent ensemble, et le tirage suivant
  rapatrie tout du compte sans rien effacer sur le serveur. L'envoi au passage
  en arrière-plan demande un délai au système.
- La file garde la dernière valeur connue du serveur pour chaque clé : seuls
  les ajouts et les retraits partent, et les listes fusionnent sans perdre ce
  que le site a changé entre-temps.
- Une déconnexion envoie ce qui attend, puis efface de la télé l'historique et
  les listes, jamais du compte. Une télé jamais reliée réunit sa bibliothèque à
  celle du compte.
- Écart avec Android : la clé VIP est retirée de la télé avec le compte
  (déconnexion ou session supprimée sur le site). Elle reste dans le compte et
  revient quand la télé y est reliée.
- « Reprendre » vient de `GET /api/history/continue`, complétée par ce que la
  télé a lu depuis ; sans réponse complète, elle est calculée sur la télé.
- Restriction d'âge : mêmes règles qu'Android (`AgeRules`, `KidCatalog`,
  cache des âges), appliquées à chaque liste, à la recherche, à « Reprendre »,
  à la page « À voir », à la fiche, à la filmographie et au Top Shelf.
- Profils : création, modification et suppression avec les règles de
  `API/Mainapi/routes/profiles.js` (5 profils au plus, ni le profil en cours
  ni le dernier supprimables) ; avatars du site dans `avatars.json`.
- « Retirer de « Reprendre » » appelle
  `DELETE /api/history/continue/:type/:id` et garde le retrait sur la télé
  jusqu'à la prochaine lecture du titre.
- Mode enfant dans les réglages : restriction du profil relié (enregistrée sur
  le serveur), ou réglage gardé sur la télé sans compte.
- Code parental à 4 chiffres, facultatif, aux mêmes règles que les autres
  applis (`tests/fixtures/README.md`) : celui du compte relié, sinon celui de
  la télé. Serveur muet : le dernier code donné suffit pour accepter une
  nouvelle adresse de Movix.

### Phase 5 : SwiftFlux sur la télé
`POST /api/swiftflow/tv/mp4/resolve`, comme Android ; le MP4 passe par le
relais local pour son `Referer`.

### Phase 6 : embed
Supprimée : pas de WebView sur tvOS.

### Phase 7 : finition
- Top Shelf : extension `MovixTVTopShelf`, rangée « Reprendre » du profil en
  cours, écrite par l'appli quand elle passe en arrière-plan. Elle passe par
  un groupe de trousseau partagé : les équipes gratuites n'ont pas droit aux
  App Groups. Sans liste, l'image fixe de l'appli.
- Liens `movix://title/<movie|tv>/<id>` (fiche) et
  `movix://play/<movie|tv>/<id>[/<saison>/<épisode>]` (lecture).
- Réglages repris d'Android avec les mêmes clés : style des sous-titres,
  couleur d'accent, rangées de l'accueil, entrées du menu.
- Fiche d'un acteur et rangée « Distribution », avec les règles de rôle
  d'Android (pas de talk-shows, d'images d'archive ni de narration seule).
- Bandes-annonces : vidéos YouTube de TMDB (bande-annonce dans la langue de
  l'appli d'abord), lues par AVPlayer grâce au manifeste HLS de l'API
  « player » de YouTube ; plein écran depuis la fiche, muettes dans le
  bandeau de l'accueil (réglable).
- Pas de publication : chacun signe l'appli avec son compte Apple, par atvloadly
  ou Xcode.

## 5. Données locales

Même format que le site et l'appli Android, pour que la synchronisation soit
une simple copie :
- `progress_{movieId}` et `progress_tv_{tvId}_s{S}_e{E}` →
  `{position, duration, timestamp}` (secondes, ISO 8601).
- `watchlist_movie`, `watchlist_tv` → `[{id, type, title, poster_path, addedAt}]`.
- `favorite_movie`, `favorites_tv`, `watched_movie`, `watched_tv` → même forme.
- `watched_episodes_tv_{id}` → `{"S1E1": true}`. Une série dans `watched_tv` a
  tous ses épisodes diffusés vus, et inversement (règles de `watchMarks.ts`).
- `custom_lists` → `[{id, name, items: [{id, type, title, poster_path, addedAt}], createdAt}]`.

Stockage : bibliothèque en JSON dans Caches, lue une fois au démarrage.
Réglages dans UserDefaults, avec les clés d'Android quand le réglage existe
des deux côtés (`movix_tv_playback`, `movix_tv_subtitle_style`,
`movix_tv_accent`, `movix_tv_home_rows`, `movix_tv_rail_hidden`,
`movix_tv_banner_video`…), suffixées par compte et profil quand elles en
dépendent. Compte et jeton dans le Trousseau.
