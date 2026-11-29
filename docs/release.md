# Noor 0.1.0 release guide

Date: 2026-11-12  
Distribution status: **Phase 5 installer acceptance passed; the post-Phase-5 widget fix is built and native-verified. The updated installer remains unsigned and its install/update acceptance was not rerun to avoid disrupting the running production app. General distribution requires a deliberate code-signing decision; Windows SmartScreen may warn.**

## Phase 5 verified build status (historical)

| Check | Result |
| --- | --- |
| ESLint | Pass |
| Vitest | 23 passed in 3 files |
| Playwright | 27 passed |
| Rust | 20 passed |
| TypeScript and Vite production build | Pass; existing non-failing chunk-size warning |
| Fixed offline native executable | Current NSIS-patched file at `app/src-tauri/target-phase-5-fixed/release/noor.exe`; 25,169,920 bytes; SHA-256 `96F70EC44117273D5616BBA3AEEA99F2BDC07AAB0F934DFC1C70D5B5B9F13979` |
| NSIS installer | Built and accepted at `app/src-tauri/target-phase-5-fixed/release/bundle/nsis/Noor_0.1.0_x64-setup.exe`; 15,451,759 bytes; SHA-256 `B61F00997506AEE3E025B2DF1BBE962BEAE292A13837F72E17742930FDA27C01` |
| Isolated native checks | Setup, diagnostics, history, playback, widget, sign-in registration, and close-to-tray recovery passed |
| Fixed production native checks | Real schedule, dashboard/widget playback and Stop, tray Mute/Unmute and Stop Audio, sign-in registration/removal, history clearing, close-to-tray survival, and graceful Quit passed |
| Physical audible output | Pass; the owner confirmed hearing the 1.5-second production preview through the Windows default output |
| Installer acceptance | Current-user install, real schedule readiness, same-version reinstall, startup cleanup, data preservation, and graceful tray Quit passed |
| Code signing | Installer and patched executable both report `NotSigned`; no signing certificate or tool configuration is present |

## Post-Phase-5 widget movement and resize fix — 2026-11-12

The accepted Phase 5 installer above is retained as historical evidence but does not contain this widget fix. The updated source adds whole-surface native dragging outside interactive controls, physical cross-monitor movement, compact 520 × 480 and horizontal 900 × 320 layouts, and a 300 × 260 logical-pixel minimum. Size and position continue to use native window-state persistence.

Current automated results are **31 Playwright tests**, **24 Vitest tests**, and **22 Rust tests**, plus passing ESLint and TypeScript/Vite builds. Real isolated Windows verification passed on DISPLAY1 at 150% scaling and DISPLAY2 at 125% scaling: native dragging in both directions, actual edge-resize clamping at 300 × 260, both reference layouts without overflow, a working native Location control, and exact restoration of DISPLAY2 bounds `(3000, 150)`, 650 × 600 physical pixels (520 × 480 logical) through actual tray Quit/restart. Production PID 32948 remained untouched, and the diagnostic process/debugging listener were closed afterward. See `../proofs/widget-movement-resize/verification.txt` for coordinates, evidence, and remaining limits.

The updated artifacts were built with `CARGO_TARGET_DIR="$(pwd -W)\\src-tauri\\target-widget-resize" CARGO_NET_OFFLINE=true bash ./build-native.sh --installer` from `app/`:

- Installer: `app/src-tauri/target-widget-resize/release/bundle/nsis/Noor_0.1.0_x64-setup.exe`; **15,454,797 bytes**; SHA-256 `6ABC0C43CA8ADD9BEB5DD5775C4D1962BD9B29B9782D60D9EFFB6B3D1B659A71`; `NotSigned`.
- NSIS-patched executable: `app/src-tauri/target-widget-resize/release/noor.exe`; **25,170,432 bytes**; SHA-256 `2A71CC64954A5DA5094B5C941E474AA1F559F9E86EF0DECF7D6967C529B989EE`; `NotSigned`.

These hashes supersede the Phase 5 artifact hashes for the widget-fix build. Install/update acceptance was intentionally not rerun on this new installer because production was left running and untouched; the earlier acceptance results apply only to the earlier Phase 5 artifact. Artifact observations are in `../proofs/widget-movement-resize/artifact-verification.txt`.

## Taskbar Reminder build (phase 6), 2026-11-28

Built from `app/` with `CARGO_TARGET_DIR="$(pwd -W)\\src-tauri\\target-phase-6" CARGO_NET_OFFLINE=true bash ./build-native.sh --installer` (Tauri downloaded its pinned NSIS 3.13 and `nsis_tauri_utils` 0.5.3, hash-validated).

