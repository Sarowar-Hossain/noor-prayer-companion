//! Owns the reminder lifecycle on one background thread: list rotation (only
//! while the reminder can actually be seen), taskbar measurements, one overlay
//! per chosen taskbar with its own position in the list, snooze, schedule,
//! and colour choice.

use super::catalog::Catalog;
use super::i18n;
use super::layout::{self, Hidden, Side, TaskbarRef};
use super::localtime;
use super::overlay::{Chrome, MenuAction, OverlayColors, OverlayConfig, OverlayContent, OverlayEvent, OverlayHandle, OverlayPlacement};
use super::playlist::{self, Live, NextPrayer, ReminderView};
use super::schedule;
use super::watcher::{self, Watcher};
use crate::applog;
use crate::settings::TaskbarReminderSettings;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use windows::Win32::System::SystemInformation::GetTickCount;
use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

/// Without keyboard or mouse input for this long, the rotation clock stops.
const IDLE_AFTER: Duration = Duration::from_secs(5 * 60);
/// How often the text colour is re-read from the taskbar.
const COLOUR_EVERY: Duration = Duration::from_secs(3);
/// Persist the rotation clock at most this often while it is being held back.
const PERSIST_SHIFT_EVERY_SECS: u64 = 120;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClickInfo {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    /// Id of the monitor whose taskbar was clicked.
    pub monitor: String,
}

/// A change to the user's list that the host applies to the settings file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ItemChange {
    /// Switch an entry off (the "don't show this again" action).
    Disable(String),
    ToggleFavorite(String),
    SetInterval(u32),
}

