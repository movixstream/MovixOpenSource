# QuickJS

Moteur JavaScript du bac à sable de l'extraction : le script des pages
d'hébergeurs y tourne sous limite de temps, de mémoire et de pile.

- `quickjs-amalgam.c`, `quickjs.h`, `LICENSE` :
  [quickjs-ng](https://github.com/quickjs-ng/quickjs) v0.19.0 (MIT), tels
  quels, depuis `quickjs-amalgam.zip`
  (SHA-256 `755a7a2f1c432402e31d7b7e903be09ce30d73a3be6ed4c9f219e1c0621946c7`).
  Compilés sans leur module `libc` : ni fichiers, ni réseau.
- `MovixQuickJS.h`, `MovixQuickJS.c` : ce que l'appli en utilise, importé
  en Swift par `import MovixQuickJS`.

Mise à jour : remplacer les trois fichiers par ceux de la nouvelle version,
puis la version et la somme ci-dessus.
