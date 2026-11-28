---
title: Faza 2 — pravi build
status: u radu
date: 2026-11-27
---
# Faza 2 — pravi build

Aplikacija sa našom ikonicom, bez Expo Go-a. Tek tada radi praćenje kretanja u pozadini i push.

- [ ] **Pravi build (iOS i Android)** — Aplikacija sa našom ikonicom koja radi bez Expo Go-a. Potreban za praćenje kretanja u pozadini, Face ID i certificate pinning. Odlučeno 28.11.: iPhone besplatno preko Xcode-a, Android kad stigne telefon (vidi Odluke).
  Kako: `npx expo run:ios --device` (Node 22, `.nvmrc`). Prvi put: sertifikat u Xcode-u (Settings → Accounts → Manage Certificates → + Apple Development), Režim za programere na telefonu (pojavi se kad Xcode vidi telefon: Window → Devices and Simulators), pa na telefonu verovati developeru (Opšte → VPN i upravljanje uređajem).
  
  
  Provera u pravom buildu: ekran se gasi po podešavanju telefona (u Expo Go ga razvojni režim drži budnim).
  Tekstovi dozvola (lokacija, kamera, galerija) na srpskom i engleskom, po jeziku telefona (Expo `locales`).
  Splash sa logom: svetli i tamni; na Androidu 12+ ceo logo u krugu.

- [ ] **Face ID ili PIN pri otvaranju** — Neko ko uzme otključan telefon ne može da radi kao vozač. Zavisi od T-001.
  

- [ ] **Certificate pinning** — Aplikacija prihvata samo sertifikat našeg servera, pa lažni sertifikat ne može da presretne token. Zavisi od T-001.
  

- [ ] **Skener CMR-a** — Skeniranje dokumenta kamerom (ravnanje, ivice) umesto obične fotografije. Faza 2; treba odobrenje paketa.
  

## Odluke
- 28.11. Bez plaćanja za sada: pravi build samo na tvom iPhone-u, preko Xcode-a na Mac-u, sa besplatnim Apple nalogom. Važi 7 dana (posle toga ponovo jedna komanda), samo telefoni priključeni kablom.
- 28.11. ID aplikacije za razvoj `com.toura.driver.dev`; konačni `com.toura.driver` ostaje za App Store, pa mogu da stoje jedna pored druge.
- 28.11. Push sa servera na iPhone-u čeka plaćen Apple nalog (do tada `enableRemoteNotifications: false` — besplatan nalog ne može da potpiše push). Push testiramo na Androidu kad stigne telefon (Firebase je besplatan). Podsetnik za pauzu radi.
- 28.11. Android kasnije: development build preko Android Studio-a, besplatno.

← [[README|Početna]]
