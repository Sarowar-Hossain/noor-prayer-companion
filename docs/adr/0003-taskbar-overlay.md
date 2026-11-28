# ADR 0003: Taskbar Reminder as a native per-pixel-alpha overlay

- Status: Accepted; Windows 11 behaviour verified on one machine (see `docs/phase-6.md`)
- Date: 2026-11-28

## Decision

Show the reminder with a small native Win32 layered window (`WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE`, topmost), drawn with Direct2D/DirectWrite into a premultiplied-alpha bitmap and applied with `UpdateLayeredWindow`. The detail card is a normal Tauri webview window (`reminder-detail`), because it is a conventional popup and reuses the React design system.

Windows 11 offers no supported API for placing text inside the taskbar (DeskBands were removed; reparenting into Explorer's window is unsupported and fragile). Noor therefore never touches Explorer, its windows, system files or the registry (registry is read-only).

### Why not a WebView overlay

A WebView2 window is a full rectangular surface that swallows clicks. A layered window with per-pixel alpha lets every fully transparent pixel fall through to the taskbar, which Windows documents and which was confirmed here with `WindowFromPoint` (alpha 0 resolves to `Shell_TrayWnd`).

### Click target

Pure alpha-0 gaps between glyphs also fall through, which would make the text almost unclickable. The text block is therefore filled with black at alpha 1/255 before the glyphs are drawn. That is a ≤0.4 % darkening of the taskbar colour (invisible; no card, border, tint or shadow) and makes the block hit-testable. `WS_EX_TRANSPARENT` is deliberately not used.

### Placement

- The free area is `taskbar.left … Start button left`, measured read-only with UI Automation (`StartButton`, optional `WidgetsButton`). If the Start button cannot be measured, or icons are left-aligned / the space is under 180 DIP, the reminder hides. Noor never estimates from registry values or draws over icons.
- Primary monitor only (`Shell_TrayWnd`). Horizontal taskbars only. Auto-hide taskbars hide the reminder.
- No appbar registration and no unconditional re-raising. The controller polls once per second only while visible, re-asserts topmost only when the taskbar is above the overlay in z-order, and reacts at once to `TaskbarCreated` (Explorer restart), display/DPI/theme changes and foreground-window changes.
- Fullscreen: hidden when `SHQueryUserNotificationState` reports D3D fullscreen / presentation mode, or when the foreground window covers the whole primary monitor.

### Colour

Text colour comes from the luminance of real taskbar pixels sampled left of the overlay (hysteresis 0.44–0.56), so light, dark, accent and translucent taskbars are all handled.

## Content and licensing

The Arabic text is the Tanzil Project Uthmani text, version 1.1, bundled verbatim (`app/src-tauri/data/taskbar-verses.json`), with the Tanzil notice kept in the catalog and a link to tanzil.net in the detail card. Excerpts are exact word-slices of the ayah and are labelled "আয়াতের অংশ".

Bengali meanings are **not bundled**. The QuranEnc terms for the Abu Bakr Muhammad Zakaria translation forbid modification/deletion (which conflicts with excerpting), require showing the latest version from the source and the version number, and state no explicit licence for use inside an app; permission to bundle could not be confirmed. Until a cleared translation exists, a Bengali request shows the verified Arabic text. The catalog and UI already support a `meaningBn` per verse plus a recorded `bengaliSource`.

## Consequences

- One extra thread pair (overlay message loop, reminder controller) and no WebView for the always-visible text.
- Features not yet verified: see "Deferred Windows checks" in `docs/phase-6.md`.
