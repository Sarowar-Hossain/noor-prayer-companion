//! Per-pixel-alpha overlay window that draws reminder text straight onto the
//! taskbar. There is no card, tint, border or shadow: only glyph pixels (plus a
//! one-in-255 alpha hit region so the whole text block is clickable) are drawn,
//! and every fully transparent pixel lets clicks fall through to the taskbar.
//! Text wider than the free space scrolls slowly along one line (and stays
//! still on hover or when Windows animations are switched off).

use super::i18n::MenuLabels;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use windows::core::{w, PCWSTR};
use windows_numerics::Vector2;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::Graphics::Direct2D::Common::{
    D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT, D2D_RECT_F,
};
use windows::Win32::Graphics::Direct2D::{
    D2D1CreateFactory, ID2D1DCRenderTarget, ID2D1Factory, ID2D1SolidColorBrush, D2D1_ANTIALIAS_MODE_ALIASED,
    D2D1_DRAW_TEXT_OPTIONS_NONE, D2D1_FACTORY_TYPE_SINGLE_THREADED, D2D1_FEATURE_LEVEL_DEFAULT, D2D1_RENDER_TARGET_PROPERTIES,
    D2D1_RENDER_TARGET_TYPE_SOFTWARE, D2D1_RENDER_TARGET_USAGE_NONE, D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE,
};
use windows::Win32::Graphics::DirectWrite::{
    DWriteCreateFactory, IDWriteFactory, IDWriteFontCollection, IDWriteTextFormat, IDWriteTextLayout,
    DWRITE_FACTORY_TYPE_SHARED, DWRITE_FONT_STRETCH_NORMAL, DWRITE_FONT_STYLE_NORMAL,
    DWRITE_FONT_WEIGHT_MEDIUM, DWRITE_FONT_WEIGHT_NORMAL, DWRITE_FONT_WEIGHT_SEMI_BOLD,
    DWRITE_READING_DIRECTION_RIGHT_TO_LEFT, DWRITE_TEXT_ALIGNMENT_LEADING, DWRITE_TEXT_ALIGNMENT_TRAILING, DWRITE_TEXT_METRICS,
    DWRITE_TRIMMING, DWRITE_TRIMMING_GRANULARITY_CHARACTER, DWRITE_WORD_WRAPPING_NO_WRAP,
};
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, GetDC, ReleaseDC, SelectObject, AC_SRC_ALPHA,
    AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS, HBITMAP, HDC, HGDIOBJ,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow, RegisterWindowMessageW,
    SetForegroundWindow, TrackPopupMenu, MF_CHECKED, MF_POPUP, MF_SEPARATOR, MF_STRING, TPM_BOTTOMALIGN, TPM_LEFTALIGN, TPM_RETURNCMD,
    TPM_RIGHTBUTTON, WM_NULL, DispatchMessageW, GetMessageW, GetWindowLongPtrW, LoadCursorW, PostMessageW,
    PostQuitMessage, RegisterClassExW, SetCursor, SetWindowLongPtrW, SetWindowPos, SetWindowTextW, ShowWindow,
    SystemParametersInfoW, TranslateMessage, UpdateLayeredWindow, GWLP_USERDATA, HWND_TOPMOST, IDC_HAND, MA_NOACTIVATE, MSG,
    SPI_GETCLIENTAREAANIMATION, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_HIDE, SW_SHOWNOACTIVATE, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
    ULW_ALPHA, WM_APP, WM_CLOSE, WM_DESTROY, WM_LBUTTONUP, WM_MOUSEACTIVATE, WM_MOUSEMOVE, WM_RBUTTONUP, WM_SETCURSOR, WNDCLASSEXW,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
};

const WM_MOUSELEAVE: u32 = 0x02A3;
const WM_DISPLAYCHANGE: u32 = 0x007E;
const WM_SETTINGCHANGE: u32 = 0x001A;
const WM_DPICHANGED: u32 = 0x02E0;
const WM_THEMECHANGED: u32 = 0x031A;
const WM_DWMCOLORIZATIONCOLORCHANGED: u32 = 0x0320;
const EVENT_SYSTEM_FOREGROUND: u32 = 0x0003;
static TASKBAR_CREATED: AtomicU32 = AtomicU32::new(0);
type SharedCallback = Arc<dyn Fn(OverlayEvent) + Send + Sync>;
static FOREGROUND_CALLBACKS: Mutex<Vec<(u32, SharedCallback)>> = Mutex::new(Vec::new());
const WM_OVERLAY_UPDATE: u32 = WM_APP + 1;
const WM_OVERLAY_RAISE: u32 = WM_APP + 2;
const WM_OVERLAY_DESTROY: u32 = WM_APP + 3;
const WM_OVERLAY_FRAME: u32 = WM_APP + 4;
/// Frame pacing of the scroll: about 60 frames a second.
const FRAME_INTERVAL: Duration = Duration::from_millis(16);
const CLASS_NAME: PCWSTR = w!("NoorTaskbarReminderOverlay");

/// Alpha written under the text block. 1/255 is invisible on any taskbar, but
/// it is non-zero, so Windows hit-tests the block as part of this window.
const HIT_ALPHA: f32 = 1.0 / 255.0;

