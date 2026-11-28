# Noor Prayer Companion

Production Windows 11 application for Noor. Phase 1 provides the Midnight Emerald dashboard, Rust-owned validated preferences, onboarding, tray, close-to-tray, single-instance behavior, keyboard-accessible navigation, and native window-state persistence. Phase 2 adds offline prayer calculations, manual city/coordinate/IANA-zone selection, editable methods and offsets, immutable schedule snapshots, and a live Overview. Phase 3 adds the independent expanded native widget, live Appearance preview, shared schedule updates, deep links, drag/reset/restart geometry, and tray lifecycle. Phase 4 adds Rust-owned prayer scheduling, durable occurrence deduplication, licensed offline adhan playback, preview/Stop/mute controls, dynamic tray audio actions, and optional Windows sign-in registration. Phase 5 adds guided audio testing, an unsaved draft widget preview, reduced-motion/responsive polish, privacy-safe diagnostics, dedup-safe history clearing, and current-user NSIS packaging configuration.

**Release status:** all automated checks pass, and the scheduler-thread deadlock is fixed. The accepted Phase 5 executable/installer passed native schedule, playback/Stop, tray audio actions, sign-in registration, history clearing, close-to-tray survival, graceful Quit, current-user install/reinstall, uninstall cleanup, data preservation, and owner-confirmed audible output. The post-Phase-5 widget update adds whole-surface cross-monitor dragging, compact/horizontal resizing, a 300 × 260 minimum, and verified second-monitor persistence. Its new installer is `src-tauri/target-widget-resize/release/bundle/nsis/Noor_0.1.0_x64-setup.exe`; native widget verification and artifact hash/signature checks pass, but installation acceptance was not rerun to avoid disrupting the running production app. Both old and new artifacts remain unsigned; SmartScreen may warn, and general distribution requires a code-signing decision. See `../docs/phase-5.md`, `../docs/release.md`, and `../proofs/widget-movement-resize/verification.txt`.

## Frontend

```sh
npm ci
npm run dev
npm run lint
npm test
npm run build
```

Browser UI verification uses a workspace-local Chromium install and automatically starts/stops its temporary Vite server:

```sh
PLAYWRIGHT_BROWSERS_PATH=./.playwright npx playwright install chromium
PLAYWRIGHT_BROWSERS_PATH=./.playwright npm run test:ui
```

All **31 Playwright tests** pass. Coverage includes keyboard onboarding and focus restoration, mobile navigation and focus trapping, desktop Tab order, all dashboard routes at 375 px, emulated DPR 1.25/1.5/2, resize boundaries, location/calculation persistence, offline city changes, and configured layouts. Widget coverage checks exact schedule parity, tomorrow Fajr, safe empty state, overflow preferences, deep links, live Appearance updates, default/compact sizes at DPR 1.25/1.5, the 520 × 480 compact and 900 × 320 horizontal references, the 300 × 260 minimum, full-size restoration, and native drag/control exclusion. Audio coverage checks independent preferences, local preview and failure handling, mute, native schedule publication, sign-in preference, and playback/Stop without overflow. Phase 5 checks setup audio and unsaved draft schedules, reduced motion, responsive/privacy-safe diagnostics, and confirmed history clearing. Real native checks additionally passed on two physical monitors at 150% and 125% scaling; disconnected-monitor recovery remains unit-tested rather than physically certified.

Unit and release verification comprises **24 passing Vitest tests** in three files: 15 calculation tests, five settings tests, and four packaging/version tests. Playwright discovers only `*.spec.ts`; Vitest explicitly includes `tests/release-config.test.ts`.

## Prayer calculation and location

The calculation adapter uses exact `adhan@4.4.6` and `@js-temporal/polyfill@0.5.1` dependencies. Temporal loads before Adhan. The adapter validates settings, calculates with explicit Gregorian date fields, lets the engine apply method adjustments and nearest-minute rounding, then applies Noor offsets exactly once. It rejects missing/non-finite/non-monotonic times and creates immutable yesterday/today/tomorrow snapshots with absolute ISO instants.

