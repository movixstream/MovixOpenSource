#!/bin/sh
# Recopie dans l'appli Apple TV l'hôte JavaScript de l'extraction, depuis
# app-tv (référence). Le userscript, lui, n'est pas copié : le projet Xcode
# embarque directement userscript/movix.user.js. Usage, depuis app-tvos/ :
#   sh scripts/sync-extract.sh
set -eu
here=$(cd "$(dirname "$0")/.." && pwd)
src="$here/../app-tv"
dest="$here/MovixTV/Resources/Extract"
mkdir -p "$dest"
cp "$src/extractor/src/main/resources/movix-extract/host.js" "$dest/host.js"
cp "$src/extractor/src/main/resources/movix-extract/polyfills.js" "$dest/polyfills.js"
echo "extraction à jour dans $dest"
