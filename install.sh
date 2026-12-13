#!/bin/sh
# Kopiuje mody, layout i skróty z repozytorium do katalogu herdr-app.
# Pliki, które się różnią, najpierw trafiają do data/herdr-app-mods-backup/<znacznik czasu>/.
# Użycie: ./install.sh [--dry-run]   Katalog docelowy: $HERDR_APP_HOME (domyślnie ~/.config/herdr-app).
set -eu
. "$(dirname "$0")/files.sh"

dry=""
[ "${1:-}" = "--dry-run" ] && dry="--dry-run"
backup="$target/data/herdr-app-mods-backup/$(date +%Y%m%d-%H%M%S)"

revive="$target/mods/revive"
if [ ! -e "$revive" ] && [ ! -L "$revive" ]; then
  revive_version=v0.14.4
  echo "Revive $revive_version: instalacja z GitHub do $revive"
  if [ -z "$dry" ]; then
    stage=$(mktemp -d "$target/.revive-install.XXXXXX")
    trap 'rm -rf -- "$stage"' EXIT
    trap 'exit 1' HUP INT TERM
    git clone --quiet --depth 1 --branch "$revive_version" \
      https://github.com/dmazlum/herdr-revive.git "$stage/source"
    cp "$stage/source/LICENSE" "$stage/source/mods/revive/"
    mkdir -p "$target/mods"
    mv -nT -- "$stage/source/mods/revive" "$revive"
  fi
fi

for m in $MODS; do
  # Symlink z wcześniejszej wersji skryptu: zastąp go katalogiem (hot reload nie śledzi symlinków).
  if [ -L "$target/mods/$m" ] && [ -z "$dry" ]; then rm "$target/mods/$m"; fi
  # shellcheck disable=SC2086
  rsync -a --itemize-changes --checksum --delete $dry $EXCLUDES \
    --backup --backup-dir="$backup/mods/$m" \
    "$repo/mods/$m/" "$target/mods/$m/"
done
for f in $FILES; do
  if [ -L "$target/$f" ] && [ -z "$dry" ]; then rm "$target/$f"; fi
  [ -n "$dry" ] || mkdir -p "$(dirname "$target/$f")"
  # shellcheck disable=SC2086
  rsync -a --itemize-changes --checksum $dry \
    --backup --backup-dir="$backup/$(dirname "$f")" \
    "$repo/$f" "$target/$f"
done
[ ! -d "$backup" ] || echo "Kopie zastąpionych plików: $backup"
