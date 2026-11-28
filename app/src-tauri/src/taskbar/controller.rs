//! Owns the reminder lifecycle on one background thread: verse rotation,
//! taskbar measurements, overlay placement/visibility and colour choice.

use super::catalog::Catalog;
use super::layout::{self, Hidden};
use super::overlay::{MenuAction, OverlayColors, OverlayContent, OverlayEvent, OverlayHandle, OverlayPlacement};
use super::watcher::Watcher;
use crate::settings::TaskbarReminderSettings;
use serde::Serialize;
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClickInfo {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

/// Callbacks into the host application.
#[derive(Clone)]
pub struct Hooks {
    /// Persist (and broadcast) new reminder settings owned by the controller.
    pub persist: Arc<dyn Fn(TaskbarReminderSettings) + Send + Sync>,
    pub open_detail: Arc<dyn Fn(ClickInfo) + Send + Sync>,
    pub open_settings: Arc<dyn Fn() + Send + Sync>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReminderStatus {
    pub visible: bool,
    /// Machine-readable reason when not visible.
    pub hidden_reason: Option<String>,
}

enum Command {
    Apply(TaskbarReminderSettings),
    Next,
    TogglePause,
    Refresh,
    ForgetLayout,
    Overlay(OverlayEvent),
    Stop,
}

pub struct ReminderController {
    tx: mpsc::Sender<Command>,
    status: Arc<Mutex<ReminderStatus>>,
    thread: Mutex<Option<std::thread::JoinHandle<()>>>,
}

fn now_seconds() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn reason_name(reason: Hidden) -> &'static str {
    match reason {
        Hidden::TurnedOff => "turnedOff",
        Hidden::NoTaskbar => "noTaskbar",
        Hidden::AutoHide => "autoHide",
        Hidden::FullscreenApp => "fullscreenApp",
        Hidden::VerticalTaskbar => "verticalTaskbar",
        Hidden::NotMeasurable => "notMeasurable",
        Hidden::NoRoom => "noRoom",
    }
}

impl ReminderController {
    pub fn start(initial: TaskbarReminderSettings, hooks: Hooks) -> Result<Arc<Self>, String> {
        let (tx, rx) = mpsc::channel();
        let status = Arc::new(Mutex::new(ReminderStatus { visible: false, hidden_reason: Some("starting".into()) }));
        let thread_status = Arc::clone(&status);
        let overlay_tx = tx.clone();
        let thread = std::thread::Builder::new()
            .name("noor-taskbar-reminder".into())
            .spawn(move || run(initial, hooks, rx, overlay_tx, thread_status))
            .map_err(|e| e.to_string())?;
        Ok(Arc::new(Self { tx, status, thread: Mutex::new(Some(thread)) }))
    }

    pub fn apply_settings(&self, settings: TaskbarReminderSettings) { let _ = self.tx.send(Command::Apply(settings)); }
    pub fn next_verse(&self) { let _ = self.tx.send(Command::Next); }
    pub fn toggle_pause(&self) { let _ = self.tx.send(Command::TogglePause); }
    pub fn refresh(&self) { let _ = self.tx.send(Command::Refresh); }
    pub fn status(&self) -> ReminderStatus { self.status.lock().map(|s| s.clone()).unwrap_or(ReminderStatus { visible: false, hidden_reason: None }) }

    /// Remove the overlay window and stop the thread; the taskbar is untouched.
    pub fn shutdown(&self) {
        let _ = self.tx.send(Command::Stop);
        if let Ok(mut slot) = self.thread.lock() {
            if let Some(thread) = slot.take() { let _ = thread.join(); }
        }
    }
}

#[derive(Clone, PartialEq)]
struct Applied {
    content: OverlayContent,
    paused: bool,
    colors: OverlayColors,
    placement: OverlayPlacement,
}

fn run(
    mut reminder: TaskbarReminderSettings,
    hooks: Hooks,
    rx: mpsc::Receiver<Command>,
    tx: mpsc::Sender<Command>,
    status: Arc<Mutex<ReminderStatus>>,
) {
    let catalog = Catalog::bundled();
    let event_tx = tx.clone();
    let overlay = match OverlayHandle::spawn(Arc::new(move |event| {
        let command = match event {
            OverlayEvent::SystemChanged => Command::Refresh,
            OverlayEvent::TaskbarRecreated => Command::ForgetLayout,
            other => Command::Overlay(other),
        };
        let _ = event_tx.send(command);
    })) {
        Ok(overlay) => overlay,
        Err(error) => { eprintln!("Noor taskbar reminder unavailable: {error}"); return; }
    };
    let mut watcher = match Watcher::new(overlay.hwnd()) {
        Ok(watcher) => watcher,
        Err(error) => { eprintln!("Noor taskbar reminder cannot observe the taskbar: {error}"); return; }
    };

    let mut light_text: Option<bool> = None;
    let mut applied: Option<Applied> = None;
    let mut visible = false;

    // Make the saved verse valid and give it a rotation timestamp.
    let resolved = catalog.resolve(&reminder.current_verse_id).id.clone();
    if resolved != reminder.current_verse_id || reminder.last_changed_at == 0 {
        reminder.current_verse_id = resolved;
        reminder.last_changed_at = now_seconds();
        (hooks.persist)(reminder.clone());
    }

    loop {
        let timeout = Duration::from_millis(if visible { 1000 } else { 2000 });
        let mut stop = false;
        let mut pending = rx.recv_timeout(timeout).map(Some).unwrap_or_else(|error| match error {
            mpsc::RecvTimeoutError::Timeout => None,
            mpsc::RecvTimeoutError::Disconnected => { stop = true; None }
        });
        while let Some(command) = pending.take() {
            match command {
                Command::Apply(next) => {
                    // The host owns the user's choices; the controller owns the verse position.
                    reminder = TaskbarReminderSettings { current_verse_id: reminder.current_verse_id.clone(), last_changed_at: reminder.last_changed_at, ..next };
                }
                Command::Next => advance(&mut reminder, catalog, &hooks),
                Command::TogglePause => {
                    reminder.paused = !reminder.paused;
                    if !reminder.paused { reminder.last_changed_at = now_seconds(); }
                    (hooks.persist)(reminder.clone());
                }
                Command::Refresh => {}
                Command::ForgetLayout => { watcher.forget(); applied = None; }
                Command::Overlay(OverlayEvent::Click { left, top, right, bottom }) => (hooks.open_detail)(ClickInfo { left, top, right, bottom }),
                Command::Overlay(OverlayEvent::Menu(action)) => match action {
                    MenuAction::Next => advance(&mut reminder, catalog, &hooks),
                    MenuAction::TogglePause => {
                        reminder.paused = !reminder.paused;
                        if !reminder.paused { reminder.last_changed_at = now_seconds(); }
                        (hooks.persist)(reminder.clone());
                    }
                    MenuAction::Hide => { reminder.shown = false; (hooks.persist)(reminder.clone()); }
                    MenuAction::Settings => (hooks.open_settings)(),
                },
                Command::Overlay(_) => {}
                Command::Stop => { stop = true; }
            }
            pending = rx.try_recv().ok();
        }
        if stop { break }

        rotate_if_due(&mut reminder, catalog, &hooks);

        let measurement = if reminder.shown { watcher.measure() } else { None };
        let probe = measurement.as_ref().map(|m| m.probe);
        let plan = layout::plan(reminder.shown, probe.as_ref());
        match plan {
            Ok(slot) => {
                let measurement = measurement.expect("a plan needs a measurement");
                if let Some(luminance) = measurement.luminance {
                    light_text = Some(layout::prefers_light_text(luminance, light_text));
                }
                let colors = if light_text.unwrap_or(true) { OverlayColors::DARK_TASKBAR } else { OverlayColors::LIGHT_TASKBAR };
                let shown = catalog.resolve(&reminder.current_verse_id).shown(&reminder.language);
                let next = Applied {
                    content: OverlayContent { text: shown.text, reference: shown.reference, rtl: shown.rtl },
                    paused: reminder.paused,
                    colors,
                    placement: OverlayPlacement { x: slot.x, y: slot.y, max_width: slot.max_width, height: slot.height, dpi: slot.dpi },
                };
                if applied.as_ref() != Some(&next) {
                    overlay.set_font_family(if shown_is_arabic(&next.content) { "Traditional Arabic" } else { "Nirmala UI" });
                    overlay.set_colors(next.colors);
                    overlay.set_content(next.content.clone(), next.paused);
                    overlay.set_placement(Some(next.placement));
                    overlay.set_visible(true);
                    applied = Some(next);
                } else if measurement.overlay_covered {
                    overlay.raise();
                }
                visible = true;
                set_status(&status, true, None);
            }
            Err(reason) => {
                if visible || applied.is_some() { overlay.set_visible(false); }
                applied = None;
                visible = false;
                set_status(&status, false, Some(reason_name(reason)));
            }
        }
    }
    overlay.set_visible(false);
    drop(watcher);
    drop(overlay);
}

fn shown_is_arabic(content: &OverlayContent) -> bool { content.rtl }

fn set_status(status: &Arc<Mutex<ReminderStatus>>, visible: bool, reason: Option<&str>) {
    if let Ok(mut current) = status.lock() {
        current.visible = visible;
        current.hidden_reason = reason.map(str::to_string);
    }
}

fn advance(reminder: &mut TaskbarReminderSettings, catalog: &Catalog, hooks: &Hooks) {
    reminder.current_verse_id = catalog.next_after(&reminder.current_verse_id).id.clone();
    reminder.last_changed_at = now_seconds();
    (hooks.persist)(reminder.clone());
}

/// Whether an automatic change is due. Pure, so it can be tested without a clock.
pub fn rotation_due(interval_minutes: u32, paused: bool, last_changed_at: u64, now: u64) -> bool {
    interval_minutes > 0 && !paused && now >= last_changed_at.saturating_add(interval_minutes as u64 * 60)
}

fn rotate_if_due(reminder: &mut TaskbarReminderSettings, catalog: &Catalog, hooks: &Hooks) {
    let now = now_seconds();
    if reminder.last_changed_at > now {
        // The clock moved backwards; restart the interval instead of freezing.
        reminder.last_changed_at = now;
        (hooks.persist)(reminder.clone());
        return;
    }
    if rotation_due(reminder.interval_minutes, reminder.paused, reminder.last_changed_at, now) {
        advance(reminder, catalog, hooks);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotation_respects_interval_pause_and_manual_only() {
        assert!(!rotation_due(60, false, 1_000, 1_000 + 3599));
        assert!(rotation_due(60, false, 1_000, 1_000 + 3600));
        assert!(rotation_due(30, false, 1_000, 1_000 + 1800));
        assert!(!rotation_due(0, false, 0, u64::MAX / 2));
        assert!(!rotation_due(120, true, 0, 1_000_000));
    }
}