#[derive(Debug, Clone, PartialEq)]
pub struct OverlayContent {
    pub text: String,
    pub reference: String,
    pub rtl: bool,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rgb(pub u8, pub u8, pub u8);

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OverlayColors {
    pub text: Rgb,
    pub subtle: Rgb,
    pub mark: Rgb,
}

impl OverlayColors {
    pub const LIGHT_TASKBAR: Self = Self { text: Rgb(0x18, 0x3d, 0x40), subtle: Rgb(0x47, 0x71, 0x70), mark: Rgb(0x32, 0x8a, 0x78) };
    pub const DARK_TASKBAR: Self = Self { text: Rgb(0xec, 0xf5, 0xf4), subtle: Rgb(0xb4, 0xd4, 0xce), mark: Rgb(0x8e, 0xd4, 0xbc) };
}

/// Physical-pixel rectangle the overlay may use. The overlay shrinks to its
/// text and never grows beyond `max_width`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct OverlayPlacement {
    pub x: i32,
    pub y: i32,
    pub max_width: i32,
    pub height: i32,
    pub dpi: u32,
}

/// What the right-click menu needs to know.
#[derive(Debug, Clone, PartialEq)]
pub struct Chrome {
    pub labels: MenuLabels,
    pub interval: u32,
    pub favorite: bool,
    /// "⏸ Paused" / "⏸ বিরতি": prefix of the small line while paused.
    pub paused_label: String,
}

