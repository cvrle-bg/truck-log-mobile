# Za kasnije

Sve što nije urađeno. Kad nešto krene, prelazi u plan.

## Čeka tvoju odluku
- **Apple nalog** za pravi build: besplatno (Xcode, 7 dana) ili Apple Developer (99 $/god, TestFlight) — [[plans/phase_2_native_build|Faza 2]].
- **Tekst o praćenju i privatnost:** Tekst pre traženja dozvole „Uvek” i politiku privatnosti pre objave treba da pogleda pravnik.

## Na serveru (truck-log sesija)
- Obaveštenje vozaču `trip_completed` kad mu neko drugi završi turu — u radu (28.11.).

## Sledeća faza (pravi build)
- **Push obaveštenja:** Obaveštenja sa servera stižu na telefon i kad je aplikacija zatvorena. Odlučeno 28.11. (promene sa weba): prvo „turu je završio neko drugi” (`trip_completed`), pa sva postojeća obaveštenja vozaču.
  
  - **Tehnika:** Expo push servis (FCM za Android, APNs za iOS). Aplikacija pošalje serveru svoj Expo push token, server šalje preko Expo-a.
  - **Traži pravi build:** Expo SDK 58 — „A development build is required to use push notifications”; u Expo Go-u na Androidu push ne radi od SDK 53. Lokalni podsetnik za pauzu i dalje radi u Expo Go-u. → [[plans/phase_2_native_build|Pravi build]].
  - **Potrebno:** EAS projekat (`projectId`), FCM V1 ključ (Firebase), APNs ključ (plaćen Apple Developer nalog).
  - **Server (druga sesija):** token po uređaju (prijava i brisanje pri odjavi), Expo push kanal u postojećim obaveštenjima, brisanje nevažećih tokena.
  - **Aplikacija:** `expo-notifications` (već tu zbog podsetnika): dozvola, `getExpoPushTokenAsync` posle prijave; dodir na obaveštenje otvara isto što i red u listi (`target`); obaveštenje dok je aplikacija otvorena osveži podatke.
- **Objava u prodavnicama:** App Store i Google Play.

## Kasnije
- **Veza uživo (WebSocket):** Promena na webu se u otvorenoj aplikaciji vidi za sekund, bez povlačenja.
  
  28.11.: ne radimo još; do tada povuci nadole i drugi dodir na tab, bez automatskog osvežavanja na 60 s (odluka).
  
  **Za kasnije: Laravel Reverb** — Laravelov WebSocket server, besplatan, radi na našem serveru kao još jedan kontejner pored `queue` i `scheduler`. Govori Pusher protokol, pa i web i aplikacija koriste Laravel Echo. Server je Laravel 13; broadcasting još nije uključen (`BROADCAST_CONNECTION=log`, nema `routes/channels.php`).
  
  - **Server (druga sesija):** `php artisan install:broadcasting` (Reverb); privatni kanal po vozaču, prijava na kanal Sanctum tokenom; postojećim obaveštenjima vozaču dodati kanal `broadcast` pored `database`; događaj i kad se tura promeni bez obaveštenja (stanice, teret, status sa weba).
  - **Aplikacija:** `laravel-echo` + `pusher-js`; na svaki događaj osveži sve (isto kao povlačenje); veza samo dok je aplikacija u prvom planu. Trebalo bi da radi i u Expo Go-u (bez novog native modula) — proveriti pri ugradnji.
  - **Web:** isti događaji zamenjuju `wire:poll.60s` (pauza i obaveštenja u kokpitu).
  - **Zatvorena aplikacija:** veze nema — tu je push. Isto obaveštenje ide u tri kanala: lista (`database`), uživo (`broadcast`), telefon (push).
  - **Produkcija:** `wss` preko istog proksija (TLS), Reverb proces pod nadzorom.
  - Druge opcije: Pusher ili Ably (plaćen servis, isti kod u aplikaciji). Periodično osvežavanje — ne (odluka 28.11.).
- **Navigacija do stanica:** 28.11. sklonjena sa taba Toura (vlasnik) — razmotriti kasnije. Adrese stanica (tip, adresa, termin) su u Detaljima ture.
  
  Opcije kad se vrati:
  - red za svaku stanicu, kao što je bilo (utovar, istovar, međustanice)
  - samo sledeća stanica — do utovara dok se ne utovari, posle toga do istovara
  
  Kod je ostao, ne koristi se: `src/device/maps.ts` (Apple Maps / Google Maps / Waze), `src/format/distance.ts` (vazdušna udaljenost), `src/features/trip/useLastKnownPosition.ts`. Pitanje
- **Prijava: prikaz lozinke i logo:** - [ ] Dugme za prikaz lozinke (oko) u polju za lozinku, dok se kuca.
  - [ ] Logo iznad forme, kao na webu.
  
  Web (`truck-log`: `resources/views/layouts/auth/simple.blade.php`, `livewire/auth/login.blade.php`): pun Toura logo, 48 px, iznad forme — svetla i tamna verzija (`public/brand/toura-logo.png` i `toura-logo-dark.png`, sa @2x i @3x). Naslov „Log in to your account”. Lozinka ima dugme za prikaz (Flux `viewable`). Ispod: „Forgot your password?” i „Remember me”.
  
  Aplikacija sada (`src/app/login.tsx`): bez loga; lozinka skrivena (`secureTextEntry`), bez dugmeta za prikaz.
  
  Prijava
