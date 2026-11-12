# Noor Phase 5: setup, diagnostics, and release readiness

Date: 2026-11-11  
Status: **Implemented; automated, fixed-production native, physical audible-output, and unsigned NSIS installer acceptance checks pass. General distribution still requires a code-signing decision.**

## Implemented

### Guided setup

- The five-step setup now includes a bundled-audio Play Test, Stop Preview, and test-volume control.
- Leaving the audio step or closing setup stops a setup preview. It does not intentionally stop scheduled adhan.
- The widget step renders a real 360 × 560 preview from the unsaved location and calculation drafts. The schedule is calculated with the production `adhan@4.4.6` engine; sample prayer times are not used.
- Finishing setup persists the reviewed location and calculation settings. Setup copy now explains what is saved and when prayer times appear.

### Accessibility and resilience

- Setup and diagnostics layouts adapt to narrow screens without document overflow.
- Reduced-motion preferences disable nonessential animation, transitions, and smooth scrolling.
- Audio failures and invalid schedule states remain visible as actionable form errors.
- Existing keyboard navigation, focus management, responsive routes, and emulated-DPI behavior are covered by the complete earlier browser regression.

### Local diagnostics

General Settings now shows:

- Configured location label and prayer IANA time zone.
- Native schedule readiness, next eligible trigger, and last handled event.
- Noor 0.1.0, settings schema v1, `adhan@4.4.6`, Temporal 0.5.1, Rodio 0.21.1, and the system default audio output.
- Native errors with a recommendation to review location, calculation, and audio output settings.

The panel does not display precise coordinates and does not upload diagnostics. Browser previews identify themselves as such and cannot clear native history.

**Clear older history** requires confirmation and is disabled during playback. Clearing removes scheduled records and outcomes outside the active schedule, but retains handled outcomes whose occurrence keys belong to the active schedule. This preserves occurrence deduplication and prevents a second adhan after clearing diagnostics. A failed ledger save restores the previous in-memory ledger and blocks dispatch fail-closed.

### Windows packaging configuration

- Tauri bundling targets English NSIS with `installMode: "currentUser"` and project-local tool caching.
- The audio license is configured as an installed resource at `licenses/adhan.txt`.
- The pre-uninstall hook removes only Noor's per-user `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\Noor` value. It contains no settings or event-history deletion.
- Package, Cargo, Tauri application, and diagnostics versions are aligned at 0.1.0.
- `build-native.sh --installer` selects NSIS packaging; ordinary native builds remain unbundled and tests are unchanged.

## Final automated verification

All commands were run from `app/` after the scheduler-thread fix:

```sh
npm run lint
npm test
npm run build
PLAYWRIGHT_BROWSERS_PATH=./.playwright npm run test:ui
CARGO_NET_OFFLINE=true bash ./build-native.sh --test
```

Results:

- ESLint passes. Generated `src-tauri/target*/**` output is excluded from source linting.
- **23 Vitest tests pass in 3 files:** 15 prayer-engine tests, 5 settings tests, and 3 release-configuration tests.
- **27 Playwright tests pass:** all 24 Phase 1–4 regressions and 3 Phase 5 tests. Playwright discovery is restricted to `*.spec.ts`, so it does not execute the Vitest release-configuration file.
- Phase 5 browser coverage verifies setup audio controls, an unsaved draft schedule, reduced motion, responsive diagnostics, privacy-safe native details, and confirmed history clearing.
- **20 Rust tests pass**, including history clearing that retains active deduplication outcomes and scheduled playback/Stop/mute durability.
- TypeScript and the Vite production build pass. The main chunk is approximately **636.56 kB**, Adhan remains approximately **13.73 kB**, and the existing chunk-size warning is non-failing.
- The fixed offline no-bundle production build was 25,169,920 bytes with SHA-256 `4A611BAB271D7E1A4F690516B81205786615E4D4A3B99003EB96B6B3952D4D1E`; the production checks below used that artifact. NSIS bundling subsequently patched bundle-type information into `app/src-tauri/target-phase-5-fixed/release/noor.exe`. The current file is 25,169,920 bytes, SHA-256 `96F70EC44117273D5616BBA3AEEA99F2BDC07AAB0F934DFC1C70D5B5B9F13979`, and `Get-AuthenticodeSignature` reports `NotSigned`.