/// Everything the overlay draws, applied in one step.
#[derive(Debug, Clone, PartialEq)]
pub struct OverlayConfig {
    pub content: OverlayContent,
    pub paused: bool,
    pub colors: OverlayColors,
    pub placement: OverlayPlacement,
    pub font_family: String,
    pub chrome: Chrome,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OverlayEvent {
    /// Left click on the visible text block; the rectangle is in screen pixels.
    Click { left: i32, top: i32, right: i32, bottom: i32 },
    /// An item chosen from the right-click menu.
    Menu(MenuAction),
    /// Display, DPI, theme or foreground-window change: re-measure now.
    SystemChanged,
    /// Explorer recreated the taskbar (restart): forget cached measurements.
    TaskbarRecreated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MenuAction {
    Next,
    TogglePause,
    SnoozeHour,
    SnoozeToday,
    ToggleFavorite,
    Remove,
    SetInterval(u32),
    Hide,
    Settings,
}

#[derive(Debug, Clone)]
struct OverlayState {
    config: Option<OverlayConfig>,
    visible: bool,
    hovered: bool,
}

pub struct OverlayHandle {
    hwnd: isize,
    state: Arc<Mutex<OverlayState>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl OverlayHandle {
    pub fn spawn(on_event: Arc<dyn Fn(OverlayEvent) + Send + Sync>) -> Result<Self, String> {
        let state = Arc::new(Mutex::new(OverlayState { config: None, visible: false, hovered: false }));
        let (tx, rx) = mpsc::channel::<Result<isize, String>>();
        let thread_state = Arc::clone(&state);
        let thread = std::thread::Builder::new()
            .name("noor-taskbar-overlay".into())
            .spawn(move || run_thread(thread_state, on_event, tx))
            .map_err(|e| e.to_string())?;
        let hwnd = rx.recv().map_err(|_| "Overlay thread stopped before creating its window")??;
        Ok(Self { hwnd, state, thread: Some(thread) })
    }

    fn post(&self, message: u32) {
        unsafe { let _ = PostMessageW(Some(HWND(self.hwnd as *mut _)), message, WPARAM(0), LPARAM(0)); }
    }

    fn edit(&self, change: impl FnOnce(&mut OverlayState)) {
        if let Ok(mut state) = self.state.lock() { change(&mut state); }
        self.post(WM_OVERLAY_UPDATE);
    }

    /// Draw this content here, in one step.
    pub fn configure(&self, config: OverlayConfig) { self.edit(|s| s.config = Some(config)); }
    pub fn set_visible(&self, visible: bool) { self.edit(|s| s.visible = visible); }
    /// Re-assert topmost without activating (the taskbar steals it on click).
    pub fn raise(&self) { self.post(WM_OVERLAY_RAISE); }
    pub fn hwnd(&self) -> isize { self.hwnd }
}

impl Drop for OverlayHandle {
    fn drop(&mut self) {
        self.post(WM_OVERLAY_DESTROY);
        if let Some(thread) = self.thread.take() { let _ = thread.join(); }
    }
}

struct WindowData {
    state: Arc<Mutex<OverlayState>>,
    on_event: Arc<dyn Fn(OverlayEvent) + Send + Sync>,
    renderer: Option<Renderer>,
    prepared: Option<Prepared>,
    /// Screen rectangle of the last painted text block, for click reports.
    shown: RECT,
    tracking_leave: bool,
    /// Milliseconds of scrolling clock (frozen while hovered).
    scroll_ms: f32,
    last_tick: Instant,
    last_shift: f32,
    /// Paces the scroll frames while text is scrolling.
    ticker: Option<Ticker>,
}

/// A small pacing thread: posts one frame message at a time to the overlay window.
/// (WM_TIMER ticks only every ~15.6 ms and arrives late, which made the scroll stutter.)
struct Ticker {
    stop: Arc<AtomicBool>,
    pending: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl Ticker {
    fn start(hwnd: HWND) -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let pending = Arc::new(AtomicBool::new(false));
        let raw = hwnd.0 as isize;
        let (stop_flag, pending_flag) = (Arc::clone(&stop), Arc::clone(&pending));
        let thread = std::thread::Builder::new().name("noor-overlay-frames".into()).spawn(move || {
            let mut next = Instant::now() + FRAME_INTERVAL;
            while !stop_flag.load(Ordering::Relaxed) {
                let now = Instant::now();
                if next > now { std::thread::sleep(next - now); }
                next += FRAME_INTERVAL;
                if next < Instant::now() { next = Instant::now() + FRAME_INTERVAL; }
                // Never queue more than one frame: a busy window just skips.
                if !pending_flag.swap(true, Ordering::AcqRel) {
                    let target = HWND(raw as *mut _);
                    if unsafe { PostMessageW(Some(target), WM_OVERLAY_FRAME, WPARAM(0), LPARAM(0)) }.is_err() { break }
                }
            }
        }).ok();
        Self { stop, pending, thread }
    }
}

impl Drop for Ticker {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() { let _ = thread.join(); }
    }
}

fn run_thread(
    state: Arc<Mutex<OverlayState>>,
    on_event: Arc<dyn Fn(OverlayEvent) + Send + Sync>,
    ready: mpsc::Sender<Result<isize, String>>,
) {
    unsafe { let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2); }
    let created = unsafe { create_window() };
    let hwnd = match created {
        Ok(hwnd) => hwnd,
        Err(error) => { let _ = ready.send(Err(error)); return; }
    };
    let thread_id = unsafe { GetCurrentThreadId() };
    if let Ok(mut slot) = FOREGROUND_CALLBACKS.lock() { slot.push((thread_id, Arc::clone(&on_event))); }
    TASKBAR_CREATED.store(unsafe { RegisterWindowMessageW(w!("TaskbarCreated")) }, Ordering::Relaxed);
    let hook = unsafe { SetWinEventHook(EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND, None, Some(foreground_changed), 0, 0, 0) };
    let data = Box::new(WindowData {
        state, on_event, renderer: Renderer::new().ok(), prepared: None, shown: RECT::default(), tracking_leave: false,
        scroll_ms: 0.0, last_tick: Instant::now(), last_shift: -1.0, ticker: None,
    });
    unsafe { SetWindowLongPtrW(hwnd, GWLP_USERDATA, Box::into_raw(data) as isize); }
    let _ = ready.send(Ok(hwnd.0 as isize));
    let mut message = MSG::default();
    unsafe {
        while GetMessageW(&mut message, None, 0, 0).as_bool() {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
        if !hook.is_invalid() { let _ = UnhookWinEvent(hook); }
    }
    if let Ok(mut slot) = FOREGROUND_CALLBACKS.lock() { slot.retain(|(id, _)| *id != thread_id); }
}

unsafe extern "system" fn foreground_changed(_: HWINEVENTHOOK, _: u32, _: HWND, _: i32, _: i32, _: u32, _: u32) {
    // Out-of-context hooks run on the thread that installed them.
    let thread_id = GetCurrentThreadId();
    let callback = FOREGROUND_CALLBACKS.lock().ok().and_then(|slot| slot.iter().find(|(id, _)| *id == thread_id).map(|(_, cb)| Arc::clone(cb)));
    if let Some(callback) = callback { callback(OverlayEvent::SystemChanged); }
}

unsafe fn create_window() -> Result<HWND, String> {
    let module = GetModuleHandleW(None).map_err(|e| e.to_string())?;
    let class = WNDCLASSEXW {
        cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
        lpfnWndProc: Some(window_proc),
        hInstance: module.into(),
        hCursor: LoadCursorW(None, IDC_HAND).unwrap_or_default(),
        lpszClassName: CLASS_NAME,
        ..Default::default()
    };
    // Registering twice (e.g. after a restart of the overlay) is harmless.
    RegisterClassExW(&class);
    CreateWindowExW(
        WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TOPMOST,
        CLASS_NAME,
        w!("Noor Taskbar Reminder"),
        WS_POPUP,
        0, 0, 1, 1,
        None, None, Some(module.into()), None,
    ).map_err(|e| e.to_string())
}

unsafe extern "system" fn window_proc(hwnd: HWND, message: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let pointer = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut WindowData;
    if pointer.is_null() {
        return DefWindowProcW(hwnd, message, wparam, lparam);
    }
    let data = &mut *pointer;
    match message {
        WM_OVERLAY_UPDATE => { apply(hwnd, data); LRESULT(0) }
        WM_OVERLAY_RAISE => {
            let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
            LRESULT(0)
        }
        WM_OVERLAY_FRAME => {
            if let Some(ticker) = data.ticker.as_ref() { ticker.pending.store(false, Ordering::Release); }
            tick(hwnd, data);
            LRESULT(0)
        }
        WM_MOUSEACTIVATE => LRESULT(MA_NOACTIVATE as isize),
        WM_SETCURSOR => {
            if let Ok(cursor) = LoadCursorW(None, IDC_HAND) { SetCursor(Some(cursor)); }
            LRESULT(1)
        }
        WM_MOUSEMOVE => {
            if !data.tracking_leave {
                let mut track = TRACKMOUSEEVENT { cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32, dwFlags: TME_LEAVE, hwndTrack: hwnd, dwHoverTime: 0 };
                if TrackMouseEvent(&mut track).is_ok() { data.tracking_leave = true; }
            }
            set_hover(hwnd, data, true);
            LRESULT(0)
        }
        WM_MOUSELEAVE => { data.tracking_leave = false; set_hover(hwnd, data, false); LRESULT(0) }
        WM_LBUTTONUP => {
            let r = data.shown;
            (data.on_event)(OverlayEvent::Click { left: r.left, top: r.top, right: r.right, bottom: r.bottom });
            LRESULT(0)
        }
        WM_RBUTTONUP => {
            if let Some(action) = show_menu(hwnd, data) { (data.on_event)(OverlayEvent::Menu(action)); }
            LRESULT(0)
        }
        WM_SETTINGCHANGE => {
            // The "show animations" setting may have changed: rebuild on the next draw.
            data.prepared = None;
            (data.on_event)(OverlayEvent::SystemChanged);
            DefWindowProcW(hwnd, message, wparam, lparam)
        }
        WM_DISPLAYCHANGE | WM_DPICHANGED | WM_THEMECHANGED | WM_DWMCOLORIZATIONCOLORCHANGED => {
            (data.on_event)(OverlayEvent::SystemChanged);
            DefWindowProcW(hwnd, message, wparam, lparam)
        }
        other if other != 0 && other == TASKBAR_CREATED.load(Ordering::Relaxed) => {
            (data.on_event)(OverlayEvent::TaskbarRecreated);
            LRESULT(0)
        }
        // Only the owning handle may destroy the overlay; an external WM_CLOSE is ignored.
        WM_OVERLAY_DESTROY => { data.ticker = None; let _ = DestroyWindow(hwnd); LRESULT(0) }
        WM_CLOSE => LRESULT(0),
        WM_DESTROY => {
            SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            drop(Box::from_raw(pointer));
            PostQuitMessage(0);
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, message, wparam, lparam),
    }
}

fn wide(text: &str) -> Vec<u16> { text.encode_utf16().collect() }
fn wide_z(text: &str) -> Vec<u16> { text.encode_utf16().chain([0]).collect() }

unsafe fn show_menu(hwnd: HWND, data: &WindowData) -> Option<MenuAction> {
    let config = data.state.lock().ok().and_then(|state| state.config.clone())?;
    let (labels, paused) = (&config.chrome.labels, config.paused);
    let menu = CreatePopupMenu().ok()?;
    let intervals = CreatePopupMenu().ok()?;
    for (minutes, label) in &labels.intervals {
        let text = wide_z(label);
        let flags = if *minutes == config.chrome.interval { MF_STRING | MF_CHECKED } else { MF_STRING };
        let _ = AppendMenuW(intervals, flags, 100 + *minutes as usize, PCWSTR(text.as_ptr()));
    }
    let entries: [(usize, &str); 6] = [
        (1, &labels.next),
        (2, if paused { &labels.resume } else { &labels.pause }),
        (3, &labels.snooze_hour),
        (4, &labels.snooze_today),
        (5, if config.chrome.favorite { &labels.favorite_off } else { &labels.favorite_on }),
        (6, &labels.remove),
    ];
    for (id, label) in entries {
        let text = wide_z(label);
        let _ = AppendMenuW(menu, MF_STRING, id, PCWSTR(text.as_ptr()));
    }
    let change = wide_z(&labels.change_every);
    let _ = AppendMenuW(menu, MF_POPUP, intervals.0 as usize, PCWSTR(change.as_ptr()));
    let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
    for (id, label) in [(7usize, &labels.settings), (8, &labels.hide)] {
        let text = wide_z(label);
        let _ = AppendMenuW(menu, MF_STRING, id, PCWSTR(text.as_ptr()));
    }
    let mut point = POINT::default();
    let _ = windows::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut point);
    // The popup only dismisses on an outside click if its owner is foreground.
    let _ = SetForegroundWindow(hwnd);
    let chosen = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_LEFTALIGN | TPM_BOTTOMALIGN, point.x, point.y, Some(0), hwnd, None);
    let _ = PostMessageW(Some(hwnd), WM_NULL, WPARAM(0), LPARAM(0));
    let _ = DestroyMenu(menu);
    match chosen.0 {
        1 => Some(MenuAction::Next),
        2 => Some(MenuAction::TogglePause),
        3 => Some(MenuAction::SnoozeHour),
        4 => Some(MenuAction::SnoozeToday),
        5 => Some(MenuAction::ToggleFavorite),
        6 => Some(MenuAction::Remove),
        7 => Some(MenuAction::Settings),
        8 => Some(MenuAction::Hide),
        id if id >= 100 => Some(MenuAction::SetInterval((id - 100) as u32)),
        _ => None,
    }
}

