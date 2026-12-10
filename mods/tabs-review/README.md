# Mod `tabs-review`

Klon wbudowanego moda `tabs` (`cloned_from: tabs 0.1.20`) — pasek zakładek nad terminalami. Używa go layout `main-review` w bloku `tabs`.

## Zmiana względem `tabs`

Przycisk „Scratchpad” (ikona `mods/scratchpads/scratchpad.svg`) obok przycisków Files i Changes. Pokazuje się, gdy stos `panel-body` w layoucie ma blok `scratchpads` (`main.js`, komentarz `Local:`). Klik przełącza prawy panel na Scratchpad.

Reszta (zakładki, przyciski okna `win-*.svg`) bez zmian.

## Zależności

- Mod `scratchpads` (ikona i panel).
- Layout z blokiem `scratchpads` w `panel-body` — w tym repo `layouts/main-review.json`.

Bez tych dwóch warunków mod działa jak zwykły `tabs`.
