#!/bin/sh
# Kopiuje mody, layout i skróty z katalogu herdr-app do repozytorium (po edycji w herdr-app).
# Użycie: ./sync.sh [--dry-run]   Źródło: $HERDR_APP_HOME (domyślnie ~/.config/herdr-app).
set -eu
. "$(dirname "$0")/files.sh"

dry=""
[ "${1:-}" = "--dry-run" ] && dry="--dry-run"

# Symlink w herdr-app wskazuje na repo: kopiowanie nadpisałoby plik w repo symlinkiem do samego siebie.
for m in $MODS; do
  [ ! -L "$target/mods/$m" ] || { echo "$target/mods/$m to symlink — najpierw ./install.sh" >&2; exit 1; }
done
for f in $FILES; do
  [ ! -L "$target/$f" ] || { echo "$target/$f to symlink — najpierw ./install.sh" >&2; exit 1; }
done

for m in $MODS; do
  # shellcheck disable=SC2086
  rsync -a --itemize-changes --checksum --delete $dry $EXCLUDES \
    "$target/mods/$m/" "$repo/mods/$m/"
done
for f in $FILES; do
  # shellcheck disable=SC2086
  rsync -a --itemize-changes --checksum $dry "$target/$f" "$repo/$f"
done
git -C "$repo" status --short
