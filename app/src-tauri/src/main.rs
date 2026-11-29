#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewWindow, WindowEvent,
};

use noor::{
    coordinator::{AudioStatus, Coordinator},
    scheduler::PrayerScheduleSnapshot,
    settings::{self, AppSettings, SettingsLoad, TaskbarReminderSettings},
    taskbar::{
        catalog::Catalog,
        controller::{ClickInfo, Hooks, ItemChange, ReminderController, ReminderStatus},
        i18n,
        monitors::MonitorInfo,
        playlist::{self, Live, NextPrayer, ReminderView},
    },
    widget_window::{self, WindowBounds, WorkArea},
};
use noor::applog;
use noor::account::{self, LoopbackResult, Loopbacks, StoredAccount};
use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_window_state::StateFlags;

fn settings_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("settings-v1.json"))
}

fn ledger_path(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("prayer-events-v1.json"))
}

#[tauri::command]
fn get_settings(app: tauri::AppHandle, writer: tauri::State<'_, Mutex<()>>) -> Result<SettingsLoad, String> {
    let _guard = writer.lock().map_err(|_| "Settings writer is unavailable")?;
    settings::load_from(&settings_path(&app)?)
}

#[tauri::command]
fn get_audio_status(coordinator: tauri::State<'_, Arc<Coordinator>>) -> AudioStatus {
    coordinator.status()
}

#[tauri::command]
fn replace_prayer_schedule(coordinator: tauri::State<'_, Arc<Coordinator>>, snapshot: PrayerScheduleSnapshot) -> Result<(), String> {
    coordinator.replace_schedule(snapshot)
}

#[tauri::command]
fn preview_audio(coordinator: tauri::State<'_, Arc<Coordinator>>, prayer: Option<String>) -> Result<(), String> {
    coordinator.preview(prayer)
}

#[tauri::command]
fn stop_audio(coordinator: tauri::State<'_, Arc<Coordinator>>) -> Result<(), String> {
    coordinator.stop()
}

#[tauri::command]
fn clear_diagnostic_history(coordinator: tauri::State<'_, Arc<Coordinator>>) -> Result<usize, String> {
    coordinator.clear_diagnostic_history()
}

fn sync_autostart(app: &tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let manager = app.autolaunch();
    let registered = manager.is_enabled().map_err(|error| error.to_string())?;
    if enabled && !registered { manager.enable().map_err(|error| error.to_string())?; }
    if !enabled && registered { manager.disable().map_err(|error| error.to_string())?; }
    Ok(())
}

fn work_areas(window: &WebviewWindow) -> Vec<WorkArea> {
    window.available_monitors().unwrap_or_default().iter().map(|monitor| {
        let area = monitor.work_area();
        WorkArea {
            x: area.position.x,
            y: area.position.y,
            width: area.size.width,
            height: area.size.height,
        }
    }).collect()
}

fn current_bounds(window: &WebviewWindow) -> Result<WindowBounds, String> {
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    Ok(WindowBounds { x: position.x, y: position.y, width: size.width, height: size.height })
}

fn set_bounds(window: &WebviewWindow, bounds: WindowBounds) {
    let _ = window.set_size(PhysicalSize::new(bounds.width, bounds.height));
    let _ = window.set_position(PhysicalPosition::new(bounds.x, bounds.y));
}

fn ensure_widget_visible(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window("widget") else { return };
    let Ok(bounds) = current_bounds(&window) else { return };
    let recovered = widget_window::recover(bounds, &work_areas(&window));
    if recovered != bounds { set_bounds(&window, recovered); }
}

#[tauri::command]
fn reset_widget_position(app: tauri::AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("widget").ok_or("Widget window is unavailable")?;
    let monitor = window.current_monitor().map_err(|e| e.to_string())?
        .or_else(|| window.primary_monitor().ok().flatten())
        .or_else(|| window.available_monitors().ok()?.into_iter().next())
        .ok_or("No connected monitor is available")?;
    let area = monitor.work_area();
    let work_area = WorkArea {
        x: area.position.x,
        y: area.position.y,
        width: area.size.width,
        height: area.size.height,
    };
    let inset = (20.0 * window.scale_factor().map_err(|e| e.to_string())?).round() as i32;
    let bounds = widget_window::upper_right(current_bounds(&window)?, work_area, inset);
    set_bounds(&window, bounds);
    Ok(())
}

