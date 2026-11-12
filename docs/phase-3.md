# Noor Phase 3: expanded native widget

Date: 2026-11-11  
Status: **Phase 3 implemented and verified in browser tests and the native Windows release**

> **Post-Phase-5 update, 2026-11-12:** whole-surface native dragging now works across physical monitors, continuous resizing supports compact 520 × 480 and horizontal 900 × 320 reference layouts, and the minimum is 300 × 260 logical pixels. Real Windows checks passed at 150% and 125% scaling on two monitors, including actual edge resizing, both drag directions, working controls, and exact second-monitor geometry restoration through tray Quit/restart. Evidence is in `../proofs/widget-movement-resize/verification.txt`. The Phase 3 test totals and header-drag observations below are historical; current release totals are in `release.md`.

## Implemented

- A separate frameless, transparent Tauri widget window at `index.html#/widget`, independent of the dashboard and not a Windows Widgets board integration.
- Default logical size 360 × 560, minimum 300 × 260, resize support, taskbar exclusion, whole-surface dragging outside interactive controls, and dashboard-close independence.
- A shared `WidgetSurface` used by both the native widget and the Appearance live preview. Both use the same validated settings and calculated schedule revision as the Overview; no sample prayer times are used.
- Live date, clock, explicit clock zone and clock-source label, next prayer, countdown, tomorrow Fajr after Isha, all five effective times, and next/passed presentation states.
- An unconfigured state that keeps the computer-local clock visible, offers Choose location, and renders zero prayer rows until a real schedule can be calculated.
- Accessible location and overflow actions for Dashboard, Location, Widget Settings, adhan preference mute/unmute, always-on-top, and Hide Widget. The header also opens the dashboard on double-click.
- Appearance controls for widget visibility/startup visibility, always-on-top, seconds, computer clock, 12/24-hour display, 80–100% surface opacity, and upper-right position reset. Cosmetic changes save immediately and propagate between native webviews without restart.
- Separate native window capabilities. The widget receives only core defaults and start-dragging permission; dashboard deep-link routes are native-command allowlisted.
- Official Tauri window-state persistence for size, position, and maximized state. Startup recovery clamps saved bounds to the largest-intersection connected work area; a first run or reset places the widget at the upper-right inside the taskbar-safe work area.
- Tray actions for Open Dashboard, Show / Hide Widget, and graceful Quit. Widget close/hide updates the saved visibility preference. With `closeToTray=true`, closing the dashboard hides only that window. With it false, dashboard close exits Noor.
- Single-instance restoration reuses the existing dashboard and widget rather than creating another process or widget.
- Route changes now reset dashboard scroll position, so a widget deep link lands on the destination heading rather than the previous page's scroll offset.

## Verification

### Automated source checks

- ESLint passes.
- **20 Vitest tests pass:** 15 calculation tests and 5 settings tests. This includes the no-seconds `HH:MM` countdown assertion, tomorrow Fajr, real reference schedules, settings validation, and migration coverage.
- **18 Playwright tests pass:** all 11 Phase 1/2 regressions plus 7 Phase 3 tests.
- Phase 3 browser coverage checks Overview/widget absolute-instant parity, explicit zone and next-prayer identity, tomorrow Fajr after Isha, unconfigured computer time with zero fabricated rows, persisted overflow preferences, all three deep links, live Appearance changes, browser reset explanation, and zero runtime console/HTTP errors.
- Layout checks cover 360 × 560 and 328 × 500 at emulated DPR 1.25 and 1.5. Every prayer row and the footer remains inside the surface without document overflow.
- TypeScript and the Vite production build pass. Vite retains its non-failing main-chunk warning at approximately 615.69 kB; Adhan remains split at approximately 13.73 kB.
- **10 Rust tests pass:** six settings tests and four widget recovery/reset tests.
- Offline release build produces `app/src-tauri/target/release/noor.exe`.

### Real Windows checks

The release executable was exercised on Windows with its saved Wuhan, Asia/Shanghai configuration:

- Dashboard and widget displayed the same five calculated times, Dhuhr as next prayer, explicit Asia/Shanghai zone, and matching live countdown behavior.
- The frameless widget rendered at 540 × 840 physical pixels, corresponding to 360 × 560 logical pixels at 150% display scaling.
- Header dragging moved the window by −100/+200 physical pixels. Restart restored the dragged bounds exactly.
- Reset moved the widget to physical `(1990, 30)` with size 540 × 840. Graceful Quit saved those bounds, and another restart restored them exactly.
- Dashboard, Location, and Widget Settings deep links opened their intended routes. Appearance-to-Overview navigation reset scroll to the destination heading.
- Disabling seconds immediately changed both the native widget clock and countdown to `HH:MM` without restart. It was re-enabled afterward.
- Tray Open Dashboard and Show / Hide Widget worked. With `closeToTray=true`, dashboard close left the widget and tray alive.
- A second launch restored the existing dashboard and left exactly one Noor process and one widget.
- Explicit tray **Quit Noor** exited gracefully with zero remaining Noor processes. All native test windows/processes were closed after verification.

## Evidence

Workspace evidence is under `proofs/phase-3/`, including:

- `native-widget-final.png`: final real Windows widget after reset/restart.
- `native-widget-overflow.png`: native overflow actions.
- `native-dashboard-deep-link-top.png`: deep-linked Overview at its heading.
- `desktop-noor-tray-menu.png`: real tray menu.
- `browser-widget-default-125.png`, `browser-widget-compact-150.png`, and `browser-appearance-live-preview.png`: responsive browser evidence.
- `window-state-after-drag.json`: dragged physical bounds `(1890, 230)`, 540 × 840.
- `window-state-after-graceful-quit.json` and `window-state-final.json`: reset physical bounds `(1990, 30)`, 540 × 840.
- `native-settings-final.json`: Wuhan configuration, widget shown, seconds enabled, and close-to-tray enabled.

## Remaining and deferred work

- Prayer-time scheduling, notification behavior, licensed adhan playback, and actual audio preference application are Phase 4. The Phase 3 mute control persists a preference only and the UI says scheduling/audio arrive in Phase 4.
- Disconnected-monitor recovery remains unit-tested; no physical disconnect scenario was performed. The post-Phase-5 update passed real secondary-monitor preservation and mixed-DPI checks on the two connected displays at 150% and 125%, not a broader hardware matrix.
- The original Phase 3 native visual verification used 150% scaling. The later widget fix separately passed real 150% and 125% native checks, with evidence under `../proofs/widget-movement-resize/`.
- Calculated times remain offline astronomical results, not mosque-authoritative timetables. The app depends on an accurate Windows clock and the user's selected calculation settings.
- The release is an unbundled executable; installer/distribution packaging is not part of this phase.
