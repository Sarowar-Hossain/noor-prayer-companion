# Noor Phase 4: native scheduling and adhan playback

Date: 2026-11-11  
Status: **Implemented; automated regression and offline release build pass. Interactive Windows control verification is incomplete.**

## Implemented

- A single Rust `Coordinator` owns the active immutable schedule, validated audio settings, event ledger, scheduler thread, preview state, and one Rodio `Sink` for all native playback.
- The React adapter calculates yesterday/today/tomorrow with the real `adhan@4.4.6` engine and sends absolute instants to Rust. The native scheduler never uses sample times, browser timers, or runtime downloads.
- Stable occurrence identity is `locationProfileId|serviceLocalDate|prayer`. Trigger edits do not erase a handled outcome. Only an eligible occurrence in the inclusive 0–60 second lateness window can play; stale occurrences become `missed` and are never backfilled.
- Disabled occurrences remain unconsumed and can still become eligible if enabled within tolerance. Backward clock movement does not replay handled events. Location/calculation changes invalidate the old native schedule until a fresh validated snapshot arrives.
- The schema-v1 ledger is bounded to 400 records and atomically replaced at `%APPDATA%/com.noor.prayercompanion/prayer-events-v1.json`. States are `scheduled`, `playing`, `stopped`, `completed`, `missed`, and `failed`. Interrupted `playing` records recover as `failed`, never as a replay instruction.
- Scheduled playback preempts preview. Preview never creates a ledger event. Stop silences immediately; stopping scheduled audio records durable `stopped`. Master mute also stops current playback and makes a scheduled stop durable.
- The bundled CC0 recording plays offline through Rodio using PCM WAV. The original Ogg Vorbis file and its SHA-256 are retained, and browser development uses a local Ogg copy. See `../app/src-tauri/assets/LICENSE-adhan.txt`.
- Master and per-prayer switches, voice selection, app volume, default-output explanation, Play Test, Stop, per-prayer previews, quiet state, license, and diagnostics are available in Adhan & Audio.
- The widget exposes `Now: <prayer>` and Stop during playback, then returns to next-prayer presentation. Overview exposes native playback/next eligibility and master control. Dynamic native events synchronize both webviews without a React playback timer.
- The tray provides Open Dashboard, Show/Hide Widget, Mute/Unmute Adhan, Stop Audio, and Quit Noor.
- `launchAtSignIn` defaults to false. General Settings uses the official Tauri autostart plugin; failed registration rolls the saved preference back to the actual Windows registration state.

## Automated verification

Final combined source checks:

- ESLint passes.
- **20 Vitest tests pass:** 15 calculation tests and 5 settings tests.
- **24 Playwright tests pass:** all 18 earlier browser regressions plus 6 Phase 4 tests. Phase 4 coverage includes independent audio preferences, preview without ledger writes, immediate mute, widget playback/Stop, real native snapshot publication without a React scheduler, audio failure, and sign-in preference control.
- The widget playback test uses the actual **360 × 560** viewport and asserts zero horizontal or vertical document overflow.
- TypeScript and the Vite production build pass. The final main chunk is approximately **628.02 kB** with the existing non-failing chunk-size warning; Adhan remains split at approximately **13.73 kB**.
- **19 Rust tests pass**, including absolute-instant parsing, tolerance boundaries, backward clocks, occurrence identity, disabled behavior, corruption fail-closed behavior, bounded atomic ledger recovery, bundled audio decoding, scheduled preemption, durable Stop, and mute.
- `CARGO_NET_OFFLINE=true bash ./build-native.sh` produces `app/src-tauri/target/release/noor.exe` using the portable LLVM/SDK toolchain.
- Vite prebundles `adhan` for browser tests after tracing showed its cold on-demand optimized-dependency request could leave the initial page waiting. This is test/development-server configuration; production schedules still come from the same real engine.

## Windows evidence and remaining live checks

The release was launched with the saved Wuhan, Asia/Shanghai configuration. Its dashboard displayed real calculated times, and the native ledger contains the matching `adhan@4.4.6` revision, real absolute instants, stale `missed` outcomes, and future `scheduled` occurrences. Evidence is under `proofs/phase-4/`:

- `01-overview-real-schedule.png`: native release Overview.
- `native-settings.json`: saved native configuration at capture time.
- `native-prayer-events.json`: real native scheduling ledger at capture time.
- `browser-audio-configured.png`: audio controls from the browser regression.
- `browser-widget-playing-360x560.png`: compact playback and Stop layout.

Windows control automation stopped responding during the interactive pass. Therefore this phase does **not yet claim** live verification of dashboard preview/Stop, widget Now/Stop, tray mute, close-to-tray scheduler survival, per-user Run registration/removal, or graceful tray Quit for this build. Those checks remain required before calling Phase 4 fully verified. The Noor process observed during this pass was left running rather than terminated through an unverified input path.

## Limitations

- Noor schedules only while its process is running and Windows is awake. It does not register a Windows wake timer, wake a sleeping laptop, or promise playback after sleep/hibernate. Extended physical sleep, lock, output-device switching, and multi-monitor certification remain deferred.
- Algorithmic tests with the real audio decoder are not physical speaker, Bluetooth-device, or hardware certification.
- Playback uses the Windows default output stream exposed by Rodio; there is no per-device selector in this phase.
- Calculated times are offline astronomical results, not mosque-authoritative timetables. Correct playback depends on an accurate Windows clock and the selected calculation settings.
- The release is an unbundled executable. Installer/distribution packaging is outside Phase 4.
