---
title: Push obaveštenja
status: čeka
date: 2026-11-27
---
# Push obaveštenja

Obaveštenja sa servera stižu na telefon i kad je aplikacija zatvorena. Odlučeno 28.11. ([[decisions/2026_11_28_web_changes|promene sa weba]]): prvo „turu je završio neko drugi” (`trip_completed`), pa sva postojeća obaveštenja vozaču.

- **Tehnika:** Expo push servis (FCM za Android, APNs za iOS). Aplikacija pošalje serveru svoj Expo push token, server šalje preko Expo-a.
- **Traži pravi build:** Expo SDK 58 — „A development build is required to use push notifications”; u Expo Go-u na Androidu push ne radi od SDK 53. Lokalni podsetnik za pauzu i dalje radi u Expo Go-u. → [[plans/phase_2_native_build|Pravi build]].
- **Potrebno:** EAS projekat (`projectId`), FCM V1 ključ (Firebase), APNs ključ (plaćen Apple Developer nalog).
- **Server (druga sesija):** token po uređaju (prijava i brisanje pri odjavi), Expo push kanal u postojećim obaveštenjima, brisanje nevažećih tokena.
- **Aplikacija:** `expo-notifications` (već tu zbog podsetnika): dozvola, `getExpoPushTokenAsync` posle prijave; dodir na obaveštenje otvara isto što i red u listi (`target`); obaveštenje dok je aplikacija otvorena osveži podatke.

← [[improvements/index|Unapređenja]]