/// Callbacks into the host application.
#[derive(Clone)]
pub struct Hooks {
    /// Persist (and broadcast) the reminder settings the controller owns.
    pub persist: Arc<dyn Fn(TaskbarReminderSettings) + Send + Sync>,
    pub open_detail: Arc<dyn Fn(ClickInfo) + Send + Sync>,
    pub open_settings: Arc<dyn Fn() + Send + Sync>,
    pub item_change: Arc<dyn Fn(ItemChange) + Send + Sync>,
    /// The next prayer, from the prayer schedule (None when there is no schedule).
    pub next_prayer: Arc<dyn Fn() -> Option<NextPrayer> + Send + Sync>,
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
    /// Unix seconds the reminder stays hidden until (0 = not snoozed).
    pub snoozed_until: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct RectInfo { pub left: i32, pub top: i32, pub right: i32, pub bottom: i32 }

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MonitorDiagnostics {
    pub id: String,
    pub label: String,
    pub primary: bool,
    pub taskbar: RectInfo,
    pub dpi: u32,
    pub auto_hide: bool,
    pub start_left: Option<i32>,
    pub widgets_right: Option<i32>,
    pub last_icon_right: Option<i32>,
    pub tray_left: Option<i32>,
    /// "left", "right" or none.
    pub slot: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostics {
    pub windows_build: String,
    pub updated_at: u64,
    pub monitors: Vec<MonitorDiagnostics>,
}

#[derive(Debug, Clone)]
struct SurfaceInfo {
    id: String,
    device: String,
    primary: bool,
    /// The list entry this screen is showing.
    position: String,
}

#[derive(Default)]
struct Shared {
    status: Option<ReminderStatus>,
    diagnostics: Diagnostics,
    surfaces: Vec<SurfaceInfo>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Snooze {
    Hour,
    Today,
}

enum Command {
    Apply(TaskbarReminderSettings),
    /// Next message on one screen (None = the main screen).
    Next(Option<String>),
    Show(String),
    TogglePause,
    Snooze(Snooze),
    Resume,
    DisableCurrent(Option<String>),
    ToggleFavorite(Option<String>),
    Refresh,
    ForgetLayout,
    Surface(String, OverlayEvent),
    Stop,
}

pub struct ReminderController {
    tx: mpsc::Sender<Command>,
    shared: Arc<Mutex<Shared>>,
    thread: Mutex<Option<std::thread::JoinHandle<()>>>,
}

fn now_seconds() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

fn now_millis() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

pub fn reason_name(reason: Hidden) -> &'static str {
    match reason {
        Hidden::TurnedOff => "turnedOff",
        Hidden::NoItems => "noItems",
        Hidden::NoTaskbar => "noTaskbar",
        Hidden::AutoHide => "autoHide",
        Hidden::FullscreenApp => "fullscreenApp",
        Hidden::VerticalTaskbar => "verticalTaskbar",
        Hidden::NotMeasurable => "notMeasurable",
        Hidden::NoRoom => "noRoom",
        Hidden::Snoozed => "snoozed",
        Hidden::OutsideSchedule => "outsideSchedule",
    }
}

impl ReminderController {
    pub fn start(initial: TaskbarReminderSettings, hooks: Hooks) -> Result<Arc<Self>, String> {
        let (tx, rx) = mpsc::channel();
        let shared = Arc::new(Mutex::new(Shared {
            status: Some(ReminderStatus { visible: false, hidden_reason: Some("starting".into()), shown_on: Vec::new(), snoozed_until: initial.snoozed_until }),
            ..Shared::default()
        }));
        let thread_shared = Arc::clone(&shared);
        let overlay_tx = tx.clone();
        let thread = std::thread::Builder::new()
            .name("noor-taskbar-reminder".into())
            .spawn(move || run(initial, hooks, rx, overlay_tx, thread_shared))
            .map_err(|e| e.to_string())?;
        Ok(Arc::new(Self { tx, shared, thread: Mutex::new(Some(thread)) }))
    }

    pub fn apply_settings(&self, settings: TaskbarReminderSettings) { let _ = self.tx.send(Command::Apply(settings)); }
    /// Next message on `monitor` (None = the main screen).
    pub fn next_verse(&self, monitor: Option<String>) { let _ = self.tx.send(Command::Next(monitor)); }
    /// Show a specific list entry now (ignored if it is disabled or unknown).
    pub fn show_item(&self, id: String) { let _ = self.tx.send(Command::Show(id)); }
    pub fn toggle_pause(&self) { let _ = self.tx.send(Command::TogglePause); }
    pub fn snooze_hour(&self) { let _ = self.tx.send(Command::Snooze(Snooze::Hour)); }
    pub fn snooze_today(&self) { let _ = self.tx.send(Command::Snooze(Snooze::Today)); }
    pub fn resume(&self) { let _ = self.tx.send(Command::Resume); }
    pub fn disable_current(&self, monitor: Option<String>) { let _ = self.tx.send(Command::DisableCurrent(monitor)); }
    pub fn toggle_favorite(&self, monitor: Option<String>) { let _ = self.tx.send(Command::ToggleFavorite(monitor)); }
    pub fn refresh(&self) { let _ = self.tx.send(Command::Refresh); }

    pub fn status(&self) -> ReminderStatus {
        self.shared.lock().ok().and_then(|s| s.status.clone())
            .unwrap_or(ReminderStatus { visible: false, hidden_reason: None, shown_on: Vec::new(), snoozed_until: 0 })
    }

    pub fn diagnostics(&self) -> Diagnostics { self.shared.lock().map(|s| s.diagnostics.clone()).unwrap_or_default() }

    /// What `monitor` (None = the main screen) is showing, for the card and preview.
    pub fn view(&self, reminder: &TaskbarReminderSettings, live: &Live, monitor: Option<&str>) -> Option<ReminderView> {
        let catalog = Catalog::bundled();
        let surface = self.shared.lock().ok().and_then(|shared| {
            let by_id = monitor.and_then(|wanted| shared.surfaces.iter().find(|s| s.id == wanted || s.device == wanted));
            by_id.or_else(|| shared.surfaces.iter().find(|s| s.primary)).or_else(|| shared.surfaces.first()).cloned()
        });
        match surface {
            Some(surface) => {
                let ids = [surface.id.as_str(), surface.device.as_str()];
                playlist::view(reminder, catalog, live, Some(&ids), &surface.position, &surface.id)
            }
            None => playlist::view(reminder, catalog, live, None, &reminder.current_item_id, ""),
        }
    }

    /// Remove every overlay window and stop the thread; the taskbars are untouched.
    /// Never waits longer than a couple of seconds, even if Explorer stopped answering.
    pub fn shutdown(&self) {
        let _ = self.tx.send(Command::Stop);
        let handle = self.thread.lock().ok().and_then(|mut slot| slot.take());
        if let Some(handle) = handle {
            let (done_tx, done_rx) = mpsc::channel();
            std::thread::spawn(move || { let _ = handle.join(); let _ = done_tx.send(()); });
            if done_rx.recv_timeout(Duration::from_millis(2500)).is_err() {
                applog!("Noor taskbar reminder did not stop within 2.5 s; leaving it to the process exit");
            }
        }
    }
}

#[derive(Clone, PartialEq)]
struct Applied {
    config: OverlayConfig,
}

/// One overlay window on one taskbar.
struct Surface {
    overlay: OverlayHandle,
    applied: Option<Applied>,
    light_text: Option<bool>,
    sampled_at: Option<Instant>,
    visible: bool,
    device: String,
    primary: bool,
    position: String,
    last_reason: Option<&'static str>,
}

struct State {
    reminder: TaskbarReminderSettings,
    hooks: Hooks,
    surfaces: HashMap<String, Surface>,
    watcher: Watcher,
    tx: mpsc::Sender<Command>,
    shared: Arc<Mutex<Shared>>,
    live: Live,
    live_at: Option<Instant>,
    last_tick: Instant,
    /// Milliseconds the rotation clock has been held back but not yet applied.
    held_ms: u64,
    unsaved_shift_secs: u64,
    windows_build: String,
}

fn run(initial: TaskbarReminderSettings, hooks: Hooks, rx: mpsc::Receiver<Command>, tx: mpsc::Sender<Command>, shared: Arc<Mutex<Shared>>) {
    let watcher = match Watcher::new() {
        Ok(watcher) => watcher,
        Err(error) => {
            applog!("Noor taskbar reminder cannot observe the taskbar: {error}");
            if let Ok(mut s) = shared.lock() { s.status = Some(ReminderStatus { visible: false, hidden_reason: Some("notMeasurable".into()), shown_on: Vec::new(), snoozed_until: 0 }); }
            return;
        }
    };
    let mut state = State {
        reminder: initial, hooks, surfaces: HashMap::new(), watcher, tx, shared, live: Live::default(), live_at: None,
        last_tick: Instant::now(), held_ms: 0, unsaved_shift_secs: 0, windows_build: watcher::windows_build(),
    };
    applog!("Noor taskbar reminder started (Windows build {})", state.windows_build);

    // Give the saved list a rotation timestamp.
    refresh_live(&mut state, true);
    if state.reminder.last_changed_at == 0 {
        state.reminder.last_changed_at = now_seconds();
        (state.hooks.persist)(state.reminder.clone());
    }

    loop {
        let any_visible = state.surfaces.values().any(|surface| surface.visible);
        let timeout = Duration::from_millis(if any_visible { 400 } else { 1500 });
        let mut stop = false;
        let mut pending = rx.recv_timeout(timeout).map(Some).unwrap_or_else(|error| match error {
            mpsc::RecvTimeoutError::Timeout => None,
            mpsc::RecvTimeoutError::Disconnected => { stop = true; None }
        });
        while let Some(command) = pending.take() {
            if matches!(command, Command::Stop) { stop = true } else { handle(&mut state, command); }
            pending = rx.try_recv().ok();
        }
        if stop { break }

        refresh_live(&mut state, false);
        housekeeping(&mut state);
        update_surfaces(&mut state);
    }
    // Dropping the surfaces destroys every overlay window.
    for surface in state.surfaces.values() { surface.overlay.set_visible(false); }
    state.surfaces.clear();
    applog!("Noor taskbar reminder stopped");
}

fn refresh_live(state: &mut State, force: bool) {
    if !force && state.live_at.is_some_and(|at| at.elapsed() < Duration::from_secs(1)) { return }
    state.live = Live { prayer: (state.hooks.next_prayer)(), now_ms: now_millis() };
    state.live_at = Some(Instant::now());
}

fn screen_ids<'a>(id: &'a str, device: &'a str) -> [&'a str; 2] { [id, device] }

/// The surface a command refers to: the named one, else the main screen's, else any.
fn target_surface(state: &State, monitor: &Option<String>) -> Option<String> {
    if let Some(wanted) = monitor {
        if let Some((id, _)) = state.surfaces.iter().find(|(id, s)| *id == wanted || &s.device == wanted) { return Some(id.clone()) }
    }
    state.surfaces.iter().find(|(_, s)| s.primary).or_else(|| state.surfaces.iter().next()).map(|(id, _)| id.clone())
}

fn handle(state: &mut State, command: Command) {
    let catalog = Catalog::bundled();
    match command {
        Command::Apply(next) => {
            // The host owns the user's choices and list; the controller owns the position and the snooze.
            state.reminder = TaskbarReminderSettings {
                current_item_id: state.reminder.current_item_id.clone(),
                last_changed_at: state.reminder.last_changed_at,
                snoozed_until: state.reminder.snoozed_until,
                ..next
            };
        }
        Command::Next(monitor) => {
            if let Some(id) = target_surface(state, &monitor) { advance_surface(state, &id, catalog); }
        }
        Command::Show(id) => {
            let mut any = false;
            for (surface_id, surface) in state.surfaces.iter_mut() {
                let ids = screen_ids(surface_id, &surface.device);
                if playlist::active(&state.reminder, catalog, &state.live, Some(&ids)).iter().any(|entry| entry.item.id == id) {
                    surface.position = id.clone();
                    any = true;
                }
            }
            if any {
                state.reminder.last_changed_at = now_seconds();
                sync_primary_position(state);
                (state.hooks.persist)(state.reminder.clone());
            }
        }
        Command::TogglePause => {
            state.reminder.paused = !state.reminder.paused;
            if !state.reminder.paused { state.reminder.last_changed_at = now_seconds(); }
            (state.hooks.persist)(state.reminder.clone());
        }
        Command::Snooze(kind) => {
            let now = now_seconds();
            let seconds = match kind {
                Snooze::Hour => 3600,
                Snooze::Today => localtime::seconds_until_midnight(&localtime::local(now as i64)),
            };
            state.reminder.snoozed_until = now + seconds;
            (state.hooks.persist)(state.reminder.clone());
        }
        Command::Resume => {
            if state.reminder.snoozed_until != 0 {
                state.reminder.snoozed_until = 0;
                (state.hooks.persist)(state.reminder.clone());
            }
        }
        Command::DisableCurrent(monitor) => {
            if let Some(surface_id) = target_surface(state, &monitor) {
                let Some(current) = state.surfaces.get(&surface_id).map(|s| s.position.clone()) else { return };
                // Move on first, so switching this one off shows the next message rather than the first.
                let ids = screen_ids(&surface_id, state.surfaces.get(&surface_id).map(|s| s.device.as_str()).unwrap_or(""));
                if let Some(next) = playlist::next_id(&state.reminder, catalog, &state.live, Some(&ids), &current) {
                    if let Some(surface) = state.surfaces.get_mut(&surface_id) { surface.position = next; }
                    sync_primary_position(state);
                }
                (state.hooks.item_change)(ItemChange::Disable(current));
            }
        }
        Command::ToggleFavorite(monitor) => {
            if let Some(id) = target_surface(state, &monitor).and_then(|surface| state.surfaces.get(&surface).map(|s| s.position.clone())) {
                (state.hooks.item_change)(ItemChange::ToggleFavorite(id));
            }
        }
        Command::Refresh => {}
        Command::ForgetLayout => {
            state.watcher.forget();
            for surface in state.surfaces.values_mut() { surface.applied = None; }
        }
        Command::Surface(surface, OverlayEvent::Click { left, top, right, bottom }) => {
            (state.hooks.open_detail)(ClickInfo { left, top, right, bottom, monitor: surface });
        }
        Command::Surface(surface, OverlayEvent::Menu(action)) => match action {
            MenuAction::Next => advance_surface(state, &surface, catalog),
            MenuAction::TogglePause => { handle(state, Command::TogglePause) }
            MenuAction::SnoozeHour => handle(state, Command::Snooze(Snooze::Hour)),
            MenuAction::SnoozeToday => handle(state, Command::Snooze(Snooze::Today)),
            MenuAction::ToggleFavorite => handle(state, Command::ToggleFavorite(Some(surface))),
            MenuAction::Remove => handle(state, Command::DisableCurrent(Some(surface))),
            MenuAction::SetInterval(minutes) => (state.hooks.item_change)(ItemChange::SetInterval(minutes)),
            MenuAction::Hide => { state.reminder.shown = false; (state.hooks.persist)(state.reminder.clone()); }
            MenuAction::Settings => (state.hooks.open_settings)(),
        },
        Command::Surface(..) | Command::Stop => {}
    }
}

/// Move one screen to its next message and restart the interval.
fn advance_surface(state: &mut State, surface_id: &str, catalog: &Catalog) {
    let Some(surface) = state.surfaces.get(surface_id) else { return };
    let ids = screen_ids(surface_id, &surface.device);
    let Some(next) = playlist::next_id(&state.reminder, catalog, &state.live, Some(&ids), &surface.position) else { return };
    if let Some(surface) = state.surfaces.get_mut(surface_id) { surface.position = next; }
    state.reminder.last_changed_at = now_seconds();
    sync_primary_position(state);
    (state.hooks.persist)(state.reminder.clone());
}

/// The saved position follows the main screen (or any screen if it has none).
fn sync_primary_position(state: &mut State) {
    let position = state.surfaces.values().find(|s| s.primary).or_else(|| state.surfaces.values().next()).map(|s| s.position.clone());
    if let Some(position) = position { state.reminder.current_item_id = position; }
}

fn user_idle() -> bool {
    unsafe {
        let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        if !GetLastInputInfo(&mut info).as_bool() { return false }
        let idle_ms = GetTickCount().wrapping_sub(info.dwTime);
        Duration::from_millis(idle_ms as u64) >= IDLE_AFTER
    }
}

/// Snooze expiry, the rotation clock (which only runs while the reminder can be
/// seen), and automatic changes.
fn housekeeping(state: &mut State) {
    let catalog = Catalog::bundled();
    let now = now_seconds();
    let elapsed = state.last_tick.elapsed();
    state.last_tick = Instant::now();

    if state.reminder.snoozed_until != 0 && now >= state.reminder.snoozed_until {
        state.reminder.snoozed_until = 0;
        (state.hooks.persist)(state.reminder.clone());
    }

    if state.reminder.last_changed_at > now {
        // The clock moved backwards; restart the interval instead of freezing.
        state.reminder.last_changed_at = now;
        (state.hooks.persist)(state.reminder.clone());
        return;
    }

    let daily = state.reminder.interval_minutes == 1440;
    // Time spent hidden, snoozed, idle, or asleep does not count towards the next change.
    let counted = state.surfaces.values().any(|s| s.visible) && !user_idle() && elapsed < Duration::from_secs(5);
    if !daily && !state.reminder.paused && state.reminder.interval_minutes > 0 && !counted {
        state.held_ms += elapsed.as_millis() as u64;
        let whole = state.held_ms / 1000;
        if whole > 0 {
            state.held_ms -= whole * 1000;
            state.reminder.last_changed_at += whole;
            state.unsaved_shift_secs += whole;
            if state.unsaved_shift_secs >= PERSIST_SHIFT_EVERY_SECS {
                state.unsaved_shift_secs = 0;
                (state.hooks.persist)(state.reminder.clone());
            }
        }
    }

    let due = if daily {
        !state.reminder.paused && localtime::local(now as i64).day_number != localtime::local(state.reminder.last_changed_at as i64).day_number
    } else {
        rotation_due(state.reminder.interval_minutes, state.reminder.paused, state.reminder.last_changed_at, now_seconds())
    };
    if due && counted_or_daily(daily, counted) {
        rotate_all(state, catalog, daily, now);
    }
}

fn counted_or_daily(daily: bool, counted: bool) -> bool { daily || counted }

fn rotate_all(state: &mut State, catalog: &Catalog, daily: bool, now: u64) {
    let day = localtime::local(now as i64).day_number;
    let ids: Vec<String> = state.surfaces.keys().cloned().collect();
    for id in ids {
        let Some(surface) = state.surfaces.get(&id) else { continue };
        let screen = screen_ids(&id, &surface.device);
        let next = if daily {
            playlist::daily_id(&state.reminder, catalog, &state.live, Some(&screen), day)
        } else {
            playlist::next_id(&state.reminder, catalog, &state.live, Some(&screen), &surface.position)
        };
        if let (Some(next), Some(surface)) = (next, state.surfaces.get_mut(&id)) { surface.position = next; }
    }
    state.reminder.last_changed_at = now;
    sync_primary_position(state);
    (state.hooks.persist)(state.reminder.clone());
}

/// Whether an automatic change is due. Pure, so it can be tested without a clock.
pub fn rotation_due(interval_minutes: u32, paused: bool, last_changed_at: u64, now: u64) -> bool {
    interval_minutes > 0 && interval_minutes != 1440 && !paused && now >= last_changed_at.saturating_add(interval_minutes as u64 * 60)
}

fn set_shared_status(state: &State, visible_on: &[String], reason: Option<Hidden>) {
    if let Ok(mut shared) = state.shared.lock() {
        shared.status = Some(ReminderStatus {
            visible: !visible_on.is_empty(),
            hidden_reason: reason.map(|r| reason_name(r).to_string()),
            shown_on: visible_on.to_vec(),
            snoozed_until: state.reminder.snoozed_until,
        });
        shared.surfaces = state.surfaces.iter().map(|(id, s)| SurfaceInfo { id: id.clone(), device: s.device.clone(), primary: s.primary, position: s.position.clone() }).collect();
    }
}

fn update_surfaces(state: &mut State) {
    let catalog = Catalog::bundled();
    let now = now_seconds();
    let ui = state.reminder.ui_language.clone();

    // Reasons that apply to every screen.
    let global: Option<Hidden> = if !state.reminder.shown { Some(Hidden::TurnedOff) }
        else if state.reminder.snoozed_until > now { Some(Hidden::Snoozed) }
        else if !schedule::allows(&state.reminder.schedule, &localtime::local(now as i64)) { Some(Hidden::OutsideSchedule) }
        else if playlist::active(&state.reminder, catalog, &state.live, None).is_empty() { Some(Hidden::NoItems) }
        else { None };
    if let Some(reason) = global {
        state.surfaces.clear();
        set_shared_status(state, &[], Some(reason));
        return;
    }

    let measured = state.watcher.measure_all();
    let refs: Vec<TaskbarRef> = measured.iter().map(|m| TaskbarRef { id: m.id.clone(), device: m.device.clone(), primary: m.primary }).collect();
    let wanted: HashSet<String> = layout::select_taskbars(&state.reminder.monitor, &refs).into_iter().map(|t| t.id.clone()).collect();
    state.surfaces.retain(|id, _| wanted.contains(id));

    let mut visible_on: Vec<String> = Vec::new();
    let mut first_reason: Option<Hidden> = if wanted.is_empty() { Some(Hidden::NoTaskbar) } else { None };
    let mut diagnostics: Vec<MonitorDiagnostics> = Vec::new();
    let daily = state.reminder.interval_minutes == 1440;
    let day = localtime::local(now as i64).day_number;

    for m in measured.iter() {
        let planned = layout::plan(true, Some(&m.probe));
        let label = {
            let digits: String = m.device.chars().rev().take_while(|c| c.is_ascii_digit()).collect::<Vec<_>>().into_iter().rev().collect();
            let base = if digits.is_empty() { m.device.clone() } else { format!("Display {digits}") };
            if m.primary { format!("{base} (main)") } else { base }
        };
        diagnostics.push(MonitorDiagnostics {
            id: m.id.clone(), label, primary: m.primary,
            taskbar: RectInfo { left: m.probe.taskbar.left, top: m.probe.taskbar.top, right: m.probe.taskbar.right, bottom: m.probe.taskbar.bottom },
            dpi: m.probe.dpi, auto_hide: m.probe.auto_hide,
            start_left: m.probe.start_left, widgets_right: m.probe.widgets_right, last_icon_right: m.probe.last_icon_right, tray_left: m.probe.tray_left,
            slot: planned.as_ref().ok().map(|slot| if slot.side == Side::Left { "left" } else { "right" }.to_string()),
            reason: planned.as_ref().err().map(|r| reason_name(*r).to_string()),
        });
        if !wanted.contains(&m.id) { continue }

        match planned {
            Ok(slot) => {
                let screen = screen_ids(&m.id, &m.device);
                if !state.surfaces.contains_key(&m.id) {
                    let event_tx = state.tx.clone();
                    let surface_id = m.id.clone();
                    let spawned = OverlayHandle::spawn(Arc::new(move |event| {
                        let command = match event {
                            OverlayEvent::SystemChanged => Command::Refresh,
                            OverlayEvent::TaskbarRecreated => Command::ForgetLayout,
                            other => Command::Surface(surface_id.clone(), other),
                        };
                        let _ = event_tx.send(command);
                    }));
                    match spawned {
                        Ok(overlay) => {
                            let start = if m.primary { state.reminder.current_item_id.clone() } else { String::new() };
                            let position = if daily {
                                playlist::daily_id(&state.reminder, catalog, &state.live, Some(&screen), day).unwrap_or(start)
                            } else {
                                start
                            };
                            state.surfaces.insert(m.id.clone(), Surface {
                                overlay, applied: None, light_text: None, sampled_at: None, visible: false,
                                device: m.device.clone(), primary: m.primary, position, last_reason: None,
                            });
                        }
                        Err(error) => { applog!("Noor taskbar reminder overlay unavailable on {}: {error}", m.id); continue; }
                    }
                }
                let reminder = &state.reminder;
                let Some(surface) = state.surfaces.get_mut(&m.id) else { continue };
                surface.device = m.device.clone();
                surface.primary = m.primary;
                let Some(entry) = playlist::current(reminder, catalog, &state.live, Some(&screen), &surface.position) else {
                    // Nothing in the list is meant for this screen.
                    if surface.visible { surface.overlay.set_visible(false); }
                    surface.applied = None;
                    surface.visible = false;
                    if first_reason.is_none() || m.primary { first_reason = Some(Hidden::NoItems); }
                    continue;
                };
                surface.position = entry.item.id.clone();
                let shown = entry.shown(&reminder.language, &ui, &state.live);

                if surface.sampled_at.map_or(true, |at| at.elapsed() >= COLOUR_EVERY) {
                    surface.sampled_at = Some(Instant::now());
                    if let Some(luminance) = watcher::sample_luminance(m.probe.taskbar, slot.x, slot.x + slot.max_width.min(300)) {
                        surface.light_text = Some(layout::prefers_light_text(luminance, surface.light_text));
                    }
                }
                let colors = if surface.light_text.unwrap_or(true) { OverlayColors::DARK_TASKBAR } else { OverlayColors::LIGHT_TASKBAR };
                let next = Applied { config: OverlayConfig {
                    content: OverlayContent { text: shown.text.clone(), reference: shown.reference.clone(), rtl: shown.rtl },
                    paused: reminder.paused,
                    colors,
                    placement: OverlayPlacement { x: slot.x, y: slot.y, max_width: slot.max_width, height: slot.height, dpi: slot.dpi },
                    font_family: if shown.rtl { "Traditional Arabic" } else { "Segoe UI" }.to_string(),
                    chrome: Chrome { labels: i18n::menu_labels(&ui), interval: reminder.interval_minutes, favorite: entry.item.favorite, paused_label: i18n::paused_prefix(&ui).to_string() },
                } };
                if surface.applied.as_ref() != Some(&next) {
                    surface.overlay.configure(next.config.clone());
                    surface.overlay.set_visible(true);
                    surface.applied = Some(next);
                } else if Watcher::covered(m.tray, surface.overlay.hwnd()) {
                    surface.overlay.raise();
                }
                if surface.last_reason.is_some() { applog!("Noor taskbar reminder now showing on {} ({})", m.id, if slot.side == Side::Left { "left" } else { "right" }); }
                surface.last_reason = None;
                surface.visible = true;
                visible_on.push(m.id.clone());
            }
            Err(reason) => {
                if let Some(surface) = state.surfaces.get_mut(&m.id) {
                    if surface.visible || surface.applied.is_some() { surface.overlay.set_visible(false); }
                    surface.applied = None;
                    surface.visible = false;
                    if surface.last_reason != Some(reason_name(reason)) {
                        applog!("Noor taskbar reminder hidden on {}: {} (start {:?}, icons end {:?}, tray {:?})", m.id, reason_name(reason), m.probe.start_left, m.probe.last_icon_right, m.probe.tray_left);
                        surface.last_reason = Some(reason_name(reason));
                    }
                }
                // The primary taskbar's reason is the most useful one to report.
                if first_reason.is_none() || m.primary { first_reason = Some(reason); }
            }
        }
    }

    let before = state.reminder.current_item_id.clone();
    sync_primary_position(state);
    if state.reminder.current_item_id != before { (state.hooks.persist)(state.reminder.clone()); }

    if let Ok(mut shared) = state.shared.lock() {
        shared.diagnostics = Diagnostics { windows_build: state.windows_build.clone(), updated_at: now, monitors: diagnostics };
    }
    set_shared_status(state, &visible_on, if visible_on.is_empty() { first_reason.or(Some(Hidden::NoTaskbar)) } else { None });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotation_respects_interval_pause_and_manual_only() {
        assert!(!rotation_due(60, false, 1_000, 1_000 + 3599));
        assert!(rotation_due(60, false, 1_000, 1_000 + 3600));
        assert!(rotation_due(30, false, 1_000, 1_000 + 1800));
        assert!(rotation_due(15, false, 1_000, 1_000 + 900));
        assert!(!rotation_due(0, false, 0, u64::MAX / 2));
        assert!(!rotation_due(120, true, 0, 1_000_000));
        assert!(!rotation_due(1440, false, 0, 10_000_000), "once-a-day mode follows the calendar, not a timer");
    }
}