unsafe fn set_hover(hwnd: HWND, data: &mut WindowData, hovered: bool) {
    let changed = match data.state.lock() {
        Ok(mut state) => { let changed = state.hovered != hovered; state.hovered = hovered; changed }
        Err(_) => false,
    };
    if changed {
        data.last_tick = Instant::now();
        redraw(hwnd, data);
    }
}

/// Windows "Show animations" setting; scrolling is only used when it is on.
fn animations_allowed() -> bool {
    let mut enabled: i32 = 1;
    let result = unsafe {
        SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, Some(&mut enabled as *mut i32 as *mut _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0))
    };
    result.is_err() || enabled != 0
}

const SCROLL_SPEED_DIP_PER_S: f32 = 45.0;
const SCROLL_HOLD_START_MS: f32 = 2500.0;
const SCROLL_HOLD_END_MS: f32 = 2000.0;

/// Time to speed up from rest to the cruise speed, and to slow down again.
const SCROLL_RAMP_MS: f32 = 700.0;

/// How far (in pixels) the text is shifted `elapsed_ms` into the scroll cycle:
/// rest, ease into the slide, cruise, ease out at the far end, rest, jump back
/// and repeat. `speed_px_per_s` is the cruise speed.
pub fn scroll_shift(elapsed_ms: f32, overflow_px: f32, speed_px_per_s: f32) -> f32 {
    if overflow_px <= 0.0 || speed_px_per_s <= 0.0 { return 0.0 }
    let cruise_ms = overflow_px / speed_px_per_s * 1000.0;
    let ramp = SCROLL_RAMP_MS.min(cruise_ms);
    // Speed ramps 0 -> v, holds, ramps v -> 0: the distance covered is v * (total - ramp).
    let travel_ms = cruise_ms + ramp;
    let cycle = SCROLL_HOLD_START_MS + travel_ms + SCROLL_HOLD_END_MS;
    let t = elapsed_ms.rem_euclid(cycle);
    if t < SCROLL_HOLD_START_MS { return 0.0 }
    let moving = t - SCROLL_HOLD_START_MS;
    if moving >= travel_ms { return overflow_px }
    let v = speed_px_per_s / 1000.0;
    if moving < ramp {
        v * moving * moving / (2.0 * ramp)
    } else if moving < travel_ms - ramp {
        v * (ramp / 2.0 + (moving - ramp))
    } else {
        let left = travel_ms - moving;
        overflow_px - v * left * left / (2.0 * ramp)
    }
}

