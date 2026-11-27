# Toura vozačka aplikacija — beleške

Ovde gledaš: šta se radi **sada**, šta **čeka** i šta je **urađeno**. Ostali folderi su za kad tražiš nešto određeno.

## Sada
- Ništa u radu na aplikaciji — radi se server (truck-log, vozački API, zadatak 9 od 20).

## Čeka
- **Tvoja proba na telefonima** — [[plans/phase_1_prototype|Faza 1 — prototip]] je spremna (Expo Go).
- **[[plans/real_server|Pravi server]]** — počinje kad server bude gotov; aplikacija prelazi sa probnih podataka na pravi server.
- **[[plans/phase_2_native_build|Faza 2 — pravi build]]** — čeka tvoju odluku o Apple nalogu.

## Urađeno (poslednjih 5, ceo spisak → [[done|Urađeno]])
- 27.11. Ikonica, početni ekran i ime „Toura”
- 26.11. Krug ispravki posle tri pregleda — spremno za telefone
- 26.11. Još: obaveštenja, podešavanja, probni scenariji
- 26.11. Šengen brojač i prelasci EU
- 26.11. Pauza sa podsetnikom

## Gde je šta
| Domen | Folder | Šta je u njemu |
|---|---|---|
| [[done\|Urađeno]] | `done.md` | sve završeno, po datumu |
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
- Posle svakog završenog zadatka Claude ažurira ovu stranu (Sada / Čeka / Urađeno), `done.md`, plan, funkcionalnost i tiket; odluke upisuje u odluke.
- Ništa se ne briše: završen plan ostaje u `plans/` kao „gotovo”.

Server (truck-log) ima svoje beleške: `~/projects/www/truck-log/notes/`.
