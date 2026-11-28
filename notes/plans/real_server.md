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
- [ ] 17. [[features/login|Prijava]] sa 2FA, zamena tokena na 7 dana (jezik prati telefon — [[decisions/2026_11_28_pause_and_language|odluka 28.11.]])
- [ ] 18. [[features/cmr_in_app|CMR u aplikaciji]]
- [ ] 19. Lokacija pauze i [[features/movement_tracking|praćenje kretanja]]
- [ ] „Završi turu” samo kad server kaže `can_complete` (vozač tek posle svih statusa; odluka 28.11.)
- [ ] Obaveštenje vozaču `trip_completed` kad mu neko drugi završi turu ([[decisions/2026_11_28_web_changes|odluka 28.11.]]), kasnije i push
- [ ] Na kraju: pregledi, krug ispravki

← [[plans/index|Planovi]]