fn widget_suppressed_for_diagnostics() -> bool {
    std::env::var("NOOR_DISABLE_WIDGET").is_ok_and(|value| value == "1")
}

fn apply_widget_settings(app: &tauri::AppHandle, settings: &AppSettings) {
    let Some(window) = app.get_webview_window("widget") else { return };
    if widget_suppressed_for_diagnostics() {
        let _ = window.hide();
        return;
    }
    let _ = window.set_always_on_top(settings.widget.always_on_top);
    if settings.widget.shown {
        ensure_widget_visible(app);
        let _ = window.show();
    } else {
        let _ = window.hide();
    }
}

fn broadcast_settings(app: &tauri::AppHandle, settings: &AppSettings) {
    apply_widget_settings(app, settings);
    let _ = app.emit("noor:settings-changed", settings);
}

#[tauri::command]
fn save_settings(
    app: tauri::AppHandle,
    writer: tauri::State<'_, Mutex<()>>,
    coordinator: tauri::State<'_, Arc<Coordinator>>,
    json: serde_json::Value,
) -> Result<(), String> {
    let mut settings: AppSettings = serde_json::from_value(json).map_err(|e| e.to_string())?;
    settings.validate()?;
    let reminder_only: bool;
    {
        let _guard = writer.lock().map_err(|_| "Settings writer is unavailable")?;
        let path = settings_path(&app)?;
        // The reminder controller owns its position, snooze, pause and on/off state; a stale
        // dashboard copy must never rewind them (those change through reminder commands).
        let previous = settings::load_from(&path)?.settings;
        let on_disk = previous.taskbar_reminder.clone();
        settings.taskbar_reminder.current_item_id = on_disk.current_item_id;
        settings.taskbar_reminder.last_changed_at = on_disk.last_changed_at;
        settings.taskbar_reminder.snoozed_until = on_disk.snoozed_until;
        settings.taskbar_reminder.paused = on_disk.paused;
        settings.taskbar_reminder.shown = on_disk.shown;
        reminder_only = AppSettings { taskbar_reminder: settings.taskbar_reminder.clone(), ..previous } == settings;
        settings::save_to(&path, &settings)?;
    }
    if let Some(controller) = app.try_state::<Arc<ReminderController>>() {
        controller.apply_settings(settings.taskbar_reminder.clone());
    }
    if let Err(error) = sync_autostart(&app, settings.launch_at_sign_in) {
        settings.launch_at_sign_in = app.autolaunch().is_enabled().unwrap_or(false);
        let _guard = writer.lock().map_err(|_| "Settings writer is unavailable")?;
        settings::save_to(&settings_path(&app)?, &settings)?;
        coordinator.update_settings(settings.clone())?;
        broadcast_settings(&app, &settings);
        return Err(format!("Windows sign-in registration could not be changed: {error}"));
    }
    refresh_reminder_tray(&app, &settings.taskbar_reminder);
    if reminder_only {
        // Only reminder choices changed: the prayer scheduler has nothing to recompute.
        let _ = app.emit("noor:settings-changed", &settings);
        return Ok(());
    }
    let update_result = coordinator.update_settings(settings.clone());
    broadcast_settings(&app, &settings);
    update_result
}

fn set_master_enabled(app: &tauri::AppHandle, enabled: bool) -> Result<(), String> {
    let settings = {
        let writer = app.state::<Mutex<()>>();
        let _guard = writer.lock().map_err(|_| "Settings writer is unavailable")?;
        let path = settings_path(app)?;
        let mut settings = settings::load_from(&path)?.settings;
        settings.audio.master_enabled = enabled;
        settings::save_to(&path, &settings)?;
        settings
    };
    let update_result = app.state::<Arc<Coordinator>>().update_settings(settings.clone());
    broadcast_settings(app, &settings);
    update_result
}

