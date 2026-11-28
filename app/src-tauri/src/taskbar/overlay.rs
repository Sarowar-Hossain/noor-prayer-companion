//! Per-pixel-alpha overlay window that draws reminder text straight onto the
//! taskbar. There is no card, tint, border or shadow: only glyph pixels (plus a
//! one-in-255 alpha hit region so the whole text block is clickable) are drawn,
//! and every fully transparent pixel lets clicks fall through to the taskbar.

use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use windows::core::{w, PCWSTR};
use windows_numerics::Vector2;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::HiDpi::{SetThreadDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
use windows::Win32::Graphics::Direct2D::Common::{
    D2D1_ALPHA_MODE_PREMULTIPLIED, D2D1_COLOR_F, D2D1_PIXEL_FORMAT, D2D_RECT_F,
};
use windows::Win32::Graphics::Direct2D::{
    D2D1CreateFactory, ID2D1DCRenderTarget, ID2D1Factory, D2D1_DRAW_TEXT_OPTIONS_NONE,
    D2D1_FACTORY_TYPE_SINGLE_THREADED, D2D1_FEATURE_LEVEL_DEFAULT, D2D1_RENDER_TARGET_PROPERTIES,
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
    AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS, HGDIOBJ,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow, RegisterWindowMessageW,
    SetForegroundWindow, TrackPopupMenu, MF_STRING, TPM_BOTTOMALIGN, TPM_LEFTALIGN, TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_NULL, DispatchMessageW, GetClientRect, GetMessageW,
    GetWindowLongPtrW, LoadCursorW, PostMessageW, PostQuitMessage, RegisterClassExW, SetCursor,
    SetWindowLongPtrW, SetWindowPos, ShowWindow, TranslateMessage, UpdateLayeredWindow, GWLP_USERDATA,
    HWND_TOPMOST, IDC_HAND, MA_NOACTIVATE, MSG, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SW_HIDE,
    SW_SHOWNOACTIVATE, ULW_ALPHA, WM_APP, WM_CLOSE, WM_DESTROY, WM_LBUTTONUP, WM_MOUSEACTIVATE,
    WM_MOUSEMOVE, WM_RBUTTONUP, WM_SETCURSOR, WNDCLASSEXW, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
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
    Hide,
    Settings,
}

#[derive(Debug, Clone)]
struct OverlayState {
    content: Option<OverlayContent>,
    colors: OverlayColors,
    placement: Option<OverlayPlacement>,
    visible: bool,
    paused: bool,
    hovered: bool,
    font_family: String,
}

impl Default for OverlayState {
    fn default() -> Self {
        Self {
            content: None,
            colors: OverlayColors::DARK_TASKBAR,
            placement: None,
            visible: false,
            paused: false,
            hovered: false,
            font_family: "Nirmala UI".into(),
        }
    }
}

pub struct OverlayHandle {
    hwnd: isize,
    state: Arc<Mutex<OverlayState>>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl OverlayHandle {
    pub fn spawn(on_event: Arc<dyn Fn(OverlayEvent) + Send + Sync>) -> Result<Self, String> {
        let state = Arc::new(Mutex::new(OverlayState::default()));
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

    pub fn set_content(&self, content: OverlayContent, paused: bool) {
        self.edit(|s| { s.content = Some(content); s.paused = paused; });
    }
    pub fn set_font_family(&self, family: &str) { self.edit(|s| s.font_family = family.to_string()); }
    pub fn set_colors(&self, colors: OverlayColors) { self.edit(|s| s.colors = colors); }
    pub fn set_placement(&self, placement: Option<OverlayPlacement>) { self.edit(|s| s.placement = placement); }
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
    /// Screen rectangle of the last painted text block, for click reports.
    shown: RECT,
    tracking_leave: bool,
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
    let data = Box::new(WindowData { state, on_event, renderer: Renderer::new().ok(), shown: RECT::default(), tracking_leave: false });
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
        WM_DISPLAYCHANGE | WM_SETTINGCHANGE | WM_DPICHANGED | WM_THEMECHANGED | WM_DWMCOLORIZATIONCOLORCHANGED => {
            (data.on_event)(OverlayEvent::SystemChanged);
            DefWindowProcW(hwnd, message, wparam, lparam)
        }
        other if other != 0 && other == TASKBAR_CREATED.load(Ordering::Relaxed) => {
            (data.on_event)(OverlayEvent::TaskbarRecreated);
            LRESULT(0)
        }
        // Only the owning handle may destroy the overlay; an external WM_CLOSE is ignored.
        WM_OVERLAY_DESTROY => { let _ = DestroyWindow(hwnd); LRESULT(0) }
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

unsafe fn show_menu(hwnd: HWND, data: &WindowData) -> Option<MenuAction> {
    let paused = data.state.lock().map(|state| state.paused).unwrap_or(false);
    let menu = CreatePopupMenu().ok()?;
    let items: [(usize, &str); 4] = [
        (1, "পরের বাণী"),
        (2, if paused { "আবার চালু করো" } else { "বিরতি দাও" }),
        (3, "টাস্কবার থেকে লুকাও"),
        (4, "নূর সেটিংস…"),
    ];
    for (id, label) in items {
        let text = wide(label).into_iter().chain([0]).collect::<Vec<_>>();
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
        3 => Some(MenuAction::Hide),
        4 => Some(MenuAction::Settings),
        _ => None,
    }
}

unsafe fn set_hover(hwnd: HWND, data: &mut WindowData, hovered: bool) {
    let changed = match data.state.lock() {
        Ok(mut state) => { let changed = state.hovered != hovered; state.hovered = hovered; changed }
        Err(_) => false,
    };
    if changed { apply(hwnd, data); }
}

unsafe fn apply(hwnd: HWND, data: &mut WindowData) {
    let snapshot = match data.state.lock() { Ok(state) => state.clone(), Err(_) => return };
    let (Some(content), Some(placement), true) = (snapshot.content.as_ref(), snapshot.placement, snapshot.visible) else {
        let _ = ShowWindow(hwnd, SW_HIDE);
        data.shown = RECT::default();
        return;
    };
    let Some(renderer) = data.renderer.as_mut() else { return };
    let Some(frame) = renderer.render(&snapshot, content, placement) else {
        let _ = ShowWindow(hwnd, SW_HIDE);
        return;
    };
    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    let screen = GetDC(None);
    let destination = POINT { x: placement.x, y: placement.y };
    let size = SIZE { cx: frame.width, cy: frame.height };
    let source = POINT { x: 0, y: 0 };
    let blend = BLENDFUNCTION { BlendOp: AC_SRC_OVER as u8, BlendFlags: 0, SourceConstantAlpha: 255, AlphaFormat: AC_SRC_ALPHA as u8 };
    let _ = UpdateLayeredWindow(hwnd, Some(screen), Some(&destination), Some(&size), Some(frame.dc), Some(&source), COLORREF(0), Some(&blend), ULW_ALPHA);
    ReleaseDC(None, screen);
    let (frame_width, frame_height) = (frame.width, frame.height);
    frame.release();
    data.shown = RECT { left: placement.x, top: placement.y, right: placement.x + frame_width, bottom: placement.y + frame_height };
    let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    let mut client = RECT::default();
    let _ = GetClientRect(hwnd, &mut client);
}

struct Frame {
    dc: windows::Win32::Graphics::Gdi::HDC,
    bitmap: windows::Win32::Graphics::Gdi::HBITMAP,
    previous: HGDIOBJ,
    width: i32,
    height: i32,
}

impl Frame {
    unsafe fn release(self) {
        SelectObject(self.dc, self.previous);
        let _ = DeleteObject(self.bitmap.into());
        let _ = DeleteDC(self.dc);
    }
}

struct Renderer {
    d2d: ID2D1Factory,
    dwrite: IDWriteFactory,
}

fn wide(text: &str) -> Vec<u16> { text.encode_utf16().collect() }
fn color(rgb: Rgb, alpha: f32) -> D2D1_COLOR_F {
    D2D1_COLOR_F { r: rgb.0 as f32 / 255.0, g: rgb.1 as f32 / 255.0, b: rgb.2 as f32 / 255.0, a: alpha }
}

// Typography in device-independent pixels, tuned for a 48 DIP Windows 11 taskbar.
const MAIN_SIZE: f32 = 16.0;
/// Arabic fonts have a small x-height, so the Arabic line is set larger.
const ARABIC_SIZE: f32 = 20.0;
/// Paused reminders are dimmed, as in the prototype.
const PAUSED_ALPHA: f32 = 0.64;
/// With no small line under it, the message is set larger and centred on its own.
const SOLO_SIZE: f32 = 20.0;
const SOLO_ARABIC_SIZE: f32 = 25.0;
const REF_SIZE: f32 = 10.5;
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
        let family = wide(family).into_iter().chain([0]).collect::<Vec<_>>();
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

    unsafe fn render(&mut self, state: &OverlayState, content: &OverlayContent, placement: OverlayPlacement) -> Option<Frame> {
        let scale = placement.dpi.max(96) as f32 / 96.0;
        let reference = if content.reference.is_empty() { String::new() } else if state.paused { format!("⏸ বিরতি · {}", content.reference) } else { content.reference.clone() };
        let solo = reference.is_empty();
        let main_dip = match (solo, content.rtl) { (true, true) => SOLO_ARABIC_SIZE, (true, false) => SOLO_SIZE, (false, true) => ARABIC_SIZE, (false, false) => MAIN_SIZE };
        let main_format = self.format(&state.font_family, DWRITE_FONT_WEIGHT_SEMI_BOLD, main_dip * scale)?;
        let ref_format = self.format("Nirmala UI", DWRITE_FONT_WEIGHT_MEDIUM, REF_SIZE * scale)?;
        let mark_format = self.format("Segoe UI Symbol", DWRITE_FONT_WEIGHT_NORMAL, MARK_SIZE * scale)?;

        let pad = (PAD_X * scale).round();
        let gap = (MARK_GAP * scale).round();
        let height = placement.height as f32;
        let (_, mark_metrics) = self.layout("✦", &mark_format, 200.0, height, false, false)?;
        let reserved = pad * 2.0 + mark_metrics.widthIncludingTrailingWhitespace + gap;
        let text_room = (placement.max_width as f32 - reserved).max(8.0);

        let (_, natural_main) = self.layout(&content.text, &main_format, 10_000.0, height, content.rtl, false)?;
        let natural_ref_width = if solo { 0.0 } else { self.layout(&reference, &ref_format, 10_000.0, height, false, false)?.1.widthIncludingTrailingWhitespace };
        let text_width = natural_main.widthIncludingTrailingWhitespace.max(natural_ref_width).min(text_room).ceil();
        let (main_layout, main_metrics) = self.layout(&content.text, &main_format, text_width, height, content.rtl, true)?;
        let ref_layout = if solo { None } else { Some(self.layout(&reference, &ref_format, text_width, height, false, true)?) };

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
        let bitmap = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0).ok()?;
        let previous = SelectObject(dc, bitmap.into());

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

        let hit_brush = target.CreateSolidColorBrush(&color(Rgb(0, 0, 0), HIT_ALPHA), None).ok()?;
        let alpha = if state.paused { PAUSED_ALPHA } else { 1.0 };
        let text_brush = target.CreateSolidColorBrush(&color(state.colors.text, alpha), None).ok()?;
        let subtle_brush = target.CreateSolidColorBrush(&color(state.colors.subtle, alpha), None).ok()?;
        let mark_brush = target.CreateSolidColorBrush(&color(state.colors.mark, alpha), None).ok()?;

        let block_height = main_metrics.height + ref_layout.as_ref().map_or(0.0, |(_, metrics)| metrics.height);
        let top = ((frame_height as f32 - block_height) / 2.0).round().max(0.0);
        let text_left = pad + mark_metrics.widthIncludingTrailingWhitespace + gap;

        target.BeginDraw();
        target.Clear(Some(&D2D1_COLOR_F { r: 0.0, g: 0.0, b: 0.0, a: 0.0 }));
        target.FillRectangle(&D2D_RECT_F { left: 0.0, top: 0.0, right: width as f32, bottom: frame_height as f32 }, &hit_brush);
        let mark_top = ((frame_height as f32 - mark_metrics.height) / 2.0).round();
        target.DrawTextLayout(Vector2 { X: pad, Y: mark_top }, &self.layout("✦", &mark_format, 200.0, height, false, false)?.0, &mark_brush, D2D1_DRAW_TEXT_OPTIONS_NONE);
        target.DrawTextLayout(Vector2 { X: text_left, Y: top }, &main_layout, &text_brush, D2D1_DRAW_TEXT_OPTIONS_NONE);
        if let Some((layout, _)) = &ref_layout {
            target.DrawTextLayout(Vector2 { X: text_left, Y: top + main_metrics.height }, layout, &subtle_brush, D2D1_DRAW_TEXT_OPTIONS_NONE);
        }
        if state.hovered {
            // Same affordance as the prototype: an underline under the main line on hover.
            let line_y = top + main_metrics.height - (2.0 * scale).round();
            let line_right = text_left + main_metrics.widthIncludingTrailingWhitespace.min(text_width);
            let line_left = text_left;
            target.FillRectangle(&D2D_RECT_F { left: line_left, top: line_y, right: line_right, bottom: line_y + scale.round().max(1.0) }, &text_brush);
        }
        target.EndDraw(None, None).ok()?;
        Some(Frame { dc, bitmap, previous, width, height: frame_height })
    }
}
