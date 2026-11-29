# Phase 7: Taskbar Reminder overhaul

Builds on `phase-6.md` and `adr/0003-taskbar-overlay.md`. Everything here follows the same rules: the overlay is drawn by Noor only, nothing in Explorer, the registry or system files is modified, and text that is not from the verified Tanzil catalog is never presented as an ayah, hadith or scholar's saying.

## What changed for the user

**Messages and language**
- The separate "verse language" switch is gone. A bundled verse always shows its verified Arabic; a custom message is shown in whatever language and exactly as typed. Nothing in the list has to be a Quran verse.
- One interface language (English or Bengali) now drives every reminder surface: the reminder page, the card, the overlay's right-click menu, the tray entries and the banners. Setting: Taskbar Reminder > language.
- New list entry: **Next prayer** (live countdown, e.g. "Asr · in 1 h 20 min"), computed from the prayer schedule the scheduler already holds. It follows the interface language. The default list has it; existing users can add it with one button.

**Long text, pause, size**
- Text wider than the free space **scrolls** along one line: rests 2.5 s, eases in over 0.7 s, cruises at about 45 DIP/s, eases out, rests 2 s, repeats. Frames are paced at about 60 per second by a small pacing thread (a 40 ms `WM_TIMER` ticked every ~47 ms and moved whole pixels, which looked jerky), and the text is drawn at sub-pixel positions so it glides. It stands still while the pointer is over it and falls back to "…" when Windows animations are switched off.
- A paused message with no small line shows a pause sign in place of the usual mark; paused text is dimmed less (0.8) so it stays readable. The small line is 12 DIP (was 10.5).

**Where it sits**
- Centred icons: left of the icons, as before.
- **Left-aligned icons** (and any bar whose left side is crowded): in the gap between the last icon and the system tray. A Widgets button beside the tray counts as part of the tray.
- Hidden, with a reason, for: auto-hide, a full-screen app, a vertical taskbar, a gap smaller than 180 DIP, snooze, outside the schedule.

**Control from the taskbar**
- Right-click menu: next message, pause/resume changes, hide for 1 hour, hide for today, add to / remove from favourites, "don't show this again", change message (interval submenu), reminder settings, turn reminder off.
- The card has the same actions, plus Copy. Tray menu: show/hide (label now follows state), next message, show reminder details (a keyboard-reachable way to the card).
- Snooze is stored as `snoozedUntil` and survives a restart; "Resume" on the reminder page clears it.

**Rotation**
- Intervals: manual, 15 min, 30 min, 1 h, 2 h, 4 h, once a day (a new message at local midnight). Optional shuffle, "starred messages only", and a schedule (days and hours, overnight windows supported).
- The interval clock only runs while the reminder is visible and the user is active (no input for 5 minutes, sleep, full-screen, snooze and schedule gaps do not count).
- Each screen keeps its own position, and a message can be tied to one screen.

**Settings page**
- New page **Taskbar Reminder** (was a long section inside Appearance) with five tabs: Status, Messages, Rotation, Screens, Help & diagnostics.
- Messages: drag to reorder (keyboard up/down kept, with announcements), star, enable, edit, remove, show now. The preview is one line, capped at the real width, and scrolls like the taskbar. The add form says how many characters fit on the taskbar line.
- A hidden reminder is explained in plain words with the fix and a button that opens Windows taskbar settings. A dashboard banner appears if it stays hidden for a fixable reason for 8 s. A first-run tip explains click, right-click and hover.

## Engineering

- **One owner per field.** The native controller owns `currentItemId`, `lastChangedAt`, `snoozedUntil`, `paused` and `shown`. The dashboard changes them only through commands, and `save_settings` keeps the on-disk values, so a stale dashboard copy cannot undo a pause or hide. A save that changes only reminder options no longer touches the prayer scheduler.
- **No long waits on Explorer.** UI Automation connection and transaction timeouts are 1.5 s, and shutdown never waits more than 2.5 s for the reminder thread.
- **Cheaper measuring.** Poll every 400 ms while visible (1.5 s while hidden) using cached elements; the right-hand gap is measured only when the left side has no room, with one cached-property query per list. Text colour is sampled every 3 s from thin bands above and below the text (not from the bar's far-left edge, which can hold the Widgets icon).
- **Stable monitor ids.** A monitor is stored by its device interface path, not `\\.\DISPLAYn`; older settings that stored the device name still match.
- **Log file.** `noor.log` in the app log folder (rolls at 256 KB) records start/stop, why a taskbar is hidden (with the measured edges) and failures. Help & diagnostics shows the same measurements and can copy a report and open the folder.
- The card's route is `#/reminder-card`; the dashboard page is `#/reminder`.
- `vite.config.ts` ignores `src-tauri`, `dist` and `test-results` in the dev watcher (a cold start used to stall behind native build output).

## Verification (Windows 11 build 26300, 2560x1600, a second monitor at different scaling)

| Check | Result |
|---|---|
| Rust unit tests (`build-native.sh --test`) | 76 pass (layout incl. right gap and Start at the edge, schedule, local time, playlist, settings migration, scroll curve, prayer text) |
| `tsc`, `eslint`, vitest | clean, 43 pass |
| Playwright UI suite | 37 pass (6 new reminder-page tests, nav tests updated) |
| Scroll on a long message | rests, eases in, scrolls to the end, rests, repeats; whole quote readable; new frame every 16-17 ms measured on screen (about 60 fps), text edges stay crisp |
| Real Explorer restart | overlays on both monitors came back in place |
| Taskbar at the top | placed at the top edge |
| Vertical taskbar (left edge) | hidden with `verticalTaskbar`, back when restored |
| Small taskbar size | fits, text not clipped |
| Left-aligned icons | placed after the last icon, before the tray; also with Widgets beside the tray |
| Accent-colour taskbar (dark red) | light text chosen, readable |
| Second monitor switched off and on (Windows display switch) | its overlay removed and recreated |
| Full-screen browser (Edge kiosk) on the main monitor | main overlay hidden, back after closing |
| Start menu open | menu draws above; no overlap problem |
| Snooze 1 h / resume, schedule outside hours, next-prayer item, Bengali interface, pause sign | pass (status, view and screenshots) |
| Card (click) | opens above the clicked taskbar, actions work |
| Idle cost | about 0.5 % of one core, noor.exe about 48 MB working set (WebView2 processes are separate) |

Settings changed for these tests (taskbar position, size, alignment, Widgets, accent colour) were restored afterwards.

## Build

Installer, hashes and install notes are in `release.md` ("Taskbar Reminder overhaul build (phase 7)"). The installer is unsigned, so SmartScreen may warn.

## Not tested

- Display scaling or resolution change while running, and a real D3D exclusive full-screen game.
- High-contrast themes, Windows 10, ARM.
- Touch and pen input.
- Narrator reading the overlay (the window title carries the text; not exercised with a screen reader).
