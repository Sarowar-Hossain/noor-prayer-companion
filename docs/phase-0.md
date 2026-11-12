# Noor Phase 0: discovery and technical proof

Date: 2026-11-10  
Status: **Core native proof passed; hardware and product acceptance checks remain open**

## Scope and outcome

Phase 0 evaluated the proposed Tauri architecture, prayer calculation, time zones, location, audio, scheduling, persistence, and Windows lifecycle. It added executable domain and native Windows proofs under `proofs/domain` and `proofs/noor-windows-proof`.

**Verified here:** offline prayer calculation runs; schedules use absolute instants and service-local dates; the next-prayer window includes tomorrow; invalid inputs and unresolved polar calculations fail closed; occurrence policy suppresses duplicates and stale playback. Twelve automated domain tests pass and the production dependency audit reports zero vulnerabilities.

**Verified on real Windows:** Tauri 2 compiles into a native executable; two windows and the tray appear; a Rust scheduler fires after 15 seconds and Rodio reports a three-second test tone playing; native Stop works; audio fires with the dashboard closed and while the screen is locked; a second launch focuses the existing dashboard; explicit Quit exits; restart suppresses an already handled occurrence. Autostart creates and removes the expected per-user Run registry entry. A short sleep/resume cycle also completed without error, but did not exceed the 60-second stale threshold.

**Verified offline in seven native tests:** stale cutoff boundaries, immutable committed records, incomplete-write recovery, an actual helper-process abort followed by replay-suppressing restart, and widget position recovery for connected/disconnected/oversized monitor geometries. Widget positions now persist and clamp to a connected monitor's work area at startup.

**Still unverified:** actual extended sleep beyond 60 seconds, physical monitor/DPI changes, installer packaging, independent timetable accuracy, and production adhan licensing. No forced sleep or network access is required for the new automated checks.

## Local environment evidence

| Item | Observed |
|---|---|
| OS | Windows 11 Pro, 64-bit |
| Node.js / npm | 24.21.0 / 11.12.1 |
| WebView2 | 157.0.4341.42 installed |
| Rust / Cargo / rustup | Rust and Cargo 1.99.1 installed through official `rustup-init.exe` |
| Native toolchain | Portable LLVM 23.1.5 plus unpacked MSVC CRT and Windows SDK libraries |
| Tauri CLI | Standalone `cargo-tauri` 2.12.4 |
| Git | 2.47.1.windows.1 |

Microsoft Build Tools installation failed with exit 66 and its elevation prompt was cancelled; it is **not installed**. A portable non-elevated alternative was established instead. `cargo-xwin` itself could not finish because symlink creation requires an unavailable Windows privilege, so the proof supplies its unpacked include/library paths directly to `clang-cl` and `lld-link`.

Tauri's standard prerequisites remain Rust, Microsoft C++ Build Tools, and WebView2. The portable route is a local build workaround, not a replacement support claim for production distribution. Source: https://v2.tauri.app/start/prerequisites/

## Technology decisions

### Calculation and time zones

Pin `adhan@4.4.6` for the proof (MIT) and isolate it behind Noor's calculation adapter. It performs offline astronomical calculations and returns JavaScript `Date` values representing absolute UTC instants. Source and method parameters: https://github.com/batoulapps/adhan-js , https://github.com/batoulapps/adhan-js/blob/develop/METHODS.md

Use `@js-temporal/polyfill@0.5.1` until the supported WebView2 baseline provides Temporal. Load the polyfill before Adhan. The calculation adapter:

1. Validates coordinates, IANA zone, method, offsets, and high-latitude rule.
2. Constructs Adhan's input with explicit Gregorian year/month/day fields.
3. Uses nearest-minute engine rounding, then applies Noor offsets exactly once.
4. Stores base and effective `Temporal.Instant` values, not formatted strings.
5. Rejects non-finite results and non-monotonic effective schedules.
6. Calculates yesterday/today/tomorrow for next-prayer selection.

**Library discrepancy discovered:** the current README describes `PrayerTimes.isValid`, but the pinned 4.4.6 implementation does not expose that property. The proof therefore validates every returned prayer `Date` itself. Keep adapter tests and upstream release review mandatory.

The passing tests establish deterministic internal behavior, not religious authority or parity with a mosque. Before Phase 2 acceptance, compare documented city/date/method fixtures against independent trusted references and record tolerances.

### Location

Use Windows Runtime `Windows.Devices.Geolocation` only after an explicit foreground user action. Call `RequestAccessAsync`, perform a one-time `GetGeopositionAsync`, and handle denied/unavailable states. Microsoft documents that unpackaged desktop apps do not require a manifest location capability but still require permission. Source: https://learn.microsoft.com/en-us/windows/apps/develop/maps-and-location/get-location

Coordinates alone do not provide an IANA zone or city label. V1 should therefore launch with a small curated offline city dataset containing an explicit IANA zone per record, plus complete manual latitude/longitude/IANA-zone entry. Natural Earth is public-domain source material, but its populated-place records still need validated time-zone enrichment and provenance. Source: https://www.naturalearthdata.com/

Do not add IP geolocation by default. If later implemented, require separate disclosure/consent and label the result approximate. Do not depend on Google services or a network geocoder for basic setup in China.

### Native process and power lifecycle

See [ADR 0001](adr/0001-native-core.md). Rust exclusively owns scheduler and audio. Dashboard/widget visibility must not affect either.

