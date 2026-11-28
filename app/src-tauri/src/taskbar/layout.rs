//! Pure decisions about where (and whether) the reminder may appear. Kept free
//! of Win32 calls so every taskbar situation can be unit-tested.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub fn width(&self) -> i32 { self.right - self.left }
    pub fn height(&self) -> i32 { self.bottom - self.top }
}

/// Everything measured about the primary taskbar, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Probe {
    pub taskbar: Rect,
    pub dpi: u32,
    pub auto_hide: bool,
    pub fullscreen_app: bool,
    /// Left edge of the Start button, from UI Automation. None = not measurable.
    pub start_left: Option<i32>,
    /// Right edge of the Widgets button when it sits at the far left.
    pub widgets_right: Option<i32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Hidden {
    TurnedOff,
    /// Every entry in the list is disabled, removed or empty.
    NoItems,
    NoTaskbar,
    AutoHide,
    FullscreenApp,
    VerticalTaskbar,
    /// Start button position could not be measured; never guess over icons.
    NotMeasurable,
    /// Icons are left-aligned or the free area is too small.
    NoRoom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Slot {
    pub x: i32,
    pub y: i32,
    pub max_width: i32,
    pub height: i32,
    pub dpi: u32,
}

pub const MONITOR_ALL: &str = "all";
pub const MONITOR_PRIMARY: &str = "primary";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TaskbarRef {
    /// Monitor device name, e.g. `\\.\DISPLAY2`.
    pub id: String,
    pub primary: bool,
}

/// Taskbars that should show the reminder for the saved `choice`: "all", "primary"
/// or one monitor's device name. A chosen monitor that is unplugged (or has no
/// taskbar) falls back to the primary one so the reminder is never lost.
pub fn select_taskbars<'a>(choice: &str, taskbars: &'a [TaskbarRef]) -> Vec<&'a TaskbarRef> {
    let primary = || taskbars.iter().filter(|t| t.primary).collect::<Vec<_>>();
    match choice {
        MONITOR_ALL => taskbars.iter().collect(),
        MONITOR_PRIMARY => primary(),
        named => {
            let matching: Vec<_> = taskbars.iter().filter(|t| t.id == named).collect();
            if matching.is_empty() { primary() } else { matching }
        }
    }
}

const LEFT_MARGIN_DIP: i32 = 18;
const AFTER_WIDGETS_DIP: i32 = 12;
const RIGHT_GAP_DIP: i32 = 16;
pub const MIN_WIDTH_DIP: i32 = 180;
const MAX_WIDTH_DIP: i32 = 520;

fn px(dip: i32, dpi: u32) -> i32 { (dip as f64 * dpi.max(96) as f64 / 96.0).round() as i32 }

pub fn plan(turned_on: bool, probe: Option<&Probe>) -> Result<Slot, Hidden> {
    if !turned_on { return Err(Hidden::TurnedOff) }
    let probe = probe.ok_or(Hidden::NoTaskbar)?;
    let bar = probe.taskbar;
    if bar.width() <= 0 || bar.height() <= 0 { return Err(Hidden::NoTaskbar) }
    if probe.fullscreen_app { return Err(Hidden::FullscreenApp) }
    if probe.auto_hide { return Err(Hidden::AutoHide) }
    if bar.height() > bar.width() { return Err(Hidden::VerticalTaskbar) }
    let start_left = probe.start_left.ok_or(Hidden::NotMeasurable)?;
    if start_left <= bar.left || start_left >= bar.right { return Err(Hidden::NotMeasurable) }

    let x = match probe.widgets_right {
        Some(right) if right > bar.left && right < start_left => right + px(AFTER_WIDGETS_DIP, probe.dpi),
        _ => bar.left + px(LEFT_MARGIN_DIP, probe.dpi),
    };
    let limit = start_left - px(RIGHT_GAP_DIP, probe.dpi);
    let room = limit - x;
    if room < px(MIN_WIDTH_DIP, probe.dpi) { return Err(Hidden::NoRoom) }
    Ok(Slot { x, y: bar.top, max_width: room.min(px(MAX_WIDTH_DIP, probe.dpi)), height: bar.height(), dpi: probe.dpi })
}

/// Choose the light-on-dark palette from the measured taskbar luminance (0..1)
/// with hysteresis so a translucent taskbar never makes the text flip-flop.
pub fn prefers_light_text(luminance: f32, previous_light_text: Option<bool>) -> bool {
    match previous_light_text {
        Some(true) => luminance < 0.56,
        Some(false) => luminance < 0.44,
        None => luminance < 0.5,
    }
}

pub fn relative_luminance(r: u8, g: u8, b: u8) -> f32 {
    fn channel(v: u8) -> f32 {
        let c = v as f32 / 255.0;
        if c <= 0.03928 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) }
    }
    0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

#[cfg(test)]
mod tests {
    use super::*;

