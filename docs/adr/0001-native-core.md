# ADR 0001: Native Rust lifecycle, scheduler, and audio owner

- Status: Accepted; core behavior verified by native Windows proof
- Date: 2026-11-10

## Decision

Keep one Tauri 2 application process. Rust owns settings transactions, the current immutable schedule snapshot, scheduler, occurrence ledger, audio, tray, and Windows lifecycle. React renders the dashboard and widget and receives snapshots/events through narrow commands; neither window owns a prayer timer or audio occurrence.

Create separate `main` and `widget` webview windows with least-privilege capabilities. Use the official single-instance, autostart, and window-state plugins after version/MSRV compatibility checks. Intercept dashboard close and hide it by default; only explicit Quit exits the process. The scheduler continues when either window is hidden or destroyed.

Use a wall-clock trigger instant plus monotonic sleep duration. Revalidate the trigger after every timer wakeup, settings transaction, resume notification, and clock/time-zone correction. Do not rely on JavaScript timers, webview background throttling settings, or a Windows service.

Subscribe a native window procedure subclass to `WM_POWERBROADCAST`; handle `PBT_APMRESUMEAUTOMATIC` and `PBT_APMRESUMESUSPEND`. Timer wall-clock drift detection remains necessary because power messages do not cover every clock correction or low-power transition. This remains a design requirement, not implemented proof behavior.

Use Rodio for native playback behind an audio interface, pinned to `=0.21.1` in the proof. Start with a generated proof WAV, not a recitation. One audio coordinator owns preview and scheduled playback; scheduled playback cancels preview, and Stop is idempotent.

## Evidence

- The native proof compiled with Rust/Cargo 1.99.1, standalone `cargo-tauri` 2.12.4, portable LLVM 23.1.5, and unpacked MSVC CRT/Windows SDK libraries.
- On Windows 11, two windows and the tray appeared; native 15-second scheduling and three-second Rodio test-tone playback completed; native Stop responded.
- Closing the dashboard left the widget/process running; a second launch focused the existing dashboard; explicit Quit terminated the proof. These were separate manual scenarios, not a scheduled-sound-while-closed test.
- A persisted occurrence record suppressed playback after restart. Atomic temporary-file/rename is implemented, but forced-crash consistency is untested.
- Preserved runtime evidence: `proofs/noor-windows-proof/evidence/proof-events.log` and `handled-v1.json`.
- Tauri supports multiple uniquely labelled windows and native tray configuration: https://v2.tauri.app/reference/config/
- Official plugins support Windows single instance, autostart, and window state: https://v2.tauri.app/plugin/single-instance/ , https://v2.tauri.app/plugin/autostart/ , https://v2.tauri.app/plugin/window-state/
- Windows documents `WM_POWERBROADCAST` resume messages: https://learn.microsoft.com/en-us/windows/win32/power/wm-powerbroadcast
- Microsoft states desktop applications are paused during Modern Standby; Noor cannot promise sleep playback: https://learn.microsoft.com/en-us/windows-hardware/design/device-experiences/integrating-apps-with-modern-standby
- Rodio supports native playback and common codecs through cpal: https://docs.rs/rodio/0.21.1/rodio/

## Consequences

The native-owner architecture is retained. Before production UI work depends on lifecycle guarantees, complete sleep/resume, lock audio, scheduled-sound-with-dashboard-closed, autostart, monitor/DPI recovery, and crash-consistency tests. The portable LLVM/SDK route is reproducible locally but does not replace a supported production build/signing/distribution toolchain assessment.
