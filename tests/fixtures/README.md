# Règles communes à toutes les applis

Le site, Android TV, Apple TV et LG doivent se comporter pareil. Chaque règle est décrite ici une fois et vérifiée par des cas partagés, dans ce dossier.

Le site et LG partagent le même code. Kotlin et Swift réécrivent la règle et jouent les mêmes cas.

## Synchronisation

Cas partagés : `synchro.json` et `refus.json`. Code du site et de LG : `src/utils/syncOps.ts`.

- Une appli envoie seulement ce qui a changé, jamais une liste entière qui effacerait l'ajout d'un autre appareil.
- Un envoi raté est gardé, puis renvoyé avant les suivants. Un refus définitif du serveur (400, 403, 404, 413…) est abandonné. Une panne passagère, jamais.
- Titre ouvert sur deux appareils : la dernière ouverture gagne.
- Titre retiré ailleurs : il ne revient pas.
- Se déconnecter d'une télé envoie d'abord ce qui attend, puis efface l'historique et les listes de la télé, jamais du compte (`deconnexion.json`).
- Profil entièrement vide reçu du serveur : les reprises de l'appareil sont gardées.
- « Historique désactivé » vient du compte. Les télés le suivent, sans le modifier.

## Choix de la source

Cas partagés : `sources.json`. Code du site et de LG : `src/utils/qualityRule.ts`.

- La version préférée passe avant la qualité. Une source sans langue annoncée passe après les versions voulues.
- Dans une même version : d'abord les sources sous la qualité maximale, puis celles de hauteur inconnue, puis celles au-dessus (la plus basse d'abord), enfin les liens muets ou illisibles.
- « Auto », « Meilleure qualité » et « Plus basse qualité » s'enregistrent `manual`, `best` et `lowest`.
- En « Auto », le site suit l'ordre des sources choisi ; les télés prennent d'abord une source en 720p ou plus.
- La qualité maximale (sans limite, 1080p, 720p, 480p) est propre à l'appareil et n'est jamais synchronisée. Elle borne aussi l'image d'un flux à plusieurs définitions. Un choix fait dans le lecteur l'emporte.
