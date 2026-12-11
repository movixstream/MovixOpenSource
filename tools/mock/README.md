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
| Affiches et images (SVG générés) | Lecteur et sources |

Les routes non simulées répondent 404 et sont notées une fois dans le terminal (`[mock] non simulé : …`). Les quelques identifiants TMDB réels écrits en dur dans l'accueil (sélection de l'équipe, sagas) reçoivent un élément inventé.

## Tester une branche

Fusionner la branche dans une branche locale qui contient cet outil, puis lancer la commande :

```bash
git switch -c test/ma-branche main
git merge ma-branche
```

## Vérifier sans téléphone

Serveur lancé, un Chrome ou Edge sans fenêtre, réglé comme un iPhone, parcourt l'accueil, les catalogues, une fiche film, une fiche série et la recherche :

```bash
node tools/mock/smoke.browser.mjs http://localhost:3000
```

Il échoue sur une exception, une page sans image ou une route TMDB non simulée. `SMOKE_SHOTS=<dossier>` garde une capture par page.

## Code

| Fichier | Rôle |
|---|---|
| `vite.config.ts` | Config du dépôt plus le plugin |
| `plugin.mjs` | Variables fictives, réécriture des hôtes TMDB, réponses sous `/__mock/`, bandeau |
| `catalog.mjs` | Catalogue inventé (graine fixe) |
| `tmdb.mjs` | Réponses au format TMDB v3 |
| `images.mjs` | Images SVG |
| `mainApi.mjs` | API principale et proxy |
| `smoke.browser.mjs` | Vérification sans fenêtre |

Tests : `node --test "tools/mock/*.test.mjs"`.
