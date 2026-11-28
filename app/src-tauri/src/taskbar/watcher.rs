//! Read-only observation of the Windows taskbars (primary and secondary).
//! Nothing here writes to Explorer, the registry or any system file.

use super::layout::{relative_luminance, Probe, Rect};
use super::monitors::MonitorInfo;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use windows::core::{w, BOOL, BSTR, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{
    EnumDisplayMonitors, GetDC, GetMonitorInfoW, GetPixel, MonitorFromWindow, ReleaseDC, HDC, HMONITOR, MONITORINFO,
    MONITORINFOEXW, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, TreeScope_Descendants, UIA_AutomationIdPropertyId,
    UIA_ClassNamePropertyId,
};
use windows::Win32::UI::HiDpi::{GetDpiForWindow, SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Shell::{
    SHAppBarMessage, SHQueryUserNotificationState, ABM_GETSTATE, ABS_AUTOHIDE, APPBARDATA, QUNS_PRESENTATION_MODE,
    QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowExW, FindWindowW, GetClassNameW, GetForegroundWindow, GetWindow, GetWindowRect, GW_HWNDPREV,
};

const MONITORINFOF_PRIMARY: u32 = 1;

#[derive(Debug, Clone)]
pub struct Measurement {
    /// Monitor device name, e.g. `\\.\DISPLAY2`.
    pub id: String,
    pub primary: bool,
    /// The taskbar window (isize so it can cross threads).
    pub tray: isize,
    pub probe: Probe,
    /// Relative luminance (0..1) of the taskbar, sampled from the screen.
    pub luminance: Option<f32>,
}

struct TaskbarWindow {
    tray: HWND,
    monitor: HMONITOR,
    id: String,
    primary: bool,
}

#[derive(Default)]
struct Cache {
    start: Option<IUIAutomationElement>,
    widgets: Option<IUIAutomationElement>,
    checked: Option<Instant>,
}

pub struct Watcher {
    automation: IUIAutomation,
    cache: HashMap<isize, Cache>,
    widgets_setting: Option<u32>,
}

fn rect_of(element: &IUIAutomationElement) -> Option<RECT> {
    unsafe { element.CurrentBoundingRectangle().ok() }
}

fn find_by_property(automation: &IUIAutomation, root: &IUIAutomationElement, property: windows::Win32::UI::Accessibility::UIA_PROPERTY_ID, value: &str) -> Option<IUIAutomationElement> {
    unsafe {
        let condition = automation.CreatePropertyCondition(property, &VARIANT::from(BSTR::from(value))).ok()?;
        root.FindFirst(TreeScope_Descendants, &condition).ok()
    }
}

/// Left edge of the left-most app button, for taskbars that have no Start button.
fn leftmost_app_button(automation: &IUIAutomation, root: &IUIAutomationElement) -> Option<i32> {
    unsafe {
        let condition = automation.CreatePropertyCondition(UIA_ClassNamePropertyId, &VARIANT::from(BSTR::from("Taskbar.TaskListButtonAutomationPeer"))).ok()?;
        let all = root.FindAll(TreeScope_Descendants, &condition).ok()?;
        let mut left: Option<i32> = None;
        for index in 0..all.Length().ok()? {
            if let Some(rect) = all.GetElement(index).ok().as_ref().and_then(rect_of).filter(|r| r.right > r.left) {
                left = Some(left.map_or(rect.left, |current| current.min(rect.left)));
            }
        }
        left
    }
}

fn dword(subkey: PCWSTR, name: PCWSTR) -> Option<u32> {
    unsafe {
        let mut value = 0u32;
        let mut size = std::mem::size_of::<u32>() as u32;
        let status = RegGetValueW(HKEY_CURRENT_USER, subkey, name, RRF_RT_REG_DWORD, None, Some(&mut value as *mut u32 as *mut _), Some(&mut size));
        status.is_ok().then_some(value)
    }
}

fn widgets_setting() -> Option<u32> {
    dword(w!("Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced"), w!("TaskbarDa"))
}

fn class_name(hwnd: HWND) -> String {
    let mut buffer = [0u16; 64];
    let length = unsafe { GetClassNameW(hwnd, &mut buffer) } as usize;
    String::from_utf16_lossy(&buffer[..length.min(buffer.len())])
}

fn device_name(info: &MONITORINFOEXW) -> String {
    let end = info.szDevice.iter().position(|&c| c == 0).unwrap_or(info.szDevice.len());
    String::from_utf16_lossy(&info.szDevice[..end])
}

unsafe fn monitor_details(monitor: HMONITOR) -> Option<(String, bool, RECT)> {
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
    if !GetMonitorInfoW(monitor, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO).as_bool() { return None }
    Some((device_name(&info), info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0, info.monitorInfo.rcMonitor))
}

/// "\\.\DISPLAY2" becomes "Display 2".
fn friendly_name(device: &str) -> String {
    let digits: String = device.chars().rev().take_while(|c| c.is_ascii_digit()).collect::<Vec<_>>().into_iter().rev().collect();
    if digits.is_empty() { device.to_string() } else { format!("Display {digits}") }
}

/// Every taskbar window: the primary one and one per secondary monitor.
fn taskbar_windows() -> Vec<TaskbarWindow> {
    let mut found = Vec::new();
    unsafe {
        let mut windows_found: Vec<HWND> = Vec::new();
        if let Ok(primary) = FindWindowW(w!("Shell_TrayWnd"), None) { windows_found.push(primary); }
        let mut previous: Option<HWND> = None;
        while let Ok(next) = FindWindowExW(None, previous, w!("Shell_SecondaryTrayWnd"), None) {
            if next.0.is_null() { break }
            windows_found.push(next);
            previous = Some(next);
        }
        for tray in windows_found {
            let monitor = MonitorFromWindow(tray, MONITOR_DEFAULTTONEAREST);
            if let Some((id, primary, _)) = monitor_details(monitor) { found.push(TaskbarWindow { tray, monitor, id, primary }); }
        }
    }
    found
}

unsafe extern "system" fn collect_monitor(monitor: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
    let list = &mut *(data.0 as *mut Vec<HMONITOR>);
    list.push(monitor);
    BOOL(1)
}

/// Connected monitors, primary first, with whether each has a taskbar.
pub fn list_monitors() -> Vec<MonitorInfo> {
    // Report true pixel sizes whatever the calling thread's DPI awareness is.
    let previous = unsafe { SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
    let taskbars: Vec<String> = taskbar_windows().into_iter().map(|t| t.id).collect();
    let mut handles: Vec<HMONITOR> = Vec::new();
    unsafe { let _ = EnumDisplayMonitors(None, None, Some(collect_monitor), LPARAM(&mut handles as *mut Vec<HMONITOR> as isize)); }
    let mut monitors: Vec<MonitorInfo> = handles.into_iter().filter_map(|handle| unsafe { monitor_details(handle) }).map(|(id, primary, rect)| {
        let (width, height) = (rect.right - rect.left, rect.bottom - rect.top);
        let name = friendly_name(&id);
        MonitorInfo {
            label: if primary { format!("{name} (main)") } else { name },
            has_taskbar: taskbars.contains(&id),
            id, primary, width, height,
        }
    }).collect();
    monitors.sort_by(|a, b| b.primary.cmp(&a.primary).then_with(|| a.id.cmp(&b.id)));
    unsafe { SetThreadDpiAwarenessContext(previous); }
    monitors
}

impl Watcher {
    /// Must be created on the thread that will use it (initialises COM there).
    pub fn new() -> Result<Self, String> {
        unsafe {
            let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let automation: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
            Ok(Self { automation, cache: HashMap::new(), widgets_setting: None })
        }
    }

    /// Drop cached UI Automation elements (Explorer restarted or layout rebuilt).
    pub fn forget(&mut self) { self.cache.clear(); }

    /// Measure every taskbar. Cheap parts always; UI Automation only where a
    /// reminder could actually be drawn.
    pub fn measure_all(&mut self) -> Vec<Measurement> {
        let taskbars = taskbar_windows();
        let seen: Vec<isize> = taskbars.iter().map(|t| t.tray.0 as isize).collect();
        self.cache.retain(|hwnd, _| seen.contains(hwnd));
        let setting = widgets_setting();
        let widgets_changed = setting != self.widgets_setting;
        self.widgets_setting = setting;

        let (auto_hide, global_fullscreen) = unsafe {
            let mut appbar = APPBARDATA { cbSize: std::mem::size_of::<APPBARDATA>() as u32, ..Default::default() };
            let auto_hide = (SHAppBarMessage(ABM_GETSTATE, &mut appbar) as u32 & ABS_AUTOHIDE) != 0;
            let state = SHQueryUserNotificationState().ok();
            (auto_hide, state == Some(QUNS_RUNNING_D3D_FULL_SCREEN) || state == Some(QUNS_PRESENTATION_MODE))
        };

        let mut measurements = Vec::new();
        for taskbar in taskbars {
            let mut bounds = RECT::default();
            if unsafe { GetWindowRect(taskbar.tray, &mut bounds) }.is_err() { continue }
            let dpi = unsafe { GetDpiForWindow(taskbar.tray) };
            let rect = Rect { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom };
            let fullscreen_app = global_fullscreen || unsafe { foreground_covers(taskbar.monitor, taskbar.tray) };

            let (mut start_left, mut widgets_right) = (None, None);
            if !auto_hide && !fullscreen_app {
                (start_left, widgets_right) = self.anchors(taskbar.tray, widgets_changed);
            }
            let luminance = if auto_hide || fullscreen_app { None } else { sample_luminance(rect) };
            measurements.push(Measurement {
                id: taskbar.id, primary: taskbar.primary, tray: taskbar.tray.0 as isize,
                probe: Probe { taskbar: rect, dpi, auto_hide, fullscreen_app, start_left, widgets_right },
                luminance,
            });
        }
        measurements
    }

    /// Left edge of the first icon (Start button) and, if present at the far
    /// left, the right edge of the Widgets button.
    fn anchors(&mut self, tray: HWND, widgets_changed: bool) -> (Option<i32>, Option<i32>) {
        let key = tray.0 as isize;
        let automation = self.automation.clone();
        let cache = self.cache.entry(key).or_default();
        let stale = cache.checked.map_or(true, |at| at.elapsed() > Duration::from_secs(20));
        let locate = |cache: &mut Cache| {
            let Ok(root) = (unsafe { automation.ElementFromHandle(tray) }) else { return };
            cache.start = find_by_property(&automation, &root, UIA_AutomationIdPropertyId, "StartButton");
            cache.widgets = find_by_property(&automation, &root, UIA_AutomationIdPropertyId, "WidgetsButton");
            cache.checked = Some(Instant::now());
        };
        if cache.start.is_none() || stale || widgets_changed { locate(cache); }
        if cache.start.as_ref().and_then(rect_of).is_none() && cache.start.is_some() {
            // Stale element (Explorer rebuilt the taskbar): find it again once.
            locate(cache);
        }
        let start_left = cache.start.as_ref().and_then(rect_of).filter(|r| r.right > r.left).map(|r| r.left)
            .or_else(|| {
                // Some secondary taskbars have no Start button: use the first app icon.
                let root = unsafe { automation.ElementFromHandle(tray) }.ok()?;
                leftmost_app_button(&automation, &root)
            });
        let widgets_right = cache.widgets.as_ref().and_then(rect_of).filter(|r| r.right > r.left).map(|r| r.right);
        (start_left, widgets_right)
    }

    /// True if the taskbar sits above the overlay (it re-raises itself on click).
    pub fn covered(tray: isize, overlay: isize) -> bool {
        unsafe {
            let tray = HWND(tray as *mut _);
            let mut current = HWND(overlay as *mut _);
            for _ in 0..400 {
                match GetWindow(current, GW_HWNDPREV) {
                    Ok(previous) if !previous.0.is_null() => {
                        if previous == tray { return true }
                        current = previous;
                    }
                    _ => return false,
                }
            }
            false
        }
    }
}

/// A foreground window that covers a whole monitor (a fullscreen app or video).
unsafe fn foreground_covers(monitor: HMONITOR, tray: HWND) -> bool {
    let foreground = GetForegroundWindow();
    if foreground.0.is_null() || foreground == tray { return false }
    if matches!(class_name(foreground).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "NoorTaskbarReminderOverlay") { return false }
    if MonitorFromWindow(foreground, MONITOR_DEFAULTTONEAREST) != monitor { return false }
    let Some((_, _, screen)) = monitor_details(monitor) else { return false };
    let mut window = RECT::default();
    if GetWindowRect(foreground, &mut window).is_err() { return false }
    window.left <= screen.left && window.top <= screen.top && window.right >= screen.right && window.bottom >= screen.bottom
}

/// Average relative luminance of a few taskbar pixels left of the overlay.
fn sample_luminance(taskbar: Rect) -> Option<f32> {
    unsafe {
        let screen = GetDC(None);
        if screen.is_invalid() { return None }
        let mut total = 0.0f32;
        let mut count = 0;
        for fraction in [0.2f32, 0.5, 0.8] {
            for x in [taskbar.left + 3, taskbar.left + 8] {
                let y = taskbar.top + (taskbar.height() as f32 * fraction) as i32;
                let pixel: COLORREF = GetPixel(screen, x, y);
                if pixel.0 == 0xFFFF_FFFF { continue }
                total += relative_luminance((pixel.0 & 0xFF) as u8, ((pixel.0 >> 8) & 0xFF) as u8, ((pixel.0 >> 16) & 0xFF) as u8);
                count += 1;
            }
        }
        ReleaseDC(None, screen);
        (count > 0).then(|| total / count as f32)
    }
}
