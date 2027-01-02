# Movix pour LG webOS

Appli Movix pour les télés LG (webOS TV 5 et plus), pensée pour la
télécommande : catalogue, recherche, Explorer, fiches, vote, animes, TV en direct, lecteur, WatchParty,
À voir, compte, profils, mode enfant et code parental facultatif.

Elle a deux parties :

| Partie | Dossier | Rôle |
|---|---|---|
| Interface | `src/app/` | Écrans et lecteur (Preact, hls.js) |
| Service | `src/service/` | Tourne sur la télé : sources, extraction des lecteurs, relais vidéo |

Les textes, les polices et les scripts d'extraction viennent de
[`app-tv/`](../app-tv/README.md), l'appli Android TV.

## Construire

Il faut Node 22 ou plus.

```bash
npm install
npm run package
```

Le paquet `.ipk` sort dans `dist/`. La clé TMDB vient de `VITE_TMDB_API_KEY`
dans le `.env` à la racine du dépôt, ou de la variable `MOVIX_TMDB_KEY`.

| Commande | Effet |
|---|---|
| `npm run dev` | Reconstruit à chaque changement |
| `npm run typecheck` | Vérifie les types |
| `npm test` | Lance les tests |

## Essayer sur un ordinateur

1. `npm run build`, puis `node dist/dev/service.js` pour lancer le service.
2. Ouvre `dist/app/index.html` dans un navigateur basé sur Chromium. Les
   flèches, Entrée et Échap remplacent la télécommande.

## Installer sur une télé

Le paquet prêt à installer est [`movix-webos.ipk`](movix-webos.ipk).

| Télé | Méthode |
|---|---|
| Root, avec [Homebrew Channel](https://github.com/webosbrew/webos-homebrew-channel) | Ajoute la télé dans [Dev Manager](https://github.com/webosbrew/dev-manager-desktop) sur un ordinateur, puis installe le `.ipk` depuis l'onglet des applis |
| Sans root | Active le mode développeur de la télé et enregistre-la avec `npx ares-setup-device` |

Les deux acceptent aussi la ligne de commande :

```bash
npx ares-install --device <nom> movix-webos.ipk
```

En mode développeur, LG retire l'appli quand la session expire ; une télé root
la garde.

## Mises à jour

L'appli lit [`version.json`](version.json) dans ce dépôt et prévient quand une
version plus récente existe. Pour publier : augmenter la version dans
`package.json`, et la même avec ses notes dans `version.json`.

## Code parental oublié

Télé reliée à un compte : choisis-en un nouveau sur le site Movix, dans « Gérer
les profils ».

Télé sans compte : désinstalle l'appli puis réinstalle-la, le code part avec ses
données.

## Pas encore là

La recherche vocale et l'installation d'une mise à jour depuis l'appli.