/// Rebuild the picture if what is shown changed, then draw and place it.
unsafe fn apply(hwnd: HWND, data: &mut WindowData) {
    let snapshot = match data.state.lock() { Ok(state) => state.clone(), Err(_) => return };
    let (Some(config), true) = (snapshot.config.as_ref(), snapshot.visible) else {
        data.ticker = None;
        let _ = ShowWindow(hwnd, SW_HIDE);
        data.shown = RECT::default();
        data.prepared = None;
        return;
    };
    let Some(renderer) = data.renderer.as_mut() else { return };
    let animate = animations_allowed();
    let key = RenderKey::of(config, animate);
    if data.prepared.as_ref().map(|p| &p.key) != Some(&key) {
        data.prepared = renderer.prepare(key, config);
        data.scroll_ms = 0.0;
        data.last_shift = -1.0;
        data.last_tick = Instant::now();
        let title = wide_z(&format!("{} {}", config.content.text, config.content.reference).trim().to_string());
        let _ = SetWindowTextW(hwnd, PCWSTR(title.as_ptr()));
    }
    let Some((shift, overflow)) = data.prepared.as_ref().map(|prepared| {
        let shift = scroll_shift(data.scroll_ms, prepared.overflow, prepared.speed);
        prepared.draw(shift, snapshot.hovered);
        (shift, prepared.overflow)
    }) else {
        let _ = ShowWindow(hwnd, SW_HIDE);
        return;
    };
    data.last_shift = shift;
    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    present(hwnd, data, config.placement);
    let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    if overflow > 0.5 {
        if data.ticker.is_none() { data.last_tick = Instant::now(); data.ticker = Some(Ticker::start(hwnd)); }
    } else {
        data.ticker = None;
    }
}

unsafe fn present(hwnd: HWND, data: &mut WindowData, placement: OverlayPlacement) {
    let Some(prepared) = data.prepared.as_ref() else { return };
    let screen = GetDC(None);
    let destination = POINT { x: placement.x, y: placement.y };
    let size = SIZE { cx: prepared.width, cy: prepared.height };
    let source = POINT { x: 0, y: 0 };
    let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8 };
    let _ = UpdateLayeredWindow(hwnd, Some(screen), Some(&destination), Some(&size), Some(prepared.dc), Some(&source), COLORREF(0), Some(&blend), ULW_ALPHA);
    ReleaseDC(None, screen);
    data.shown = RECT { left: placement.x, top: placement.y, right: placement.x + prepared.width, bottom: placement.y + prepared.height };
}

/// Redraw with the current scroll position (hover changed).
unsafe fn redraw(hwnd: HWND, data: &mut WindowData) {
    let (hovered, placement) = match data.state.lock() {
        Ok(state) => (state.hovered, state.config.as_ref().map(|c| c.placement)),
        Err(_) => return,
    };
    let (Some(placement), Some(prepared)) = (placement, data.prepared.as_ref()) else { return };
    let shift = scroll_shift(data.scroll_ms, prepared.overflow, prepared.speed);
    prepared.draw(shift, hovered);
    present(hwnd, data, placement);
}

/// One animation step: advance the clock (not while hovered) and redraw when the text moved.
unsafe fn tick(hwnd: HWND, data: &mut WindowData) {
    let now = Instant::now();
    let elapsed = now.duration_since(data.last_tick).as_secs_f32() * 1000.0;
    data.last_tick = now;
    let (hovered, placement) = match data.state.lock() {
        Ok(state) => (state.hovered, state.config.as_ref().map(|c| c.placement)),
        Err(_) => return,
    };
    if hovered { return }
    data.scroll_ms += elapsed.min(200.0);
    let (Some(placement), Some(prepared)) = (placement, data.prepared.as_ref()) else { return };
    // Sub-pixel positions: the glyphs glide instead of hopping a whole pixel at a time.
    let shift = scroll_shift(data.scroll_ms, prepared.overflow, prepared.speed);
    if (shift - data.last_shift).abs() < 0.01 { return }
    prepared.draw(shift, hovered);
    data.last_shift = shift;
    present(hwnd, data, placement);
}

