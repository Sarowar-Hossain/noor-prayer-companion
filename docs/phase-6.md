# Phase 6: Taskbar Reminder

A short, verified Quran excerpt drawn directly on the Windows taskbar. Design rationale: `adr/0003-taskbar-overlay.md`.

## What it does

- A native layered overlay window shows one line (16 DIP semibold Bengali, 20 DIP Arabic) plus a 10.5 DIP reference line at the left of the primary taskbar, with **no card, tint, border or shadow**. The taskbar colour is the background; text colour is chosen from the sampled taskbar luminance.
- Left click opens the `reminder-detail` card: Arabic, Bengali meaning (when cleared), sura and ayah, an "excerpt" label, next / full ayah (quran.com) / pause / settings. Right click opens a small menu (next, pause, hide, settings).
- Settings (Appearance page, native tray item "Hide/Show Taskbar Reminder"): show/hide, Bengali or Arabic, every 30 min / 1 h / 2 h / manual only, pause. Stored in `settings-v1.json` under `taskbarReminder`; default **on** (also for settings files from before this feature).
- Rotation is owned by Rust (wall-clock timestamps, survives restart, a clock set backwards restarts the interval). The text swaps; nothing scrolls, blinks or animates.
- **Your own messages.** Appearance > Taskbar reminder > "Your messages" is one ordered list of the bundled verses and the user's own text. Add any text (up to 200 characters, optional small line under it, any language), edit, reorder with up/down, switch entries off, remove them, restore removed verses, or "Show" one right now. Rotation follows the list order and wraps. Custom text is shown exactly as typed (only line breaks/extra spaces collapse), labelled "আমার বাণী" unless the user gives their own small line, and is never presented as a Quran verse, hadith or scholar's saying. The Bengali/Arabic setting applies to bundled verses only. An empty or fully switched-off list hides the reminder (status "Nothing to show"). Settings from the first version (`currentVerseId`, no list) migrate to the default list of verses.
- **Small line is optional.** A custom message with no small line is shown on its own, larger (20 DIP, Arabic 25 DIP) and vertically centred; with a small line it uses the two-line layout. Nothing is invented under it, and the detail card hides the empty reference line.
- **Several monitors.** Appearance > Taskbar reminder > "Which screen": **All screens** (default; one overlay per taskbar, each with its own DPI, colour and free-space measurement), **Main screen only**, or one chosen monitor. A chosen monitor that is unplugged falls back to the main screen. The detail card opens on the monitor that was clicked. Verified on a 2-monitor setup with different scaling (see below).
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
| Two monitors (150 % and 125 %) | One overlay per taskbar for "All screens"; "Main screen only" and a chosen monitor each leave exactly one; clicking the second-monitor text opens the card above that monitor's taskbar |
| Quit | Process exits in ~0.1 s, overlay window gone; an external `WM_CLOSE` to the overlay is ignored |
| Cost (release, reminder on vs off) | +12 MB working set, +3 MB private/commit, +8 threads, ~62 ms CPU per 30 s (about 0.2 % of one core). The earlier 2 MB estimate did not hold; the default Direct2D target spawned about 40 threads and 50 MB commit until `D2D1_RENDER_TARGET_TYPE_SOFTWARE` was used |

Unit tests: `build-native.sh --test` (layout decisions, catalog verbatim/excerpt rules, rotation, settings migration) and `npm test`.

## Deferred Windows checks

- Real Explorer restart (it closes the user's open File Explorer windows, so only the `TaskbarCreated` message was simulated).
- Display scaling change, resolution change, monitor plugged/unplugged while running, taskbar moved to the top, taskbar height "small" setting, "show taskbar on all displays" turned off. Secondary-taskbar rendering was verified by window position, hit-testing and clicks, not by a pixel capture (GDI capture of the second monitor was unreliable here).
- Accent-coloured and acrylic taskbars; high-contrast themes; Windows 10.
- Real fullscreen games/video (D3D exclusive and browser video fullscreen); only a borderless window was tested.
- Taskbar with the Widgets button visible (code path covered by unit tests, not exercised live).
- Playwright UI tests could not run here (browser binaries not installed); `tsc`, eslint and vitest pass.
