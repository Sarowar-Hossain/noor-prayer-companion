//! Read-only observation of the Windows taskbars (primary and secondary).
//! Nothing here writes to Explorer, the registry or any system file.

use super::layout::{self, relative_luminance, Probe, Rect};
use super::monitors::MonitorInfo;
use std::collections::HashMap;
use std::time::{Duration, Instant};
use windows::core::{w, Interface, BOOL, BSTR, PCWSTR};
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{
    EnumDisplayDevicesW, EnumDisplayMonitors, GetDC, GetMonitorInfoW, GetPixel, MonitorFromWindow, ReleaseDC, DISPLAY_DEVICEW,
    HDC, HMONITOR, MONITORINFO, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST,
};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomation6, IUIAutomationCondition, IUIAutomationElement, TreeScope_Descendants,
    UIA_AutomationIdPropertyId, UIA_BoundingRectanglePropertyId, UIA_ClassNamePropertyId,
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
const EDD_GET_DEVICE_INTERFACE_NAME: u32 = 1;
/// A hung Explorer must not freeze the reminder (or Noor's shutdown).
const UIA_TIMEOUT_MS: u32 = 1500;

#[derive(Debug, Clone)]
pub struct Measurement {
    /// Stable monitor id (device interface path).
    pub id: String,
    /// Windows device name, e.g. `\\.\DISPLAY2`.
    pub device: String,
    pub primary: bool,
    /// The taskbar window (isize so it can cross threads).
    pub tray: isize,
    pub probe: Probe,
    /// True when UI Automation answered with an error or nothing at all.
    pub automation_failed: bool,
}

