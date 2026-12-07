# Données fictives

Lance le site en local avec un catalogue inventé : ni clé TMDB ni API nécessaires. Sert à tester la navigation, y compris depuis un téléphone sur le même Wi-Fi. Le build de production et `npm run dev` ne changent pas.

## Lancer

```bash
npx vite --config tools/mock/vite.config.ts
```

Sur le téléphone, ouvrir l'adresse « Network » du réseau Wi-Fi affichée par Vite (`http://<IP du PC>:3000`). Windows demande une fois d'autoriser Node.js dans le pare-feu (réseau privé). Autre port : variable `PORT`.

Un bandeau « Données fictives » reste affiché en bas à gauche.

## Ce qui est simulé

| Simulé | Non simulé (404) |
|---|---|
| Accueil, catalogues, fiches film, série, personne et collection, saisons, recherche | Compte, profils, historique, synchronisation |
| Affiches et images (SVG générés) | Lecteur et sources |

Les routes non simulées répondent 404 et sont notées une fois dans le terminal (`[mock] non simulé : …`).

## Tester une branche

Fusionner la branche dans une branche locale qui contient cet outil, puis lancer la commande :

```bash
git switch -c test/ma-branche main
git merge ma-branche
```

## Code

| Fichier | Rôle |
|---|---|
| `vite.config.ts` | Config du dépôt plus le plugin |
| `plugin.mjs` | Variables fictives, réécriture des hôtes TMDB, réponses sous `/__mock/`, bandeau |
| `catalog.mjs` | Catalogue inventé (graine fixe) |
| `tmdb.mjs` | Réponses au format TMDB v3 |
| `images.mjs` | Images SVG |
| `mainApi.mjs` | API principale et proxy |

Tests : `node --test "tools/mock/*.test.mjs"`.