Windows desktop apps are paused during Modern Standby, so the product must not claim sleep playback. Source: https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/integrating-apps-with-modern-standby

Use `WM_POWERBROADCAST` resume messages plus wall-clock drift detection. Reconcile after resume and system clock changes; missed occurrences never replay. Source: https://learn.microsoft.com/en-us/windows/win32/power/wm-powerbroadcast

### Persistence and occurrence identity

See [ADR 0002](adr/0002-occurrence-dedup.md). Use one Rust writer and an atomically replaced, schema-versioned local state file for the prototype. Evaluate SQLite if transaction/crash testing shows the file approach is insufficient. Do not assume Tauri Store's debounced autosave is a durable event ledger; explicitly save and verify recovery semantics. Store documentation: https://v2.tauri.app/plugin/store/

### Audio and licensing

Rodio is pinned to `=0.21.1` for the proof and sits behind the native audio coordinator. The observed three-second WAV test proves the native dispatch/playback path reports successfully; it is not broad hardware/output-device certification. Documentation: https://docs.rs/rodio/0.21.1/rodio/

No adhan recording has been selected or bundled. A generated WAV test tone is sufficient for the technical proof. Production adhan remains blocked until redistribution rights and attribution are documented. If no suitable asset is secured, use the PRD's user-supplied-audio fallback rather than shipping an unlicensed recording.

## Native proof and observed evidence

The prototype is intentionally plain and contains no production prayer UI or production recitation. It uses two webview windows, a native tray menu, official single-instance handling, a single Rust scheduler, Rodio playback, and a temporary-file/rename occurrence record.

Observed manual checks, with preserved output in `proofs/noor-windows-proof/evidence/`:

1. Launch produced both **Noor Native Proof** and **Noor Widget Proof** windows and the tray.
2. The scheduler fired after 15 seconds and the UI/log reported `Audio playing` for the test tone.
3. Closing the dashboard before a fresh trigger left only the widget alive; the native scheduler fired and the restored UI history reported audio playback.
4. A second launch restored the existing dashboard and logged `Second instance suppressed`.
5. Explicit Quit removed the proof windows and process.
6. Restart after the handled trigger logged `Duplicate suppressed` and did not replay.
7. Native Stop reported `Audio stopped` in the UI and log.
8. Locking Windows before a fresh trigger still produced the native audio event.
9. Toggling autostart created `HKCU/Software/Microsoft/Windows/CurrentVersion/Run/Noor Windows Proof` with the correct executable and argument; disabling removed it.
10. A short sleep/resume cycle played its event normally. A second attempt to test the 60-second cutoff was interrupted by early wake and paused at the owner's request.

The scheduler now commits triggers over 60 seconds late as `missed` and suppresses playback. Seven native tests pass: three occurrence-policy tests, one real process crash/restart test, and three monitor-recovery tests. The crash test uses `std::process::abort` immediately after commit and verifies restart suppression. Widget position persistence and work-area clamping are implemented; physical monitor/DPI changes remain untested.

## Phase 0 acceptance checklist

| Proof | Current result |
|---|---|
| Offline calculation and zone/date pipeline | **Passed: 12 domain tests** |
| Architecture and dedup policy documented | **Passed** |
| Native two windows + tray | **Passed on Windows** |
| Native scheduler and test-tone playback | **Passed on Windows** |
| Scheduled sound with dashboard closed | **Passed on Windows** |
| Single instance / no duplicate scheduler | **Passed on Windows** |
| Native durable ledger and restart recovery | **Passed: restart dedup, recovery tests, real crash/restart test** |
| Sleep/resume and stale-event suppression on hardware | Short resume + stale boundary tests passed; >60-second physical sleep deferred |
| Lock-while-awake audio behavior | **Passed in native log** |
| Autostart | **Passed: per-user registry enable/disable** |
| Monitor/DPI recovery | **3 recovery tests passed; physical monitor/DPI test deferred** |
| Explicit quit | **Passed on Windows** |
| Production adhan license/provenance | Open product/legal decision |
| Independent timetable reference comparison | Open; required in Phase 2 |

## Reproduce the proofs

Domain calculation and policy:

```sh
cd proofs/domain
npm ci --ignore-scripts
npm test
npm run demo
npm audit --omit=dev
```

Native application, from Git Bash with the portable toolchain preserved:

```sh
cd proofs/noor-windows-proof
./build.sh
./src-tauri/target/release/noor-windows-proof.exe
```

The helper supplies the local LLVM/SDK include and library paths. With Microsoft C++ Build Tools configured instead, run `cargo tauri build --no-bundle`. Standalone `cargo tauri` is required here: the environment's Node executable path causes the npm Tauri wrapper to invoke Cargo incorrectly. See `proofs/noor-windows-proof/README.md` for manual verification steps.

The domain demo prints calculated Wuhan times as a technical sample only. It is not live production data and must not be presented as mosque-authoritative.

## Main risks going forward

- **High:** native resume/clock-change behavior and crash-safe dispatch remain unproven on hardware.
- **High:** calculation correctness needs independent reference fixtures; passing invariants alone is insufficient.
- **Medium:** Adhan documentation/API drift requires adapter isolation and pinned-version review.
- **Medium:** offline city records need trustworthy IANA-zone enrichment.
- **Medium:** real audio-device, lock, and output-switch behavior can differ from preview tests.
- **High:** no licensed production adhan asset has been secured.
