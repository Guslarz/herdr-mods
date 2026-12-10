# Mod `changes-review`

Klon wbudowanego moda `changes` (`cloned_from: changes 0.1.18`) — panel Changes z diffem repozytorium. Layout `main-review` używa go w bloku `changes`.

## Komentarze do diffa

- Klik w linię diffa otwiera pole komentarza pod linią: Enter zapisuje, pusty komentarz usuwa, Esc anuluje.
- Kliknięta linia zamienia się w `Editor` tylko do odczytu (z kolorowaniem składni, numer linii i ikona kopiowania zostają): fragment można zaznaczyć myszą i skopiować Ctrl+C.
- Komentarze widać pod liniami. Przycisk „Send to agent” na dole wysyła je (`hc send`) do agenta w bieżącej zakładce/przestrzeni.
- Przechowywanie: `shared("changes-review.comments")`, osobno dla każdego katalogu repozytorium.
- Komentarze tylko w trybie Diff.

## Diff

- Font: systemowy DejaVu Sans Mono (`DIFF_FONT`), bez ligatur, żeby `==`, `=>`, `!=` nie zamieniały się w ligatury (`font_ligatures` działa tylko w terminalach, gpui-kit nie ma `font_features`). Gdy fontu nie ma w systemie, diff używa fontu proporcjonalnego.
- Kolorowanie składni (`syntax.js`): java, ts/js, html/xml/svg, css, scss, md, json, py — własny skaner, bo gpui-kit nie udostępnia tokenów z `Editor`.
  Stan (komentarz blokowy, wieloliniowy string, blok kodu w Markdown) przechodzi między wierszami osobno dla strony `-` i `+`; nagłówek `@@` i zwinięta luka go zerują. Kolory z motywu (`ansi2..ansi6`, `dim`).
- Ikona kopiowania (`copy.svg`) na początku każdej linii: kopiuje treść bez `+`/`-`, z oryginalnymi tabulatorami, na chwilę pokazuje ✓. Klik rozpoznawany po pozycji (`downX < LEAD`), bo wiersze `v_virtual_list` nie mają własnych handlerów.
- Zwinięte linie poza hunkami (pasek `⋯` w miejscu `@@`, jak na Bitbuckecie): `↓ 20 more`, `↑ 20 more`, `All N lines`; luka do 20 linii — jedna strefa `Show N lines`. Krok `STEP` = 20, szerokość strefy `ZONE_W` = 96 px.
  Treść odsłoniętych linii pochodzi z pliku na dysku. Rozwinięcia przetrwają odświeżenie, znikają po wyborze innego pliku.
  Bez pasków: plik nowy, usunięty, binarny, większy niż 400 000 znaków albo z diffem uciętym na 1500 liniach.

## Wyszukiwanie (Ctrl+F)

- W otwartym pliku, bez rozróżniania wielkości liter, limit 5000 trafień.
- Diff: podświetla trafienia i przewija listę; wiersze z trafieniami są bez kolorowania składni.
- Podgląd `.md`: podświetla i przewija do sekcji.
- Enter/F3 — następne, Shift+Enter/Shift+F3 — poprzednie, Esc — zamyka.

## Podgląd plików

- `.md`/`.markdown`: przełącznik `Diff | Preview`; Preview renderuje wersję po zmianie (plik usunięty: wersja z HEAD). Obrazki ze ścieżką względną się nie wyświetlają.
- `.svg`: przełącznik `Diff | Image` — przed (HEAD) i po (dysk), natywnie, bez różnicy pikseli.
- Obrazy rastrowe: przed/po/różnica przez `image-diff.sh` (ImageMagick).
- Po wybraniu pliku zawsze tryb Diff. Kopie podglądów w `data/changes-review/preview/` (nie w `mods/`: zapis tam przeładowuje moda w pętli).
- Na innej maszynie (`on`) podglądu nie ma.

## Lista plików

- Drzewo kolorowane statusem: A zielony, M niebieski, D czerwony.
- Katalog z więcej niż 20 zmienionymi plikami bezpośrednio w sobie (`FOLD_AT`) jest domyślnie zwinięty (liczba plików i `+N`/`−N`). Wybór zwinięcia zostaje do zmiany folderu.
- Limit 1000 plików (`PAGE`): pasek pod listą podaje łączną liczbę zmian i nowych plików, przycisk „Show N more” dokłada kolejne 1000. Limit wraca do 1000 po zmianie katalogu.

## Commit

Pole wiadomości jest wieloliniowe (1–8 linii) i bierze treść z `.gitmessage` w katalogu głównym repozytorium (sprawdzane co 2 s, także przy nieaktywnym oknie).
Zmiana pliku podmienia pole tylko, gdy jest puste albo zawiera poprzednią treść pliku — własnej edycji nie nadpisuje. Po commicie ta sama treść nie wraca, dopóki plik się nie zmieni.

## Zależności

- `git`, ImageMagick (`convert`, `identify`) dla obrazów rastrowych.
- Font DejaVu Sans Mono zainstalowany w systemie.
