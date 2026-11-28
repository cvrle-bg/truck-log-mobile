---
title: 28.11. Pauza zadržava turu, jezik prati telefon
status: gotovo
date: 2026-11-28
---
# 28.11. Pauza zadržava turu, jezik prati telefon

- Dok traje pauza (i kvar), tura stoji: vozač ne menja status, ne završava turu i nema dugmeta za ulazak/izlazak iz EU. Prvo „Završi pauzu”. Proveravaju i aplikacija i server (`trip.pause_running`), pa ni web ne dozvoljava.
- Vlasnik ili admin može da završi turu i tokom pauze; pauza se tada završava sa turom.
- Tab Toura nema red „Planirane ture” — ima svoj tab.
- Jezik prati telefon, a vozač ga menja u aplikaciji (Podešavanja → Jezik). Menja odluku od 26.11. („samo srpski”).
- Naslov ekrana na tabu Toura je „Toura” (mali).
- Strelica (›) samo na redovima koji vode dalje: novi ekran ili meni izbora. Redovi koji odmah nešto urade (vrsta pauze, jezik, poziv, odjava, CMR) je nemaju.
- Navigacija sklonjena sa taba Toura za sada; stanice (tip, adresa, termin) su u Detaljima ture. Ideja ostaje u [[improvements/navigation|unapređenjima]].

← [[decisions/index|Odluke]]