fn set_widget_visibility(app: &tauri::AppHandle, shown: bool) -> Result<(), String> {
    let mut settings = {
        let writer = app.state::<Mutex<()>>();
        let _guard = writer.lock().map_err(|_| "Settings writer is unavailable")?;
        let path = settings_path(app)?;
        let mut settings = settings::load_from(&path)?.settings;
        settings.widget.shown = shown;
        settings::save_to(&path, &settings)?;
        settings
    };
    settings.widget.shown = shown;
    app.state::<Arc<Coordinator>>().update_settings(settings.clone())?;
    broadcast_settings(app, &settings);
    Ok(())
}

const DETAIL_LABEL: &str = "reminder-detail";
static DETAIL_SHOWN_AT: AtomicU64 = AtomicU64::new(0);
/// Id of the monitor whose reminder opened the card.
static DETAIL_MONITOR: Mutex<String> = Mutex::new(String::new());

fn now_millis() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Store reminder settings produced by the controller and tell every window.
fn persist_reminder(app: &tauri::AppHandle, reminder: TaskbarReminderSettings) {
    let saved = (|| -> Result<AppSettings, String> {
        let writer = app.state::<Mutex<()>>();
        let _guard = writer.lock().map_err(|_| "Settings writer is unavailable")?;
        let path = settings_path(app)?;
        let mut settings = settings::load_from(&path)?.settings;
        // Only the controller's own state is written back; the list, language and
        // interval belong to the dashboard and must not be overwritten by a stale copy.
        let target = &mut settings.taskbar_reminder;
        target.current_item_id = reminder.current_item_id;
        target.last_changed_at = reminder.last_changed_at;
        target.paused = reminder.paused;
        target.shown = reminder.shown;
        target.snoozed_until = reminder.snoozed_until;
        settings::save_to(&path, &settings)?;
        Ok(settings)
    })();
    match saved {
        Ok(settings) => {
            refresh_reminder_tray(app, &settings.taskbar_reminder);
            let _ = app.emit("noor:settings-changed", &settings);
        }
        Err(error) => applog!("Noor reminder settings were not saved: {error}"),
    }
}

/// Keep the tray menu's reminder entry (label language and Hide/Show) in step with the settings.
fn refresh_reminder_tray(app: &tauri::AppHandle, reminder: &TaskbarReminderSettings) {
    if let Some(item) = app.try_state::<ReminderTrayItems>() {
        let _ = item.toggle.set_text(i18n::tray_toggle_label(&reminder.ui_language, reminder.shown));
        let _ = item.next.set_text(i18n::menu_labels(&reminder.ui_language).next);
        let _ = item.details.set_text(if i18n::is_bn(&reminder.ui_language) { "রিমাইন্ডারের বিস্তারিত" } else { "Show reminder details" });
    }
}

struct ReminderTrayItems {
    toggle: MenuItem<tauri::Wry>,
    next: MenuItem<tauri::Wry>,
    details: MenuItem<tauri::Wry>,
}

fn next_prayer_for(app: &tauri::AppHandle) -> Option<NextPrayer> {
    let coordinator = app.try_state::<Arc<Coordinator>>()?;
    coordinator.next_prayer(now_millis() as i64).map(|(name, at_ms)| NextPrayer { name, at_ms })
}

fn live_context(app: &tauri::AppHandle) -> Live {
    Live { prayer: next_prayer_for(app), now_ms: now_millis() as i64 }
}

/// Apply a change the overlay's menu or card asked for to the saved list.
fn apply_item_change(app: &tauri::AppHandle, change: ItemChange) {
    let saved = (|| -> Result<AppSettings, String> {
        let writer = app.state::<Mutex<()>>();
        let _guard = writer.lock().map_err(|_| "Settings writer is unavailable")?;
        let path = settings_path(app)?;
        let mut settings = settings::load_from(&path)?.settings;
        let reminder = &mut settings.taskbar_reminder;
        match change {
            ItemChange::Disable(id) => { if let Some(item) = reminder.items.iter_mut().find(|item| item.id == id) { item.enabled = false; } }
            ItemChange::ToggleFavorite(id) => { if let Some(item) = reminder.items.iter_mut().find(|item| item.id == id) { item.favorite = !item.favorite; } }
            ItemChange::SetInterval(minutes) => {
                if !settings::REMINDER_INTERVALS.contains(&minutes) { return Err("Unsupported interval".into()) }
                reminder.interval_minutes = minutes;
                reminder.last_changed_at = now_millis() / 1000;
            }
        }
        settings::save_to(&path, &settings)?;
        Ok(settings)
    })();
    match saved {
        Ok(settings) => {
            if let Some(controller) = app.try_state::<Arc<ReminderController>>() { controller.apply_settings(settings.taskbar_reminder.clone()); }
            let _ = app.emit("noor:settings-changed", &settings);
        }
        Err(error) => applog!("Noor reminder change was not saved: {error}"),
    }
}

