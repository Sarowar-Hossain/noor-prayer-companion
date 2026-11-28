# NOOR — Prayer Companion
## Product Requirements Document (PRD)

**Version:** 1.0  
**Status:** Implementation-ready proposal (not user-approved final)  
**Date:** 2026-11-10  
**Platform:** Windows 11 desktop (x64 first)  
**Product language:** English (v1)  
**Visual direction:** Midnight Emerald  
**Widget:** Expanded, floating desktop widget  
**Audience:** Individual Windows users who want accurate prayer times, a beautiful clock, and reliable automatic adhan while the PC is awake.

> **Implementation rule:** This PRD is the source of truth for product behavior, screen requirements and acceptance tests. AI coding agents must **not** invent additional features or silently change prayer-time formulas. Flag genuine ambiguities with a documented recommendation and proceed with sensible, reversible defaults. Build one vertical slice at a time and verify it before proceeding.

---

## 1. Product summary

Noor is a premium-feeling, lightweight, offline-capable Windows 11 prayer companion comprising:

1. **Expanded Desktop Widget** displaying live clock, local date, location, next prayer and countdown, all five daily prayer times, and adhan status.
2. **Full Dashboard** for daily overview, prayer calendar, adhan audio, location/calculation, widget appearance and general settings.
3. **Background Prayer Scheduler** living with the application's tray process, which plays the selected adhan once per eligible prayer when the PC is awake and audio is available.

The application must work without an account, keep settings locally, and permit automatic **or** manual city selection, calculation method, madhab, per-prayer offset, and explicit fixed-time overrides.

### 1.1 Primary jobs to be done

- “I want to know the current time and when the next prayer begins without opening an app.”
- “I want the adhan to play automatically when my Windows PC is on, including when the dashboard is closed.”
- “I want to change location and verify that times are appropriate to the local mosque.”
- “I want a polished widget that looks intentional on my desktop.”
- “I want predictable controls when I need to silence, test, or change the adhan.”

### 1.2 Success criteria

- Complete first-run setup without an account or technical knowledge.
- The widget and dashboard show **identical** prayer schedule data.
- Adhan triggers **at most once** per prayer occurrence after eligibility checks; no burst of outdated adhans on resume/restart.
- Changing location or calculation settings updates the displayed schedule and pending scheduler safely.
- All major settings are discoverable in no more than 3 navigation steps.
- The widget is readable over typical light/dark desktop wallpapers and is keyboard-accessible through associated controls.
- App remains responsive while audio plays; after dashboard closes, tray/scheduler/widget continue according to the user's preferences.

### 1.3 Explicit non-goals (v1)

- Mobile app, cloud sync, sign-in, social functionality, donations, Quran reader (the Taskbar Reminder, `docs/phase-6.md`, shows a handful of verified verses and is not a reader), qibla compass, mosque discovery, prayer-completion tracking, reminders to perform prayers, Ramadan timetable exports, custom audio downloading marketplace.
- Continuous GPS tracking or silent background geolocation surveillance.
- Guarantee of audio while Windows sleeps, hibernates, is shut down, or its audio device is unavailable.
- Claiming computed prayer times are authoritative for every local mosque.

---

## 2. Terminology and product rules

- **Prayer occurrence:** A particular prayer name plus its *service-local calendar date* and unique schedule version; v1 prayers: Fajr, Dhuhr, Asr, Maghrib, Isha.
- **Service-local:** Time/date in the time zone selected or inferred for the prayer location, **not necessarily the PC's zone**.
- **Calculated time:** The base prayer time from the selected astronomical method.
- **Effective time:** Calculated time plus method-specific adjustments and the user's per-prayer offset, unless a fixed local-time override is enabled for that date/prayer.
- **Adhan trigger time:** The effective time, unless the user has explicitly disabled adhan for that prayer.
- **Past/next:** Compare absolute instants, not clock-face strings. Once all five have passed, next prayer is next day's Fajr.
- **Sunrise:** Informational only, not one of the five obligatory prayers; should not trigger adhan.
- **Muted adhan:** Automated audio disabled, while schedule and widget continue working.

**Critical:** The user can travel or set a city unlike their computer's location. Every screen must clearly indicate which **prayer location and its time zone** is being used, with correct daylight-saving behavior where applicable.

---

## 3. Personas and key journeys

### 3.1 Personas

**A. Everyday user:** Wants clock, five prayers and automatic audio without dealing with configuration.  
**B. Traveler / international student:** May be in China today and another country later; needs fast manual location changes and no VPN-dependent reliance on Google services.  
**C. Precision user:** Follows a mosque's published timetable or a preferred madhab and wants minute offsets and manual overrides.

### 3.2 Core user journeys

**First-run:** Launch → welcome → choose automatic detection or city search/manual coordinates → verify timezone → choose calculation method and Asr rule → review sample times against mosque → enable selected adhans, test volume → place widget → finish.

**Everyday:** Windows starts → tray/background scheduler launches if autostart enabled → widget becomes visible → live clock and next countdown update → qualifying prayer arrives → audio plays once and notification appears if enabled → next prayer becomes active.

**Change city:** Open Location → search city or enter coordinates → preview new timezone/today's times → confirm → atomically replace schedule → refresh widget/dashboard and scheduler.

**Correct a time:** Prayer Calculation → select prayer → set adjustment (+/- minutes) or fixed local HH:mm override → preview calculated vs effective → save → scheduler reschedules; user can reset individually or all.