#[derive(Debug, Clone, PartialEq)]
struct RenderKey {
    content: OverlayContent,
    colors: OverlayColors,
    paused: bool,
    font_family: String,
    max_width: i32,
    height: i32,
    dpi: u32,
    animate: bool,
    paused_prefix: String,
}

impl RenderKey {
    fn of(config: &OverlayConfig, animate: bool) -> Self {
        Self {
            content: config.content.clone(), colors: config.colors, paused: config.paused, font_family: config.font_family.clone(),
            max_width: config.placement.max_width, height: config.placement.height, dpi: config.placement.dpi, animate,
            paused_prefix: config.chrome.paused_label.clone(),
        }
    }
}

/// A finished picture of the text block, kept so scrolling only redraws.
struct Prepared {
    key: RenderKey,
    dc: HDC,
    bitmap: HBITMAP,
    previous: HGDIOBJ,
    target: Option<ID2D1DCRenderTarget>,
    hit: ID2D1SolidColorBrush,
    text_brush: ID2D1SolidColorBrush,
    subtle: ID2D1SolidColorBrush,
    mark_brush: ID2D1SolidColorBrush,
    mark: IDWriteTextLayout,
    main: IDWriteTextLayout,
    reference: Option<IDWriteTextLayout>,
    width: i32,
    height: i32,
    pad: f32,
    text_left: f32,
    text_width: f32,
    main_top: f32,
    main_height: f32,
    mark_top: f32,
    /// Pixels by which the text is wider than its room (0 = fits).
    overflow: f32,
    rtl: bool,
    scale: f32,
    speed: f32,
}

impl Drop for Prepared {
    fn drop(&mut self) {
        // The render target holds the DC: release it first.
        self.target = None;
        unsafe {
            SelectObject(self.dc, self.previous);
            let _ = DeleteObject(self.bitmap.into());
            let _ = DeleteDC(self.dc);
        }
    }
}

impl Prepared {
    fn draw(&self, shift: f32, hovered: bool) {
        let Some(target) = self.target.as_ref() else { return };
        unsafe {
            target.BeginDraw();
            target.Clear(Some(&D2D1_COLOR_F { r: 0.0, g: 0.0, b: 0.0, a: 0.0 }));
            target.FillRectangle(&D2D_RECT_F { left: 0.0, top: 0.0, right: self.width as f32, bottom: self.height as f32 }, &self.hit);
            target.DrawTextLayout(Vector2 { X: self.pad, Y: self.mark_top }, &self.mark, &self.mark_brush, D2D1_DRAW_TEXT_OPTIONS_NONE);
            if self.overflow > 0.0 {
                target.PushAxisAlignedClip(&D2D_RECT_F { left: self.text_left, top: 0.0, right: self.text_left + self.text_width, bottom: self.height as f32 }, D2D1_ANTIALIAS_MODE_ALIASED);
                // Right-to-left text starts at its right end and slides left.
                let x = if self.rtl { self.text_left - self.overflow + shift } else { self.text_left - shift };
                target.DrawTextLayout(Vector2 { X: x, Y: self.main_top }, &self.main, &self.text_brush, D2D1_DRAW_TEXT_OPTIONS_NONE);
                target.PopAxisAlignedClip();
            } else {
                target.DrawTextLayout(Vector2 { X: self.text_left, Y: self.main_top }, &self.main, &self.text_brush, D2D1_DRAW_TEXT_OPTIONS_NONE);
            }
            if let Some(reference) = &self.reference {
                target.DrawTextLayout(Vector2 { X: self.text_left, Y: self.main_top + self.main_height }, reference, &self.subtle, D2D1_DRAW_TEXT_OPTIONS_NONE);
            }
            if hovered {
                // Same affordance as the prototype: an underline under the main line on hover.
                let line_y = self.main_top + self.main_height - (2.0 * self.scale).round();
                target.FillRectangle(&D2D_RECT_F { left: self.text_left, top: line_y, right: self.text_left + self.text_width, bottom: line_y + self.scale.round().max(1.0) }, &self.text_brush);
            }
            let _ = target.EndDraw(None, None);
        }
    }
}

struct Renderer {
    d2d: ID2D1Factory,
    dwrite: IDWriteFactory,
}

fn color(rgb: Rgb, alpha: f32) -> D2D1_COLOR_F {
    D2D1_COLOR_F { r: rgb.0 as f32 / 255.0, g: rgb.1 as f32 / 255.0, b: rgb.2 as f32 / 255.0, a: alpha }
}

// Typography in device-independent pixels, tuned for a 48 DIP Windows 11 taskbar.
const MAIN_SIZE: f32 = 16.0;
/// Arabic fonts have a small x-height, so the Arabic line is set larger.
const ARABIC_SIZE: f32 = 20.0;
/// Paused reminders are dimmed (but stay readable).
const PAUSED_ALPHA: f32 = 0.8;
/// With no small line under it, the message is set larger and centred on its own.
const SOLO_SIZE: f32 = 20.0;
const SOLO_ARABIC_SIZE: f32 = 25.0;
const REF_SIZE: f32 = 12.0;
const MARK_SIZE: f32 = 17.0;
const MARK_GAP: f32 = 9.0;
const PAD_X: f32 = 6.0;