fn set_reminder_shown(app: &tauri::AppHandle, shown: bool) -> Result<(), String> {
    let mut reminder = settings::load_from(&settings_path(app)?)?.settings.taskbar_reminder;
    reminder.shown = shown;
    if shown { reminder.snoozed_until = 0; }
    persist_reminder(app, reminder.clone());
    if let Some(controller) = app.try_state::<Arc<ReminderController>>() { controller.apply_settings(reminder); }
    Ok(())
}

fn hide_detail(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window(DETAIL_LABEL) { let _ = window.hide(); }
}

/// Show the detail card just above (or below) the reminder, inside the work area.
fn toggle_detail(app: &tauri::AppHandle, click: ClickInfo) {
    let Some(window) = app.get_webview_window(DETAIL_LABEL) else { return };
    if window.is_visible().unwrap_or(false) {
        let _ = window.hide();
        return;
    }
    // The card opens on the monitor whose taskbar was clicked.
    if let Ok(mut monitor) = DETAIL_MONITOR.lock() { *monitor = click.monitor.clone(); }
    let (center_x, center_y) = ((click.left + click.right) / 2, (click.top + click.bottom) / 2);
    let monitors = window.available_monitors().unwrap_or_default();
    let clicked = monitors.into_iter().find(|monitor| {
        let (position, size) = (monitor.position(), monitor.size());
        center_x >= position.x && center_x < position.x + size.width as i32 && center_y >= position.y && center_y < position.y + size.height as i32
    });
    let Some(monitor) = clicked.or_else(|| window.primary_monitor().ok().flatten()) else { return };
    let scale = monitor.scale_factor();
    let area = monitor.work_area();
    let gap = (10.0 * scale).round() as i32;
    // Move onto the target monitor first so Windows applies that monitor's scaling,
    // then size the card and place it using the size it really ended up with.
    let _ = window.set_position(PhysicalPosition::new(area.position.x, area.position.y));
    let _ = window.set_size(PhysicalSize::new((420.0 * scale).round() as u32, (372.0 * scale).round() as u32));
    let (width, height) = window.outer_size().map(|size| (size.width as i32, size.height as i32)).unwrap_or(((420.0 * scale).round() as i32, (372.0 * scale).round() as i32));
    let min_x = area.position.x;
    let max_x = area.position.x + area.size.width as i32 - width;
    let x = click.left.clamp(min_x, max_x.max(min_x));
    let above = click.top - gap - height;
    let y = if above >= area.position.y { above } else { (click.bottom + gap).min(area.position.y + area.size.height as i32 - height) };
    let _ = window.set_position(PhysicalPosition::new(x, y));
    DETAIL_SHOWN_AT.store(now_millis(), Ordering::Relaxed);
    let _ = window.show();
    let _ = window.set_focus();
    let _ = app.emit("noor:reminder-detail-opened", ());
}

/// Open the card from the tray menu (a keyboard-reachable way in), above the main taskbar.
fn open_detail_from_tray(app: &tauri::AppHandle) {
    let Some(controller) = app.try_state::<Arc<ReminderController>>() else { return };
    let diagnostics = controller.diagnostics();
    let Some(monitor) = diagnostics.monitors.iter().find(|m| m.primary).or_else(|| diagnostics.monitors.first()) else { return };
    let bar = &monitor.taskbar;
    let anchor = ClickInfo { left: bar.left + 24, top: bar.top, right: bar.left + 224, bottom: bar.bottom, monitor: monitor.id.clone() };
    if let Some(window) = app.get_webview_window(DETAIL_LABEL) {
        if window.is_visible().unwrap_or(false) { let _ = window.hide(); }
    }
    toggle_detail(app, anchor);
}

