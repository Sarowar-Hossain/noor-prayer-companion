#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow, WindowEvent,
};

use noor::{
    coordinator::{AudioStatus, Coordinator},
    scheduler::PrayerScheduleSnapshot,
    settings::{self, AppSettings, SettingsLoad},
    widget_window::{self, WindowBounds, WorkArea},
};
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
    {
        let _guard = writer.lock().map_err(|_| "Settings writer is unavailable")?;
        settings::save_to(&settings_path(&app)?, &settings)?;
    }
    if let Err(error) = sync_autostart(&app, settings.launch_at_sign_in) {
        settings.launch_at_sign_in = app.autolaunch().is_enabled().unwrap_or(false);
        let _guard = writer.lock().map_err(|_| "Settings writer is unavailable")?;
        settings::save_to(&settings_path(&app)?, &settings)?;
        coordinator.update_settings(settings.clone())?;
        broadcast_settings(&app, &settings);
        return Err(format!("Windows sign-in registration could not be changed: {error}"));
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
    if !["/", "/location", "/appearance", "/audio", "/settings"].contains(&route.as_str()) {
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
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            Some(vec!["--noor-autostart"]),
        ))
        .manage(Mutex::new(()))
        .invoke_handler(tauri::generate_handler![
            get_settings, save_settings, open_dashboard, reset_widget_position,
            get_audio_status, replace_prayer_schedule, preview_audio, stop_audio, clear_diagnostic_history,
        ])
        .setup(|app| {
            let settings = settings::load_from(&settings_path(&app.handle())?)?.settings;
            let open = MenuItem::with_id(app, "open", "Open Dashboard", true, None::<&str>)?;
            let toggle = MenuItem::with_id(app, "toggle-widget", if settings.widget.shown { "Hide Widget" } else { "Show Widget" }, true, None::<&str>)?;
            let mute = MenuItem::with_id(app, "toggle-mute", if settings.audio.master_enabled { "Mute Adhan" } else { "Unmute Adhan" }, true, None::<&str>)?;
            let stop = MenuItem::with_id(app, "stop-audio", "Stop Audio", false, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit Noor", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open, &toggle, &mute, &stop, &quit])?;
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
            Ok(())
        })
        .on_window_event(|window, event| {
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
        .run(tauri::generate_context!())
        .expect("error running Noor");
}