**Silence quickly:** Widget overflow or tray → Pause Adhan / Mute Adhan; visual status updates immediately. No audio plays while muted. Re-enable without altering schedule.

**Close dashboard:** Clicking X acts according to preference (default minimize to tray), and never silently kills the widget or scheduler. Explicit “Quit Noor” in tray exits the process and stops adhan.

---

## 4. Feature scope and priorities

Priority: **P0** necessary for launch; **P1** important post-core; **P2** optional/future.

| ID | Requirement | Priority |
|---|---|---|
| F-01 | Expanded clock/prayer desktop widget | P0 |
| F-02 | Full Overview dashboard | P0 |
| F-03 | Five-prayer local calculation and next-prayer countdown | P0 |
| F-04 | City search + manual coordinates/timezone | P0 |
| F-05 | User-initiated automatic location attempt with consent/fallback | P0 |
| F-06 | Calculation method, madhab, adjustments | P0 |
| F-07 | Per-prayer automatic adhan with reliable one-shot scheduling | P0 |
| F-08 | Tray, close-to-tray, startup preference, single instance | P0 |
| F-09 | Audio file selection from bundled licensed sounds, preview, volume | P0 |
| F-10 | Persistent settings, schedule recomputation, offline use | P0 |
| F-11 | Midnight Emerald UI/accessibility, widget placement persistence | P0 |
| F-12 | 30/31-day prayer calendar and date details | P1 |
| F-13 | Explicit fixed-time overrides (date-specific/recurring) | P1 |
| F-14 | Windows native notifications + preferences | P1 |
| F-15 | Hijri date with disclaimer/correction | P1 |
| F-16 | Appearance customization including transparency and clock seconds | P1 |
| F-17 | Configuration export/import, update preferences | P2 |
| F-18 | Custom user-provided audio files | P2 (post-MVP) |

The minimum public release should include all P0. The UI architecture must leave clean slots for P1 without showing dead-end controls.

---

## 5. Information architecture

**Navigation order** (fixed left sidebar in full dashboard):

1. **Overview** — live clock, next prayer, today’s times, location/status.
2. **Prayer Calendar** — month/list views and selected-day timetable (P1; hide until shipped).
3. **Adhan & Audio** — master switch, per-prayer control, voice, volume, testing, pause.
4. **Location & Calculation** — current location, calculation method, madhab, offsets, fixed overrides.
5. **Appearance & Widget** — theme, widget position/size, opacity, display toggles.
6. **General Settings** — launch/close/tray preferences, notifications, app information, reset.

Top bar: app mark, page title/context, selected city summary, window controls. Status/error content belongs where actionable; do not rely on ephemeral toast alone.

---

## 6. Design system — Midnight Emerald

### 6.1 Tokens

| Token | Value | Use |
|---|---|---|
| background/base | `#0F211C` | main canvas |
| background/deep | `#0B1915` | widget / deep surface |
| surface/raised | `#172E27` | cards, sidebar |
| surface/selected | `#29463A` | selected prayer/nav |
| surface/hover | `#345344` | hover surface (check text contrast) |
| accent/gold | `#CFB47F` | next prayer, focus, limited emphasis |
| text/primary | `#F3F0E7` | body and clock |
| text/secondary | `#B8C6BF` | metadata, subtitles |
| border/subtle | `#355044` | separators |
| success | `#9ACAAA` | enabled/valid status |
| warning | `#E5BA75` | degraded status |
| danger | `#E8A3A3` | failures and destructive actions |

Gold is an accent, **not** the default color of every icon. Avoid neon, random gradients, noisy Islamic patterns, glassmorphism as a dominant treatment, and large unused whitespace.

### 6.2 Typography, spacing and accessibility

- Primary Windows-style font: **Segoe UI Variable**, with safe system fallbacks. No bundled proprietary font needed.
- Time/number values use **tabular numerals** to prevent countdown width jitter.
- 8-pt spacing baseline; allowed micro-spacing 4 px. Dashboard outer padding 24–32 px.
- Dashboard card radius 12–16 px; widget radius 18–22 px; button radius 10–12 px.
- Text minimum: 12 px for auxiliary labels; typical body 14–16 px; numeric hero sizes 32–52 px according to window.
- Keyboard focus visible; buttons minimum 36–40 logical px height on desktop; no icon-only buttons without tooltip/accessible name.
- Target WCAG AA contrast for essential text; verify actual foreground/background pairs. Respect Windows reduced-motion, 125%/150%/200% scaling and high-contrast preferences where feasible.
- Motion: purposeful 150–250 ms; no continuous decorative animation. Seconds and countdown can tick without animating layout.

### 6.3 States

Every data-driven card must define **loading**, **ready**, **empty/unconfigured**, **offline**, **permission denied**, and **error** states. Errors use plain explanations and a clear retry/change-location action. Never display fabricated times as valid live data.

---

## 7. Screen W-01 — Expanded Desktop Widget

### 7.1 Purpose and size

An always-accessible, frameless, floating desktop companion. Not a Windows 11 native Widgets board integration; this is an **independent desktop window**.

