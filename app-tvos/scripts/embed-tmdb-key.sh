#!/bin/sh
# Étape de build Xcode : intègre la clé TMDB du site à l'appli compilée,
# comme app-tv/app/build.gradle.kts le fait pour Android. La clé est déjà
# publique dans le JavaScript du site ; elle n'est jamais écrite dans le dépôt,
# seulement dans l'Info.plist du produit (clé MovixTMDBKey).
#
# Ordre : variable MOVIX_TMDB_KEY, puis VITE_TMDB_API_KEY du .env à la racine
# du dépôt. Une clé saisie dans les réglages de l'appli reste prioritaire.
set -eu

clean() {
  printf '%s' "$1" | tr -d '\r' | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}

key="$(clean "${MOVIX_TMDB_KEY:-}")"
env_file="${SRCROOT}/../.env"
if [ -z "$key" ] && [ -f "$env_file" ]; then
  key="$(clean "$(grep -E '^[[:space:]]*VITE_TMDB_API_KEY=' "$env_file" | head -n 1 | cut -d= -f2-)")"
fi

case "$key" in
  *[!A-Za-z0-9]*)
    echo "error: Clé TMDB illisible (lettres et chiffres attendus)."
    exit 1
    ;;
esac

plist="${TARGET_BUILD_DIR}/${INFOPLIST_PATH}"

if [ -z "$key" ]; then
  # Une version diffusée sans clé afficherait « Ajoute ta clé TMDB » à tout le monde.
  if [ "${ACTION:-build}" = "install" ]; then
    echo "error: Clé TMDB absente : renseigne VITE_TMDB_API_KEY dans ../.env (ou MOVIX_TMDB_KEY) avant une archive."
    exit 1
  fi
  if [ "${CONFIGURATION:-}" = "Release" ]; then
    echo "warning: Clé TMDB absente : l'appli demandera une clé dans ses réglages."
  fi
  /usr/libexec/PlistBuddy -c "Delete :MovixTMDBKey" "$plist" >/dev/null 2>&1 || true
  exit 0
fi

/usr/libexec/PlistBuddy -c "Set :MovixTMDBKey $key" "$plist" >/dev/null 2>&1 \
  || /usr/libexec/PlistBuddy -c "Add :MovixTMDBKey string $key" "$plist"
echo "Clé TMDB intégrée à l'appli."
