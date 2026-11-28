---
title: Šta vozač sme na pauzi i u kvaru
status: odgovoreno
date: 2026-11-27
---
# Šta vozač sme na pauzi i u kvaru

Sada: na pauzi vozač može da promeni status, a server tada sam završi pauzu (`truck-log/app/Actions/Drivers/AdvanceStatus.php`); isto radi i web. Kvar je vrsta pauze.

Predlog: tab Toura ostaje otvoren, jer u kvaru trebaju „Pozovi dispečera”, navigacija i detalji ture. Dok traje pauza ili kvar:

| | Na putu | Pauza ili kvar |
|---|---|---|
| Sledeći status | da | ne |
| Završi turu | da | ne |
| Ušao / izašao iz EU | da | ne |
| Navigacija, detalji ture, CMR | da | da |
| Pozovi dispečera | da | da |

Umesto dugmeta za status stoji traka „Na pauzi: Kvar · od 14:20” i dugme „Završi pauzu”.

Otvoreno i za server: da li i server (pa i web) odbija status dok traje pauza.

Odgovor 28.11.: da; proverava i server, pa ni web ne dozvoljava — [[decisions/2026_11_28_pause_and_language|odluka 28.11.]].

← [[questions/index|Pitanja]]