- Default target: **360 × 560 logical px** (adjust after real measured layout); minimum **328 × 500** while retaining readability; allow resizable height or auto-size for system scaling.
- Rounded corners 20 px, subtle shadow, Midnight Emerald deep background, opacity 96% default.
- Initial position near upper-right or user-selected corner with 16–24 px inset from usable work area; **never** overlap taskbar automatically.
- Draggable via explicit header area; persist monitor identifier and bounds. If monitor disappears or resolution changes, clamp to visible work area.
- Optional Always on Top default OFF; prevent widget from permanently trapping focus. Hover actions must also be keyboard-accessible.

### 7.2 Visual hierarchy (top to bottom)

| Region | Approx. allocation | Contents |
|---|---:|---|
| Header | 40 px | Noor moon-star mark, `NOOR`, current city affordance, overflow/settings |
| Clock | 100 px | day and Gregorian date, large live time with AM/PM, city/country |
| Hero next-prayer card | 120 px | `UP NEXT · FAJR`, large remaining `HH:MM:SS`, optional small effective time and progress |
| Five-prayer list | 225 px | Fajr, Dhuhr, Asr, Maghrib, Isha; icon, name, formatted local time |
| Footer | 42 px | audio status, open dashboard, settings affordance |

Spacing and exact pixel measurements may adjust to avoid clipping; **no hidden prayers** in expanded default. Use the entire prayer list as a concise, visually stable scan surface.

### 7.3 Widget states and interaction

- Next upcoming prayer row highlighted with selected surface and gold text; passed prayer rows remain readable, not strikethrough.
- When it is after Isha, show **tomorrow's Fajr** as next, including `Tomorrow` annotation.
- If location not set: clock still displays **PC local time**, but prayer area says `Set your prayer location` and offers `Choose location`.
- If location differs from Windows timezone: label time clearly (`Prayer location time: Asia/Shanghai`); never silently mix clock and prayer times. Default clock follows **prayer location time** after configured; selectable PC local clock in Appearance with an explicit label.
- Countdown is derived from a monotonic-friendly wall-clock reconciliation strategy; re-sync on resume/time changes. Seconds optional.
- Footer audio status: `Adhan Enabled`, `Adhan Muted`, `Adhan Paused until ...`, or `Audio Unavailable`, with tooltip.
- Overflow menu: Open Dashboard, Mute/Unmute, Always on Top, Widget Settings, Hide Widget (does not quit app).
- Double-click empty header or click open-dashboard icon to open dashboard. Right click may offer context menu. No accidental audio when clicking prayer rows.
- On adhan playback show minimal non-obstructive `Now: Maghrib` and `Stop` affordance, then return to the regular widget.

### 7.4 Acceptance criteria

- W01-AC1: All five effective times, next prayer and countdown match Overview and scheduler for same schedule revision.
- W01-AC2: At 125%/150% scaling, nothing clips; text remains legible.
- W01-AC3: Drag/restart preserves valid position; disconnected monitor relocates safely.
- W01-AC4: Close dashboard does not close widget under default policy.
- W01-AC5: Widget's displayed clock zone is unambiguous, especially after switching cities.

---

## 8. Screen D-01 — Overview Dashboard

- **Window default** 1180 × 760 logical px; **minimum** 960 × 640; resizable with proper vertical scrolling. Sidebar width 216–232 px; content padding 24–32 px.
- Windows 11-compatible title bar controls and drag regions; preserve minimize/maximize/close semantics and keyboard shortcuts.

**Layout:**

1. Page header: `Overview`, location chip (`Wuhan, China` is sample only), date and edit-location action.
2. First content row: left `Live Time & Date` card (time, Gregorian/Hijri when enabled, zone); right larger `Next Prayer` hero (name, effective time, remaining, method summary).
3. Second row: `Today's Prayer Times` main card, five scannable rows with status `Passed / Next / Upcoming`, sunrise as optional **non-prayer** info underneath; `Adhan Status` compact card with master switch and next audio eligibility.
4. Bottom: a slim daily prayer timeline and `View Calendar` link when P1 shipped.

**Interactions:** select prayer row → details popover showing base/effective time and any offset; change city via location chip; open audio controls from adhan card. Avoid fake “Completed” status: passage of clock time does not mean the user prayed.

**Acceptance:** Header never confuses physical location with configured prayer city; time cards and widget stay consistent, including across midnight and DST.

---

## 9. Screen D-02 — Prayer Calendar (P1)

- Header with previous/next month, Today action, Month/List segmented selection.
- Month view dates show compact Fajr and Maghrib (or a subtle event indicator); on click, selected day's five-prayer detail in right panel or below depending on width.
- List view gives day/date with five prayer columns; horizontally scroll as needed; no unreadable condensed text.
- Month calculations use configured location, method and date-specific adjustments; local date is per prayer zone.
- Explicit label on future times: `Calculated — subject to settings changes`.
- Optional Hijri date with configurable day adjustment and accuracy disclaimer due to moon sighting. Do not label Hijri date religiously authoritative.
- Blank/offline state: local calculation should work without internet once location is configured. Calendar is read-only in MVP; no per-day editing here unless linked to calculation settings.

Acceptance: Month boundaries, leap days, DST transitions and location switches yield correct time-zone dates; month navigation is keyboard operable.

---

## 10. Screen D-03 — Adhan & Audio

### 10.1 Layout

