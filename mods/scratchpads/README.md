# Mod `scratchpads`

Panel Scratchpad: drzewo plików ze scratchpadów sesji Claude Code uruchomionych w agentach bieżącej przestrzeni; najpierw aktywna zakładka. Layout `main-review` ma go w stosie `panel-body`, obok Files i Changes; przycisk w pasku zakładek daje `tabs-review`.

## Funkcje

- Podgląd tylko do odczytu:
  - kod — `Editor` z kolorowaniem składni;
  - Markdown — przełącznik `Preview | Source`;
  - obrazy (`png`, `jpg`, `gif`, `webp`, `bmp`, `svg`) — kopia w `data/scratchpads/preview/`.
- Odświeżanie listy co 3 s; podgląd przeładowuje się po zmianie pliku.
- Wiersz pliku można przeciągnąć do terminala.
- Limity: 500 plików na katalog (`PER_FOLDER`), 400 000 znaków podglądu (`MAX_TEXT`).

## Powiązanie terminala ze scratchpadem (`resolve.sh`)

1. Proces z `HC_TERMINAL_ID` danego terminala w `/proc/<pid>/environ`.
2. `~/.claude/sessions/<pid>.json` → `sessionId`.
3. Katalog `/tmp/claude-<uid>/s/<N>/scratchpad`, gdzie `N` to pierwsze 8 bajtów `sha256(sessionId)` jako liczba big-endian `mod 10^12`, zapisana na 12 cyfrach.

Reguła ustalona empirycznie (Claude Code 2.1.33x) — po aktualizacji Claude Code może przestać działać.

## Ograniczenia

- Tylko lokalne terminale (bez maszyn zdalnych).
- Scratchpady sprzed `/clear` w tym samym procesie nie są pokazywane.
- Wymaga `python3` i Linuksa (`/proc`).