impl Renderer {
    fn new() -> Result<Self, String> {
        unsafe {
            let d2d: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None).map_err(|e| e.to_string())?;
            let dwrite: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED).map_err(|e| e.to_string())?;
            Ok(Self { d2d, dwrite })
        }
    }

    unsafe fn format(&self, family: &str, weight: windows::Win32::Graphics::DirectWrite::DWRITE_FONT_WEIGHT, size: f32) -> Option<IDWriteTextFormat> {
        let family = wide_z(family);
        let collection: Option<&IDWriteFontCollection> = None;
        let format = self.dwrite.CreateTextFormat(PCWSTR(family.as_ptr()), collection, weight, DWRITE_FONT_STYLE_NORMAL, DWRITE_FONT_STRETCH_NORMAL, size, w!("")).ok()?;
        let _ = format.SetWordWrapping(DWRITE_WORD_WRAPPING_NO_WRAP);
        let _ = format.SetTextAlignment(DWRITE_TEXT_ALIGNMENT_LEADING);
        Some(format)
    }

    unsafe fn layout(&self, text: &str, format: &IDWriteTextFormat, width: f32, height: f32, rtl: bool, trim: bool) -> Option<(IDWriteTextLayout, DWRITE_TEXT_METRICS)> {
        let layout = self.dwrite.CreateTextLayout(&wide(text), format, width.max(1.0), height).ok()?;
        if rtl {
            let _ = layout.SetReadingDirection(DWRITE_READING_DIRECTION_RIGHT_TO_LEFT);
            // Trailing is the visual left edge in an RTL run: keep Arabic next to the mark.
            let _ = layout.SetTextAlignment(DWRITE_TEXT_ALIGNMENT_TRAILING);
        }
        if trim {
            let sign = self.dwrite.CreateEllipsisTrimmingSign(format).ok();
            let trimming = DWRITE_TRIMMING { granularity: DWRITE_TRIMMING_GRANULARITY_CHARACTER, delimiter: 0, delimiterCount: 0 };
            let _ = layout.SetTrimming(&trimming, sign.as_ref());
        }
        let mut metrics = DWRITE_TEXT_METRICS::default();
        layout.GetMetrics(&mut metrics).ok()?;
        Some((layout, metrics))
    }

    unsafe fn prepare(&mut self, key: RenderKey, config: &OverlayConfig) -> Option<Prepared> {
        let (content, placement) = (&config.content, config.placement);
        let scale = placement.dpi.max(96) as f32 / 96.0;
        let reference = if content.reference.is_empty() {
            String::new()
        } else if config.paused {
            format!("{} · {}", key.paused_prefix, content.reference)
        } else {
            content.reference.clone()
        };
        let solo = reference.is_empty();
        let main_dip = match (solo, content.rtl) { (true, true) => SOLO_ARABIC_SIZE, (true, false) => SOLO_SIZE, (false, true) => ARABIC_SIZE, (false, false) => MAIN_SIZE };
        let main_format = self.format(&config.font_family, DWRITE_FONT_WEIGHT_SEMI_BOLD, main_dip * scale)?;
        let ref_format = self.format("Nirmala UI", DWRITE_FONT_WEIGHT_MEDIUM, REF_SIZE * scale)?;
        let mark_format = self.format("Segoe UI Symbol", DWRITE_FONT_WEIGHT_NORMAL, MARK_SIZE * scale)?;

        let pad = (PAD_X * scale).round();
        let gap = (MARK_GAP * scale).round();
        let height = placement.height as f32;
        // A paused message shows a pause sign in place of the usual mark.
        let mark_glyph = if config.paused { "⏸" } else { "✦" };
        let (mark_layout, mark_metrics) = self.layout(mark_glyph, &mark_format, 200.0, height, false, false)?;
        let reserved = pad * 2.0 + mark_metrics.widthIncludingTrailingWhitespace + gap;
        let text_room = (placement.max_width as f32 - reserved).max(8.0);

        let (_, natural_main) = self.layout(&content.text, &main_format, 10_000.0, height, content.rtl, false)?;
        let natural_width = natural_main.widthIncludingTrailingWhitespace.ceil();
        let natural_ref_width = if solo { 0.0 } else { self.layout(&reference, &ref_format, 10_000.0, height, false, false)?.1.widthIncludingTrailingWhitespace };
        let scrolling = key.animate && natural_width > text_room + 0.5;
        let text_width = if scrolling { text_room.floor() } else { natural_width.max(natural_ref_width.ceil()).min(text_room).ceil() };
        let (main_layout, main_metrics) = if scrolling {
            self.layout(&content.text, &main_format, natural_width + 2.0, height, content.rtl, false)?
        } else {
            self.layout(&content.text, &main_format, text_width, height, content.rtl, true)?
        };
        let ref_layout = if solo { None } else { Some(self.layout(&reference, &ref_format, text_width.max(1.0), height, false, true)?) };

        let width = (reserved + text_width).ceil() as i32;
        let frame_height = placement.height;
        if width <= 0 || frame_height <= 0 { return None; }

        // 32-bit top-down BGRA surface, premultiplied alpha, cleared to transparent.
        let screen = GetDC(None);
        let dc = CreateCompatibleDC(Some(screen));
        ReleaseDC(None, screen);
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER { biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32, biWidth: width, biHeight: -frame_height, biPlanes: 1, biBitCount: 32, biCompression: BI_RGB.0, ..Default::default() },
            ..Default::default()
        };
        let mut bits = std::ptr::null_mut();
        let bitmap = match CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
            Ok(bitmap) => bitmap,
            Err(_) => { let _ = DeleteDC(dc); return None }
        };
        let previous = SelectObject(dc, bitmap.into());

        let built = (|| -> Option<(ID2D1DCRenderTarget, ID2D1SolidColorBrush, ID2D1SolidColorBrush, ID2D1SolidColorBrush, ID2D1SolidColorBrush)> {
            let properties = D2D1_RENDER_TARGET_PROPERTIES {
                r#type: D2D1_RENDER_TARGET_TYPE_SOFTWARE,
                pixelFormat: D2D1_PIXEL_FORMAT { format: DXGI_FORMAT_B8G8R8A8_UNORM, alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED },
                dpiX: 96.0, dpiY: 96.0,
                usage: D2D1_RENDER_TARGET_USAGE_NONE,
                minLevel: D2D1_FEATURE_LEVEL_DEFAULT,
            };
            let target: ID2D1DCRenderTarget = self.d2d.CreateDCRenderTarget(&properties).ok()?;
            let area = RECT { left: 0, top: 0, right: width, bottom: frame_height };
            target.BindDC(dc, &area).ok()?;
            target.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            let alpha = if config.paused { PAUSED_ALPHA } else { 1.0 };
            let hit = target.CreateSolidColorBrush(&color(Rgb(0, 0, 0), HIT_ALPHA), None).ok()?;
            let text = target.CreateSolidColorBrush(&color(config.colors.text, alpha), None).ok()?;
            let subtle = target.CreateSolidColorBrush(&color(config.colors.subtle, alpha), None).ok()?;
            let mark = target.CreateSolidColorBrush(&color(config.colors.mark, alpha), None).ok()?;
            Some((target, hit, text, subtle, mark))
        })();
        let Some((target, hit, text_brush, subtle, mark_brush)) = built else {
            SelectObject(dc, previous);
            let _ = DeleteObject(bitmap.into());
            let _ = DeleteDC(dc);
            return None;
        };

        let ref_height = ref_layout.as_ref().map_or(0.0, |(_, metrics)| metrics.height);
        let block_height = main_metrics.height + ref_height;
        let main_top = ((frame_height as f32 - block_height) / 2.0).round().max(0.0);
        let mark_top = ((frame_height as f32 - mark_metrics.height) / 2.0).round();
        Some(Prepared {
            key, dc, bitmap, previous, target: Some(target), hit, text_brush, subtle, mark_brush,
            mark: mark_layout, main: main_layout, reference: ref_layout.map(|(layout, _)| layout),
            width, height: frame_height, pad,
            text_left: pad + mark_metrics.widthIncludingTrailingWhitespace + gap,
            text_width, main_top, main_height: main_metrics.height, mark_top,
            overflow: if scrolling { (natural_width - text_width).max(0.0) } else { 0.0 },
            rtl: content.rtl, scale, speed: SCROLL_SPEED_DIP_PER_S * scale,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scroll_rests_eases_cruises_and_repeats() {
        let (overflow, speed) = (180.0, 90.0);
        // cruise 2000 ms + 700 ms ramp = 2700 ms of travel after a 2500 ms rest
        assert_eq!(scroll_shift(0.0, overflow, speed), 0.0);
        assert_eq!(scroll_shift(2_499.0, overflow, speed), 0.0, "rests at the start first");
        let early = scroll_shift(2_500.0 + 100.0, overflow, speed);
        assert!(early > 0.0 && early < 1.0, "starts slowly: {early}");
        let mid = scroll_shift(2_500.0 + 1_350.0, overflow, speed);
        assert!((mid - 90.0).abs() < 0.01, "halfway through the slide: {mid}");
        assert_eq!(scroll_shift(2_500.0 + 2_700.0 + 500.0, overflow, speed), overflow, "rests at the far end");
        let cycle = 2_500.0 + 2_700.0 + 2_000.0;
        assert_eq!(scroll_shift(cycle + 100.0, overflow, speed), 0.0, "jumps back and repeats");
    }

    #[test]
    fn scroll_is_continuous_and_never_goes_backwards() {
        for (overflow, speed) in [(180.0, 90.0), (12.0, 90.0), (900.0, 70.0)] {
            let mut last = 0.0;
            let mut t = 0.0;
            let cruise = overflow / speed * 1000.0;
            let end = 2_500.0 + cruise + SCROLL_RAMP_MS.min(cruise) + 2_000.0 - 1.0;
            while t < end {
                let now = scroll_shift(t, overflow, speed);
                assert!(now >= last, "went backwards at {t} ms: {last} -> {now}");
                assert!(now - last < 3.0, "jumped at {t} ms: {last} -> {now}");
                last = now;
                t += 8.0;
            }
            assert!((last - overflow).abs() < 0.01);
        }
    }

    #[test]
    fn no_overflow_means_no_scrolling() {
        assert_eq!(scroll_shift(10_000.0, 0.0, 45.0), 0.0);
        assert_eq!(scroll_shift(10_000.0, -5.0, 45.0), 0.0);
    }
}