- Header `Adhan & Audio` with master status and explanatory subtitle.
- Top `Automatic Adhan` card: master enable switch (default **OFF until first-run opt-in**); state summary, `Play Test` and `Stop` controls.
- `Prayer Controls` card: five rows with prayer name, enable toggle (Fajr/Dhuhr/Asr/Maghrib/Isha), chosen sound and `Preview` action; if master off, per-prayer switches stay configured but playback inactive.
- `Audio` card: bundled adhan voice dropdown with clear license/credit info, volume slider 0–100%, test tone/preview, show currently selected output if discoverable; otherwise `System default output`.
- `Notifications` card (P1): separate native notification toggle and preview; audio and toast are separate channels.
- `Quiet Controls`: Mute until manually unmuted; P1 optional pause for 1 hour/until tomorrow with explicit expiration label.

### 10.2 Playback policy

- Audio may play only if: app process/scheduler running, master enabled, prayer enabled, occurrence not already handled, now within eligible trigger tolerance, and not explicitly muted.
- Playback uses prepackaged audio files with verified distribution rights. **Do not fetch or redistribute copyrighted recitations without permission.** Ship with a properly licensed file or require user-supplied audio until licensing confirmed.
- `Preview` is explicitly labelled test and **must not** mark occurrence played or alter prayer schedule.
- Audio preview stops prior preview, and never overlaps scheduled adhan. Scheduled event takes priority, and stops preview first.
- While adhan is playing, provide Stop button in dashboard, tray, and if possible widget. Stopping counts as handled; no retry of same occurrence.
- If output muted, device missing or system volume 0, notify/status if possible; **do not promise audible playback**. Do not override system master volume.
- When time is altered during playback, finish or stop based on explicit policy: default continue current playback; do not start another occurrence for same prayer/date.

### 10.3 Acceptance

- Every prayer independently toggles.
- A master mute causes immediate silence and prevents future audio until enabled.
- Test playback never affects scheduled-event deduplication.
- Wrong/missing audio file results in visible error, no crash or retry storm.

---

## 11. Screen D-04 — Location & Calculation

### 11.1 Location panel

- Two choices: `Detect My Location` (explicit user click and permission) or `Choose Manually`.
- Manual city search must show city, region, country and **IANA timezone** to disambiguate duplicate city names. Prefer offline bundled city data (modest curated set) with an optional online geocoding provider; offer full offline manual latitude/longitude/timezone entry.
- Detection can rely on Windows geolocation where supported, with clear consent; optional IP-based approximate fallback **only after explicit disclosure**. Handle denied/unavailable/no-network states without blocking manual mode.
- City result preview: country, coordinates to sensible precision, IANA zone, `Apply Location`.
- Display and validate coordinate ranges: latitude -90..90, longitude -180..180; validate time zone identifier.
- Default: do **not** blindly assume PC timezone equals chosen city timezone or that IP location is exact (VPNs may mislead).

### 11.2 Calculation panel

- Calculation method dropdown, showing description and known parameters (e.g. Muslim World League, Karachi, Umm al-Qura, Egyptian, Singapore, Moonsighting Committee, other supported methods).
- Madhab / Asr rule: `Standard (Shafi'i / Maliki / Hanbali)` or `Hanafi`; include readable explanation that this changes Asr calculation.
- High-latitude rule and polar fallback as advanced options, only where supported by selected engine.
- Per-prayer integer offset controls, default 0; recommended UI bounds -120 to +120 minutes with explicit warning for large offsets (these bounds are product policy, not a religious assertion).
- **P1 manual fixed-time overrides:** per-prayer `Use fixed local HH:mm` for current day / selected date / recurring, with clear timezone and conflict warnings. A fixed time is not astronomical and is never silently copied to a new location. On location switch, disable/confirm location-scoped overrides rather than migrating them.
- Diff preview table columns: Prayer, Calculated, Adjustment, Effective, Audio enabled. Confirmation before Apply.
- `Reset to calculated` and `Reset all adjustments` require confirmation if user-configured settings would be lost.
- If effective times become non-monotonic (e.g., Dhuhr after Asr) show warning and block invalid schedules for automatic adhan until corrected; never quietly reorder prayers.

### 11.3 Source authority and honesty

The app provides mathematically calculated times, not guaranteed mosque-authoritative times. Users should compare against their trusted local mosque timetable. Do **not** select a calculation method solely from nationality or infer religious school from city. First-run should require explicit method review; a suggested regional default is acceptable if labelled `Suggested` and editable.

### 11.4 Acceptance

- City switch updates both views and scheduler atomically.
- Same physical instant displays correct new local wall-clock time; time zone follows daylight-saving rules.
- Offline manual entry works.
- Method or madhab switch clearly changes effective times when expected.
- Manual adjustment never creates duplicate adhan for an already handled occurrence.

---

## 12. Screen D-05 — Appearance & Widget

- Left section: **Live Widget Preview**, scaled but with real typography and bounded dimensions.
- Right sections: widget visibility, startup visibility, size (Expanded default), opacity (80–100%, default 96%), always-on-top (off), clock seconds (on), 12h/24h, show Hijri date (off until P1), show sunrise (optional), show prayer location/timezone label (always on if different from PC), snap-to-corner / drag reset.
- Theme selector: v1 **Midnight Emerald only**; architecture ready for future themes. Do not expose nonfunctional theme tiles.
- Toggle `Use prayer location clock` (default) vs `Use computer clock`, with prominent zone indicator for the latter.
- Button `Reset widget position` guarantees widget is brought onto visible screen.
- Preview updates immediately but persists only after Apply where settings involve positioning or opacity. Avoid contradictory mixed save behavior: choose instant updates for cosmetic toggles with `Undo` toast, and explicit Apply for multi-field location calculation changes.

