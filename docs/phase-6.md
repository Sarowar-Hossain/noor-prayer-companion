# Phase 6: Taskbar Reminder

A short, verified Quran excerpt drawn directly on the Windows taskbar. Design rationale: `adr/0003-taskbar-overlay.md`.

## What it does

- A native layered overlay window shows one line (16 DIP semibold Bengali, 20 DIP Arabic) plus a 10.5 DIP reference line at the left of the primary taskbar, with **no card, tint, border or shadow**. The taskbar colour is the background; text colour is chosen from the sampled taskbar luminance.
- Left click opens the `reminder-detail` card: Arabic, Bengali meaning (when cleared), sura and ayah, an "excerpt" label, next / full ayah (quran.com) / pause / settings. Right click opens a small menu (next, pause, hide, settings).
- Settings (Appearance page, native tray item "Hide/Show Taskbar Reminder"): show/hide, Bengali or Arabic, every 30 min / 1 h / 2 h / manual only, pause. Stored in `settings-v1.json` under `taskbarReminder`; default **on** (also for settings files from before this feature).
- Rotation is owned by Rust (wall-clock timestamps, survives restart, a clock set backwards restarts the interval). The text swaps; nothing scrolls, blinks or animates.
- Seven verses, Arabic from the Tanzil Project Uthmani text v1.1 (`app/src-tauri/data/taskbar-verses.json`), three of them labelled excerpts. Tests prove every excerpt is a verbatim substring of its ayah.
- **No Bengali meaning is bundled** (licence not confirmed, see ADR 0003). A Bengali request shows the verified Arabic. Add a cleared translation by filling `meaningBn` per verse and `bengaliSource` in the catalog; tests require the source whenever a meaning exists.

## Turning it on and off

Appearance > Taskbar reminder, the tray menu, or the overlay's right-click menu. `NOOR_DISABLE_REMINDER=1` suppresses it for diagnosis. Quitting Noor destroys the overlay; Explorer, taskbar files and sign-in are never modified (the registry is not touched; UI Automation, `SHAppBarMessage`, `SHQueryUserNotificationState` and pixel sampling are read-only).

## Verified on this machine (Windows 11 10.0.26300, 2560x1600 at 150 %, bottom taskbar, centred icons)

| Check | Result |
|---|---|
| Transparency / text | Glyph-only rendering over the taskbar; Bengali, Arabic with diacritics, ellipsis path exercised in spike |
| Click behaviour | Text block hit-tests as the overlay (`WindowFromPoint`), area past it and alpha-0 pixels resolve to `Shell_TrayWnd`; left click opens the card, taskbar empty-area click still reaches the taskbar |
| Right-click menu, next, pause/resume, persistence | Pass; `settings-v1.json` updated, state survives |
| Light theme | Text flips to dark on the light taskbar; restored to dark afterwards |
| Auto-hide (via `ABM_SETSTATE`) | Overlay hides while auto-hide is on, returns when restored |
| Fullscreen borderless window over primary monitor | Overlay hidden, returns afterwards |
| `TaskbarCreated` broadcast | Overlay stays/recovers (simulated; real Explorer restart not run, see below) |
| Quit | Process exits in ~0.1 s, overlay window gone; an external `WM_CLOSE` to the overlay is ignored |
| Cost (release, reminder on vs off) | +12 MB working set, +3 MB private/commit, +8 threads, ~62 ms CPU per 30 s (about 0.2 % of one core). The earlier 2 MB estimate did not hold; the default Direct2D target spawned about 40 threads and 50 MB commit until `D2D1_RENDER_TARGET_TYPE_SOFTWARE` was used |

Unit tests: `build-native.sh --test` (layout decisions, catalog verbatim/excerpt rules, rotation, settings migration) and `npm test`.

## Deferred Windows checks

- Real Explorer restart (it closes the user's open File Explorer windows, so only the `TaskbarCreated` message was simulated).
- Display scaling change, resolution change, second monitor plugged/unplugged, taskbar moved to the top, taskbar height "small" setting.
- Accent-coloured and acrylic taskbars; high-contrast themes; Windows 10.
- Real fullscreen games/video (D3D exclusive and browser video fullscreen); only a borderless window was tested.
- Taskbar with the Widgets button visible (code path covered by unit tests, not exercised live).
- Playwright UI tests could not run here (browser binaries not installed); `tsc`, eslint and vitest pass.
