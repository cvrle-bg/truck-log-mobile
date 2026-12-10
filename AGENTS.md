This is an Expo/React Native mobile application. Prioritize mobile-first patterns, performance, and cross-platform compatibility.

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. APIs you remember are likely renamed, moved, or removed. Before writing any code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common LLM misconceptions. Follow its links to the specific page you need; never answer from memory.

## Commands

Use `bunx` instead of `npx` if the project uses bun (`bun.lock` present).

```bash
npx expo install <package>  # ALWAYS use instead of npm/yarn/pnpm/bun add — resolves SDK-compatible versions
npx expo start              # start the dev server
npx expo lint               # lint
npx tsc --noEmit            # typecheck
npx expo-doctor             # diagnose dependency and config issues
npx expo install --fix      # fix incompatible package versions
```

Run lint and typecheck before declaring any task done.

## Navigation & Routing

- Use **Expo Router** for all navigation. Routes live in `src/app/` — every file there is a screen, `_layout.tsx` files define navigators. Keep non-route code (components, hooks, utils) outside `src/app/`.
- Import `Link`, `router`, and `useLocalSearchParams` from `expo-router`.
- Docs: https://docs.expo.dev/router/introduction.md

## Building with EAS

Use EAS to build, sign, and submit the app in the cloud (`eas build`, `eas submit`) and to ship over-the-air updates (`eas update`) — no local Xcode or Android Studio required. Run EAS CLI as `bunx eas-cli <command>` in Bun projects, or `npx eas-cli@latest <command>` otherwise; substitute that for bare `eas` in docs examples.
Docs: https://docs.expo.dev/eas/index.md

## Notes (Obsidian vault)

`notes/` is the owner's working notes and the source of truth for what we do next.
- Before starting work: read `notes/README.md`, `notes/inbox.md`, `notes/later.md` and the plan in `notes/plans/` you work on.
- A product decision goes into its plan under `## Odluke` (dated); anything not done goes into `notes/later.md`; if something is open, put it under „Čeka tvoju odluku” and ask.
- When a task is merged: tick the plan, update the `README.md` board and `notes/done.md` right away.
- Keep it short; lowercase snake_case file names; Serbian content. No other folders.
- If `notes/` and `docs/superpowers/` disagree, `notes/` wins.

## Rules

- If `ios/` and `android/` directories do not exist, they are generated (Continuous Native Generation). Never create or edit them by hand — configure native behavior in `app.json` and config plugins.
- Expo Go only includes its bundled native modules. After adding a library with native code, the app needs a development build: `npx expo run:ios|android` locally, or `eas build --profile development`.
- Prefer recommended Expo modules over third-party libraries, and check your available skills before adding dependencies. Docs: https://docs.expo.dev/versions/latest/index.md

## Granice projekta i git pravila (lokalna pravila rada)

- **Samo unutar projekta:** Radim samo unutar `truck-log-mobile`. Sve van njega (čitanje, menjanje, pokretanje — Xcode build, instalacija na telefon, simulator, Chrome/DevTools, Metro van odobrenja, Docker, drugi repo npr. `truck-log`, `~/Library`, globalne konfiguracije, serveri) tek kad vlasnik odobri, svaki put.
- **Evidencija izlaska van projekta:** Svaki odobreni izlazak van projekta upisuje se **pre odlaska** u `notes/pristup_van_projekta.md` (tačan lokalni datum i vreme iz `date "+%Y-%m-%d %H:%M:%S %Z"` uzeto neposredno pre odlaska; šta, gde, zašto, dokle važi odobrenje). Jedno odobrenje važi samo za taj jedan posao.
- **Spojene grane ostaju:** Nikad ne brišem niti nudim brisanje spojenih git grana posle spajanja u `main` — istorija grana treba da postoji. Posle merge-a samo javim šta je spojeno.
- **`notes/` se ne commituju:** Ažuriram `notes/` prema sekciji iznad, ali nikad ne radim `git add` niti commit bilo čega pod `notes/`. Pre svakog commita proveravam `git status --short`, ostavljam `notes/` unstaged i dodajem samo kod, docs i config po konkretnoj putanji.