Acceptance: Background wallpaper legibility at 80% opacity; monitor/DPI changes do not strand widget offscreen.

---

## 13. Screen D-06 — General Settings

- **Startup:** `Launch Noor at Windows sign-in` (default OFF until user chooses); `Show widget at startup` (default ON when app launches).
- **Window closing:** `Close to system tray` (default ON), `Hide dashboard only`, and explicit Quit from tray. Explain the difference.
- **Tray:** click opens dashboard; context menu `Open Dashboard`, `Show/Hide Widget`, `Mute/Unmute Adhan`, `Stop Audio` if playing, `Quit Noor`.
- **Notifications** (P1): enable native toast, preview, explain Focus Assist/Do Not Disturb may suppress notifications.
- **Diagnostics:** current configured location, zone, next trigger, last event outcome, app version, library versions, anonymized local logs/export (P2), and clear log control.
- **Privacy:** no account, local storage, opt-in location, explain any geocoding or update network calls.
- **Advanced:** restore default settings (confirmation), export/import (P2), check for update (P2).

Acceptance: Closing main window under default keeps tray/widget/scheduler; Quit stops all processes cleanly; startup preference stays consistent with OS registration.

---

## 14. Onboarding and empty-state UX

Steps:

1. **Welcome:** `Welcome to Noor` → one-line purpose; `Get Started`.
2. **Location:** `Detect my location` or `Choose a city`; optional coordinates; permission disclosure and fallback.
3. **Prayer settings:** method/madhab preselected only as *suggestions*, inspect five example times, confirm.
4. **Adhan:** explicit `Enable automatic adhan` opt-in, sound/volume test; notification opt-in separately if available.
5. **Widget:** live preview, position, `Finish Setup`.

A user may skip adhan but **not** location/calculation confirmation if prayer times are to be displayed as valid. Allow restarting onboarding from Settings; preserve previously accepted values when editing.

Error copy examples:
- `Location access is unavailable. Search for a city or enter coordinates.`
- `Prayer times could not be calculated for these settings. Change the method or high-latitude rule.`
- `The selected audio file could not be played. Choose another sound.`
- `No audio was played while your PC was asleep. Noor is ready for the next prayer.`

---

## 15. Prayer calculation and time zone domain requirements

### 15.1 Preferred calculation engine

Use a maintained, tested offline astronomical library (evaluate **adhan-js** and supported forks/alternatives; audit license, maintenance, supported methods, DST/timezone conversions and high-latitude behavior before pinning a version). Prayer calculation and presentation should be separate modules. No API key or internet required for calculation once coordinates and timezone are known.

### 15.2 Deterministic pipeline

1. Determine configured location, latitude/longitude and IANA timezone.
2. Choose **service-local date** in that timezone (not PC date).
3. Get base five prayer times for this date using chosen method/madhab/high-latitude rule.
4. Apply engine-supported method-specific minute adjustments/rounding in a single defined order; document and test the actual order.
5. Apply Noor user offsets and, where P1 enabled, explicit fixed-time overrides.
6. Validate resulting schedule, attach absolute instant and formatted service-local wall time.
7. Calculate at least **yesterday/today/tomorrow** as needed for safe next-prayer and clock-boundary logic; P1 calendar computes its selected month.
8. Publish a **versioned immutable schedule snapshot** consumed by widget, dashboard and scheduler.

Do not store only formatted `HH:mm` as canonical data: store absolute time plus timezone and rule source. Display effective vs calculated times clearly in advanced detail.

### 15.3 Time edge cases

- Daylight-saving forward/back shifts, time zone change, PC clock corrections, manual clock edits, app suspend/resume, leap years, year boundaries.
- High-latitude missing/undefined Fajr or Isha must show explanatory error and configurable supported fallback; **never** invent a prayer time.
- Local override of an ambiguous or nonexistent DST clock-time must be validated with clear resolution policy; prefer rejection with helpful message for nonexistent time.
- Crossing midnight: next prayer may be tomorrow's Fajr. Date association uses location timezone.
- If system time is materially incorrect, Noor cannot guarantee exact adhan. Explain reliance on accurate Windows clock/time sync.
- Different juristic calculation methods legitimately differ. App must not imply a universal single correct minute.

---

## 16. Background scheduling and Windows lifecycle

### 16.1 Core policy

This is a **desktop process with tray/background capability**, not a guaranteed OS service that can play audio in every power state. Scheduler should run independently of whether the main dashboard window is visible. Keep it within the Tauri application process initially; **do not** make audio depend on an active React component, mounted view, or browser timer alone.

### 16.2 Scheduler algorithm and idempotency

- Compute next eligible absolute trigger for configured prayer rules.
- Use a native/Rust scheduling layer or equally reliable lifecycle-aware app-level coordinator, with wall-clock revalidation and monotonic timer strategy where appropriate. Re-check after wake/resume, clock zone changes, settings updates, and system time corrections.
- Persist a handled-event record with key e.g. `prayer-local-date + prayer-name + configured-location-id + effective-trigger identity` (exact dedup strategy to be finalized and tested to avoid both duplicates and incorrect suppression after edits).
- **Trigger tolerance:** recommended 0–60 seconds after intended instant while app is actively running; configurable internally. If later than this (e.g. wake from sleep), mark as `missed`, no stale adhan replay.
- At app startup, past events must not retroactively fire.
- Stop audio only if user requests it, quit happens, or another explicit lifecycle safety rule applies.
- Audio event dispatch must be idempotent, with a durable record of `scheduled / playing / stopped / completed / missed / failed` status.
- On significant settings change, cancel/replace future scheduled work **atomically**. Already-handled same real-world prayer should not replay just because a small offset changed; define a robust policy with regression tests.

