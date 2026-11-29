# Noor Prayer Companion

Noor is a privacy-focused Windows 11 prayer companion built with React, TypeScript, Rust, and Tauri. It provides offline prayer-time calculations, a desktop widget, automatic adhan, and tray controls without requiring an account.

## Features

- Offline prayer-time calculations using `adhan@4.4.6`
- Manual city, coordinate, IANA time-zone, calculation-method, madhab, and offset settings
- Resizable desktop widget with compact, horizontal, and full layouts
- Whole-surface widget dragging within and across monitors
- Persistent widget position and size across application restarts
- Next-prayer countdown and all five daily prayer times
- Rust-owned adhan scheduling with occurrence deduplication
- Local audio preview, Stop, mute, and tray controls
- Dashboard close-to-tray behavior and optional Windows sign-in launch
- Local preferences and privacy-safe diagnostics

## Technology

- React 19 and TypeScript
- Vite 7 and Tailwind CSS
- Rust and Tauri 2
- Vitest, Playwright, and Rust tests
- NSIS current-user installer

## Repository layout

```text
app/                 Application source, tests, and Tauri configuration
  src/               React frontend
  src-tauri/         Rust backend, icons, audio, and Windows packaging
  tests/             Browser and release-configuration tests
server/              API, PostgreSQL schema and admin panel (see server/README.md)
docs/                Phase documentation, decisions, and release guide
NOOR_PRD.md          Product requirements and acceptance criteria
```

Local toolchains, build outputs, test artifacts, verification evidence, user settings, prayer-event history, and signing material are intentionally excluded from version control.

## Development setup

### Prerequisites

- Windows 11 with WebView2
- Node.js 20 or newer
- Rust and Cargo
- Tauri's Windows build prerequisites, including Microsoft C++ Build Tools

### Install and run the frontend

```sh
cd app
npm ci
npm run dev
```

### Run the native application

From `app/`:

```sh
cargo tauri dev
```

## Verification

From `app/`:

```sh
npm run lint
npm test
npm run build
PLAYWRIGHT_BROWSERS_PATH=./.playwright npx playwright install chromium
PLAYWRIGHT_BROWSERS_PATH=./.playwright npm run test:ui
cargo test --lib --manifest-path src-tauri/Cargo.toml
```

The browser suite starts and stops its own temporary Vite server. Prayer-time tests use the real calculation engine and independent fixtures rather than a substituted production engine.

## Build the installer

From `app/`:

```sh
cargo tauri build
```

The NSIS installer targets the current Windows user. Build artifacts are generated under `app/src-tauri/target/` and are not committed. Current artifacts are unsigned, so Windows SmartScreen may display a warning. See `docs/release.md` for packaging, verification, data-preservation, and signing guidance.

## Privacy and data

Since phase 8 the dashboard requires a Noor account (email + password or Google). The account stores your email, name, your own taskbar messages, your list and rotation settings; interaction events only if you opt in. Location, prayer times, adhan history and window geometry stay on this PC under `%APPDATA%/com.noor.prayercompanion/`; the saved sign-in is encrypted with Windows DPAPI. Prayer times and the adhan work without the account and offline.

Automatic adhan works only while Noor is running and Windows is awake. Calculated times are offline astronomical results, not mosque-authoritative timetables; an accurate system clock and correct calculation settings are required.

## Audio attribution

The bundled recording is **Beautiful adhan.ogg** by **Adam-synagda**, dedicated under **CC0 1.0 Universal**. Source, conversion, and license details are in `app/src-tauri/assets/LICENSE-adhan.txt`.

No overall project license has been selected yet.
