---
title: Prijava: prikaz lozinke i logo
status: ideja
date: 2026-11-28
---
# Prijava: prikaz lozinke i logo

- [ ] Dugme za prikaz lozinke (oko) u polju za lozinku, dok se kuca.
- [ ] Logo iznad forme, kao na webu.

Web (`truck-log`: `resources/views/layouts/auth/simple.blade.php`, `livewire/auth/login.blade.php`): pun Toura logo, 48 px, iznad forme — svetla i tamna verzija (`public/brand/toura-logo.png` i `toura-logo-dark.png`, sa @2x i @3x). Naslov „Log in to your account”. Lozinka ima dugme za prikaz (Flux `viewable`). Ispod: „Forgot your password?” i „Remember me”.

Aplikacija sada (`src/app/login.tsx`): bez loga; lozinka skrivena (`secureTextEntry`), bez dugmeta za prikaz.

[[features/login|Prijava]]

← [[improvements/index|Unapređenja]]