struct TaskbarWindow {
    tray: HWND,
    monitor: HMONITOR,
    id: String,
    device: String,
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

/// Bounding rectangles of every descendant that matches `any_of` (property, value)
/// pairs, fetched in one cross-process call.
fn cached_rects(automation: &IUIAutomation, root: &IUIAutomationElement, any_of: &[(windows::Win32::UI::Accessibility::UIA_PROPERTY_ID, &str)]) -> Option<Vec<RECT>> {
    unsafe {
        let mut combined: Option<IUIAutomationCondition> = None;
        for (property, value) in any_of {
            let next = automation.CreatePropertyCondition(*property, &VARIANT::from(BSTR::from(*value))).ok()?;
            combined = Some(match combined {
                None => next,
                Some(previous) => automation.CreateOrCondition(&previous, &next).ok()?,
            });
        }
        let condition = combined?;
        let request = automation.CreateCacheRequest().ok()?;
        request.AddProperty(UIA_BoundingRectanglePropertyId).ok()?;
        let all = root.FindAllBuildCache(TreeScope_Descendants, &condition, &request).ok()?;
        let mut rects = Vec::new();
        for index in 0..all.Length().ok()? {
            if let Some(rect) = all.GetElement(index).ok().and_then(|element| element.CachedBoundingRectangle().ok()).filter(|r| r.right > r.left) {
                rects.push(rect);
            }
        }
        Some(rects)
    }
}

const ICON_MATCHES: [(windows::Win32::UI::Accessibility::UIA_PROPERTY_ID, &str); 4] = [
    (UIA_ClassNamePropertyId, "Taskbar.TaskListButtonAutomationPeer"),
    (UIA_AutomationIdPropertyId, "StartButton"),
    (UIA_AutomationIdPropertyId, "SearchButton"),
    (UIA_AutomationIdPropertyId, "TaskViewButton"),
];
const WIDGETS_MATCH: [(windows::Win32::UI::Accessibility::UIA_PROPERTY_ID, &str); 1] = [(UIA_AutomationIdPropertyId, "WidgetsButton")];
const TRAY_MATCHES: [(windows::Win32::UI::Accessibility::UIA_PROPERTY_ID, &str); 2] = [
    (UIA_AutomationIdPropertyId, "SystemTrayIcon"),
    (UIA_AutomationIdPropertyId, "NotifyItemIcon"),
];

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

/// The Windows build number, e.g. "26100", for diagnostics.
pub fn windows_build() -> String {
    unsafe {
        let mut buffer = [0u16; 32];
        let mut size = (buffer.len() * 2) as u32;
        let status = RegGetValueW(HKEY_LOCAL_MACHINE, w!("SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion"), w!("CurrentBuildNumber"), RRF_RT_REG_SZ, None, Some(buffer.as_mut_ptr() as *mut _), Some(&mut size));
        if status.is_err() { return "unknown".into() }
        let end = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
        String::from_utf16_lossy(&buffer[..end])
    }
}

fn class_name(hwnd: HWND) -> String {
    let mut buffer = [0u16; 64];
    let length = unsafe { GetClassNameW(hwnd, &mut buffer) } as usize;
    String::from_utf16_lossy(&buffer[..length.min(buffer.len())])
}

fn trimmed(text: &[u16]) -> String {
    let end = text.iter().position(|&c| c == 0).unwrap_or(text.len());
    String::from_utf16_lossy(&text[..end])
}

/// A monitor's stable id: its device interface path survives renumbering of
/// `\\.\DISPLAYn`. Falls back to the device name if Windows will not say.
fn stable_id(device: &str) -> String {
    let name: Vec<u16> = device.encode_utf16().chain([0]).collect();
    let mut details = DISPLAY_DEVICEW { cb: std::mem::size_of::<DISPLAY_DEVICEW>() as u32, ..Default::default() };
    let found = unsafe { EnumDisplayDevicesW(PCWSTR(name.as_ptr()), 0, &mut details, EDD_GET_DEVICE_INTERFACE_NAME) }.as_bool();
    let id = if found { trimmed(&details.DeviceID) } else { String::new() };
    if id.is_empty() { device.to_string() } else { id }
}

unsafe fn monitor_details(monitor: HMONITOR) -> Option<(String, bool, RECT)> {
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
    if !GetMonitorInfoW(monitor, &mut info as *mut MONITORINFOEXW as *mut MONITORINFO).as_bool() { return None }
    Some((trimmed(&info.szDevice), info.monitorInfo.dwFlags & MONITORINFOF_PRIMARY != 0, info.monitorInfo.rcMonitor))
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
            if let Some((device, primary, _)) = monitor_details(monitor) {
                found.push(TaskbarWindow { tray, monitor, id: stable_id(&device), device, primary });
            }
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
    let mut monitors: Vec<MonitorInfo> = handles.into_iter().filter_map(|handle| unsafe { monitor_details(handle) }).map(|(device, primary, rect)| {
        let (width, height) = (rect.right - rect.left, rect.bottom - rect.top);
        let name = friendly_name(&device);
        let id = stable_id(&device);
        MonitorInfo {
            label: if primary { format!("{name} (main)") } else { name },
            has_taskbar: taskbars.contains(&id),
            id, device, primary, width, height,
        }
    }).collect();
    monitors.sort_by(|a, b| b.primary.cmp(&a.primary).then_with(|| a.device.cmp(&b.device)));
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
            // Never wait long on an Explorer that has stopped answering.
            if let Ok(newer) = automation.cast::<IUIAutomation6>() {
                let _ = newer.SetConnectionTimeout(UIA_TIMEOUT_MS);
                let _ = newer.SetTransactionTimeout(UIA_TIMEOUT_MS);
            }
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

            let mut probe = Probe { taskbar: rect, dpi, auto_hide, fullscreen_app, start_left: None, widgets_right: None, last_icon_right: None, tray_left: None };
            let mut automation_failed = false;
            if !auto_hide && !fullscreen_app {
                (probe.start_left, probe.widgets_right) = self.anchors(taskbar.tray, widgets_changed);
                automation_failed = probe.start_left.is_none();
                // Left-aligned (or crowded) icons: also measure the gap before the tray.
                if probe.start_left.is_some() && layout::plan(true, Some(&probe)).is_err() {
                    (probe.last_icon_right, probe.tray_left) = self.right_anchors(taskbar.tray);
                }
            }
            measurements.push(Measurement { id: taskbar.id, device: taskbar.device, primary: taskbar.primary, tray: taskbar.tray.0 as isize, probe, automation_failed });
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
                cached_rects(&automation, &root, &ICON_MATCHES)?.iter().map(|r| r.left).min()
            });
        let widgets_right = cache.widgets.as_ref().and_then(rect_of).filter(|r| r.right > r.left).map(|r| r.right);
        (start_left, widgets_right)
    }

    /// Right edge of the right-most icon and left edge of the system tray.
    fn right_anchors(&mut self, tray: HWND) -> (Option<i32>, Option<i32>) {
        let Ok(root) = (unsafe { self.automation.ElementFromHandle(tray) }) else { return (None, None) };
        let icons_right = cached_rects(&self.automation, &root, &ICON_MATCHES).and_then(|rects| rects.iter().map(|r| r.right).max());
        let mut tray_left = cached_rects(&self.automation, &root, &TRAY_MATCHES).and_then(|rects| rects.iter().map(|r| r.left).min());
        // With left-aligned icons Windows puts the Widgets button beside the tray; it then
        // belongs to the tray side. (At the far left it is just another icon.)
        if let (Some(icons), Some(widgets)) = (icons_right, cached_rects(&self.automation, &root, &WIDGETS_MATCH).and_then(|rects| rects.first().copied())) {
            if widgets.left >= icons { tray_left = Some(tray_left.map_or(widgets.left, |left| left.min(widgets.left))); }
        }
        (icons_right, tray_left)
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

/// Average relative luminance of taskbar pixels in the thin bands just above and
/// below the text, across the span the reminder occupies. The band holds no
/// glyphs, so the reminder's own text never skews the reading, and the span
/// matches the area the text is actually read against.
pub fn sample_luminance(taskbar: Rect, span_left: i32, span_right: i32) -> Option<f32> {
    unsafe {
        let screen = GetDC(None);
        if screen.is_invalid() { return None }
        let mut total = 0.0f32;
        let mut count = 0;
        let (left, right) = (span_left.max(taskbar.left + 1), span_right.min(taskbar.right - 1));
        if right <= left { ReleaseDC(None, screen); return None }
        for y in [taskbar.top + 3, taskbar.bottom - 4] {
            for step in 0..5 {
                let x = left + (right - left) * step / 4;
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