### 16.3 Power states and system constraints

| Windows state | Expected v1 behavior |
|---|---|
| PC awake, Noor running | Scheduled adhan plays if enabled and output available |
| Dashboard minimized or closed to tray | Scheduler continues |
| Widget hidden, Noor in tray | Scheduler continues |
| Screen locked, OS awake | Best effort; subject to Windows audio/session policies; test |
| PC sleeping / hibernating | **No guaranteed adhan**; do not claim otherwise |
| PC turned off / signed out | No adhan |
| Resume after missed prayer | Do not replay stale audio; show optional missed notification/status |
| Windows Do Not Disturb | Notifications may be suppressed; audio behavior must follow app/system audio settings |

Do not build wake-the-PC promises into MVP. Waking a system reliably is platform/device/power-policy specific and would require explicit user consent and separate investigation.

### 16.4 App process and windows

- Single-instance protection; second launch focuses existing dashboard rather than creating duplicate schedulers.
- Dashboard and widget are separate Tauri windows with scoped permissions. Store and restore window state.
- Tray exits explicitly. Unhandled panic/crash should never spawn repeated playback on restart.
- Avoid automatic admin privileges; avoid global mouse hooks and unrelated system permissions.

---

## 17. Recommended architecture (implementation guidance, not code)

**Proposed stack:** Tauri 2 (Rust backend + webview), React + TypeScript, Vite, Tailwind CSS, shadcn/ui-inspired accessible primitives, Motion only where useful, Lucide icons, lightweight persistent local store/SQLite only if justified by needs.

| Layer | Responsibilities |
|---|---|
| UI | Dashboard pages, widget presentation, forms, accessibility |
| Shared view-model | Formatted schedule, next prayer, settings summaries, status |
| Settings service | Validated local preferences, versioned migrations, import/export later |
| Location service | Explicit permission/detection, search provider, manual coordinates, IANA zone |
| Prayer engine | Deterministic astronomical calculation, offsets/overrides, DST handling |
| Scheduler | Eligible triggers, deduplication, lifecycle/resume, event state |
| Audio service | Bundled file selection, playback, test/stop, volume, output status |
| Windows integration | Tray, autostart, notifications, window bounds, single instance |
| Diagnostics | Local event outcomes, errors, privacy-safe logging |

### 17.1 Data model (conceptual)

- `AppSettings`: locale, clock format, autostart, close-to-tray, notification preferences.
- `LocationProfile`: id, label, city/region/country, lat/lon, IANA zone, source (`manual_city`, `manual_coordinates`, `geolocation`, `ip_approximate`), updatedAt.
- `PrayerSettings`: method id and version, madhab, high-latitude strategy, rounding, per-prayer minute offsets, date/location-scoped overrides.
- `WidgetSettings`: shown, opacity, alwaysOnTop, display mode, monitor id, x/y/width/height, clock zone preference, show seconds.
- `AudioSettings`: masterEnabled, perPrayerEnabled, selectedAudioId, appVolume, muteState, notificationEnabled.
- `PrayerScheduleSnapshot`: date, location id, tz, method signature, base and effective instants for five prayers, calculatedAt, revision.
- `PrayerEventLedger`: occurrence key, scheduledInstant, outcome, lastAttemptAt, playbackStartedAt, reason.

All persisted settings have schema validation and migration version. Never persist raw user location/history unnecessarily; no remote telemetry by default.

### 17.2 Dependencies to evaluate, not blindly install

- Tauri official plugins: autostart, notification, window-state, single-instance, store (as needed).
- Adhan JS / algorithm equivalent, timezone conversion and IANA tz support.
- City data/offline search index or carefully chosen geocoding service with disclosed network use.
- A legal, distributable audio source for bundled adhan.

Pin compatible versions after reviewing current official documentation; do not hardcode unverified current package versions in this PRD.

---

## 18. Privacy, security, licensing and operational requirements

- **Default no login, no account, no analytics, no background tracking.** Location detection only user-initiated unless later opted in.
- Clear explanation if a city-search or IP-location request goes to a third-party service; allow fully offline manual coordinates.
- Store settings under appropriate Windows per-user application data directory; avoid administrator privileges.
- Least-privilege Tauri capabilities separately for main/widget; do not expose unnecessary shell/file/network access to webview.
- Validate external/network results, timezones, coordinate bounds, persisted data and imported settings.
- Audio files require a compatible distribution license; document attribution and asset provenance. No unlicensed bundled recitations.
- Code signing is desirable before general distribution; provide Windows installer/uninstaller and clean startup registration removal.
- Prefer offline computation to eliminate reliability/network dependency and protect location privacy.
- Logs should omit unnecessary precise coordinates, personal identifiers and raw IPs; offer local clear function.
- Accessibility: screen reader names, correct keyboard tab flow, adequate contrast, reduced motion, large UI scaling.

