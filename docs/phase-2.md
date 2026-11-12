# Noor Phase 2: calculation and location vertical slice

Date: 2026-11-11  
Status: **Phase 2 implemented and verified in browser tests and the native Windows release**

## Implemented

- Pinned offline calculation dependencies: `adhan@4.4.6` and `@js-temporal/polyfill@0.5.1`.
- A Zod-validated location profile with manual label, coordinates, IANA time zone, source, and update timestamp. The curated catalog contains 27 cities; arbitrary manual coordinates and IANA zones are supported. No automatic location detection or country-based method inference is presented.
- Eight calculation methods: Muslim World League, Karachi, Umm al-Qura, Egyptian, Singapore, Moonsighting Committee, North America (ISNA), and Turkey (Diyanet approximation).
- Standard or Hanafi Asr, optional middle-of-the-night / seventh-of-the-night / twilight-angle high-latitude rules, and integer per-prayer offsets from −120 to +120 minutes. Muslim World League is a suggested, editable default, not a mosque-authoritative choice.
- Location/calculation editing in guided setup and the Location & Calculation page. Drafts preview together; invalid drafts disable Apply without replacing saved settings. Reset adjustments supports cancellation and confirmation.
- Overview with five effective times, next prayer, service-local date and zone, live countdown, passed/next/upcoming status, and expandable calculated/offset/effective detail. An optional computer-zone clock never changes the prayer schedule's zone.
- Schema-v1 native and browser settings now persist location and prayer rules. Phase 1 files receive safe Phase 2 defaults without a schema-version change.

## Calculation contract

The adapter loads Temporal before Adhan and performs this order:

1. Validate location, coordinates, IANA zone, method, madhab, high-latitude rule, and offsets.
2. Determine the service-local date in the prayer location's zone, not from the computer's date.
3. Supply Adhan with explicit Gregorian year/month/day fields at host-local noon, avoiding host-zone midnight transitions. Adhan returns absolute instants.
4. Let the pinned engine apply its method-specific adjustments and nearest-minute rounding.
5. Apply each Noor user offset exactly once to the rounded base instant.
6. Reject invalid/non-finite results and non-monotonic effective schedules. Polar-circle resolution remains unresolved; missing times produce an explanatory error rather than fabricated values.
7. Build frozen yesterday/today/tomorrow entries containing base and effective ISO instants, offsets, deterministic revision/method signature, and calculation timestamp.
8. Select the next effective instant across the snapshot, including tomorrow's Fajr. The clock reconciles each second and after focus/visibility changes; astronomy recomputes only for a changed location, rules, or service-local date.

Formatted wall-clock strings are presentation only. The UI states that calculated times can differ from a trusted mosque timetable.

## Independent reference checks

The unit suite includes responses independently retrieved from the AlAdhan API on 2026-11-11 (`api.aladhan.com/v1/timings`). The accepted comparison tolerance is ±2 minutes for every prayer. These are mathematical reference fixtures, not mosque-authoritative times.

| Location/date | Reference: Fajr, Dhuhr, Asr, Maghrib, Isha | Noor: Fajr, Dhuhr, Asr, Maghrib, Isha |
| --- | --- | --- |
| Wuhan, 2026-11-10 | 05:22, 12:07, 15:08, 17:29, 18:46 | 05:22, 12:08, 15:07, 17:29, 18:46 |
| New York, 2026-03-08 | 05:48, 13:07, 16:21, 18:55, 20:21 | 05:48, 13:08, 16:23, 18:55, 20:21 |
| New York, 2026-11-01 | 04:54, 11:40, 14:29, 16:52, 18:20 | 04:54, 11:41, 14:28, 16:52, 18:19 |

## Verification

- Frontend lint and production build pass. Vite reports a non-failing main-chunk size warning (about 599 kB); Adhan is split into a separate approximately 14 kB chunk.
- **20 Vitest tests pass:** 15 calculation tests and 5 settings tests. Coverage includes independent references, offsets, invalid inputs, polar failure, tomorrow Fajr/countdown, DST, service-local dates, leap/year boundaries, Hanafi Asr, Umm al-Qura Isha, and immutable snapshots.
- **11 Playwright tests pass:** all six Phase 1 regressions plus five Phase 2 tests for invalid-draft isolation and reload persistence, offset reset, offline city switching with no external requests, computer-clock preference, and configured layouts at 375, 760, 761, 1000, and 1440 px. The full run reported no console errors or HTTP error responses. Onboarding, desktop Location, and configured mobile/desktop Overview screenshots were visually inspected. Preview tables scroll internally without document overflow.
- **6 Rust tests pass**, including Phase 1 migration and Phase 2 native round-trip.
- Offline native release build produces `app/src-tauri/target/release/noor.exe`.
- Real Windows guided setup selected Wuhan offline, reviewed all five calculated times, and produced the configured Overview with next-prayer countdown. Closing exited because `closeToTray` was false. Restart restored Wuhan, Muslim World League, zero offsets, and the same five times without reopening onboarding or reporting a storage error. A second launch left exactly one Noor process and reused the main window. All native test windows were closed afterward.
- Verification evidence: `proofs/phase-2/native-settings-v1.json`, `native-prayer-preview.png`, and `native-overview.png`.

## Remaining and deferred work

- Automatic location detection is not implemented; Phase 2 intentionally provides manual offline selection only.
- Fixed-time overrides, the production widget, scheduler/audio, and licensed adhan playback belong to later phases. Existing audio/widget toggles save preferences only and say so in the UI.
- Physical-monitor/multi-monitor DPI verification remains deferred; browser DPR emulation is not physical-display certification.
- The app depends on an accurate Windows clock/time synchronization. Missing/undefined high-latitude results are shown as errors unless a supported fallback is selected; no universal or mosque-authoritative calculation is claimed.