fn detail_monitor() -> Option<String> {
    DETAIL_MONITOR.lock().ok().map(|monitor| monitor.clone()).filter(|monitor| !monitor.is_empty())
}

fn detail_visible(app: &tauri::AppHandle) -> bool {
    app.get_webview_window(DETAIL_LABEL).and_then(|window| window.is_visible().ok()).unwrap_or(false)
}

#[tauri::command]
fn get_taskbar_catalog() -> Catalog {
    Catalog::bundled().clone()
}

/// What the taskbar is (or would be) showing, resolved natively so the card and
/// the settings preview never disagree with the overlay. `monitor` picks a screen
/// (default: the main one).
#[tauri::command]
fn get_reminder_view(app: tauri::AppHandle, monitor: Option<String>) -> Result<Option<ReminderView>, String> {
    let reminder = settings::load_from(&settings_path(&app)?)?.settings.taskbar_reminder;
    let live = live_context(&app);
    Ok(match app.try_state::<Arc<ReminderController>>() {
        Some(controller) => controller.view(&reminder, &live, monitor.as_deref()),
        None => playlist::view(&reminder, Catalog::bundled(), &live, None, &reminder.current_item_id, ""),
    })
}

/// What the screen that was clicked is showing.
#[tauri::command]
fn get_detail_view(app: tauri::AppHandle) -> Result<Option<ReminderView>, String> {
    get_reminder_view(app, detail_monitor())
}

#[tauri::command]
fn reminder_show(controller: tauri::State<'_, Arc<ReminderController>>, id: String) {
    controller.show_item(id);
}

/// Connected monitors for the "which monitor" setting (Windows only).
#[tauri::command]
fn get_reminder_monitors() -> Vec<MonitorInfo> {
    #[cfg(windows)]
    { noor::taskbar::watcher::list_monitors() }
    #[cfg(not(windows))]
    { Vec::new() }
}

#[tauri::command]
fn get_reminder_status(controller: tauri::State<'_, Arc<ReminderController>>) -> ReminderStatus {
    controller.status()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DiagnosticsReport {
    windows_build: String,
    app_version: String,
    log_path: String,
    updated_at: u64,
    monitors: Vec<noor::taskbar::controller::MonitorDiagnostics>,
}

#[tauri::command]
fn get_reminder_diagnostics(app: tauri::AppHandle, controller: tauri::State<'_, Arc<ReminderController>>) -> DiagnosticsReport {
    let diagnostics = controller.diagnostics();
    DiagnosticsReport {
        windows_build: diagnostics.windows_build,
        app_version: app.package_info().version.to_string(),
        log_path: applog::path().map(|path| path.display().to_string()).unwrap_or_default(),
        updated_at: diagnostics.updated_at,
        monitors: diagnostics.monitors,
    }
}

#[tauri::command]
fn reminder_action(app: tauri::AppHandle, controller: tauri::State<'_, Arc<ReminderController>>, action: String) -> Result<(), String> {
    // From the open card an action applies to the screen that was clicked; from the
    // settings page (card closed) it applies to the main screen.
    let target = if detail_visible(&app) { detail_monitor() } else { None };
    match action.as_str() {
        "next" => controller.next_verse(target),
        "togglePause" => controller.toggle_pause(),
        "closeDetail" => hide_detail(&app),
        "resume" => controller.resume(),
        "snoozeHour" => { controller.snooze_hour(); hide_detail(&app); }
        "snoozeToday" => { controller.snooze_today(); hide_detail(&app); }
        "disableCurrent" => { controller.disable_current(target); hide_detail(&app); }
        "toggleFavorite" => controller.toggle_favorite(target),
        "hide" => set_reminder_shown(&app, false)?,
        "show" => set_reminder_shown(&app, true)?,
        _ => return Err("Unsupported reminder action".into()),
    }
    Ok(())
}

#[tauri::command]
fn open_taskbar_settings() -> Result<(), String> { open_with_shell("ms-settings:taskbar") }

#[tauri::command]
fn open_reminder_log() -> Result<(), String> {
    let path = applog::path().ok_or("There is no log file yet")?;
    let folder = path.parent().ok_or("The log folder is unavailable")?;
    open_with_shell(&folder.display().to_string())
}

/// Opens the full-ayah page for a catalog verse in the default browser. The
/// address always comes from the bundled catalog, never from the webview.
#[tauri::command]
fn open_verse_source(app: tauri::AppHandle, verse_id: String) -> Result<(), String> {
    let verse = Catalog::bundled().find(&verse_id).ok_or("Unknown verse")?;
    open_with_shell(&verse.source_url)?;
    hide_detail(&app);
    Ok(())
}

/// Opens the Tanzil Project site credited for the bundled Arabic text.
#[tauri::command]
fn open_arabic_source(app: tauri::AppHandle) -> Result<(), String> {
    open_with_shell(&Catalog::bundled().arabic_source.url)?;
    hide_detail(&app);
    Ok(())
}

#[cfg(windows)]
fn open_with_shell(url: &str) -> Result<(), String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let is_folder = std::path::Path::new(url).is_dir();
    if !(url.starts_with("https://") || url == "ms-settings:taskbar" || is_folder) { return Err("Only https links, Windows taskbar settings and Noor's folders can be opened".into()) }
    let wide: Vec<u16> = url.encode_utf16().chain([0]).collect();
    let result = unsafe { ShellExecuteW(None, w!("open"), PCWSTR(wide.as_ptr()), None, None, SW_SHOWNORMAL) };
    if result.0 as isize > 32 { Ok(()) } else { Err("The browser could not be opened".into()) }
}

