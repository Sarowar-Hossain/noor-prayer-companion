# Noor Phase 1: application foundations

Date: 2026-11-11  
Status: **Phase 1 application foundations verified; physical-monitor DPI pass deferred**

## Implemented

- Production `app/` React 19 + TypeScript + Vite shell, with Tauri 2 native Windows executable.
- Midnight Emerald tokens, Segoe UI Variable typography, responsive sidebar/top bar, mobile navigation, focus states, and reduced-motion handling.
- Working Overview, Adhan & Audio, Location & Calculation, Appearance & Widget, and General Settings destinations.
- Shared prayer/location/settings types and Zod-validated schema-v1 preferences with corruption fallback.
- Rust-owned settings at `%APPDATA%/com.noor.prayercompanion/settings-v1.json`, with atomic replacement, serialized writes, validation, and one-time migration from the browser-development store when no native file exists. Browser development still uses local storage.
- Five-step onboarding skeleton: Welcome, Location, Prayer settings, Adhan, and Widget. Back/Continue/Finish work; location and calculation remain explicitly unconfigured. No fabricated prayer times.
- Native tray, preference-controlled close-to-tray, and single-instance dashboard restoration.
- Official `tauri-plugin-window-state` persistence for window size, position, and maximized state. Visibility is deliberately excluded so a dashboard hidden to tray cannot reopen invisibly.
- Keyboard-operated onboarding and preferences, visible skip/focus states, mobile-menu focus trapping, Escape handling, route-change focus, and invoking-control focus restoration. Closed mobile navigation is inert, and its JavaScript breakpoint matches the 760 px CSS breakpoint.

## Verified

- Frontend lint and production build pass.
- Five Vitest persistence/migration tests and four Rust settings tests pass.
- Six Playwright tests pass: complete keyboard onboarding/reload and focus restoration; every route at 375 px; desktop Tab order through routes and preferences; mobile hidden-link exclusion, focus trapping, route focus, and Escape; every route at emulated DPR 1.25, 1.5, and 2; and resize boundaries at 375, 760, 761, 1000, 1001, and 1440 px with all five prayer rows preserved. The run reported no console errors or HTTP error responses; screenshots were inspected after navigation transitions settled.
- Offline native release build produces `app/src-tauri/target/release/noor.exe`.
- Real Windows onboarding walked through all five steps, including Back and Finish. Adhan/widget choices were written to the native JSON file.
- Existing WebView preferences migrated to the native file on first native launch.
- Adhan/widget choices survived process restart; the dashboard did not reopen onboarding or report a storage error.
- Disabling close-to-tray made the native Close button exit the process.
- Native move/resize input was saved to `%APPDATA%/com.noor.prayercompanion/.window-state.json`; relaunch restored the exact outer window rectangle. A separate maximized-session restart restored maximized mode. Verification copies are `proofs/phase-1/native-window-state-normal.json` and `proofs/phase-1/native-window-state-maximized.json`.
- Second launch left exactly one Noor process and reused the existing main window.

## Environment-limited verification

- DPR 1.25, 1.5, and 2 were emulated in Chromium and visually reviewed. A separate physical-monitor/multi-monitor DPI pass remains deferred; no display, power, sleep, or monitor settings were changed.

Phase 2 prayer calculation/location behavior, Phase 3 widget behavior, and Phase 4 audio scheduling are not implemented by this shell. Audio and widget toggles currently save preferences only, with that limitation stated in the UI.
