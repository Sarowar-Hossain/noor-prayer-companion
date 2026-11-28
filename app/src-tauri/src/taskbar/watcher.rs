//! Read-only observation of the primary Windows taskbar. Nothing here writes to
//! Explorer, the registry or any system file.

use super::layout::{relative_luminance, Probe, Rect};
use std::time::{Duration, Instant};
use windows::core::{w, BSTR, PCWSTR};
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::Foundation::{COLORREF, HWND, RECT};
use windows::Win32::Graphics::Gdi::{GetDC, GetMonitorInfoW, GetPixel, MonitorFromWindow, ReleaseDC, MONITORINFO, MONITOR_DEFAULTTONEAREST};
use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED};
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows::Win32::UI::Accessibility::{
    CUIAutomation, IUIAutomation, IUIAutomationElement, TreeScope_Descendants, UIA_AutomationIdPropertyId,
};
use windows::Win32::UI::HiDpi::{GetDpiForWindow, SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::UI::Shell::{
    SHAppBarMessage, SHQueryUserNotificationState, ABM_GETSTATE, ABS_AUTOHIDE, APPBARDATA,
    QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows::Win32::UI::WindowsAndMessaging::{FindWindowW, GetClassNameW, GetForegroundWindow, GetWindow, GetWindowRect, GW_HWNDPREV};

#[derive(Debug, Clone, Copy)]
pub struct Measurement {
    pub probe: Probe,
    /// The taskbar is above the overlay in the topmost z-order.
    pub overlay_covered: bool,
    /// Relative luminance (0..1) of the taskbar, sampled from the screen.
    pub luminance: Option<f32>,
}

pub struct Watcher {
    automation: IUIAutomation,
    start: Option<IUIAutomationElement>,
    widgets: Option<IUIAutomationElement>,
    widgets_checked: Option<Instant>,
    widgets_setting: Option<u32>,
    overlay_hwnd: isize,
}

fn rect_of(element: &IUIAutomationElement) -> Option<RECT> {
    unsafe { element.CurrentBoundingRectangle().ok() }
}

fn find_by_id(automation: &IUIAutomation, root: &IUIAutomationElement, id: &str) -> Option<IUIAutomationElement> {
    unsafe {
        let condition = automation.CreatePropertyCondition(UIA_AutomationIdPropertyId, &VARIANT::from(BSTR::from(id))).ok()?;
        root.FindFirst(TreeScope_Descendants, &condition).ok()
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

impl Watcher {
    /// Must be created on the thread that will use it (initialises COM there).
    pub fn new(overlay_hwnd: isize) -> Result<Self, String> {
        unsafe {
            let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let automation: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).map_err(|e| e.to_string())?;
            Ok(Self { automation, start: None, widgets: None, widgets_checked: None, widgets_setting: None, overlay_hwnd })
        }
    }

    /// Drop cached UI Automation elements (Explorer restarted or layout rebuilt).
    pub fn forget(&mut self) {
        self.start = None;
        self.widgets = None;
        self.widgets_checked = None;
    }

    fn locate(&mut self, tray: HWND) {
        let Ok(root) = (unsafe { self.automation.ElementFromHandle(tray) }) else { return };
        self.start = find_by_id(&self.automation, &root, "StartButton");
        self.widgets = find_by_id(&self.automation, &root, "WidgetsButton");
        self.widgets_checked = Some(Instant::now());
    }

    pub fn measure(&mut self) -> Option<Measurement> {
        unsafe {
            let tray = FindWindowW(w!("Shell_TrayWnd"), None).ok()?;
            let mut bounds = RECT::default();
            GetWindowRect(tray, &mut bounds).ok()?;
            let dpi = GetDpiForWindow(tray);
            let taskbar = Rect { left: bounds.left, top: bounds.top, right: bounds.right, bottom: bounds.bottom };

            let mut appbar = APPBARDATA { cbSize: std::mem::size_of::<APPBARDATA>() as u32, ..Default::default() };
            let auto_hide = (SHAppBarMessage(ABM_GETSTATE, &mut appbar) as u32 & ABS_AUTOHIDE) != 0;
            let fullscreen_app = self.fullscreen_app_active(tray);

            // Skip the (comparatively expensive) automation work when we will hide anyway.
            let mut start_left = None;
            let mut widgets_right = None;
            if !auto_hide && !fullscreen_app {
                let setting = widgets_setting();
                let stale = self.widgets_checked.map_or(true, |at| at.elapsed() > Duration::from_secs(20));
                if self.start.is_none() || stale || setting != self.widgets_setting {
                    self.locate(tray);
                    self.widgets_setting = setting;
                }
                let start_rect = self.start.as_ref().and_then(rect_of);
                if start_rect.is_none() && self.start.is_some() {
                    // Stale element (Explorer rebuilt the taskbar): find it again once.
                    self.locate(tray);
                }
                let start_rect = self.start.as_ref().and_then(rect_of);
                start_left = start_rect.filter(|r| r.right > r.left).map(|r| r.left);
                widgets_right = self.widgets.as_ref().and_then(rect_of).filter(|r| r.right > r.left).map(|r| r.right);
            }

            let overlay_covered = self.overlay_below(tray);
            let luminance = if auto_hide || fullscreen_app { None } else { sample_luminance(taskbar) };
            Some(Measurement {
                probe: Probe { taskbar, dpi, auto_hide, fullscreen_app, start_left, widgets_right },
                overlay_covered,
                luminance,
            })
        }
    }

    unsafe fn fullscreen_app_active(&self, tray: HWND) -> bool {
        if let Ok(state) = SHQueryUserNotificationState() {
            if state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_PRESENTATION_MODE { return true }
        }
        let foreground = GetForegroundWindow();
        if foreground.0.is_null() || foreground == tray || foreground.0 as isize == self.overlay_hwnd { return false }
        if matches!(class_name(foreground).as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") { return false }
        let monitor = MonitorFromWindow(foreground, MONITOR_DEFAULTTONEAREST);
        if monitor != MonitorFromWindow(tray, MONITOR_DEFAULTTONEAREST) { return false }
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        let mut window = RECT::default();
        if !GetMonitorInfoW(monitor, &mut info).as_bool() || GetWindowRect(foreground, &mut window).is_err() { return false }
        let screen = info.rcMonitor;
        window.left <= screen.left && window.top <= screen.top && window.right >= screen.right && window.bottom >= screen.bottom
    }

    /// True if the taskbar sits above the overlay (it re-raises itself on click).
    unsafe fn overlay_below(&self, tray: HWND) -> bool {
        let mut current = HWND(self.overlay_hwnd as *mut _);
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
