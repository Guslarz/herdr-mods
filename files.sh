# Wspólne dla install.sh i sync.sh: co repozytorium przechowuje i gdzie leży herdr-app.
# shellcheck shell=sh
repo=$(cd "$(dirname "$0")" && pwd)
target=${HERDR_APP_HOME:-"$HOME/.config/herdr-app"}
# Katalogi modów (kopiowane w całości, bez README.md i gpui-kit.d.ts).
MODS="changes-review scratchpads tabs-review"
# Pojedyncze pliki.
FILES="layouts/main-review.json keys.json"
# README.md istnieje tylko w repo; gpui-kit.d.ts generuje herdr-app.
EXCLUDES="--exclude=README.md --exclude=gpui-kit.d.ts"

[ -d "$target" ] || { echo "Brak katalogu $target" >&2; exit 1; }
