# herdr-app-mods

Własne mody, layout i skróty klawiszowe herdr-app.

## Zawartość

| Ścieżka | Co to jest | Opis |
|---|---|---|
| `mods/changes-review/` | klon wbudowanego moda `changes` (0.1.18) | panel Changes z komentarzami do diffa, kolorowaniem składni, wyszukiwaniem, podglądem Markdown i obrazów — [README](mods/changes-review/README.md) |
| `mods/scratchpads/` | własny mod | panel Scratchpad: pliki scratchpadów sesji Claude Code z bieżącej przestrzeni — [README](mods/scratchpads/README.md) |
| `mods/tabs-review/` | klon wbudowanego moda `tabs` (0.1.20) | pasek zakładek z przyciskiem „Scratchpad” — [README](mods/tabs-review/README.md) |
| `layouts/main-review.json` | klon wbudowanego layoutu `main` (0.1.18) | layout, który łączy trzy mody powyżej — [README](layouts/README.md) |
| `keys.json` | skróty klawiszowe | w układzie `main-review` skrót `ctrl-shift-a` otwiera kartę z domyślnym agentem wybranym w **Settings → Look → Domyślny agent** |

Klony nie dostają aktualizacji z herdr-app. Po aktualizacji wbudowanych `changes`, `tabs` albo `main` zmiany trzeba przenieść ręcznie (wersja źródłowa w `cloned_from` w `mod.json` / layoucie).

## Instalacja i synchronizacja

herdr-app przeładowuje mody i layouty po zapisie pliku, ale nie śledzi zmian za symlinkiem, dlatego repozytorium i `~/.config/herdr-app` trzymają osobne kopie.

| Skrypt | Kierunek | Kiedy |
|---|---|---|
| `./install.sh` | repo → herdr-app | nowa maszyna, po `git pull` |
| `./sync.sh` | herdr-app → repo | po edycji modów w herdr-app, przed commitem |

Oba przyjmują `--dry-run` i używają `rsync --checksum`. Katalog herdr-app: `$HERDR_APP_HOME` (domyślnie `~/.config/herdr-app`). Lista kopiowanych ścieżek: `files.sh`.

- `install.sh` usuwa z katalogu moda w herdr-app pliki, których nie ma w repo (`--delete`), a każdy nadpisany lub usunięty plik przenosi do `~/.config/herdr-app/data/herdr-app-mods-backup/<data i godzina>/`.
- `sync.sh` usuwa z katalogu moda w repo pliki, których nie ma w herdr-app; `README.md` i `gpui-kit.d.ts` pomija w obu kierunkach. Na końcu pokazuje `git status`.

Na Windows z Herdr skonfigurowanym do pracy w WSL uruchom skrypty instalacji i synchronizacji w tej samej dystrybucji. Ustaw `HERDR_APP_HOME` na linuksową ścieżkę do katalogu konfiguracji Windows, np. `/mnt/c/Users/<użytkownik>/.config/herdr-app`. Zależności modów zainstaluj w WSL.

Po instalacji wybierz layout `main-review` (`ctrl-shift-l` albo paleta → Switch layout).

## Revive

`install.sh` pobiera Revive v0.14.4 z GitHuba do `mods/revive` w katalogu konfiguracji Herdr, jeśli ten mod jeszcze tam nie istnieje. `--dry-run` pokazuje plan pobrania. Po instalacji mod jest dostępny z paska kart. Automatyczne wznawianie wymaga osobnego [skonfigurowania hooków](https://github.com/dmazlum/herdr-revive#install). W konfiguracji Windows + WSL uruchom instalator hooków w dystrybucji WSL, podając ścieżkę WSL do pliku `revive.mjs` w katalogu Herdr na Windows.

## Wymagania

- `rsync` — `install.sh`, `sync.sh`.
- `git` — panel Changes i pobranie Revive.
- ImageMagick (`convert`, `identify`) — podgląd obrazów przed/po/różnica w `changes-review` (`image-diff.sh`). Bez niego podgląd PNG/JPG nie działa; SVG wyświetla się natywnie.
- `python3` — `mods/scratchpads/resolve.sh`.
- Linux z `/proc` — powiązanie terminala z sesją Claude Code w `scratchpads`.
- Font DejaVu Sans Mono (w Debianie/Ubuntu pakiet `fonts-dejavu-core`) — diff w `changes-review`.

## Edycja

Mody edytuj w `~/.config/herdr-app/mods/` (działa hot reload), potem `./sync.sh`. `gpui-kit.d.ts` (opis API dla edytora) herdr-app tworzy sam w każdym katalogu moda; jest w `.gitignore`. `jsconfig.json` w modach włącza sprawdzanie typów w edytorze.
Pełny opis API modów i layoutów: `~/.config/herdr-app/AGENTS.md` i `herdr.d.ts`.