#[cfg(not(windows))]
fn open_with_shell(_url: &str) -> Result<(), String> { Err("Opening links is only supported on Windows".into()) }

// ---------------------------------------------------------------- account

fn account_dir(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

#[tauri::command]
fn account_get(app: tauri::AppHandle) -> Result<Option<StoredAccount>, String> {
    match account::load(&account_dir(&app)?) {
        Ok(found) => Ok(found),
        // Unreadable (e.g. copied from another Windows user): start signed out.
        Err(error) => { applog!("account record unreadable: {error}"); Ok(None) }
    }
}

#[tauri::command]
fn account_set(app: tauri::AppHandle, account: StoredAccount) -> Result<(), String> {
    account::save(&account_dir(&app)?, &account)
}

#[tauri::command]
fn account_clear(app: tauri::AppHandle) -> Result<(), String> {
    account::clear(&account_dir(&app)?)
}

#[tauri::command]
fn sign_in_loopback_start(loopbacks: tauri::State<'_, Arc<Loopbacks>>) -> Result<u16, String> {
    account::loopback_start(&loopbacks)
}

const SIGN_IN_DONE_PAGE: &str = "<!doctype html><meta charset=utf-8><title>Noor</title><body style=\"font:16px Segoe UI,sans-serif;background:#0f1715;color:#e6efe9;display:grid;place-items:center;height:90vh\"><div><h2>Noor</h2><p>You can close this tab and go back to Noor.</p><p>এই ট্যাবটি বন্ধ করে Noor-এ ফিরে যান।</p></div>";

#[tauri::command]
async fn sign_in_loopback_wait(loopbacks: tauri::State<'_, Arc<Loopbacks>>, port: u16) -> Result<LoopbackResult, String> {
    let loopbacks = Arc::clone(&loopbacks);
    tauri::async_runtime::spawn_blocking(move || account::loopback_wait(&loopbacks, port, std::time::Duration::from_secs(300), SIGN_IN_DONE_PAGE))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn sign_in_loopback_cancel(loopbacks: tauri::State<'_, Arc<Loopbacks>>, port: u16) {
    account::loopback_cancel(&loopbacks, port);
}

#[tauri::command]
fn open_sign_in_url(url: String) -> Result<(), String> {
    if !account::allowed_sign_in_url(&url) { return Err("Only the Noor server's sign-in page can be opened".into()) }
    shell_open(&url)
}

#[cfg(windows)]
fn shell_open(url: &str) -> Result<(), String> {
    use windows::core::{w, PCWSTR};
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let wide: Vec<u16> = url.encode_utf16().chain([0]).collect();
    let result = unsafe { ShellExecuteW(None, w!("open"), PCWSTR(wide.as_ptr()), None, None, SW_SHOWNORMAL) };
    if result.0 as isize > 32 { Ok(()) } else { Err("The browser could not be opened".into()) }
}

#[cfg(not(windows))]
fn shell_open(_url: &str) -> Result<(), String> { Err("Opening links is only supported on Windows".into()) }

fn reminder_suppressed_for_diagnostics() -> bool {
    std::env::var("NOOR_DISABLE_REMINDER").is_ok_and(|value| value == "1")
}

fn show_dashboard(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn open_dashboard(app: tauri::AppHandle, route: Option<String>) -> Result<(), String> {
    let route = route.unwrap_or_else(|| "/".into());
    if !["/", "/location", "/appearance", "/reminder", "/audio", "/settings", "/account"].contains(&route.as_str()) {
        return Err("Unsupported dashboard destination".into());
    }
    let window = app.get_webview_window("main").ok_or("Dashboard window is unavailable")?;
    window.emit("noor:navigate", route).map_err(|e| e.to_string())?;
    show_dashboard(&app);
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_dashboard(app);
        }))
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_denylist(&[DETAIL_LABEL])
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--noor-autostart"]),
        ))
        .manage(Mutex::new(()))
        .manage(Arc::new(Loopbacks::default()))
        .invoke_handler(tauri::generate_handler![
            get_settings, save_settings, open_dashboard, reset_widget_position,
            get_audio_status, replace_prayer_schedule, preview_audio, stop_audio, clear_diagnostic_history,
            get_taskbar_catalog, get_reminder_view, get_detail_view, reminder_show, get_reminder_monitors, get_reminder_status, get_reminder_diagnostics,
            reminder_action, open_verse_source, open_arabic_source, open_taskbar_settings, open_reminder_log,
            account_get, account_set, account_clear, sign_in_loopback_start, sign_in_loopback_wait, sign_in_loopback_cancel, open_sign_in_url,
        ])
        .setup(|app| {
            let settings = settings::load_from(&settings_path(&app.handle())?)?.settings;
            let open = MenuItem::with_id(app, "open", "Open Dashboard", true, None::<&str>)?;
            let toggle = MenuItem::with_id(app, "toggle-widget", if settings.widget.shown { "Hide Widget" } else { "Show Widget" }, true, None::<&str>)?;
            if let Ok(dir) = app.path().app_log_dir().or_else(|_| app.path().app_data_dir().map(|dir| dir.join("logs"))) { applog::init(dir); }
            let reminder_item = MenuItem::with_id(app, "toggle-reminder", i18n::tray_toggle_label(&settings.taskbar_reminder.ui_language, settings.taskbar_reminder.shown), true, None::<&str>)?;
            let next_item = MenuItem::with_id(app, "reminder-next", i18n::menu_labels(&settings.taskbar_reminder.ui_language).next, true, None::<&str>)?;
            let details_item = MenuItem::with_id(app, "reminder-details", if i18n::is_bn(&settings.taskbar_reminder.ui_language) { "রিমাইন্ডারের বিস্তারিত" } else { "Show reminder details" }, true, None::<&str>)?;
            app.manage(ReminderTrayItems { toggle: reminder_item.clone(), next: next_item.clone(), details: details_item.clone() });
            let mute = MenuItem::with_id(app, "toggle-mute", if settings.audio.master_enabled { "Mute Adhan" } else { "Unmute Adhan" }, true, None::<&str>)?;
            let stop = MenuItem::with_id(app, "stop-audio", "Stop Audio", false, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Noor", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &toggle, &reminder_item, &next_item, &details_item, &mute, &stop, &quit])?;
            TrayIconBuilder::with_id("noor-tray")
                .icon(app.default_window_icon().expect("Noor window icon").clone())
                .menu(&menu)
                .tooltip("Noor — Prayer Companion")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_dashboard(app),
                    "toggle-widget" => {
                        let next = settings::load_from(&settings_path(app).unwrap_or_default())
                            .map(|loaded| !loaded.settings.widget.shown)
                            .unwrap_or(false);
                        let _ = set_widget_visibility(app, next);
                    }
                    "toggle-reminder" => {
                        // If the settings cannot be read, do nothing rather than guess.
                        if let Ok(loaded) = settings::load_from(&settings_path(app).unwrap_or_default()) {
                            let _ = set_reminder_shown(app, !loaded.settings.taskbar_reminder.shown);
                        }
                    }
                    "reminder-next" => { if let Some(controller) = app.try_state::<Arc<ReminderController>>() { controller.next_verse(None); } }
                    "reminder-details" => open_detail_from_tray(app),
                    "toggle-mute" => {
                        let enabled = settings::load_from(&settings_path(app).unwrap_or_default())
                            .map(|loaded| loaded.settings.audio.master_enabled)
                            .unwrap_or(false);
                        let _ = set_master_enabled(app, !enabled);
                    }
                    "stop-audio" => { let _ = app.state::<Arc<Coordinator>>().stop(); }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if matches!(event, TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }) {
                        show_dashboard(tray.app_handle());
                    }
                })
                .build(app)?;

            let coordinator = Coordinator::new(app.handle().clone(), settings.clone(), ledger_path(&app.handle())?);
            app.manage(Arc::clone(&coordinator));
            coordinator.start();
            if let Err(error) = sync_autostart(&app.handle(), settings.launch_at_sign_in) {
                let mut recovered = settings.clone();
                recovered.launch_at_sign_in = app.autolaunch().is_enabled().unwrap_or(false);
                settings::save_to(&settings_path(&app.handle())?, &recovered)?;
                coordinator.update_settings(recovered.clone())?;
                broadcast_settings(&app.handle(), &recovered);
                eprintln!("Noor autostart recovery: {error}");
            }
            if !widget_suppressed_for_diagnostics() {
                let state_path = app.path().app_data_dir().map_err(|e| e.to_string())?.join(".window-state.json");
                let has_widget_state = std::fs::read_to_string(state_path)
                    .map(|json| json.contains("\"widget\""))
                    .unwrap_or(false);
                if has_widget_state {
                    ensure_widget_visible(&app.handle());
                } else {
                    reset_widget_position(app.handle().clone())?;
                }
            }
            apply_widget_settings(&app.handle(), &settings);
            if !reminder_suppressed_for_diagnostics() {
                let persist_app = app.handle().clone();
                let detail_app = app.handle().clone();
                let settings_app = app.handle().clone();
                let change_app = app.handle().clone();
                let prayer_app = app.handle().clone();
                let hooks = Hooks {
                    persist: Arc::new(move |reminder| persist_reminder(&persist_app, reminder)),
                    open_detail: Arc::new(move |click| toggle_detail(&detail_app, click)),
                    open_settings: Arc::new(move || { let _ = open_dashboard(settings_app.clone(), Some("/reminder".into())); }),
                    item_change: Arc::new(move |change| apply_item_change(&change_app, change)),
                    next_prayer: Arc::new(move || next_prayer_for(&prayer_app)),
                };
                match ReminderController::start(settings.taskbar_reminder.clone(), hooks) {
                    Ok(controller) => { app.manage(controller); }
                    Err(error) => applog!("Noor taskbar reminder did not start: {error}"),
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == DETAIL_LABEL {
                match event {
                    WindowEvent::Focused(false) if now_millis().saturating_sub(DETAIL_SHOWN_AT.load(Ordering::Relaxed)) > 400 => { let _ = window.hide(); }
                    WindowEvent::CloseRequested { api, .. } => { api.prevent_close(); let _ = window.hide(); }
                    _ => {}
                }
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                if window.label() == "widget" {
                    let _ = set_widget_visibility(window.app_handle(), false);
                    return;
                }
                let keep_in_tray = settings_path(window.app_handle())
                    .and_then(|path| settings::load_from(&path))
                    .map(|loaded| loaded.settings.close_to_tray)
                    .unwrap_or(true);
                if keep_in_tray {
                    let _ = window.hide();
                } else {
                    window.app_handle().exit(0);
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error building Noor")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                // Remove the overlay window so the taskbar is exactly as it was.
                if let Some(controller) = app.try_state::<Arc<ReminderController>>() { controller.shutdown(); }
            }
        });
}
