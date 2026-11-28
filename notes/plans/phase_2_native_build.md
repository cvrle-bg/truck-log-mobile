---
title: Faza 2 — pravi build
status: čeka
date: 2026-11-27
---
# Faza 2 — pravi build

Aplikacija sa našom ikonicom, bez Expo Go-a. Tek tada radi praćenje kretanja u pozadini i push.

- [ ] **Pravi build (iOS i Android)** — Aplikacija sa našom ikonicom koja radi bez Expo Go-a. Potreban za praćenje kretanja u pozadini, Face ID i certificate pinning. Treba odluka: iPhone besplatno (Xcode, 7 dana) ili Apple Developer nalog (99 $/god, TestFlight); Expo nalog (besplatan).
  
  
  Provera u pravom buildu: ekran se gasi po podešavanju telefona (u Expo Go ga razvojni režim drži budnim).
  Tekstovi dozvola (lokacija, kamera, galerija) na srpskom i engleskom, po jeziku telefona (Expo `locales`).
  Splash sa logom: svetli i tamni; na Androidu 12+ ceo logo u krugu.

- [ ] **Face ID ili PIN pri otvaranju** — Neko ko uzme otključan telefon ne može da radi kao vozač. Zavisi od T-001.
  

- [ ] **Certificate pinning** — Aplikacija prihvata samo sertifikat našeg servera, pa lažni sertifikat ne može da presretne token. Zavisi od T-001.
  

- [ ] **Skener CMR-a** — Skeniranje dokumenta kamerom (ravnanje, ivice) umesto obične fotografije. Faza 2; treba odobrenje paketa.
  

← [[README|Početna]]
