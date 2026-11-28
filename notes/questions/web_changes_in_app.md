---
title: Kako vozač vidi promene sa weba?
status: odgovoreno
date: 2026-11-28
---
# Kako vozač vidi promene sa weba?

Primer: vlasnik na webu završi turu umesto vozača. Kada i kako će vozač to videti u aplikaciji? Isto pitanje važi i za druge promene sa weba (izmena ture, nova planirana tura, drugo vozilo).

**Odgovor (28.11.):** vozač dobija obaveštenje kad mu neko drugi završi turu, i kao push na telefonu; povuci nadole i drugi dodir na tab osvežavaju (urađeno); bez automatskog osvežavanja na 60 s; veza uživo (Laravel Reverb) kasnije — [[improvements/realtime|Veza uživo]]. → [[decisions/2026_11_28_web_changes|Odluka]]

**Kako je bilo pre odgovora:**
- Dok je aplikacija otvorena, ne pita server sama od sebe: nema periodičnog osvežavanja ni „povuci za osvežavanje”.
- Osvežava podatke kad se vrati u prvi plan (ako su stariji od 30 s) i posle svake radnje vozača — i kad je server odbije.
- Ako vozač pritisne status ili pauzu na turi koju je vlasnik zatvorio, server odbije, aplikacija prikaže poruku, osveži se i tura nestane.
- Obaveštenje u aplikaciji (Više → Obaveštenja) vozač već dobija kad mu se na webu dodeli tura (ili ponovo pošalje), obriše tura, tura prebaci na drugog vozača ili kamion, dodeli vozilo, stigne zahtev firme ili raskine saradnja; i podsetnik da označi status.
- Za završetak ture to ne važi: kad turu zatvori vlasnik ili admin, obaveštenje dobijaju samo vlasnik i špediter (`TripAnnouncer`), vozač ne.
- I postojeća obaveštenja vozač vidi tek kad se aplikacija osveži — nema push-a.

**Opcije:**
1. Periodično osvežavanje dok je aplikacija otvorena (npr. na 30–60 s) — malo posla, malo više saobraćaja.
2. „Povuci za osvežavanje” na tabu Toura — vozač sam osveži.
3. Push obaveštenje sa servera kad se tura promeni na webu („Vlasnik je završio turu”), pa se aplikacija osveži — [[improvements/push_notifications|Push obaveštenja]]. Radi i kad je aplikacija zatvorena; traži [[plans/phase_2_native_build|pravi build]].
4. Veza uživo (WebSocket) — promena se vidi odmah; najviše posla.

Predlog: 1 i 2 sada (samo aplikacija), 3 sa pravim buildom.

Još za vlasnika: da li vozač dobija i obaveštenje u aplikaciji kad mu neko drugi zatvori turu? To je izmena na serveru.

← [[questions/index|Pitanja]]
