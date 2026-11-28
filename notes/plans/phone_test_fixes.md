---
title: Ispravke sa probe na telefonu
status: gotovo
date: 2026-11-27
---
# Ispravke sa probe na telefonu

Šta si video u aplikaciji na telefonu (Expo Go, 27.11.). Stavka se radi posle tvog „ok”.

- [x] 1. Tab „Toura” (uvek, isto na svim jezicima); kabina bez naslova „Trip” i bez velikog naslova
- [x] 2. Ekran se ne gasi — nije greška aplikacije: Expo Go u razvojnom režimu drži ekran budnim; provera u T-001
- [x] 3. Pauza i kvar zadržavaju turu: na tabu Toura nema statusa, završetka ni EU dugmeta, umesto njih „Završi pauzu”; server odbija status i završetak (`trip.pause_running`), pa ni web ne dozvoljava — odluka 28.11.
- [x] 4. Bez reda „Planirane ture” na tabu Toura — ima svoj tab
- [x] 5. Jezik prati telefon i menja se u aplikaciji (Više → Podešavanja → Jezik) — to je već radilo; tekstovi dozvola na oba jezika u T-001 — odluka 28.11.
- [x] 6. Naslov ekrana na tabu Toura: „Toura” (ranije je ostao „Trip” — jedno mesto u kodu nije bilo zamenjeno)
- [x] 7. Bez strelice na redovima bez podmenija: vrste pauze, jezik, scenario, telefon firme, odjava, napusti firmu, CMR
- [x] 8. Navigacija sklonjena sa taba Toura za sada; stanice (tip, adresa, termin) su u Detaljima ture — za kasnije
- [x] 9. Završetak tek posle poslednjeg statusa — aplikacija (odluka); server i web radi druga sesija
- [x] 10. Logo na splash-u: znak i ime „Toura”, svetli i tamni — vidi se tek u pravom buildu, u Expo Go-u ikonica

## Odluke
- 28.11. Dok traje pauza (i kvar), tura stoji: vozač ne menja status, ne završava turu i nema dugmeta za ulazak/izlazak iz EU. Prvo „Završi pauzu”. Proveravaju i aplikacija i server (`trip.pause_running`), pa ni web ne dozvoljava.
- 28.11. Vlasnik ili admin može da završi turu i tokom pauze; pauza se tada završava sa turom.
- 28.11. Tab Toura nema red „Planirane ture” — ima svoj tab.
- 28.11. Jezik prati telefon, a vozač ga menja u aplikaciji (Podešavanja → Jezik). Menja odluku od 26.11. („samo srpski”).
- 28.11. Naslov ekrana na tabu Toura je „Toura” (mali).
- 28.11. Strelica (›) samo na redovima koji vode dalje: novi ekran ili meni izbora. Redovi koji odmah nešto urade (vrsta pauze, jezik, poziv, odjava, CMR) je nemaju.
- 28.11. Navigacija sklonjena sa taba Toura za sada; stanice (tip, adresa, termin) su u Detaljima ture. Ideja ostaje u unapređenjima.
- 28.11. Vozač završava turu tek kad su svi statusi označeni. Dotle se „Završi turu” ne vidi; na tom mestu stoji siv red „Turu završavate posle poslednjeg statusa.” Na pauzi ni to.
- 28.11. Vlasnik i admin mogu da zatvore turu i ranije: statuse označava samo vozač, pa bi tura sa zaboravljenim statusom (ili ugašenim telefonom) inače ostala otvorena.
- 28.11. Proveravaju i aplikacija i server: greška `trip.statuses_pending` — „Mark all statuses first.” / „Prvo označite sve statuse.”, samo za vozača ture. Ugovor u `API.md`.
- 28.11. Menja red iz serverskog speca od 19.06. („Završetak: … nezavisan od statusa”). Završetak ostaje poseban korak: ne dešava se sam posle poslednjeg statusa.
- 28.11. Aplikacija: urađeno. Server i web: druga sesija — provera u `CompleteTrip` posle provere pauze (ista akcija za API i web), dugme u kokpitu vozača tek posle poslednjeg statusa, Pest testovi.
- 28.11. Vozač dobija obaveštenje kad mu neko drugi (vlasnik, dispečer, admin) završi turu — u listi obaveštenja i kao push na telefonu. Vrsta `trip_completed`, bez cilja (`target: null`); naslov i tekst šalje server, lista ga već prikazuje. Ugovor u `API.md`.
- 28.11. Aplikacija se osvežava kad se vrati u prvi plan (postoji), kad se ekran povuče nadole i kad se dodirne već otvoren tab (dodir vraća i na vrh / na listu, kao do sada). Osvežava se sve što aplikacija prikazuje.
- 28.11. Bez povlačenja: forma „Završi turu”, Podešavanja i prozor EU prelazaka (na iOS-u ga povlačenje nadole zatvara).
- 28.11. Bez automatskog osvežavanja (npr. na 60 s). Veza uživo (Laravel Reverb) ne sada — opisana za kasnije u Veza uživo.
- 28.11. Push: Push obaveštenja — traži [[plans/phase_2_native_build|pravi build]].
- 28.11. Aplikacija: osvežavanje urađeno. Server: druga sesija — `CompleteTrip` obaveštava vozača kad turu ne završava on sam (ista akcija za API i web), pa push.
- 28.11. Potvrđeno posle pregleda servera: na pauzi nema EU dugmeta; server sada i odbija prelazak tokom pauze (`trip.pause_running`).
- 28.11. Splash: vertikalni logo iz brend paketa (znak gore, „Toura” ispod, bez slogana) — svetli na beloj, tamni na `#0F1F48`, širina 160, pa na Androidu 12+ ceo staje u krug. Samo pravi splash: Expo Go uvek pokazuje ikonicu, a ekran sa logom u aplikaciji ne pravimo.

← [[README|Početna]]