Manual city search is entirely offline; any valid coordinates and IANA zone can be entered directly. Muslim World League is the suggested editable default. No method is inferred from nationality, and calculated times are not represented as mosque-authoritative. Polar-circle calculations remain unresolved rather than inventing times. See `../docs/phase-2.md` for supported methods, independent reference fixtures, verification, and limitations.

## Expanded widget

The native `widget` window is frameless, transparent, continuously resizable from 360 × 560 down to 300 × 260 logical pixels, and independent of dashboard visibility. Responsive modes include the compact 520 × 480 card and the 900 × 320 horizontal card; the minimum keeps the clock and next prayer usable. It shares the same real calculated schedule as the Overview and Appearance preview, including next prayer, countdown, tomorrow Fajr, explicit zones, and all five effective times. An unconfigured widget shows only the computer clock and location setup—never sample prayer rows.

Appearance settings synchronize immediately between webviews. Dragging any non-control surface area moves the widget within or across monitors, while buttons and links remain actionable. Dragged/resized geometry and upper-right reset persist through graceful Quit/restart; startup recovery clamps saved geometry to a connected work area. Tray actions restore the dashboard, toggle widget visibility, and quit Noor. Guided setup can preview the same widget from unsaved location and prayer-setting drafts. Real two-monitor, mixed-DPI checks and persistence evidence are in `../proofs/widget-movement-resize/`; see `../docs/phase-3.md` for implementation notes and limitations.

## Native scheduling and audio

A single Rust coordinator validates the real calculated schedule, owns the scheduler and one Rodio audio sink, and atomically persists occurrence outcomes. Occurrences use `locationProfileId|serviceLocalDate|prayer` identity and a 0–60 second trigger window; stale events become missed and interrupted playback never replays. Scheduled adhan preempts preview, preview does not write prayer events, and Stop/mute silence current playback. Native events synchronize dashboard, widget, and tray controls.

The ledger is stored at `%APPDATA%/com.noor.prayercompanion/prayer-events-v1.json`. The bundled recording is **Beautiful adhan.ogg** by **Adam-synagda**, dedicated under **CC0 1.0 Universal**. Native playback uses a local PCM WAV transcode without editing the recitation; no audio is downloaded at runtime. Source, hashes, conversion details, and license links are in `src-tauri/assets/LICENSE-adhan.txt`.

Automatic audio and Windows sign-in launch both default to off. Scheduling requires Noor to remain running and Windows to be awake; Noor does not register wake timers. See `../docs/phase-4.md` for architecture, verification evidence, remaining interactive Windows checks, and limitations.

## Diagnostics and history

General Settings shows the configured location label and IANA time zone, native schedule state, next eligible trigger, last handled event, application/engine versions, and default-output audio information. Precise coordinates are not shown or uploaded. Browser previews cannot clear native history.

**Clear older history** requires confirmation and stopped playback. It removes older/scheduled records while retaining handled outcomes in the active schedule, preventing duplicate adhan after clearing diagnostics. Failed saves restore the previous in-memory ledger and block dispatch fail-closed. The native history-clearing invariant and widget monitor-recovery cases are covered by the **22 passing Rust tests**.

## Native Windows build and installer

With the workspace portable LLVM/SDK toolchain:

```sh
CARGO_NET_OFFLINE=true bash ./build-native.sh
CARGO_NET_OFFLINE=true bash ./build-native.sh --test
```

The verified fixed Phase 5 build used a separate target directory:

```sh
CARGO_TARGET_DIR="$(pwd -W)\\src-tauri\\target-phase-5-fixed" CARGO_NET_OFFLINE=true bash ./build-native.sh
```

