---
title: 28.11. Završetak tek posle poslednjeg statusa
status: u radu
date: 2026-11-28
---
# 28.11. Završetak tek posle poslednjeg statusa

- Vozač završava turu tek kad su svi statusi označeni. Dotle se „Završi turu” ne vidi; na tom mestu stoji siv red „Turu završavate posle poslednjeg statusa.” Na pauzi ni to.
- Vlasnik i admin mogu da zatvore turu i ranije: statuse označava samo vozač, pa bi tura sa zaboravljenim statusom (ili ugašenim telefonom) inače ostala otvorena.
- Proveravaju i aplikacija i server: greška `trip.statuses_pending` — „Mark all statuses first.” / „Prvo označite sve statuse.”, samo za vozača ture. Ugovor u `API.md`.
- Menja red iz serverskog speca od 19.06. („Završetak: … nezavisan od statusa”). Završetak ostaje poseban korak: ne dešava se sam posle poslednjeg statusa.
- Aplikacija: urađeno. Server i web: druga sesija — provera u `CompleteTrip` posle provere pauze (ista akcija za API i web), dugme u kokpitu vozača tek posle poslednjeg statusa, Pest testovi.

← [[decisions/index|Odluke]]