- Installer: `app/src-tauri/target-phase-6/release/bundle/nsis/Noor_0.1.0_x64-setup.exe`; **15,557,525 bytes**; SHA-256 `042B99491B81E35D4B627BAA1C10BC3A1FE4850DD53AC19DF4A0DFA68513CC3F`; `NotSigned`.
- Installed executable (`%LOCALAPPDATA%\Noor\noor.exe`): 25,661,440 bytes; SHA-256 `03040FA5B37C0B7AD24479D58A9D6EEE08E44F2C6037FFA732B39E10F2222455`. The installer patches the executable, so its hash differs from the unbundled `target-phase-6/release/noor.exe`.
- Silent current-user install over the existing 0.1.0 exited 0, kept one uninstall entry, preserved settings (location, volume, sign-in launch, close-to-tray) and the prayer ledger, and the Run value `Noor` still points to the installed executable with `--noor-autostart`. The reminder started on its default (on, all screens, seven verses).
- Sign-in launch was already enabled for this installation. It is a user setting (default stays off per the PRD), not a build default.

## Reproduce the automated checks

Run from `app/`:

```sh
npm ci
npm run lint
npm test
npm run build
PLAYWRIGHT_BROWSERS_PATH=./.playwright npm run test:ui
CARGO_NET_OFFLINE=true bash ./build-native.sh --test
```

If the workspace-local browser is not installed, run this once first:

```sh
PLAYWRIGHT_BROWSERS_PATH=./.playwright npx playwright install chromium
```

The browser suite starts and stops its own temporary Vite server. Production prayer times always come from `adhan@4.4.6`; neither tests nor release builds substitute sample schedules.

## Build the Windows executable

With the workspace portable LLVM/SDK toolchain and standalone Cargo:

```sh
CARGO_TARGET_DIR="$(pwd -W)\\src-tauri\\target-phase-5-fixed" CARGO_NET_OFFLINE=true bash ./build-native.sh
```

Output:

```text
app/src-tauri/target-phase-5-fixed/release/noor.exe
```

The current NSIS-patched executable is 25,169,920 bytes, unsigned, and has SHA-256 `96F70EC44117273D5616BBA3AEEA99F2BDC07AAB0F934DFC1C70D5B5B9F13979`. The earlier no-bundle artifact used for fixed-production acceptance had SHA-256 `4A611BAB271D7E1A4F690516B81205786615E4D4A3B99003EB96B6B3952D4D1E`; bundling changes the target file, so do not use that earlier hash for the current executable. With Microsoft C++ Build Tools already configured, `npm run build` followed by `cargo tauri build --no-bundle` is the standard alternative. Do not assume the portable build artifacts and default `target/release` artifacts are the same revision. The older `target-phase-5` executable is superseded and must not be distributed as the fixed build.

## Build the NSIS installer

From `app/`:

```sh
CARGO_TARGET_DIR="$(pwd -W)\\src-tauri\\target-phase-5-fixed" CARGO_NET_OFFLINE=true bash ./build-native.sh --installer
```

`CARGO_NET_OFFLINE` applies to Cargo dependencies; it does not make Tauri's first-time NSIS tool download offline. The official tool package must be obtainable or pre-staged in Tauri's project-local tool cache.

Two initial attempts downloaded and hash-validated official NSIS 3.13 but failed when Windows denied Tauri's rename of `.tauri/nsis-3.13` to `.tauri/NSIS` with `Access is denied. (os error 5)`. Copying the complete extracted distribution to `app/src-tauri/target-phase-5-fixed/.tauri/NSIS/` worked around that environment-specific rename failure. The cached NSIS zip, executable, and Tauri plugin matched Tauri's expected SHA-1 values. The retry then skipped extraction and completed `makensis` successfully.

Verified output:

```text
app/src-tauri/target-phase-5-fixed/release/bundle/nsis/Noor_0.1.0_x64-setup.exe
```

The installer is 15,451,759 bytes (14.74 MiB), unsigned, and has SHA-256 `B61F00997506AEE3E025B2DF1BBE962BEAE292A13837F72E17742930FDA27C01`.

## Verified installer behavior

The built installer passed the current-user acceptance checklist:

- Silent installation exited 0 and installed under `%LOCALAPPDATA%/Noor`, with one Noor 0.1.0 uninstall entry, Desktop and Start Menu shortcuts, and the bundled Adhan license.
- The installed app loaded the saved Wuhan schedule with `scheduleReady: true`; actual tray **Quit Noor** exited gracefully with no remaining process or debugging listener.
- Same-version reinstall exited 0, retained exactly one uninstall entry, created no startup duplicate, and left settings and prayer history byte-identical.
- Sign-in registration pointed to the installed executable with `--noor-autostart`. Uninstall exited 0, removed the Run value, install directory, shortcuts, and uninstall entry.
- Uninstall preserved `settings-v1.json` and `prayer-events-v1.json`. The original preferences were restored after the sign-in cleanup test, and both files matched their pre-install backups.
- Tauri's WebView2 bootstrapper can still require internet access when WebView2 is not already installed.

Detailed observations and before/after data copies are under `proofs/phase-5/installer-acceptance/`.

## Local data and privacy

Noor stores native user data under `%APPDATA%/com.noor.prayercompanion/`:

- `settings-v1.json`: validated preferences.
- `prayer-events-v1.json`: bounded scheduling/playback occurrence ledger.
- `.window-state.json`: native window geometry managed by Tauri's window-state plugin.

Installed-uninstall acceptance confirmed that `settings-v1.json` and `prayer-events-v1.json` remain and retain their data. Back them up separately before any manual cleanup or destructive test. Guided setup and manual location entry work without account creation or location upload. Diagnostics show the location label and time zone, not precise coordinates, and are not uploaded.

Clearing older diagnostic history requires playback to be stopped. It preserves handled outcomes in the active schedule so clearing history cannot cause duplicate adhan.

## Signing and SmartScreen decision

No signing certificate, certificate thumbprint, signing tool, or timestamp configuration was found in the release configuration. The built installer and current NSIS-patched executable both report `NotSigned` through `Get-AuthenticodeSignature`.

Windows SmartScreen may warn about the executable or installer. Do not publish them as signed, trusted, or generally distribution-ready. Broad distribution requires a deliberate code-signing decision, a protected certificate, signing and timestamping, signature verification, and a repeat of installer acceptance on the signed artifact.

Verify the current artifacts before use, and verify them again after any signing or packaging change:

```powershell
Get-AuthenticodeSignature -FilePath <artifact>
Get-FileHash -Algorithm SHA256 -FilePath <artifact>
```

The current hashes are recorded in the verified-build table and `proofs/phase-5/installer-acceptance/verification.txt`. A self-signed certificate alone does not establish public SmartScreen trust.

## Native responsiveness isolation and verified recovery

The native hang was traced to `Coordinator::publish_locked`: the scheduler thread emitted events and replaced the Windows tray menu while holding the coordinator mutex. The fix dispatches event emission and `sync_tray` to Tauri's UI thread with `run_on_main_thread`, using cloned settings and status values. Native IPC remained responsive after the fix, including with the widget enabled and during real schedule updates.

The isolated executable is `app/src-tauri/target-phase-5-diagnostic/release/noor.exe`. Its diagnostic configuration uses product name `Noor Diagnostic` and identifier `com.noor.prayercompanion.diagnostic`, so its settings, event ledger, window state, single-instance lock, and `HKCU` Run registration are separate from production. Production data was not used for the isolated acceptance checks.

When `NOOR_DISABLE_WIDGET=1` is present, Noor keeps the native widget hidden and skips startup widget geometry recovery without changing the saved preference. Final verification used the widget enabled; the suppression switch was not needed for the successful fixed-build checks.

For an isolated diagnostic build and loopback-only WebView2 session, run from `app/`:

```sh
CARGO_TARGET_DIR="$(pwd -W)\\src-tauri\\target-phase-5-diagnostic" CARGO_NET_OFFLINE=true bash ./build-native.sh --diagnostic
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-address=127.0.0.1 --remote-debugging-port=9222" powershell.exe -NoProfile -Command "Start-Process -FilePath (Join-Path (Get-Location) 'src-tauri\target-phase-5-diagnostic\release\noor.exe')"
curl.exe --max-time 5 http://127.0.0.1:9222/json
```

`node scripts/cdp-eval.mjs "<expression>"` evaluates in the dashboard; `NOOR_CDP_TARGET=widget` selects the widget. Remote debugging is for isolated diagnosis only: do not enable it for normal use or distribution, do not expose it beyond loopback, and close the diagnostic app afterward. The diagnostic process was stopped after verifying its exact path, and port 9222 was confirmed closed.

Verified in this isolated build: guided setup and real Wuhan schedule calculation, setup preview and saved volume/location, responsive native IPC and diagnostics, dedup-safe history clearing, dashboard and per-prayer preview/Stop, master mute, diagnostic sign-in registration/removal, close-to-tray scheduler survival and dashboard restoration, and widget Now/Stop recovery without overflow. Physical speaker output was not certified.