---

## 19. Nonfunctional requirements and measurable targets

These are **design targets to benchmark**, not claims about current implementation.

| Area | Target / evaluation |
|---|---|
| Cold launch | Dashboard interactive in ~3 seconds on a typical modern Windows 11 PC (measure) |
| Widget updates | Time at least once per second when seconds enabled; stable layout |
| Event timing | Aim adhan start within 2 seconds of trigger when app awake and audio available; test under load |
| Memory | Prefer low idle usage; measure actual numbers before setting release cap |
| CPU | Near-idle when countdown running; avoid polling every animation frame |
| Offline | All prayer calculation + scheduler + settings work without internet after location set |
| Reliability | No duplicate adhan within same occurrence; missed states logged rather than replayed |
| Accessibility | Keyboard traversal and screen reader labels; contrast check |
| Installation | Per-user installer preferred; proper removal of autostart/tray-related state |
| Data integrity | Atomic settings writes / migrations; last known valid config retained on corrupted input |

---

## 20. Critical edge cases / test matrix

| Test ID | Scenario | Expected |
|---|---|---|
| T-01 | New install, no location | Clear setup prompt; no fabricated prayers |
| T-02 | User denies geolocation | Manual city/coordinates path succeeds |
| T-03 | Offline after setup | Timetable, countdown and adhan continue |
| T-04 | Manually set Wuhan while Windows zone differs | Clock/time labels show unambiguous location zone |
| T-05 | After Isha | Tomorrow Fajr selected correctly |
| T-06 | Midnight in location zone | New day's schedule appears once |
| T-07 | Spring DST forward | No invalid local-time conversion or duplicate |
| T-08 | Fall DST backward | No repeated same-prayer event |
| T-09 | Laptop sleep through Maghrib | No delayed full Maghrib adhan on resume |
| T-10 | Close dashboard | Widget/tray/scheduler remain if configured |
| T-11 | Quit from tray | Audio and scheduler stop, process exits |
| T-12 | Launch app twice | One process / one scheduler, existing UI focuses |
| T-13 | Audio file missing | Controlled failure; actionable message |
| T-14 | Preview while schedule approaches prayer | One audio stream; scheduled event priority |
| T-15 | Change method 30 seconds before adhan | Recompute exactly once; no stale dispatch |
| T-16 | Change adjustment after event already played | No duplicate playback |
| T-17 | Set invalid lat/lon or timezone | Validation; existing config not destroyed |
| T-18 | External monitor unplugged | Widget returns to visible area |
| T-19 | DPI scaling 125/150/200% | UI usable, no clipped mandatory prayers |
| T-20 | Day/date after leap year or year-end | Correct service-local date and schedule |
| T-21 | Invalid high-latitude calculation | Explain error; no invented effective time |
| T-22 | Autostart disabled | OS registration absent and setting consistent |
| T-23 | Computer clock adjusted backward | No replay of handled occurrence |
| T-24 | PC muted / no audio device | No crash or system-volume override |
| T-25 | Location switch with fixed overrides | Scoped override warning; no silent transfer |
| T-26 | Windows lock while awake | Verify actual behavior; document limitations |
| T-27 | System Do Not Disturb active | Notification policy observed; no false promises |
| T-28 | Corrupted settings store | Safe fallback / recovery without silent data loss |

### 20.1 Test types

- Unit tests: prayer engine mapping, offsets, validation, next occurrence, time zone conversions, event key and dedup.
- Property/edge tests: prayer ordering, months, DST, leap-day and high-latitude undefined times.
- Integration: scheduler/audio/tray/autostart and settings changes across app windows.
- UI tests: forms, overflow controls, navigation, inaccessible states, reduced motion.
- Real Windows 11 hardware test: shutdown/startup, lock, sleep/resume, two-monitor/DPI, audio switching, offline.
- Compare selected sample cities/dates/methods against known trustworthy independent timetable/calculation references; **document expected tolerances and explain divergences** rather than adjusting formulas blindly to force equality.

---

## 21. Milestones and build order for an AI coding agent

**Phase 0 — Discovery & technical proof**
- Confirm Tauri Windows lifecycle approach, audio playback technology/license, offline calculation engine, zone library and city search solution.
- Prototype: two windows + tray, scheduled test sound while main window closed, suspend/resume detection, no duplicate instance.
- Write Architecture Decision Records for tradeoffs and verification evidence. **Do not start full UI until basic Windows scheduler feasibility is proven.**

**Phase 1 — App shell and Midnight Emerald foundations**
- Tauri app shell, theme tokens, sidebar/top bar, responsive layout, shared types, settings store, initial onboarding skeleton.
- Verify navigation, title bar, keyboard access, resize and DPI.

**Phase 2 — Calculation and location vertical slice**
- Manual city/coordinate/timezone, method/madhab, offsets, offline engine and schedule snapshot.
- Overview with correct five prayers, next prayer, timezone and countdown.
- Unit-test cross-midnight, DST and invalid inputs before adding audio.

**Phase 3 — Expanded Widget**
- Dedicated widget window, complete expanded layout, drag/persist/reposition, dashboard deep link, shared schedule updates.
- Verify dual-window consistency and multi-monitor behavior.

**Phase 4 — Scheduler and audio**
- Native lifecycle-aware scheduler, event ledger, licensed audio, preview, per-prayer and master switches, mute/stop.
- Tray and autostart with clean close/quit semantics; tests for sleep/resume and duplicate suppression.

