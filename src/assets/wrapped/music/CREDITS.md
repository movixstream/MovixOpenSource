# Musiques des ambiances du Wrapped

Une boucle par ambiance (`<ambiance>.mp3`), avec sa fiche de lecture (`<ambiance>.json` : titre, tempo, début de chaque mesure) pour caler les révélations sur la musique.

**Œuvres du commerce, tous droits réservés.** Extraits téléchargés depuis YouTube (audio officiel de l'artiste, de son label ou de la chaîne « Topic ») à la demande du propriétaire du projet. La licence YouTube standard ne donne aucun droit de copie ni de diffusion : sans licence des ayants droit, une demande de retrait (DMCA) reste possible. Ce dossier reste dans le dépôt privé et ne part jamais dans MovixOpenSource ; sans lui, chaque ambiance reprend la musique CC0 `../wrapped-score.mp3`. Les artistes et labels cités ne sont pas associés à Movix et aucun soutien de leur part n'est revendiqué.

Pages consultées et fichiers téléchargés le 3 décembre 2026, avec yt-dlp (format 251 : Opus 48 kHz stéréo, environ 130 à 150 kbit/s).

## Méthode commune

Pour chaque morceau : un seul extrait continu, coupé sur des mesures entières, 10 ms avant l'attaque du temps fort, sans changement de hauteur ni étirement. La reprise de la boucle est cousue par un fondu enchaîné de 10 ms (la fin du fichier rejoint son début sans saut). Normalisation par gain fixe à −16 LUFS intégrés (mesure BS.1770), crête vraie sous −2 dBTP avant encodage ; sur deux morceaux, un limiteur léger passe d'abord sur la boucle prolongée en cercle, pour que le début et la fin restent identiques. Encodage MP3 128 kbit/s CBR, 48 kHz stéréo, avec en-tête LAME (le décodeur retire le délai et le bourrage : durée exacte à l'échantillon près). Aucun son ajouté. Les mesures ci-dessous sont faites sur le MP3 décodé.

## Électrique : `electric.mp3`

Extrait de **Derezzed (From "TRON: Legacy"/Score)**, de **Daft Punk**, *TRON: Legacy* (bande originale, 2010).

- Page YouTube : https://www.youtube.com/watch?v=a7Wask21bew (chaîne « Daft Punk »)
- Droits affichés : ℗ 2010 Walt Disney Records
- Licence : licence YouTube standard, tous droits réservés (https://www.youtube.com/static?template=terms)

**Adaptation.** Partie principale après l'introduction (mesures 17 à 48), là où la réécoute YouTube culmine (0:33). Extrait de 0:32,695 à 1:36,695 de l'enregistrement : 32 mesures à 120 BPM. Mesures du MP3 décodé : 64,000 s (3 072 000 échantillons), −16,00 LUFS intégrés, −4,03 dBTP, 1 024 896 octets. Premier temps fort à 0,014 s.

SHA-256 de la source : `9e19d42a8b2dbf5c4cd8d24612c882affc2889f7448e98ad5280249fe063a2cd`.

SHA-256 de l'extrait : `db89df7cc4d18ddc6b1cfed0aa142fdbfd1dbe311f86d0eaa952a790d38a4b64`.

## Frisson : `thrill.mp3`

Extrait de **Stranger Things (Extended)**, de **Kyle Dixon & Michael Stein**, *Stranger Things, Vol. 2* (bande originale de la série, 2016), version longue du générique.

- Page YouTube : https://www.youtube.com/watch?v=pCfpTK0IB-w (chaîne « Kyle Dixon & Michael Stein - Topic »)
- Droits affichés : ℗ 2016 Lakeshore Records
- Licence : licence YouTube standard, tous droits réservés (https://www.youtube.com/static?template=terms)

**Adaptation.** Thème principal (mesures 33 à 60 de la version longue), autour du pic de réécoute (1:57–2:02). Extrait de 1:34,262 à 2:54,262 de l'enregistrement : 28 mesures à 84 BPM. Mesures du MP3 décodé : 80,000 s (3 840 000 échantillons), −16,00 LUFS intégrés, −3,11 dBTP, 1 281 024 octets. Premier temps fort à 0,013 s.

SHA-256 de la source : `40f66f99486fea0a01f2cfaef5b22d371ac13b3523c6e6c88e2a170bbb17eb45`.

SHA-256 de l'extrait : `7b3b2594fedac803be27dd33d71e21cd0b7a4bf14b76a3e56bd343d0cf4f1323`.

## Adrénaline : `rush.mp3`

Extrait de **Danger Zone (From "Top Gun" Original Soundtrack)**, de **Kenny Loggins**, *Top Gun* (bande originale, 1986).

- Page YouTube : https://www.youtube.com/watch?v=7PWsIld-QoU (chaîne « Kenny Loggins »)
- Droits affichés : ℗ 1986 Columbia Records, a division of Sony Music Entertainment
- Licence : licence YouTube standard, tous droits réservés (https://www.youtube.com/static?template=terms)

**Adaptation.** Du premier refrain « Highway to the danger zone » jusqu'au refrain suivant (mesures 37 à 80). Extrait de 0:56,345 à 2:03,459 de l'enregistrement : 44 mesures à 157,3 BPM. Mesures du MP3 décodé : 67,114 s (3 221 462 échantillons), −16,00 LUFS intégrés, −4,89 dBTP, 1 074 816 octets. Premier temps fort à 0,011 s.

SHA-256 de la source : `00a2570430e6bdc5fa88f0b280b7863358d0eb610be3106deaba9443c2240b3e`.

SHA-256 de l'extrait : `51c848c6139950520736539c289794c6e74fdad48a6327c87438a3b9aaa3ca14`.

## Cœur : `heart.mp3`

Extrait de **Comptine d'un autre été, l'après-midi**, de **Yann Tiersen**, *Le Fabuleux Destin d'Amélie Poulain* (bande originale du film, 2001 ; édition 2021).

- Page YouTube : https://www.youtube.com/watch?v=znfYwABeSZ0 (chaîne « Yann Tiersen »)
- Droits affichés : ℗ Distribution exclusive Warner Music France / ADA France, ℗ 2021 UGC Images
- Licence : licence YouTube standard, tous droits réservés (https://www.youtube.com/static?template=terms)

**Adaptation.** De l'entrée de la mélodie (0:10) jusqu'à la fin de la phrase calme (1:19). Extrait de 0:09,806 à 1:18,957 de l'enregistrement : 28 mesures (7 phrases de 4 mesures), piano joué librement : environ 97 BPM en moyenne. Limiteur léger avant la normalisation. Mesures du MP3 décodé : 69,151 s (3 319 248 échantillons), −16,01 LUFS intégrés, −2,02 dBTP, 1 107 456 octets. Premier temps fort à 0,025 s.

SHA-256 de la source : `d41300efaa8a359b285baf9e745c991e4f597ab0ccb0ae78d9f98eb5f58c151d`.

SHA-256 de l'extrait : `46c7711f33d078dc4c0a6e74178fa562fe4e4bb0d5c0649d67c19899735dc7fc`.

## Cosmos : `cosmos.mp3`

Extrait de **Cornfield Chase**, de **Hans Zimmer**, *Interstellar* (bande originale du film, 2014).

- Page YouTube : https://www.youtube.com/watch?v=7GlsxNI4LVI (chaîne « Hans Zimmer »)
- Droits affichés : ℗ 2014 Warner Bros. Entertainment Inc.
- Licence : licence YouTube standard, tous droits réservés (https://www.youtube.com/static?template=terms)

**Adaptation.** De l'entrée de l'orgue (0:42, moment le plus réécouté) jusqu'au milieu du final (1:46). Extrait de 0:42,424 à 1:46,207 de l'enregistrement : 17 cycles d'accords de 6 noires, orgue sans grille stricte : environ 96 BPM en moyenne. Limiteur léger avant la normalisation. Mesures du MP3 décodé : 63,783 s (3 061 584 échantillons), −16,01 LUFS intégrés, −2,31 dBTP, 1 021 440 octets. Premier temps fort à 0,025 s.

SHA-256 de la source : `a25a66efe0db0713c43198be9fedb7ce6f3a869a55dc47050291d6d2edb1743e`.

SHA-256 de l'extrait : `05a2cb656daab2726c1fb7a0742a15a0697a35e0193eb25944d224a63e77dfdd`.

## Néon : `neon.mp3`

Extrait de **Tank!**, de **Seatbelts, Yoko Kanno**, *Cowboy Bebop* (bande originale de la série, 1998).

- Page YouTube : https://www.youtube.com/watch?v=UFFa0QoHWvE (chaîne « SEATBELTS - Topic »)
- Droits affichés : ℗ 1998 SUNRISE Music
- Licence : licence YouTube standard, tous droits réservés (https://www.youtube.com/static?template=terms)

**Adaptation.** Thème des cuivres (0:25) joué deux fois avec son pont ; la boucle revient sur le thème (mesures 15 à 46). Extrait de 0:25,335 à 1:21,007 de l'enregistrement : 32 mesures, groupe joué en direct : environ 138 BPM en moyenne. Mesures du MP3 décodé : 55,672 s (2 672 268 échantillons), −16,00 LUFS intégrés, −3,81 dBTP, 891 648 octets. Premier temps fort à 0,016 s.

SHA-256 de la source : `5e24f8c654b5c703275f2fe46cd84da23e40c5f127cae7d90ae3e042a6fecbda`.

SHA-256 de l'extrait : `acec5284d1b11c869c490e7c9ff0f15c276559c91e868dc4c7f41916dbaf0297`.

## Soleil : `sun.mp3`

Extrait de **Happy (From "Despicable Me 2")**, de **Pharrell Williams**, *G I R L* (2014), titre écrit pour *Moi, moche et méchant 2* (2013).

- Page YouTube : https://www.youtube.com/watch?v=dJqxQzxLbHM (chaîne « Pharrell Williams »)
- Droits affichés : ℗ 2013 Back Lot Music, under exclusive license to Columbia Records, a Division of Sony Music Entertainment
- Licence : licence YouTube standard, tous droits réservés (https://www.youtube.com/static?template=terms)

**Adaptation.** Deux refrains « Because I'm happy » et le pont (mesures 82 à 121). Extrait de 2:01,794 à 3:01,794 de l'enregistrement : 40 mesures à 160 BPM. Mesures du MP3 décodé : 60,000 s (2 880 000 échantillons), −16,00 LUFS intégrés, −6,79 dBTP, 960 768 octets. Premier temps fort à 0,014 s.

SHA-256 de la source : `ce80ac4bb43ad4946f3c86284d8664b063d87cc6e208a262ba17d2a52e1267db`.

SHA-256 de l'extrait : `f1db2ade629c206a800d577fa58b962633a934401e6f67dbe868dc3222ff77d0`.

## Nuit : `night.mp3`

Extrait de **Nightcall**, de **Kavinsky**, single *Nightcall* (2010), repris dans la bande originale du film *Drive* (2011).

- Page YouTube : https://www.youtube.com/watch?v=MV_3Dpw-BRY (chaîne « Record Makers », vidéo « Kavinsky - Nightcall (Drive Original Movie Soundtrack) (Official Audio) »)
- Droits affichés : ℗ 2010 Record Makers (ligne affichée sur la piste officielle de la chaîne KAVINSKY ; la vidéo utilisée, « Official Audio » de la chaîne du label, n'affiche pas de ℗)
- Licence : licence YouTube standard, tous droits réservés (https://www.youtube.com/static?template=terms)

**Adaptation.** Du premier refrain jusqu'au deuxième (mesures 27 à 58). Extrait de 1:10,745 à 2:35,141 de l'enregistrement : 32 mesures à 91 BPM. Mesures du MP3 décodé : 84,396 s (4 050 994 échantillons), −16,01 LUFS intégrés, −6,17 dBTP, 1 351 296 octets. Premier temps fort à 0,011 s.

SHA-256 de la source : `93435911f66ee8d9f1194569efaef2747bd26eababf655940eb6e0e1c642632c`.

SHA-256 de l'extrait : `9b98ac262367ce224a5d872aaa6c00b9bbbc437e911021221ec283425925f67f`.