## Native responsiveness root cause and fix

The original Phase 5 executable became unresponsive after schedule updates. `Coordinator::publish_locked` emitted events and replaced the Windows tray menu directly from the scheduler thread while holding the coordinator mutex. This blocked native IPC and made the application unresponsive.

The fix clones the app handle and dispatches event emission and `sync_tray` through `run_on_main_thread`. Tray updates now run on Tauri's UI thread rather than the scheduler thread. The tray synchronizer receives cloned settings, so no coordinator lock is held by the UI callback.

The owner later closed the original broken process normally; it was not force-terminated. The fixed normal production executable then launched as PID 45688 at `app/src-tauri/target-phase-5-fixed/release/noor.exe` and completed the production checks below. The older `target-phase-5` binary and hash remain superseded.

## Verified isolated native checks

A diagnostic build at `app/src-tauri/target-phase-5-diagnostic/release/noor.exe` uses product name `Noor Diagnostic` and identifier `com.noor.prayercompanion.diagnostic`. This gives it a separate single-instance lock, settings, ledger, window state, and sign-in registration; production data was not used for these tests. Loopback-only WebView2 debugging allowed direct native IPC checks while desktop window enumeration was blocked by the original process.

Verified with the fixed diagnostic executable:

- General Settings and native diagnostics render correctly, and `get_settings`/`get_audio_status` respond immediately with a ready real schedule.
- Guided setup selected offline Wuhan and calculated real `adhan@4.4.6` times: Fajr 5:23 AM, Dhuhr 12:08 PM, Asr 3:07 PM, Maghrib 5:28 PM, and Isha 6:46 PM.
- Setup preview entered native `playing`/`preview` state at 10% volume. Setup saved `onboardingSeen: true`, Wuhan, and `appVolume: 0.1`.
- Clearing older history removed five scheduled records while retaining the active `Isha · missed` outcome for occurrence deduplication.
- Dashboard Play Test/Stop and per-prayer Fajr preview/Stop passed.
- Enabling and disabling master adhan took effect immediately; disabling stopped the preview and restored `masterEnabled: false`.
- Enabling sign-in launch created only the diagnostic `HKCU` Run value with `--noor-autostart`; disabling removed it and restored `launchAtSignIn: false`.
- Closing the dashboard hid it while retaining native schedule readiness, and `open_dashboard` restored it. Close-to-tray scheduler survival therefore passes in the isolated build.
- With the widget enabled, native IPC remained responsive. Its physical 540 × 840 size at 150% scaling is 360 × 560 logical pixels. All five real prayer rows render without horizontal or vertical overflow.
- Widget Fajr preview showed **Now: Fajr** and **Stop**. Stop restored tomorrow's Fajr countdown, native playback returned to `idle`, and the layout remained overflow-free.

The isolated diagnostic process was stopped after these checks by first verifying its exact executable path. The loopback debugging endpoint on port 9222 is closed. Physical audible speaker output was not certified; native playback state does not prove what the user hears.

## Verified fixed production checks

After the owner closed the old app, the fixed normal production executable launched as PID 45688 and loaded the real saved Wuhan schedule with responsive native IPC. The following passed:

- Dashboard Play Test/Stop and per-prayer Fajr preview entered native `playing`/`preview`; Stop returned `idle`.
- The production widget showed **Now: Fajr** and **Stop**. Stop restored tomorrow's Fajr countdown with no horizontal or vertical overflow.
- Actual tray **Unmute Adhan** saved `masterEnabled: true`; actual tray **Stop Audio** silenced an active preview; actual tray **Mute Adhan** restored `masterEnabled: false`.
- Production sign-in registration created `HKCU\Software\Microsoft\Windows\CurrentVersion\Run\Noor` with the fixed executable path and `--noor-autostart`. Disabling removed it and restored `launchAtSignIn: false`.
- Closing the dashboard retained schedule readiness and native responsiveness, confirming close-to-tray scheduler survival.
- Confirmed history clearing removed five older records while retaining active deduplication outcomes, including the current `Isha · missed` event.
- Actual tray **Quit Noor** exited gracefully. Final checks found zero Noor processes, zero port 9222 listeners, and no production Run entry.
- Original preferences were restored: app volume 80%, automatic adhan muted, sign-in launch off, and close-to-tray on.

A 1.5-second production preview at the restored 80% app volume entered native playback and stopped successfully. The owner then confirmed hearing the recitation, so physical audible-output acceptance passes through the Windows default output. Copied settings and ledger evidence are under `../proofs/phase-5/production-native-state/`.

## Verified NSIS packaging and installer acceptance

The successful installer command used the fixed Phase 5 target directory:

```sh
CARGO_TARGET_DIR="$(pwd -W)\\src-tauri\\target-phase-5-fixed" CARGO_NET_OFFLINE=true bash ./build-native.sh --installer
```

Two initial attempts downloaded and hash-validated official NSIS 3.13 but failed when Windows denied Tauri's rename of `.tauri/nsis-3.13` to `.tauri/NSIS` with `Access is denied. (os error 5)`. Copying the complete validated distribution to `app/src-tauri/target-phase-5-fixed/.tauri/NSIS/` worked around the environment-specific rename failure. The retry skipped extraction and `makensis` completed successfully.

Verified artifacts:

- Installer: `app/src-tauri/target-phase-5-fixed/release/bundle/nsis/Noor_0.1.0_x64-setup.exe`, 15,451,759 bytes (14.74 MiB), SHA-256 `B61F00997506AEE3E025B2DF1BBE962BEAE292A13837F72E17742930FDA27C01`, `NotSigned`.
- Current NSIS-patched main executable: 25,169,920 bytes, SHA-256 `96F70EC44117273D5616BBA3AEEA99F2BDC07AAB0F934DFC1C70D5B5B9F13979`, `NotSigned`.

The installer acceptance checklist passed:

- Current-user silent install exited 0, created one Noor 0.1.0 uninstall entry, both shortcuts, and the bundled license. The installed app loaded the real saved Wuhan schedule and exited through actual tray **Quit Noor** with no remaining process or debugging listener.
- Same-version reinstall exited 0, retained exactly one uninstall entry, created no startup duplicate, and preserved settings and prayer history byte-for-byte.
- Sign-in launch registered the installed executable with `--noor-autostart`. Silent uninstall exited 0 and removed the Run value, install directory, shortcuts, and uninstall entry.
- Uninstall preserved `settings-v1.json` and `prayer-events-v1.json`. Original preferences were then restored; both data files match their pre-install backups. No Noor process, Run entry, installed directory, or port 9222 listener remains.

Detailed evidence is under `../proofs/phase-5/installer-acceptance/`.

## Deferred Windows checks and release decision

Physical sleep/lock behavior, output-device switching, disconnected monitors, and multi-monitor DPI remain deferred. Noor still requires its process to be running and Windows to be awake; it does not register wake timers.

**Phase 5 implementation and unsigned current-user installer acceptance pass.** No signing certificate or signing-tool configuration is present. The installer and patched executable are unsigned, Windows SmartScreen may warn, and they must not be described as signed or generally distribution-ready. Broad distribution requires a code-signing decision and repeated installer/signature acceptance on the signed artifact. See `release.md` for build, data-preservation, signing, and acceptance procedures.