Its current NSIS-patched executable is `src-tauri/target-phase-5-fixed/release/noor.exe`, SHA-256 `96F70EC44117273D5616BBA3AEEA99F2BDC07AAB0F934DFC1C70D5B5B9F13979`. The earlier no-bundle production-tested artifact had SHA-256 `4A611BAB271D7E1A4F690516B81205786615E4D4A3B99003EB96B6B3952D4D1E`; bundling patches the target file. A default build without `CARGO_TARGET_DIR` writes `src-tauri/target/release/noor.exe`. With Microsoft C++ Build Tools configured, run `npm run build` and `cargo tauri build --no-bundle` instead. The older `target-phase-5` executable contains the scheduler-thread defect and is superseded.

For the isolated diagnostic profile, `bash ./build-native.sh --diagnostic` builds `Noor Diagnostic` with identifier `com.noor.prayercompanion.diagnostic`, keeping its settings, ledger, single-instance lock, and sign-in registration separate from production. `scripts/cdp-eval.mjs` supports loopback-only WebView2 checks; `NOOR_DISABLE_WIDGET=1` can suppress the widget for diagnosis without changing saved preferences. `NOOR_DISABLE_REMINDER=1` likewise suppresses the taskbar reminder. Do not enable WebView2 debugging for normal use or distribution.

The installer targets current-user English NSIS, includes the audio license, and removes Noor's per-user Run entry during uninstall without deleting user data. Build it with:

```sh
CARGO_TARGET_DIR="$(pwd -W)\\src-tauri\\target-phase-5-fixed" CARGO_NET_OFFLINE=true bash ./build-native.sh --installer
```

The historically accepted Phase 5 installer is `src-tauri/target-phase-5-fixed/release/bundle/nsis/Noor_0.1.0_x64-setup.exe`, SHA-256 `B61F00997506AEE3E025B2DF1BBE962BEAE292A13837F72E17742930FDA27C01`. Current-user install, real schedule readiness, same-version reinstall, uninstall startup cleanup, data preservation, and graceful tray Quit passed on that artifact. Cargo can remain offline, but first-time official NSIS tooling requires network access or a validated pre-staged cache. Copying the hash-validated NSIS 3.13 distribution into the target's `.tauri/NSIS/` cache works around this environment's denied cache-directory rename. WebView2 bootstrapping can also require internet if WebView2 is absent.

For the current widget-fix installer, run `CARGO_TARGET_DIR="$(pwd -W)\\src-tauri\\target-widget-resize" CARGO_NET_OFFLINE=true bash ./build-native.sh --installer`. The built installer is `src-tauri/target-widget-resize/release/bundle/nsis/Noor_0.1.0_x64-setup.exe`, 15,454,797 bytes, SHA-256 `6ABC0C43CA8ADD9BEB5DD5775C4D1962BD9B29B9782D60D9EFFB6B3D1B659A71`. Its NSIS-patched executable is 25,170,432 bytes with SHA-256 `2A71CC64954A5DA5094B5C941E474AA1F559F9E86EF0DECF7D6967C529B989EE`. Both report `NotSigned`. Install/update acceptance was not rerun on this artifact to avoid disrupting the running production app. Build, signing, data-preservation, and acceptance procedures are in `../docs/release.md`.

Native settings are stored at `%APPDATA%/com.noor.prayercompanion/settings-v1.json`. Rust validates the schema and atomically replaces the file; frontend writes are serialized. Existing browser-development preferences migrate only when no native file exists. Browser development continues to use local storage.

The official Tauri window-state plugin stores size, position, and maximized state in `%APPDATA%/com.noor.prayercompanion/.window-state.json`. Visibility is intentionally not restored from that file, preventing a close-to-tray dashboard from reopening invisibly; widget startup visibility comes from validated settings instead. Phase 3 native restart checks verified dashboard geometry, widget drag/reset persistence, single-instance restoration, and graceful tray Quit. The fixed Phase 5 production executable subsequently passed close-to-tray scheduler survival and actual tray graceful Quit. The widget update passed real two-monitor dragging/resizing and exact DISPLAY2 restart persistence at 150%/125% scaling; physical disconnected-monitor recovery and a broader hardware/DPI matrix remain deferred.
