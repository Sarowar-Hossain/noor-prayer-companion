//! Owns the reminder lifecycle on one background thread: list rotation,
//! taskbar measurements, one overlay per chosen taskbar, and colour choice.

use super::catalog::Catalog;
use super::layout::{self, Hidden, TaskbarRef};
use super::overlay::{MenuAction, OverlayColors, OverlayContent, OverlayEvent, OverlayHandle, OverlayPlacement};
use super::playlist;
use super::watcher::Watcher;
use crate::settings::TaskbarReminderSettings;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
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
    /// True when the reminder is showing on at least one taskbar.
    pub visible: bool,
    /// Machine-readable reason when it is not showing anywhere.
    pub hidden_reason: Option<String>,
    /// Monitor ids that currently show the reminder.
    pub shown_on: Vec<String>,
}

enum Command {
    Apply(TaskbarReminderSettings),
    Next,
    Show(String),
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
        Hidden::NoItems => "noItems",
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
        let status = Arc::new(Mutex::new(ReminderStatus { visible: false, hidden_reason: Some("starting".into()), shown_on: Vec::new() }));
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
    /// Show a specific list entry now (ignored if it is disabled or unknown).
    pub fn show_item(&self, id: String) { let _ = self.tx.send(Command::Show(id)); }
    pub fn toggle_pause(&self) { let _ = self.tx.send(Command::TogglePause); }
    pub fn refresh(&self) { let _ = self.tx.send(Command::Refresh); }
    pub fn status(&self) -> ReminderStatus {
        self.status.lock().map(|s| s.clone()).unwrap_or(ReminderStatus { visible: false, hidden_reason: None, shown_on: Vec::new() })
    }

