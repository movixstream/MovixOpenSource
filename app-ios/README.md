# Movix iOS (Natif SwiftUI)

Application iOS **100 % native** (Swift / SwiftUI / AVPlayer), sur le modèle d’[`app-tv/`](../app-tv/README.md) : sans React Native ni miroir navigateur.

## Ce qui est inclus (V1)

- **Catalogue TMDB natif** : Accueil (carrousel bannière, Reprendre, rangées), Explorer (Films, Séries, Animés), grilles paginées (« Voir plus »), recherche temps réel.
- **Fiches détaillées** : synopsis, notes, genres, bande-annonce, saisons & épisodes (avec progression et statut vu), casting et filmographie.
- **Sources serveur & VIP** : résolution dynamique du domaine API (`rentry.co/movix` → `address.json`), appels parallèles à la Main API (`?resolve=1` + `x-access-key`), Vodix (PoW SHA-256), anime-sama et KissKH.
- **Lecteur vidéo natif (`AVPlayer`) + Proxy local** : réécriture HLS, conversion SRT → WebVTT, déballage PNG+TS (`PngWrappedMpegTs`), rotation des en-têtes hôte (`MediaProxyServer`), PiP et AirPlay natifs.
- **Réglages & Bibliothèque locale** : clé VIP, clé TMDB, version préférée (VF / VOSTFR / VO), DNS-over-HTTPS 1.1.1.1 (`NEDNSSettingsManager`), Ma liste et reprise persistées localement.

## Limites connues de cette V1

- **Sources sans clé VIP** : l’extracteur JS local (`JavaScriptCore` pour `userscript/movix.user.js`) et le lecteur web de secours n’étant pas encore portés, seuls les flux directs (Vodix, KissKH, MP4 directs) fonctionnent sans clé VIP.
- **Compte / Sync / Chromecast** : le stockage est local pour le moment (synchronisation `/api/sync` et Cast à brancher ensuite).

## Compiler sur macOS

Prérequis : Xcode 16+ et [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`).

```bash
cd app-ios
xcodegen generate
open Movix.xcodeproj
```

Pour intégrer une clé TMDB au build (sinon elle se saisit dans **Réglages** dans l’appli) :

```bash
MOVIX_TMDB_KEY=ta_cle_tmdb xcodebuild build -project Movix.xcodeproj -scheme Movix -destination 'generic/platform=iOS'
```

## Build CI & Sideloading

Le workflow [`.github/workflows/ios-native.yml`](../.github/workflows/ios-native.yml) génère le projet Xcode, exécute les tests `MovixTests` sur simulateur iPhone et produit `Movix-unsigned.ipa` (à signer via SideStore / AltStore, identifiant `com.movix.app`).