**Phase 5 — Polish and remaining P0**
- First-run guided setup, accessible states, errors, loading, diagnostics, Windows installer.
- Full regression run on an actual Windows 11 PC; app signing/release readiness decision.

**Phase 6 — P1 enhancements**
- Calendar, Hijri date, native notifications, fine-grained fixed-time overrides, appearance controls.

### 21.1 Required AI agent workflow

At the start of each phase: read this PRD and existing repository architecture; provide a short implementation plan and list files expected to change. Implement **one screen/feature at a time**. Keep working features intact, avoid unrelated refactors, and never invent simulated prayer times in production UI. Finish with tests, manual Windows verification steps, changed files and known limitations. Do not mark a milestone complete without its acceptance checks.

### 21.2 Definition of done (for any feature)

- UI matches design tokens and its screen spec.
- Business behavior matches acceptance criteria and documented failure states.
- No new lint/type/test errors.
- Settings persisted and validated correctly where applicable.
- Time-zone and scheduling features have automated tests; Windows-dependent features have documented manual testing.
- No console errors, duplicate timers or audio overlap.
- User-facing text is English; no hardcoded example prayer times in live views.
- Changes summarized with verifiable results, no claim of testing without running tests.

---

## 22. Release acceptance checklist (v1 / P0)

- [ ] Installer runs on Windows 11 x64 without administrator rights where feasible.
- [ ] First-run onboarding works with automatic and manual location fallback.
- [ ] Offline calculations are independently tested for configured city/method/timezone.
- [ ] Widget shows live clock, location, next prayer, countdown, all five prayers and audio status.
- [ ] Dashboard Overview, Adhan, Location/Calculation, Appearance and Settings are functional.
- [ ] Widget/main window share exact schedule data and reflect edits immediately.
- [ ] Adhan plays at prayer time while PC awake and process running, with master/per-prayer toggles.
- [ ] Preview, stop and mute work correctly; bundled audio licensing verified.
- [ ] No duplicate or stale adhan on resume/restart/clock change.
- [ ] Tray, single instance, close-to-tray, startup preference and quit tested.
- [ ] Position restoration works on single/multi-monitor and scaled displays.
- [ ] Errors, privacy disclosure and no-location states are clear.
- [ ] Keyboard accessibility and reduced motion have been tested.
- [ ] No false implication of reliability during sleep or power-off.

---

## 23. Open decisions (document before shipping)

These are explicit product decisions for the developer to resolve, not excuses to stop the project:

1. **Bundled adhan audio:** Which recording has verified redistribution rights? If none, provide an import-your-own-audio first-run flow and make audio setup required for adhan playback.
2. **Automatic location implementation:** Windows geolocation support and an explicitly consented approximate fallback need a Windows proof-of-concept.
3. **Offline city dataset:** Bundle only an appropriately licensed lookup database or start with manual coordinates/city profiles. Do not depend on a blocked geocoder in China.
4. **Fixed-time overrides:** Include after P0; choose whether daily recurring or date-specific is primary; both must be location/timezone scoped.
5. **Audio during lock:** Verify with actual Windows 11 hardware; do not treat a successful on-screen test as proof.
6. **Schedule method guidance:** Show region-suggested calculation where reliable, but require user confirmation and permit mosque timetable comparison.
7. **Event dedup after time edits:** Explicitly define handling for a recently triggered prayer whose time moves forward; the default is never to replay that already-handled prayer for the same local date/location.
8. **Hijri calendar accuracy:** Use clear disclaimer on observational variation and expose adjustment.

---

## 24. AI implementation kickoff prompt (copy into your coding agent)

> You are the senior Windows desktop engineer and product-minded UI/UX developer for **Noor — Prayer Companion**. Read the complete `NOOR_PRD.md` first. Build a Windows 11 Tauri 2 + React + TypeScript application matching the Midnight Emerald visual system, English UI, expanded widget, full dashboard and reliable prayer/adhaan behavior. Do not code the entire app in one pass. **Begin with Phase 0 feasibility/architecture:** investigate system tray, independent widget/dashboard windows, native lifecycle and audio scheduling, calculation engine, timezone correctness, geolocation fallback and sound asset licensing. Produce an architecture summary, risks, minimal proof-of-concept plan and phase acceptance tests; do not claim any prototype is verified without testing it. Then implement incrementally according to Sections 21 and 22. Treat correct prayer times, deduplicated playback, offline use, sleep/resume behavior and user-control/privacy as non-negotiable. Avoid fabricated production data, unlicensed audio and unrelated features. Ask only when a truly blocking product or legal choice cannot be resolved safely with a documented default.

---

## 25. References for engineering validation

These sources establish technical options and platform caveats; engineering must check current documentation and licenses before implementation.

1. Tauri v2 Autostart: https://v2.tauri.app/plugin/autostart/
2. Tauri v2 plugin overview (tray-related/window integration, store, single-instance, notifications): https://v2.tauri.app/plugin/
3. Adhan JS Calculation Parameters: https://github.com/batoulapps/adhan-js/blob/develop/METHODS.md
4. Microsoft, integrating with Modern Standby: https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/integrating-apps-with-modern-standby
5. Microsoft, audio notifications during Modern Standby: https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/audio-notifications

---

**Document ends — Noor PRD v1.0.**
