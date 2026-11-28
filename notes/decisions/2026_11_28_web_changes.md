---
title: 28.11. Promene sa weba u aplikaciji
status: u radu
date: 2026-11-28
---
# 28.11. Promene sa weba u aplikaciji

- Vozač dobija obaveštenje kad mu neko drugi (vlasnik, dispečer, admin) završi turu — u listi obaveštenja i kao push na telefonu. Vrsta `trip_completed`, bez cilja (`target: null`); naslov i tekst šalje server, lista ga već prikazuje. Ugovor u `API.md`.
- Aplikacija se osvežava kad se vrati u prvi plan (postoji), kad se ekran povuče nadole i kad se dodirne već otvoren tab (dodir vraća i na vrh / na listu, kao do sada). Osvežava se sve što aplikacija prikazuje.
- Bez povlačenja: forma „Završi turu”, Podešavanja i prozor EU prelazaka (na iOS-u ga povlačenje nadole zatvara).
- Periodično osvežavanje ne radimo; za promene uživo predlog je [[improvements/realtime|Laravel Reverb (WebSocket)]] — čeka tvoje „da”.
- Push: [[improvements/push_notifications|Push obaveštenja]] — traži [[plans/phase_2_native_build|pravi build]].
- Aplikacija: osvežavanje urađeno. Server: druga sesija — `CompleteTrip` obaveštava vozača kad turu ne završava on sam (ista akcija za API i web), pa push i Reverb.

← [[decisions/index|Odluke]]
