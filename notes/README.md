# Toura vozačka aplikacija — beleške

Kratko, da se na jednom mestu vidi šta radimo i šta je sledeće. Detaljni dizajni i planovi
za agente su u truck-log projektu (`docs/superpowers/`); ovde je kratak opis i putanja.

| Fajl | Čemu služi |
|---|---|
| [[Inbox]] | tvoje brze ideje, bez reda — Claude ih pretvara u tikete |
| `Projekti/` | jedan fajl po celini: cilj, stanje, zadaci ✓ |
| `Tiketi/` | jedan fajl po poslu za ubuduće: status, šta i zašto u par rečenica |
| [[Unapređenja]] | ideje za kasnije (još nisu tiket) |
| [[Odluke]] | dnevnik odluka sa datumom |
| [[Pitanja]] | otvorena pitanja |

**Pravila:** sve kratko; tiket je `T-NNN Naslov.md` sa poljima `status`, `projekat`, `datum`;
kad kažeš „pogledaj notes”, Claude čita Inbox i Tikete; posle svakog zadatka Claude
ažurira projekat i tiket. Server (truck-log) ima svoje beleške: `~/projects/www/truck-log/notes/`.
