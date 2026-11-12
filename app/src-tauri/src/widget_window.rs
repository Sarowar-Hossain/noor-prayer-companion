#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WindowBounds {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WorkArea {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

fn intersection_area(window: WindowBounds, area: WorkArea) -> u64 {
    let left = window.x.max(area.x) as i64;
    let top = window.y.max(area.y) as i64;
    let right = (window.x as i64 + window.width as i64).min(area.x as i64 + area.width as i64);
    let bottom = (window.y as i64 + window.height as i64).min(area.y as i64 + area.height as i64);
    (right - left).max(0) as u64 * (bottom - top).max(0) as u64
}

pub fn recover(saved: WindowBounds, monitors: &[WorkArea]) -> WindowBounds {
    let Some(&area) = monitors.iter().max_by_key(|&&area| intersection_area(saved, area)) else {
        return saved;
    };
    let width = saved.width.min(area.width);
    let height = saved.height.min(area.height);
    let max_x = area.x as i64 + area.width as i64 - width as i64;
    let max_y = area.y as i64 + area.height as i64 - height as i64;
    WindowBounds {
        x: (saved.x as i64).clamp(area.x as i64, max_x) as i32,
        y: (saved.y as i64).clamp(area.y as i64, max_y) as i32,
        width,
        height,
    }
}

pub fn upper_right(bounds: WindowBounds, area: WorkArea, inset: i32) -> WindowBounds {
    let fitted = recover(bounds, &[area]);
    WindowBounds {
        x: area.x + area.width as i32 - fitted.width as i32 - inset.max(0),
        y: area.y + inset.max(0),
        ..fitted
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PRIMARY: WorkArea = WorkArea { x: 0, y: 0, width: 1707, height: 1019 };
    const SECONDARY: WorkArea = WorkArea { x: 2048, y: 0, width: 2048, height: 1104 };
    const LEFT_SECONDARY: WorkArea = WorkArea { x: -1920, y: -240, width: 1920, height: 1080 };

    #[test]
    fn disconnected_monitor_position_returns_to_visible_area() {
        let saved = WindowBounds { x: 2400, y: 500, width: 360, height: 560 };
        assert_eq!(recover(saved, &[PRIMARY]), WindowBounds { x: 1347, y: 459, ..saved });
    }

    #[test]
    fn secondary_monitor_position_is_preserved_when_connected() {
        let saved = WindowBounds { x: 2400, y: 500, width: 360, height: 560 };
        assert_eq!(recover(saved, &[PRIMARY, SECONDARY]), saved);
    }

    #[test]
    fn negative_coordinate_monitor_position_is_preserved_when_connected() {
        let saved = WindowBounds { x: -1500, y: -100, width: 720, height: 300 };
        assert_eq!(recover(saved, &[PRIMARY, LEFT_SECONDARY]), saved);
    }

    #[test]
    fn disconnected_negative_coordinate_monitor_recovers_to_primary() {
        let saved = WindowBounds { x: -1500, y: -100, width: 720, height: 300 };
        assert_eq!(recover(saved, &[PRIMARY]), WindowBounds { x: 0, y: 0, ..saved });
    }

    #[test]
    fn oversized_widget_is_clamped_to_work_area() {
        let saved = WindowBounds { x: -500, y: 5000, width: 3000, height: 2000 };
        assert_eq!(recover(saved, &[PRIMARY]), WindowBounds { x: 0, y: 0, width: 1707, height: 1019 });
    }

    #[test]
    fn reset_uses_upper_right_inside_taskbar_safe_work_area() {
        let saved = WindowBounds { x: -100, y: 3000, width: 360, height: 560 };
        assert_eq!(upper_right(saved, PRIMARY, 20), WindowBounds { x: 1327, y: 20, ..saved });
    }
}
