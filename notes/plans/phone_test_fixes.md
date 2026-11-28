---
title: Ispravke sa probe na telefonu
status: gotovo
date: 2026-11-27
---
# Ispravke sa probe na telefonu

Šta si video u aplikaciji na telefonu (Expo Go, 27.11.). Stavka se radi posle tvog „ok”.

- [x] 1. Tab „Toura” (uvek, isto na svim jezicima); [[features/cabin|kabina]] bez naslova „Trip” i bez velikog naslova
- [x] 2. Ekran se ne gasi — nije greška aplikacije: Expo Go u razvojnom režimu drži ekran budnim; provera u [[tickets/t_001_native_build|T-001]]
- [x] 3. Pauza i kvar zadržavaju turu: na tabu Toura nema statusa, završetka ni EU dugmeta, umesto njih „Završi pauzu”; server odbija status i završetak (`trip.pause_running`), pa ni web ne dozvoljava — [[decisions/2026_11_28_pause_and_language|odluka 28.11.]]
- [x] 4. Bez reda „Planirane ture” na tabu Toura — ima svoj tab
- [x] 5. Jezik prati telefon i menja se u aplikaciji (Više → Podešavanja → Jezik) — to je već radilo; tekstovi dozvola na oba jezika u [[tickets/t_001_native_build|T-001]] — [[decisions/2026_11_28_pause_and_language|odluka 28.11.]]
- [x] 6. Naslov ekrana na tabu Toura: „Toura” (ranije je ostao „Trip” — jedno mesto u kodu nije bilo zamenjeno)
- [x] 7. Bez strelice na redovima bez podmenija: vrste pauze, jezik, scenario, telefon firme, odjava, napusti firmu, CMR
- [x] 8. Navigacija sklonjena sa taba Toura za sada; stanice (tip, adresa, termin) su u Detaljima ture — [[improvements/navigation|za kasnije]]
- [x] 9. Završetak tek posle poslednjeg statusa — aplikacija ([[decisions/2026_11_28_complete_after_statuses|odluka]]); server i web radi druga sesija

← [[plans/index|Planovi]]
