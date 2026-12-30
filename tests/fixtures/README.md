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

## « Vu » et reprise

Cas partagés : `vu.json`. Code du site et de LG : `src/utils/watchProgress.ts`. Épisode suivant de LG : `API/Mainapi/utils/historyRules.js`.

- Un titre est « Vu » au début du générique de fin, à 95 % ou à la fin réelle. Jamais sous 60 secondes, ni quand l'historique est désactivé.
- Le marquage se fait une seule fois, au passage du seuil : un « Vu » retiré ne revient pas tout seul.
- La coche suit les marques seules, pas la position de lecture.
- La position n'est pas enregistrée dans les 30 premières ni les 30 dernières secondes. Un titre fini est enregistré à sa durée.
- « Reprendre » montre la rangée du serveur, avec seulement ce que l'appareil a changé depuis : un titre retiré ailleurs ne revient pas. Historique désactivé : rien, même sans réseau (`reprendre.json`).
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
- Sans les commandes, une pause est personnelle. En Fluide, un saut aussi, et la lecture reprend où elle était ; en Synchro, un saut est annulé et la lecture revient sur le salon. Salon en pause : la lecture attend le salon, un second appui annule.
- Fluide : l'écart se rattrape à 3 % de vitesse, jamais par un saut ; dès 5 s, « Rejoindre » est proposé.
- Synchro : 5 % de vitesse. À 1 s de retard, le salon attend ; à 1 s d'avance, le lecteur attend sur place.
- Une vidéo saute seulement pour se placer (arrivée, autre vidéo) ou suivre le saut de quelqu'un.
- Coupure de plus de 5 s : en Fluide, la personne reprend où elle était ; en Synchro, le salon l'attend, et qui commande peut choisir « Ne plus attendre ». « Quitter » ne fait attendre personne.
- Classique : règle du site, `classicSyncThreshold`. L'invité se replace au-delà de 1,5 s en lecture et de 0,5 s à l'arrêt, sans correction de vitesse.
- L'hôte change d'épisode : les autres ouvrent le même. Un invité ne passe pas à l'épisode suivant tout seul.
- Un flux qui demande des en-têtes, ou lié à l'appareil, n'est pas proposé aux autres.
- Un salon réunit des inconnus : les télés masquent la WatchParty pour un profil limité, et quittent le salon si la limite arrive en cours de route.
- Restent sur le site : exclure quelqu'un, reprendre les commandes, le minuteur et le vote de pause.
