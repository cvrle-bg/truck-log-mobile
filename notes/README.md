# Toura vozačka aplikacija — beleške

Početna. Sve kratko; detaljni dizajni i planovi za agente su u `docs/superpowers/` projekta truck-log.

## Trenutno
- **[[plans/phase_1_prototype|Faza 1 — prototip]]** gotova; čeka tvoju probu na telefonima (Expo Go).
- **[[plans/real_server|Pravi server]]** čeka — počinje kad server (truck-log, vozački API) bude gotov; tada aplikacija prelazi sa probnih podataka na pravi server.
- **[[plans/phase_2_native_build|Faza 2 — pravi build]]** čeka tvoju odluku o Apple nalogu.

| Domen | Folder | Šta je u njemu |
|---|---|---|
| [[inbox\|Inbox]] | `inbox.md` | tvoje brze ideje bez reda — Claude ih raspoređuje |
| [[plans/index\|Planovi]] | `plans/` | jedan fajl po planu: cilj, stanje, zadaci ✓, putanje do dizajna i plana za agente |
| [[features/index\|Funkcionalnosti]] | `features/` | šta sistem radi — jedan fajl po funkcionalnosti, kratko, sa stanjem |
| [[improvements/index\|Unapređenja]] | `improvements/` | ideje za kasnije; kad postane posao, ide u tikete |
| [[tickets/index\|Tiketi]] | `tickets/` | posao za ubuduće: `t_NNN_naziv.md`, status, šta i zašto u par rečenica |
| [[decisions/index\|Odluke]] | `decisions/` | dnevnik odluka — jedan fajl po danu, `yyyy_mm_dd_tema.md` |
| [[questions/index\|Pitanja]] | `questions/` | otvorena pitanja — jedan fajl po pitanju |

**Pravila**
- Imena fajlova i foldera: mala slova, engleski, `_` umesto razmaka. Sadržaj na srpskom.
- Svaka stavka je svoj fajl u folderu svog domena; `index.md` u folderu povezuje sve.
- Na vrhu fajla: `title`, `status` (otvoren / u radu / gotovo / ideja) i `date`.
- Kad kažeš „pogledaj notes”, Claude čita inbox i tikete i od toga pravi planove.
- Posle svakog završenog zadatka Claude ažurira plan, funkcionalnost i tiket; odluke upisuje u odluke.

Server (truck-log) ima svoje beleške: `~/projects/www/truck-log/notes/`.
