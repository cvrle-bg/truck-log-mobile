---
title: Faza 1 — prototip
status: gotovo
date: 2026-11-26
---
# Faza 1 — prototip

Expo (React Native) na probnim podacima, radi u Expo Go. 591 test, pregledano (bezbednost, logika, kod); čeka probu na telefonima.
Dizajn: `truck-log/docs/superpowers/specs/2026-11-25-driver-mobile-prototype-design.md` · Plan: `truck-log/docs/superpowers/plans/2026-11-26-driver-mobile-prototype.md`
Pokretanje: `npx expo start` (ili `--tunnel`), Expo Go, skeniraj QR. Spisak provera: `truck-log/.superpowers/sdd/2026-11-26-driver-mobile-prototype/fix-wave-report.md`.


## Šta aplikacija radi
- **Toura (kabina):** Aktivna tura: statusi (sledeći kao veliko dugme, zaštita od duplog pritiska), završetak sa CMR-om (kamera, galerija, PDF), poziv dispečeru, ulazak/izlazak iz EU. Tab i naslov ekrana su „Toura” (mali naslov, bez velikog). Na pauzi i u kvaru: umesto EU dugmeta „Završi pauzu”, nema sledećeg statusa ni završetka. Bez reda „Planirane ture”. „Završi turu” tek posle poslednjeg statusa; do tada siv red „Turu završavate posle poslednjeg statusa.” Bez navigacije za sada (za kasnije); stanice su u Detaljima ture. Povuci nadole ili ponovo dodirni tab: osveži sve (odluka 28.11.).
- **Planirane ture:** Lista, detalj, prihvati / odbij sa razlogom, start kad server dozvoli.
- **Pauza i podsetnik:** Vrste pauza sa ograničenjem sa servera; podsetnik na telefonu 10 min pre isteka. Dok traje pauza, tura stoji: status i završetak odbijaju aplikacija i server.
- **Šengen i prelasci:** Brojač dana sa servera, lista prelazaka, dodavanje celog boravka, poništavanje svežeg prelaska.
- **Firma, vozila, zahtevi, obaveštenja:** Firma i poziv, moja vozila, zahtevi firmi (prihvati, odbij, napusti), obaveštenja.
- **Probni scenariji:** Pet scenarija probnih podataka (na putu, bez ture, pauza, Šengen pri kraju, bez firme); ostaju za testove i demo.

## Odluke
- 25.11. React Native + Expo (TypeScript); faza 1 u Expo Go, faza 2 pravi build.
- 25.11. Bez poslovne logike u aplikaciji; do API-ja probni scenariji.
- 25.11. Testovi za svaku funkcionalnost i scenario; pre telefona tri pregleda.
- 27.11. Ime „Toura”, ikonica i početni ekran iz brend paketa.
- 27.11. Token u sistemskom sefu, bez rezervnih kopija.
- 27.11. Beleške: folder po domenu, fajl po stavci, imena malim slovima sa `_`.
- 27.11. Prvi tab se zove „Toura” — uvek, i bez ture, isto na svim jezicima. Kabina nema naslov: ime ture je naslov.

← [[README|Početna]]
