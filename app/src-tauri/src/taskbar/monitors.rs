use serde::Serialize;

/// A connected monitor, for the "which monitor" setting.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct MonitorInfo {
    /// Stable id (the display's device interface path); this is what the setting stores.
    pub id: String,
    /// Windows device name, e.g. `\\.\DISPLAY2`; it can change when cables move.
    pub device: String,
    pub label: String,
    pub primary: bool,
    pub width: i32,
    pub height: i32,
    /// Only monitors with a taskbar can show the reminder.
    pub has_taskbar: bool,
}
