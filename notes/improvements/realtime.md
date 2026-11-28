---
title: Veza uživo (WebSocket)
status: ideja
date: 2026-11-28
---
# Veza uživo (WebSocket)

Promena na webu se u otvorenoj aplikaciji vidi za sekund, bez povlačenja.

28.11.: ne radimo još; do tada povuci nadole i drugi dodir na tab, bez automatskog osvežavanja na 60 s ([[decisions/2026_11_28_web_changes|odluka]]).

**Za kasnije: Laravel Reverb** — Laravelov WebSocket server, besplatan, radi na našem serveru kao još jedan kontejner pored `queue` i `scheduler`. Govori Pusher protokol, pa i web i aplikacija koriste Laravel Echo. Server je Laravel 13; broadcasting još nije uključen (`BROADCAST_CONNECTION=log`, nema `routes/channels.php`).

- **Server (druga sesija):** `php artisan install:broadcasting` (Reverb); privatni kanal po vozaču, prijava na kanal Sanctum tokenom; postojećim obaveštenjima vozaču dodati kanal `broadcast` pored `database`; događaj i kad se tura promeni bez obaveštenja (stanice, teret, status sa weba).
- **Aplikacija:** `laravel-echo` + `pusher-js`; na svaki događaj osveži sve (isto kao povlačenje); veza samo dok je aplikacija u prvom planu. Trebalo bi da radi i u Expo Go-u (bez novog native modula) — proveriti pri ugradnji.
- **Web:** isti događaji zamenjuju `wire:poll.60s` (pauza i obaveštenja u kokpitu).
- **Zatvorena aplikacija:** veze nema — tu je [[improvements/push_notifications|push]]. Isto obaveštenje ide u tri kanala: lista (`database`), uživo (`broadcast`), telefon (push).
- **Produkcija:** `wss` preko istog proksija (TLS), Reverb proces pod nadzorom.
- Druge opcije: Pusher ili Ably (plaćen servis, isti kod u aplikaciji). Periodično osvežavanje — ne (odluka 28.11.).

← [[improvements/index|Unapređenja]]
