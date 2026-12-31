# Règles communes à toutes les applis

Le site, Android TV, Apple TV et LG doivent se comporter pareil. Chaque règle est décrite ici une fois et vérifiée par des cas partagés, dans ce dossier.

Le site et LG partagent le même code. Kotlin et Swift réécrivent la règle et jouent les mêmes cas.

## Synchronisation

Cas partagés : `synchro.json`. Code du site et de LG : `src/utils/syncOps.ts`.

- Une appli envoie seulement ce qui a changé, jamais une liste entière qui effacerait l'ajout d'un autre appareil.
- Un envoi raté est gardé, puis renvoyé avant les suivants. Un refus définitif du serveur n'est pas renvoyé.
- Titre ouvert sur deux appareils : la dernière ouverture gagne.
- Titre retiré ailleurs : il ne revient pas.
- Profil entièrement vide reçu du serveur : les reprises de l'appareil sont gardées.
- « Historique désactivé » vient du compte. Les télés le suivent, sans le modifier.

## « Vu » et reprise

Cas partagés : `vu.json`. Code du site et de LG : `src/utils/watchProgress.ts`. Épisode suivant de LG : `API/Mainapi/utils/historyRules.js`.

- Un titre est « Vu » au début du générique de fin, à 95 % ou à la fin réelle. Jamais sous 60 secondes, ni quand l'historique est désactivé.
- Le marquage se fait une seule fois, au passage du seuil : un « Vu » retiré ne revient pas tout seul.
- La coche suit les marques seules, pas la position de lecture.
- La position n'est pas enregistrée dans les 30 premières ni les 30 dernières secondes. Un titre fini est enregistré à sa durée.
- La fiche d'une série propose le dernier épisode regardé. S'il est fini, elle propose le suivant, saison suivante comprise, seulement s'il est déjà diffusé.

## « Vu » à la main, « Reprendre » et anti-spoil

Cas partagés : `vu-manuel.json`. Code du site et de LG : `src/components/profile/watchMarks.ts`.

- Une série est vue quand tous ses épisodes diffusés le sont. La marquer marque ces épisodes ; la démarquer les démarque.
- Un épisode pas encore diffusé ne peut pas être marqué.
- Un titre retiré de « Reprendre » revient s'il est regardé à nouveau.
- L'anti-spoil est éteint au départ. Allumé, il masque seulement les épisodes pas encore vus.

## Favoris et listes

Cas partagés : `listes.json`.

- Mêmes clés que le site : favoris, « Ma liste », « Déjà vus » et listes perso suivent le profil.
- Le dernier ajouté est en tête. Un titre déjà présent est retiré.
- Une liste perso modifiée sur deux appareils garde les titres des deux.
- Un nom vide ne crée pas et ne renomme pas de liste.
- Une saga ouvre sa collection. Elle n'a pas d'âge : elle est masquée pour un profil limité.

## TV en direct

Cas partagés : `tv-direct.json`. Code du site et de LG : `src/utils/vavooChannelGroups.ts`.

- Les serveurs d'une même chaîne sont réunis en une seule carte. Les chaînes avec un logo sont en tête.
- Les rencontres demandent une clé VIP.
- Un serveur sans image laisse la place au suivant.
- Les chaînes n'ont pas d'âge : la page est masquée pour un profil limité.

## WatchParty

Cas partagés : `watchparty-tv.json` (télés) et `watchpartySyncPolicy.json` (site, serveur et télés).

- Chacun lit sa propre source : le salon ne partage que la position, la pause et la vitesse.
- Pause ou saut refusé quand on n'a pas les commandes : le lecteur revient sur le salon. Une pause reste personnelle.
- Fluide : sous 5 s d'écart, la vitesse corrige. Au-delà, la télé ne saute pas : elle dit l'écart et propose « Rejoindre ». Elle saute seule pour se placer (arrivée, autre vidéo, reconnexion) ou suivre le saut de quelqu'un.
- Classique : règle du site, `classicSyncThreshold`. L'invité se replace au-delà de 1,5 s en lecture et de 0,5 s à l'arrêt, sans correction de vitesse.
- L'hôte change d'épisode : les autres ouvrent le même. Un invité ne passe pas à l'épisode suivant tout seul.
- Un flux qui demande des en-têtes, ou lié à l'appareil, n'est pas proposé aux autres.
- Un salon réunit des inconnus : les télés masquent la WatchParty pour un profil limité, et quittent le salon si la limite arrive en cours de route.
- Restent sur le site : exclure quelqu'un, reprendre les commandes, le minuteur et le vote de pause.

## Explorer

Cas partagés : `explorer.json`.

- Grille filtrée : les notes demandent assez de votes, et « Plus récents » s'arrête à aujourd'hui.
- Passer des films aux séries garde les filtres. Un genre sans équivalent est retiré.
- Saga : films dans l'ordre de sortie. Seule la marque « Vu » compte. Le prochain à voir est le premier film sorti et pas encore vu.
- Calendrier : 30 jours, un titre une seule fois, les titres suivis en tête de chaque jour.
- Alertes d'épisode : même clé et même format que le site. Une alerte passée est retirée.
- Toutes les pages suivent la limite d'âge du profil.
