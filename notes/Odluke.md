# Odluke

## 27.11.2026
- Ime aplikacije „Toura”, ikonica i početni ekran iz brend paketa.
- Token u sistemskom sefu (iPhone Keychain „samo ovaj uređaj”, Android Keystore); bez rezervnih kopija.

## 26.11.2026
- Samo srpski jezik; uklanja se izbor jezika i tri prekidača obaveštenja (vozač ništa ne gasi).
- Nepoznata greška sa servera → „nešto nije u redu”, nikad tekst servera (prava greška je u logu servera).
- CMR se gleda u aplikaciji, ništa se ne čuva, samo screenshot.
- Praćenje kretanja samo dok je tura aktivna i traje pauza ili status koji se ne kreće; bez aktivne ture ništa.
  Dozvola „Uvek” se traži tek pri prvoj takvoj pauzi/statusu, uz objašnjenje. Putanja se ne šalje na server.
- Vožnja tokom pauze: brzina >30 km/h duže od 3 min → upozorenje vozaču, posle 5 min glasnije, vlasnik posle 10 min.
- Ne okida „Na šlepu”.

## 25.–26.11.2026 — faza 1
- React Native + Expo (TypeScript); faza 1 u Expo Go, faza 2 pravi build.
- Bez poslovne logike u aplikaciji — sve odlučuje server; do API-ja probni scenariji.
- Testovi za svaku funkcionalnost i scenario; pre telefona bezbednosni, logički i pregled koda.
