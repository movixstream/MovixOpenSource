# Données fictives

Lance le site en local avec un catalogue inventé : ni clé TMDB ni API nécessaires. Sert à tester la navigation, y compris depuis un téléphone sur le même Wi-Fi. Le build de production et `npm run dev` ne changent pas.

## Lancer

```bash
npx vite --config tools/mock/vite.config.ts
```

Sur le téléphone, ouvrir l'adresse « Network » du réseau Wi-Fi affichée par Vite (`http://<IP du PC>:3000`). Windows demande une fois d'autoriser Node.js dans le pare-feu (réseau privé). Autre port : variable `PORT`.

Le serveur est visible de tout le réseau : ne le lancer que sur un Wi-Fi de confiance. Il ne sert que le site ; `.env`, les clés, `app/` et `API/` sont refusés.

Un bandeau « Données fictives » reste affiché en bas à gauche.

## Ce qui est simulé

| Simulé | Non simulé (404) |
|---|---|
| Accueil, catalogues, fiches film, série, personne et collection, saisons, recherche | Compte, profils, historique, synchronisation |
| Affiches et images (SVG générés) | Autres sources du lecteur et extraction |
| Lecteur des films et des épisodes : la vidéo de test, en MP4 direct | Lecteur des animes |

Les routes non simulées répondent 404 et sont notées une fois dans le terminal (`[mock] non simulé : …`). Les quelques identifiants TMDB réels écrits en dur dans l'accueil (sélection de l'équipe, sagas) reçoivent un élément inventé.

## Vidéo de test

Tous les films et épisodes lisent `media/big-buck-bunny-360p-10s.mp4` : 10 s de *Big Buck Bunny*, H.264 en 360p, sans son, lisible sur iPhone.

Big Buck Bunny, (c) copyright 2008, Blender Foundation | www.bigbuckbunny.org. Licence [Creative Commons Attribution 3.0](https://creativecommons.org/licenses/by/3.0/). Extrait de [test-videos.co.uk](https://test-videos.co.uk/bigbuckbunny/mp4-h264).

## Tester une branche

Fusionner la branche dans une branche locale qui contient cet outil, puis lancer la commande :

```bash
git switch -c test/ma-branche main
git merge ma-branche
```

## Vérifier sans téléphone

Serveur lancé, un Chrome ou Edge sans fenêtre, réglé comme un iPhone, parcourt l'accueil, les catalogues, une fiche film, une fiche série, la recherche, puis le lecteur d'un film et d'un épisode :

```bash
node tools/mock/smoke.browser.mjs http://localhost:3000
```

Il échoue sur une exception, une page sans image, une route TMDB non simulée, une vidéo qui n'avance pas ou un contrôle du lecteur sans effet (lecture, pause, progression). Le plein écran n'y est qu'indicatif : Chrome sans fenêtre le refuse toujours. `SMOKE_SHOTS=<dossier>` garde une capture par page.

## Code

| Fichier | Rôle |
|---|---|
| `vite.config.ts` | Config du dépôt plus le plugin |
| `plugin.mjs` | Variables fictives, réécriture des hôtes TMDB, réponses sous `/__mock/`, bandeau |
| `catalog.mjs` | Catalogue inventé (graine fixe) |
| `tmdb.mjs` | Réponses au format TMDB v3 |
| `images.mjs` | Images SVG |
| `mainApi.mjs` | API principale et proxy : liens vers la vidéo de test |
| `media/` | Vidéo de test |
| `smoke.browser.mjs` | Vérification sans fenêtre |

Tests : `node --test "tools/mock/*.test.mjs"`.
