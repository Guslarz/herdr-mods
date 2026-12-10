# Layout `main-review`

Klon wbudowanego layoutu `main` (`cloned_from: main 0.1.18`). Struktura ta sama, różnice:

| Miejsce (`id` bloku) | `main` | `main-review` |
|---|---|---|
| `tabs` (pasek zakładek) | mod `tabs` | mod `tabs-review` |
| `panel-body` → `changes` | mod `changes` | mod `changes-review` |
| `panel-body` → `scratchpads` | brak | nowy blok z modem `scratchpads` |
| `panel` (prawy panel) | `max` 900 px | `max` 4000 px |

Blok `scratchpads` w stosie `panel-body` włącza przycisk „Scratchpad” w `tabs-review` — bez niego przycisk się nie pokazuje.

Pozostałe bloki (`sidebar`, `spaces`, `agents`, `main`, `status`) i opcje wyglądu są takie jak w `main`.

## Aktywacja

`ctrl-shift-l` (`layout.switch`) albo `herdr-app do layout.switch '{"name":"main-review"}'`. Aktywny layout herdr-app zapisuje w `shared.json` (`"layout"`).
