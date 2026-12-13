# Layout `main-review`

Klon wbudowanego layoutu `main` (`cloned_from: main 0.1.18`). Struktura ta sama, różnice:

| Miejsce (`id` bloku) | `main` | `main-review` |
|---|---|---|
| `tabs` (pasek zakładek) | mod `tabs` | mod `tabs-review` |
| `panel-body` → `changes` | mod `changes` | mod `changes-review` |
| `panel-body` → `scratchpads` | brak | nowy blok z modem `scratchpads` |
| `panel` (prawy panel) | `max` 900 px | `max` 4000 px |

Przycisk „Scratchpad” wymaga bloku `scratchpads` w stosie `panel-body` i wyboru **Claude Code** jako domyślnego agenta w **Settings → Look**. Wybranie innego agenta ukrywa przycisk i zamyka otwarty Scratchpad.

Ikona Revive na pasku kart otwiera okno sesji dla aktywnego terminala po [instalacji moda](../README.md#revive).

Pozostałe bloki (`sidebar`, `spaces`, `agents`, `main`, `status`) i opcje wyglądu są takie jak w `main`.

## Aktywacja

`ctrl-shift-l` (`layout.switch`) albo `herdr-app do layout.switch '{"name":"main-review"}'`. Aktywny layout herdr-app zapisuje w `shared.json` (`"layout"`).