    /// Remove every overlay window and stop the thread; the taskbars are untouched.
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

/// One overlay window on one taskbar.
struct Surface {
    overlay: OverlayHandle,
    applied: Option<Applied>,
    light_text: Option<bool>,
    visible: bool,
}

fn run(
    mut reminder: TaskbarReminderSettings,
    hooks: Hooks,
    rx: mpsc::Receiver<Command>,
    tx: mpsc::Sender<Command>,
    status: Arc<Mutex<ReminderStatus>>,
) {
    let catalog = Catalog::bundled();
    let mut watcher = match Watcher::new() {
        Ok(watcher) => watcher,
        Err(error) => { eprintln!("Noor taskbar reminder cannot observe the taskbar: {error}"); return; }
    };
    let mut surfaces: HashMap<String, Surface> = HashMap::new();

    // Make the saved position valid and give it a rotation timestamp.
    let timestamp_missing = reminder.last_changed_at == 0;
    let moved = ensure_current(&mut reminder, catalog);
    if timestamp_missing { reminder.last_changed_at = now_seconds(); }
    if moved || timestamp_missing { (hooks.persist)(reminder.clone()); }

    loop {
        let any_visible = surfaces.values().any(|surface| surface.visible);
        let timeout = Duration::from_millis(if any_visible { 1000 } else { 2000 });
        let mut stop = false;
        let mut pending = rx.recv_timeout(timeout).map(Some).unwrap_or_else(|error| match error {
            mpsc::RecvTimeoutError::Timeout => None,
            mpsc::RecvTimeoutError::Disconnected => { stop = true; None }
        });
        while let Some(command) = pending.take() {
            match command {
                Command::Apply(next) => {
                    // The host owns the user's choices and list; the controller owns the position.
                    reminder = TaskbarReminderSettings { current_item_id: reminder.current_item_id.clone(), last_changed_at: reminder.last_changed_at, ..next };
                    if ensure_current(&mut reminder, catalog) {
                        reminder.last_changed_at = now_seconds();
                        (hooks.persist)(reminder.clone());
                    }
                }
                Command::Next => advance(&mut reminder, catalog, &hooks),
                Command::Show(id) => {
                    if playlist::active(&reminder, catalog).iter().any(|entry| entry.item.id == id) {
                        reminder.current_item_id = id;
                        reminder.last_changed_at = now_seconds();
                        (hooks.persist)(reminder.clone());
                    }
                }
                Command::TogglePause => toggle_pause(&mut reminder, &hooks),
                Command::Refresh => {}
                Command::ForgetLayout => {
                    watcher.forget();
                    for surface in surfaces.values_mut() { surface.applied = None; }
                }
                Command::Overlay(OverlayEvent::Click { left, top, right, bottom }) => (hooks.open_detail)(ClickInfo { left, top, right, bottom }),
                Command::Overlay(OverlayEvent::Menu(action)) => match action {
                    MenuAction::Next => advance(&mut reminder, catalog, &hooks),
                    MenuAction::TogglePause => toggle_pause(&mut reminder, &hooks),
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
        update_surfaces(&reminder, catalog, &mut watcher, &mut surfaces, &tx, &status);
    }
    // Dropping the surfaces destroys every overlay window.
    for surface in surfaces.values() { surface.overlay.set_visible(false); }
    drop(surfaces);
    drop(watcher);
}

fn update_surfaces(
    reminder: &TaskbarReminderSettings,
    catalog: &Catalog,
    watcher: &mut Watcher,
    surfaces: &mut HashMap<String, Surface>,
    tx: &mpsc::Sender<Command>,
    status: &Arc<Mutex<ReminderStatus>>,
) {
    let entry = playlist::current(reminder, catalog);
    let Some(entry) = entry.filter(|_| reminder.shown) else {
        surfaces.clear();
        set_status(status, &[], Some(if reminder.shown { Hidden::NoItems } else { Hidden::TurnedOff }));
        return;
    };

    let measured = watcher.measure_all();
    let refs: Vec<TaskbarRef> = measured.iter().map(|m| TaskbarRef { id: m.id.clone(), primary: m.primary }).collect();
    let wanted: HashSet<String> = layout::select_taskbars(&reminder.monitor, &refs).into_iter().map(|t| t.id.clone()).collect();
    surfaces.retain(|id, _| wanted.contains(id));

    let shown = entry.shown(&reminder.language);
    let mut visible_on: Vec<String> = Vec::new();
    let mut first_reason: Option<Hidden> = if wanted.is_empty() { Some(Hidden::NoTaskbar) } else { None };

    for m in measured.iter().filter(|m| wanted.contains(&m.id)) {
        match layout::plan(true, Some(&m.probe)) {
            Ok(slot) => {
                if !surfaces.contains_key(&m.id) {
                    let event_tx = tx.clone();
                    let spawned = OverlayHandle::spawn(Arc::new(move |event| {
                        let command = match event {
                            OverlayEvent::SystemChanged => Command::Refresh,
                            OverlayEvent::TaskbarRecreated => Command::ForgetLayout,
                            other => Command::Overlay(other),
                        };
                        let _ = event_tx.send(command);
                    }));
                    match spawned {
                        Ok(overlay) => { surfaces.insert(m.id.clone(), Surface { overlay, applied: None, light_text: None, visible: false }); }
                        Err(error) => { eprintln!("Noor taskbar reminder overlay unavailable on {}: {error}", m.id); continue; }
                    }
                }
                let Some(surface) = surfaces.get_mut(&m.id) else { continue };
                if let Some(luminance) = m.luminance {
                    surface.light_text = Some(layout::prefers_light_text(luminance, surface.light_text));
                }
                let colors = if surface.light_text.unwrap_or(true) { OverlayColors::DARK_TASKBAR } else { OverlayColors::LIGHT_TASKBAR };
                let next = Applied {
                    content: OverlayContent { text: shown.text.clone(), reference: shown.reference.clone(), rtl: shown.rtl },
                    paused: reminder.paused,
                    colors,
                    placement: OverlayPlacement { x: slot.x, y: slot.y, max_width: slot.max_width, height: slot.height, dpi: slot.dpi },
                };
                if surface.applied.as_ref() != Some(&next) {
                    surface.overlay.set_font_family(if next.content.rtl { "Traditional Arabic" } else { "Segoe UI" });
                    surface.overlay.set_colors(next.colors);
                    surface.overlay.set_content(next.content.clone(), next.paused);
                    surface.overlay.set_placement(Some(next.placement));
                    surface.overlay.set_visible(true);
                    surface.applied = Some(next);
                } else if Watcher::covered(m.tray, surface.overlay.hwnd()) {
                    surface.overlay.raise();
                }
                surface.visible = true;
                visible_on.push(m.id.clone());
            }
            Err(reason) => {
                if let Some(surface) = surfaces.get_mut(&m.id) {
                    if surface.visible || surface.applied.is_some() { surface.overlay.set_visible(false); }
                    surface.applied = None;
                    surface.visible = false;
                }
                // The primary taskbar's reason is the most useful one to report.
                if first_reason.is_none() || m.primary { first_reason = Some(reason); }
            }
        }
    }
    set_status(status, &visible_on, if visible_on.is_empty() { first_reason.or(Some(Hidden::NoTaskbar)) } else { None });
}

fn set_status(status: &Arc<Mutex<ReminderStatus>>, visible_on: &[String], reason: Option<Hidden>) {
    if let Ok(mut current) = status.lock() {
        current.visible = !visible_on.is_empty();
        current.shown_on = visible_on.to_vec();
        current.hidden_reason = reason.map(|r| reason_name(r).to_string());
    }
}

fn toggle_pause(reminder: &mut TaskbarReminderSettings, hooks: &Hooks) {
    reminder.paused = !reminder.paused;
    if !reminder.paused { reminder.last_changed_at = now_seconds(); }
    (hooks.persist)(reminder.clone());
}

/// Point `current_item_id` at an active entry. True if it had to move.
fn ensure_current(reminder: &mut TaskbarReminderSettings, catalog: &Catalog) -> bool {
    let Some(entry) = playlist::current(reminder, catalog) else { return false };
    if entry.item.id == reminder.current_item_id { return false }
    reminder.current_item_id = entry.item.id.clone();
    true
}

fn advance(reminder: &mut TaskbarReminderSettings, catalog: &Catalog, hooks: &Hooks) {
    let Some(next) = playlist::next_id(reminder, catalog, &reminder.current_item_id) else { return };
    reminder.current_item_id = next;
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
