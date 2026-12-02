---
title: Pravi server
status: čeka
date: 2026-11-26
---
# Pravi server

Počinje posle serverskog dela (truck-log `notes/plans/driver_api.md`). Grana `feature/real-api`.
Plan: `truck-log/docs/superpowers/plans/2026-11-26-driver-api.md` (zadaci 16–19).
Server je spreman (27.11.). Razlike servera od tipova aplikacije: `truck-log/.superpowers/sdd/2026-11-26-driver-api/task-15-report.md`.
28.11. Prva proba na telefonu: aplikacija na lokalnom serveru (`.env`: `http://192.168.1.12/api/v1`), demo vozač `demo.driver1@example.test` / `password`. Prijava, kabina, planirane, pauze, Šengen, firma, vozila, zahtevi i obaveštenja odgovaraju 200. Zadaci 16–19 još nisu počeli.

- [ ] 16. Konačan ugovor sa serverom (tipovi, šifre grešaka, `API.md`), podrazumevano pravi server
- [ ] 17. Prijava sa 2FA, zamena tokena na 7 dana (jezik prati telefon — odluka 28.11.)
- [ ] 18. CMR u aplikaciji
- [ ] 19. Lokacija pauze i praćenje kretanja
- [ ] „Završi turu” samo kad server kaže `can_complete` (vozač tek posle svih statusa; odluka 28.11.)
- [ ] Obaveštenje vozaču `trip_completed` kad mu neko drugi završi turu (odluka 28.11.), kasnije i push
- [ ] Na kraju: pregledi, krug ispravki

## Server se promenio posle pregleda (28.11.) — aplikacija treba da prati
- Kabina: novo `can_exit_eu`; `can_enter_eu` i `can_exit_eu` su false dok traje pauza; `pdfjs.worker_sha384`.
- Nove šifre: `auth.two_factor_setup_required` (admin bez 2FA), `pause.still_running` (lokacija kraja dok pauza traje), `not_found` (404).
- Obaveštenje `trip_completed` (bez cilja) kad turu završi vlasnik ili admin.
- Detalji: `truck-log/.superpowers/sdd/2026-11-26-driver-api/fix-wave-report.md`.

## Cloudflare token (02.12., grana `feature/api-access-token`)
- Server `/api/v1` pušta samo aplikaciju i Postman (Cloudflare Access, servisni tokeni). Aplikacija šalje `CF-Access-Client-Id` / `CF-Access-Client-Secret` iz `EXPO_PUBLIC_CF_ACCESS_CLIENT_ID` / `_SECRET` u `.env`; samo jedna od dve → aplikacija se ne pokreće; nijedna → bez zaglavlja (lokalni server, mock).
- Odgovor koji nije JSON: 5xx → „Nešto je pošlo naopako”; ostalo → nova greška `access.denied` („Ova verzija aplikacije ne može da se poveže sa serverom. Ažurirajte aplikaciju.”). Token vozača se ne briše.

## Šta treba da radi
- **Prijava:** Email i lozinka; dolazi 2FA kod i zamena tokena na 7 dana. Token u sistemskom sefu (Keychain „samo ovaj uređaj”, Android Keystore), bez rezervnih kopija.
- **CMR u aplikaciji:** CMR se učita sa prijavom samo u memoriju i prikaže u aplikaciji; nema čuvanja ni deljenja, samo screenshot. iPhone prikazuje PDF sam, Android preko pdf.js sa našeg servera.
- **Praćenje kretanja:** Samo dok je tura aktivna i traje pauza ili status koji se ne kreće. Pauza: >30 km/h duže od 3 min → upozorenje vozaču, posle 5 min glasnije, vlasnik posle 10 min. Status: >500 m od mesta → podsetnik. Dozvola „Uvek” tek pri prvoj takvoj pauzi/statusu. Putanja se ne šalje. Radi tek u pravom buildu.

## Odluke
- 26.11. Samo srpski; bez izbora jezika i prekidača obaveštenja. (Jezik promenjen 28.11.: prati telefon, izbor u aplikaciji.)
- 26.11. Nepoznata greška → „nešto nije u redu”, nikad tekst servera.
- 26.11. CMR samo u aplikaciji, ništa se ne čuva.
- 26.11. Praćenje kretanja samo tokom aktivne ture i pauze/statusa koji se ne kreće; putanja se ne šalje; ne okida „Na šlepu”.
- 28.11. Obaveštenje „vožnja tokom pauze” vlasniku ne nosi broj telefona (server).
- 02.12. API samo za aplikaciju i Postman: Cloudflare servisni token u svakom zahtevu (odluka u truck-log `notes/plans/driver_api.md`).

← [[README|Početna]]