The owner subsequently closed the original broken app. The fixed normal production executable launched as PID 45688 and passed real schedule/IPC readiness, dashboard and widget playback/Stop, actual tray Unmute/Mute and Stop Audio, production sign-in registration/removal, dedup-safe history clearing, close-to-tray scheduler survival, and actual tray Quit. Graceful Quit left zero Noor processes and no port 9222 listener. The original 80% volume, muted automatic adhan, disabled sign-in launch, and enabled close-to-tray preferences were restored. Evidence is under `proofs/phase-5/production-native-state/`.

## Completed live Windows acceptance

### Physical audible output

A 1.5-second production preview at 80% app volume entered native `playing`/`preview` and returned to `idle` after Stop. The owner confirmed hearing the recitation through the Windows default output. Physical audible-output acceptance therefore passes.

The fixed production checks above do not need to be repeated unless code or packaging changes. Guided setup and unsaved draft schedule/widget behavior were verified in the isolated diagnostic profile; production setup uses the same frontend and native coordinator implementation.

### Installer acceptance

The complete unsigned current-user checklist passed:

1. Recorded the actual installer filename, size, SHA-256, and `NotSigned` signature status.
2. Installed as the current Windows user, launched the installed app, verified the real saved schedule, and exited through actual tray **Quit Noor**.
3. Reinstalled the same version and confirmed one uninstall entry, no startup duplicate, and byte-identical settings/history.
4. Enabled sign-in launch, uninstalled, and confirmed Noor's per-user Run value was removed.
5. Confirmed `settings-v1.json` and `prayer-events-v1.json` remained, restored the original preferences, and confirmed no Noor process or debugging listener remained.

Process, registry, file/hash, and data-preservation observations are saved under `proofs/phase-5/installer-acceptance/`. Repeat installation and signature checks after any signing or packaging change. Unsigned acceptance does not establish public SmartScreen trust.

## Operating limitations

- Noor schedules adhan only while running and while Windows is awake. It does not wake a sleeping or hibernating laptop.
- Calculated times are offline astronomical results, not mosque-authoritative timetables. An accurate Windows clock and correct calculation settings are required.
- Physical sleep/lock, output-device switching, and disconnected-monitor certification remain deferred. Widget movement, resizing, and restart persistence passed on the two connected physical monitors at 150% and 125% scaling; this is not a broader hardware/DPI matrix certification.
- Phase 6 features are not part of this release.

## Taskbar Reminder overhaul build (phase 7), 2026-11-29

Built from `app/` with `CARGO_TARGET_DIR="$(pwd -W)\src-tauri\target-phase-7" CARGO_NET_OFFLINE=true bash ./build-native.sh --installer`.

- Installer: `app/src-tauri/target-phase-7/release/bundle/nsis/Noor_0.1.0_x64-setup.exe`; **15,618,829 bytes**; SHA-256 `7368CC732AC3B05B48ED1D835B3A284FA4F5F9B2EF502893CA9DAFC25C37D968` (rebuilt after the smooth-scroll change); `NotSigned`.
- Installed executable (`%LOCALAPPDATA%\Noor\noor.exe`): 25,853,952 bytes; SHA-256 `82EEFB4D86DF130598640B42C8EE286EF738F13321D599536EFEE1E878051E3F`.
- Silent current-user install over the existing 0.1.0 exited 0, kept one uninstall entry, preserved settings (location, volume, sign-in launch, close-to-tray) and the prayer ledger (backed up outside the repository first), and the Run value `Noor` still points to the installed executable with `--noor-autostart`.
- Behaviour, tests and what was not tested: `docs/phase-7.md`. The isolated "Noor Diagnostic" profile was used for the live Windows tests; the production app was stopped during them and started again after the install.

## Account and sync build (phase 8), 2026-11-29

Built from `app/` with `CARGO_TARGET_DIR="$(pwd -W)\src-tauri\target-phase-8" CARGO_NET_OFFLINE=true bash ./build-native.sh --installer`; the bundle talks to `https://noor-api.saeedglobalservices.com`.

- Installer: `app/src-tauri/target-phase-8/release/bundle/nsis/Noor_0.1.0_x64-setup.exe`; **15,665,063 bytes**; SHA-256 `42AFE10672D25B6D5E7C3467848995371DF5429411DF89F00BACF0C5E636FFA4`; `NotSigned`.
- **Not installed.** The dashboard requires a first sign-in, so install it only after the DNS record for `noor-api.saeedglobalservices.com` exists (`docs/phase-8.md`, "Owner's steps"). Settings, prayer history and autostart are kept by an in-place install as before; existing custom messages are uploaded to the account on the first sync.