    // 2560 x 1600 at 150 % scaling, bottom taskbar 72 px tall, centred icons.
    fn probe() -> Probe {
        Probe {
            taskbar: Rect { left: 0, top: 1528, right: 2560, bottom: 1600 },
            dpi: 144, auto_hide: false, fullscreen_app: false,
            start_left: Some(1015), widgets_right: None,
        }
    }

    #[test]
    fn centred_icons_leave_the_left_side_free() {
        let slot = plan(true, Some(&probe())).unwrap();
        assert_eq!(slot, Slot { x: 27, y: 1528, max_width: 780, height: 72, dpi: 144 });
    }

    #[test]
    fn slot_never_reaches_the_start_button() {
        let mut p = probe();
        p.start_left = Some(600);
        let slot = plan(true, Some(&p)).unwrap();
        assert!(slot.x + slot.max_width <= 600 - 24);
    }

    #[test]
    fn widgets_button_on_the_far_left_is_stepped_around() {
        let mut p = probe();
        p.widgets_right = Some(120);
        let slot = plan(true, Some(&p)).unwrap();
        assert_eq!(slot.x, 120 + 18);
    }

    #[test]
    fn left_aligned_icons_hide_the_reminder() {
        let mut p = probe();
        p.start_left = Some(12);
        assert_eq!(plan(true, Some(&p)), Err(Hidden::NoRoom));
        p.start_left = Some(60);
        assert_eq!(plan(true, Some(&p)), Err(Hidden::NoRoom));
    }

    #[test]
    fn unmeasurable_start_button_hides_instead_of_guessing() {
        let mut p = probe();
        p.start_left = None;
        assert_eq!(plan(true, Some(&p)), Err(Hidden::NotMeasurable));
    }

    #[test]
    fn narrow_free_area_hides() {
        let mut p = probe();
        p.start_left = Some(27 + 270 + 20);
        assert_eq!(plan(true, Some(&p)), Err(Hidden::NoRoom));
    }

    #[test]
    fn fullscreen_autohide_vertical_and_off_hide() {
        let mut p = probe();
        p.fullscreen_app = true;
        assert_eq!(plan(true, Some(&p)), Err(Hidden::FullscreenApp));
        p.fullscreen_app = false;
        p.auto_hide = true;
        assert_eq!(plan(true, Some(&p)), Err(Hidden::AutoHide));
        p.auto_hide = false;
        p.taskbar = Rect { left: 0, top: 0, right: 72, bottom: 1600 };
        assert_eq!(plan(true, Some(&p)), Err(Hidden::VerticalTaskbar));
        assert_eq!(plan(false, Some(&probe())), Err(Hidden::TurnedOff));
        assert_eq!(plan(true, None), Err(Hidden::NoTaskbar));
    }

    #[test]
    fn scaling_changes_scale_the_margins_not_the_logic() {
        let mut p = probe();
        p.dpi = 96;
        p.taskbar = Rect { left: 0, top: 1032, right: 1920, bottom: 1080 };
        p.start_left = Some(700);
        let slot = plan(true, Some(&p)).unwrap();
        assert_eq!((slot.x, slot.height, slot.max_width), (18, 48, 520));
    }

    #[test]
    fn taskbar_on_a_non_origin_monitor_position_is_respected() {
        let mut p = probe();
        p.taskbar = Rect { left: -1920, top: 840, right: 0, bottom: 888 };
        p.dpi = 96;
        p.start_left = Some(-1000);
        let slot = plan(true, Some(&p)).unwrap();
        assert_eq!((slot.x, slot.y), (-1920 + 18, 840));
    }

    fn two_taskbars() -> Vec<TaskbarRef> {
        vec![TaskbarRef { id: "\\\\.\\DISPLAY1".into(), primary: true }, TaskbarRef { id: "\\\\.\\DISPLAY2".into(), primary: false }]
    }

    #[test]
    fn monitor_choice_selects_the_right_taskbars() {
        let bars = two_taskbars();
        let ids = |choice: &str| select_taskbars(choice, &bars).iter().map(|t| t.id.clone()).collect::<Vec<_>>();
        assert_eq!(ids("all").len(), 2);
        assert_eq!(ids("primary"), ["\\\\.\\DISPLAY1"]);
        assert_eq!(ids("\\\\.\\DISPLAY2"), ["\\\\.\\DISPLAY2"]);
    }

    #[test]
    fn an_unplugged_chosen_monitor_falls_back_to_the_primary_taskbar() {
        let bars = two_taskbars();
        let only_primary = &bars[..1];
        let chosen = select_taskbars("\\\\.\\DISPLAY2", only_primary);
        assert_eq!(chosen.len(), 1);
        assert!(chosen[0].primary);
        assert!(select_taskbars("all", &[]).is_empty());
    }

    #[test]
    fn text_colour_follows_luminance_with_hysteresis() {
        assert!(prefers_light_text(relative_luminance(20, 24, 32), None));
        assert!(!prefers_light_text(relative_luminance(240, 245, 250), None));
        assert!(prefers_light_text(0.52, Some(true)));
        assert!(!prefers_light_text(0.52, Some(false)));
    }
}
