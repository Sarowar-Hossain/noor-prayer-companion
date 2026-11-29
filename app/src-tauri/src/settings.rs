use serde::{Deserialize, Serialize};
use std::{fs, io::Write, path::Path};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub schema_version: u32,
    pub onboarding_seen: bool,
    pub clock_format: String,
    pub close_to_tray: bool,
    pub launch_at_sign_in: bool,
    pub location: Option<LocationProfile>,
    pub prayer: PrayerSettings,
    pub audio: AudioSettings,
    pub widget: WidgetSettings,
    pub taskbar_reminder: TaskbarReminderSettings,
}

/// Taskbar Reminder preferences. `current_item_id` and `last_changed_at`
/// (Unix seconds) are owned by the native rotation controller.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct TaskbarReminderSettings {
    pub shown: bool,
    pub language: String,
    pub interval_minutes: u32,
    pub paused: bool,
    #[serde(alias = "currentVerseId")]
    pub current_item_id: String,
    pub last_changed_at: u64,
    /// "all" taskbars, the "primary" one, or one monitor's device name.
    pub monitor: String,
    /// The user's ordered list: bundled verses and their own messages.
    pub items: Vec<ReminderItem>,
    /// Language of the reminder's own menus, card and settings: "en" or "bn".
    pub ui_language: String,
    /// Pick the next message at random instead of following the list order.
    pub shuffle: bool,
    /// Rotate only through starred messages (when at least one is starred).
    pub favorites_only: bool,
    /// Unix seconds until which the reminder is hidden; 0 = not snoozed. Controller-owned.
    pub snoozed_until: u64,
    /// Only show the reminder on chosen days and hours.
    pub schedule: ReminderSchedule,
    /// The first-run tip on the dashboard was dismissed.
    pub tip_dismissed: bool,
}

/// Days and hours when the reminder may show. `days[0]` is Sunday.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReminderSchedule {
    pub enabled: bool,
    pub days: Vec<bool>,
    /// Minutes after local midnight (0..1439). A start after the end means overnight.
    pub start_minute: u32,
    pub end_minute: u32,
}

impl Default for ReminderSchedule {
    fn default() -> Self {
        Self { enabled: false, days: vec![true; 7], start_minute: 8 * 60, end_minute: 22 * 60 }
    }
}

pub const REMINDER_INTERVALS: [u32; 7] = [0, 15, 30, 60, 120, 240, 1440];

pub const ITEM_VERSE: &str = "verse";
pub const ITEM_CUSTOM: &str = "custom";
/// An item from the Noor server library (text and reference copied when added, so it works offline).
pub const ITEM_LIBRARY: &str = "library";
pub const MAX_LIBRARY_CHARS: usize = 1000;
pub const MAX_LIBRARY_LABEL_CHARS: usize = 120;
/// Live "next prayer in …" countdown, computed from the prayer schedule.
pub const ITEM_PRAYER: &str = "prayer";
pub const PRAYER_ITEM_ID: &str = "prayer-next";
pub const MAX_ITEMS: usize = 100;
pub const MAX_CUSTOM_CHARS: usize = 200;
pub const MAX_LABEL_CHARS: usize = 60;

/// One entry in the rotation. A `verse` entry points at the bundled, verified
/// catalog by id. A `custom` entry is the user's own text, shown exactly as typed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ReminderItem {
    pub id: String,
    pub kind: String,
    pub text: String,
    pub label: String,
    pub enabled: bool,
    pub favorite: bool,
    /// Show only on this monitor (its stable id); empty = every screen.
    pub screen: String,
}

impl Default for ReminderItem {
    fn default() -> Self {
        Self { id: String::new(), kind: ITEM_VERSE.into(), text: String::new(), label: String::new(), enabled: true, favorite: false, screen: String::new() }
    }
}

impl ReminderItem {
    pub fn verse(id: &str) -> Self { Self { id: id.into(), ..Self::default() } }
    pub fn prayer() -> Self { Self { id: PRAYER_ITEM_ID.into(), kind: ITEM_PRAYER.into(), ..Self::default() } }
    /// The bundled verses in catalog order, then the next-prayer countdown.
    pub fn default_list() -> Vec<ReminderItem> {
        let mut list: Vec<ReminderItem> = crate::taskbar::catalog::Catalog::bundled().verses.iter().map(|verse| Self::verse(&verse.id)).collect();
        list.push(Self::prayer());
        list
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LocationProfile {
    pub id: String,
    pub label: String,
    pub city: Option<String>,
    pub region: Option<String>,
    pub country: Option<String>,
    pub latitude: f64,
    pub longitude: f64,
    pub time_zone: String,
    pub source: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PrayerSettings {
    pub method_id: String,
    pub method_version: String,
    pub madhab: String,
    pub high_latitude_strategy: String,
    pub offsets: PrayerOffsets,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PrayerOffsets {
    #[serde(rename = "Fajr")]
    pub fajr: i32,
    #[serde(rename = "Dhuhr")]
    pub dhuhr: i32,
    #[serde(rename = "Asr")]
    pub asr: i32,
    #[serde(rename = "Maghrib")]
    pub maghrib: i32,
    #[serde(rename = "Isha")]
    pub isha: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct AudioSettings {
    pub master_enabled: bool,
    pub app_volume: f64,
    pub selected_audio_id: String,
    pub per_prayer_enabled: PerPrayerEnabled,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct PerPrayerEnabled {
    #[serde(rename = "Fajr")]
    pub fajr: bool,
    #[serde(rename = "Dhuhr")]
    pub dhuhr: bool,
    #[serde(rename = "Asr")]
    pub asr: bool,
    #[serde(rename = "Maghrib")]
    pub maghrib: bool,
    #[serde(rename = "Isha")]
    pub isha: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct WidgetSettings {
    pub shown: bool,
    pub opacity: f64,
    pub always_on_top: bool,
    pub show_seconds: bool,
    pub clock_zone: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            schema_version: 1,
            onboarding_seen: false,
            clock_format: "12h".into(),
            close_to_tray: true,
            launch_at_sign_in: false,
            location: None,
            prayer: PrayerSettings::default(),
            audio: AudioSettings::default(),
            widget: WidgetSettings::default(),
            taskbar_reminder: TaskbarReminderSettings::default(),
        }
    }
}
impl Default for TaskbarReminderSettings {
    fn default() -> Self {
        Self { shown: true, language: "bn".into(), interval_minutes: 60, paused: false, current_item_id: String::new(), last_changed_at: 0, monitor: "all".into(), items: ReminderItem::default_list(), ui_language: "en".into(), shuffle: false, favorites_only: false, snoozed_until: 0, schedule: ReminderSchedule::default(), tip_dismissed: false }
    }
}
impl Default for PrayerSettings {
    fn default() -> Self {
        Self {
            method_id: "muslimWorldLeague".into(),
            method_version: "adhan@4.4.6".into(),
            madhab: "standard".into(),
            high_latitude_strategy: "none".into(),
            offsets: PrayerOffsets::default(),
        }
    }
}
impl Default for PrayerOffsets {
    fn default() -> Self {
        Self { fajr: 0, dhuhr: 0, asr: 0, maghrib: 0, isha: 0 }
    }
}
impl Default for AudioSettings {
    fn default() -> Self {
        Self {
            master_enabled: false,
            app_volume: 0.8,
            selected_audio_id: "beautiful-adhan-adam-synagda".into(),
            per_prayer_enabled: PerPrayerEnabled::default(),
        }
    }
}
impl Default for PerPrayerEnabled {
    fn default() -> Self {
        Self { fajr: false, dhuhr: false, asr: false, maghrib: false, isha: false }
    }
}
impl Default for WidgetSettings {
    fn default() -> Self {
        Self { shown: true, opacity: 0.96, always_on_top: false, show_seconds: true, clock_zone: "prayer_location".into() }
    }
}

impl AppSettings {
    pub fn validate(&self) -> Result<(), String> {
        if self.schema_version != 1 { return Err("Unsupported settings schema version".into()) }
        if !["12h", "24h"].contains(&self.clock_format.as_str()) { return Err("Invalid clock format".into()) }
        if !["prayer_location", "pc_local"].contains(&self.widget.clock_zone.as_str()) { return Err("Invalid clock zone".into()) }
        if !(0.0..=1.0).contains(&self.audio.app_volume) || !self.audio.app_volume.is_finite() { return Err("Invalid audio volume".into()) }
        if self.audio.selected_audio_id != "beautiful-adhan-adam-synagda" { return Err("Invalid bundled audio selection".into()) }
        if !(0.5..=1.0).contains(&self.widget.opacity) || !self.widget.opacity.is_finite() { return Err("Invalid widget opacity".into()) }
        let reminder = &self.taskbar_reminder;
        if !["bn", "ar"].contains(&reminder.language.as_str()) { return Err("Invalid reminder language".into()) }
        if !REMINDER_INTERVALS.contains(&reminder.interval_minutes) { return Err("Invalid reminder interval".into()) }
        if !["en", "bn"].contains(&reminder.ui_language.as_str()) { return Err("Invalid reminder interface language".into()) }
        if reminder.schedule.days.len() != 7 || reminder.schedule.start_minute > 1439 || reminder.schedule.end_minute > 1439 { return Err("Invalid reminder schedule".into()) }
        if reminder.current_item_id.len() > 32 { return Err("Invalid reminder item".into()) }
        if reminder.monitor.is_empty() || reminder.monitor.chars().count() > 200 || reminder.monitor.chars().any(char::is_control) { return Err("Invalid reminder monitor".into()) }
        reminder.validate_items()?;
        if let Some(location) = &self.location {
            if location.id.trim().is_empty() || location.label.trim().is_empty() || location.time_zone.trim().is_empty() || location.updated_at.trim().is_empty() {
                return Err("Invalid location identity or time zone".into());
            }
            if !location.latitude.is_finite() || !(-90.0..=90.0).contains(&location.latitude) { return Err("Invalid latitude".into()) }
            if !location.longitude.is_finite() || !(-180.0..=180.0).contains(&location.longitude) { return Err("Invalid longitude".into()) }
            if !["manual_city", "manual_coordinates", "geolocation", "ip_approximate"].contains(&location.source.as_str()) {
                return Err("Invalid location source".into());
            }
        }
        if !["muslimWorldLeague", "karachi", "ummAlQura", "egyptian", "singapore", "moonsightingCommittee", "northAmerica", "turkey"].contains(&self.prayer.method_id.as_str()) {
            return Err("Invalid calculation method".into());
        }
        if self.prayer.method_version != "adhan@4.4.6" { return Err("Invalid calculation engine version".into()) }
        if !["standard", "hanafi"].contains(&self.prayer.madhab.as_str()) { return Err("Invalid Asr rule".into()) }
        if !["none", "middleOfTheNight", "seventhOfTheNight", "twilightAngle"].contains(&self.prayer.high_latitude_strategy.as_str()) {
            return Err("Invalid high-latitude strategy".into());
        }
        let offsets = &self.prayer.offsets;
        if [offsets.fajr, offsets.dhuhr, offsets.asr, offsets.maghrib, offsets.isha].iter().any(|offset| !(-120..=120).contains(offset)) {
            return Err("Invalid prayer offset".into());
        }
        Ok(())
    }
}

impl TaskbarReminderSettings {
    pub fn validate_items(&self) -> Result<(), String> {
        if self.items.len() > MAX_ITEMS { return Err("Too many reminder items".into()) }
        let mut seen = std::collections::HashSet::new();
        for item in &self.items {
            if item.id.is_empty() || item.id.len() > 40 || !seen.insert(item.id.as_str()) { return Err("Invalid or duplicate reminder item id".into()) }
            if item.screen.chars().count() > 200 || item.screen.chars().any(char::is_control) { return Err("Invalid reminder screen".into()) }
            match item.kind.as_str() {
                ITEM_VERSE => {}
                ITEM_PRAYER => { if item.id != PRAYER_ITEM_ID { return Err("Invalid prayer countdown item".into()) } }
                ITEM_CUSTOM => {
                    let length = item.text.chars().count();
                    if item.text.trim().is_empty() || length > MAX_CUSTOM_CHARS { return Err("Custom messages need 1 to 200 characters".into()) }
                    if item.text.chars().any(char::is_control) || item.label.chars().any(char::is_control) { return Err("Custom messages must be a single line".into()) }
                    if item.label.chars().count() > MAX_LABEL_CHARS { return Err("Custom message labels are limited to 60 characters".into()) }
                }
                ITEM_LIBRARY => {
                    let length = item.text.chars().count();
                    if item.text.trim().is_empty() || length > MAX_LIBRARY_CHARS { return Err("Library messages need 1 to 1000 characters".into()) }
                    if item.text.chars().any(char::is_control) || item.label.chars().any(char::is_control) { return Err("Library messages must be a single line".into()) }
                    if item.label.chars().count() > MAX_LIBRARY_LABEL_CHARS { return Err("Library references are limited to 120 characters".into()) }
                }
                _ => return Err("Unknown reminder item kind".into()),
            }
        }
        Ok(())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsLoad {
    pub settings: AppSettings,
    pub recovered_from_corruption: bool,
    pub source_exists: bool,
}

pub fn load_from(path: &Path) -> Result<SettingsLoad, String> {
    if !path.exists() {
        return Ok(SettingsLoad { settings: AppSettings::default(), recovered_from_corruption: false, source_exists: false });
    }
    match fs::read(path).map_err(|e| e.to_string())
        .and_then(|bytes| serde_json::from_slice::<AppSettings>(&bytes).map_err(|e| e.to_string())) {
        Ok(settings) if settings.validate().is_ok() => Ok(SettingsLoad { settings, recovered_from_corruption: false, source_exists: true }),
        _ => Ok(SettingsLoad { settings: AppSettings::default(), recovered_from_corruption: true, source_exists: true }),
    }
}

pub fn save_to(path: &Path, settings: &AppSettings) -> Result<(), String> {
    settings.validate()?;
    let directory = path.parent().ok_or("Settings path has no parent")?;
    fs::create_dir_all(directory).map_err(|e| e.to_string())?;
    let mut temporary = tempfile::NamedTempFile::new_in(directory).map_err(|e| e.to_string())?;
    serde_json::to_writer_pretty(&mut temporary, settings).map_err(|e| e.to_string())?;
    temporary.write_all(b"\n").map_err(|e| e.to_string())?;
    temporary.as_file().sync_all().map_err(|e| e.to_string())?;
    temporary.persist(path).map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_are_valid() { AppSettings::default().validate().unwrap(); }

    #[test]
    fn save_replaces_existing_file_and_round_trips() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut settings = AppSettings::default();
        settings.onboarding_seen = true;
        settings.audio.app_volume = 0.35;
        save_to(&path, &settings).unwrap();
        save_to(&path, &settings).unwrap();
        let loaded = load_from(&path).unwrap();
        assert_eq!(loaded.settings, settings);
        assert!(!loaded.recovered_from_corruption);
    }

    #[test]
    fn phase_two_location_and_offsets_round_trip() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut settings = AppSettings::default();
        settings.location = Some(LocationProfile {
            id: "wuhan-cn".into(), label: "Wuhan, Hubei, China".into(),
            city: Some("Wuhan".into()), region: Some("Hubei".into()), country: Some("China".into()),
            latitude: 30.5928, longitude: 114.3055, time_zone: "Asia/Shanghai".into(),
            source: "manual_city".into(), updated_at: "2026-11-11T00:00:00.000Z".into(),
        });
        settings.prayer.offsets.fajr = 5;
        settings.prayer.madhab = "hanafi".into();
        save_to(&path, &settings).unwrap();
        let loaded = load_from(&path).unwrap();
        assert_eq!(loaded.settings, settings);
        assert_eq!(loaded.settings.prayer.offsets.fajr, 5);
    }

    #[test]
    fn legacy_phase_one_file_receives_phase_two_defaults() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let legacy = serde_json::json!({
            "schemaVersion": 1, "onboardingSeen": true, "clockFormat": "24h", "closeToTray": false,
            "audio": {"masterEnabled": false, "appVolume": 0.8, "perPrayerEnabled": {"Fajr": false, "Dhuhr": false, "Asr": false, "Maghrib": false, "Isha": false}},
            "widget": {"shown": true, "opacity": 0.96, "alwaysOnTop": false, "showSeconds": true, "clockZone": "prayer_location"}
        });
        fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let loaded = load_from(&path).unwrap();
        assert!(!loaded.recovered_from_corruption);
        assert_eq!(loaded.settings.location, None);
        assert_eq!(loaded.settings.prayer, PrayerSettings::default());
        assert!(!loaded.settings.launch_at_sign_in);
        assert_eq!(loaded.settings.audio.selected_audio_id, "beautiful-adhan-adam-synagda");
        assert!(loaded.settings.onboarding_seen);
        assert_eq!(loaded.settings.clock_format, "24h");
        assert!(!loaded.settings.close_to_tray);
    }

    #[test]
    fn legacy_file_without_reminder_gets_default_on_reminder() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut legacy = serde_json::to_value(AppSettings::default()).unwrap();
        legacy.as_object_mut().unwrap().remove("taskbarReminder");
        fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let loaded = load_from(&path).unwrap();
        assert!(!loaded.recovered_from_corruption);
        assert!(loaded.settings.taskbar_reminder.shown);
        assert_eq!(loaded.settings.taskbar_reminder.interval_minutes, 60);
    }

    #[test]
    fn reminder_settings_round_trip_and_validate() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut settings = AppSettings::default();
        settings.taskbar_reminder = TaskbarReminderSettings { shown: false, language: "ar".into(), interval_minutes: 120, paused: true, current_item_id: "94-5".into(), last_changed_at: 1_700_000_000, monitor: "\\\\.\\DISPLAY2".into(), ui_language: "bn".into(), shuffle: true, favorites_only: true, snoozed_until: 1_700_000_500, tip_dismissed: true, schedule: ReminderSchedule { enabled: true, days: vec![true, false, true, false, true, false, true], start_minute: 600, end_minute: 300 }, items: vec![ReminderItem::verse("94-5"), ReminderItem { id: "c-1".into(), kind: ITEM_CUSTOM.into(), text: "ধৈর্য ধরো".into(), label: "আমার নোট".into(), enabled: true, favorite: true, screen: "DISPLAY#X".into() }, ReminderItem::prayer()] };
        save_to(&path, &settings).unwrap();
        assert_eq!(load_from(&path).unwrap().settings, settings);
        settings.taskbar_reminder.interval_minutes = 45;
        assert!(save_to(&path, &settings).is_err());
        settings.taskbar_reminder.interval_minutes = 60;
        settings.taskbar_reminder.language = "en".into();
        assert!(save_to(&path, &settings).is_err());
    }

    #[test]
    fn legacy_reminder_current_verse_id_is_still_read() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut legacy = serde_json::to_value(AppSettings::default()).unwrap();
        let reminder = legacy["taskbarReminder"].as_object_mut().unwrap();
        reminder.remove("currentItemId");
        reminder.remove("items");
        reminder.insert("currentVerseId".into(), "94-6".into());
        fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let loaded = load_from(&path).unwrap();
        assert!(!loaded.recovered_from_corruption);
        assert_eq!(loaded.settings.taskbar_reminder.current_item_id, "94-6");
        assert_eq!(loaded.settings.taskbar_reminder.items, ReminderItem::default_list());
    }

    #[test]
    fn monitor_choice_defaults_to_all_and_is_validated() {
        let mut settings = AppSettings::default();
        assert_eq!(settings.taskbar_reminder.monitor, "all");
        settings.taskbar_reminder.monitor = "primary".into();
        settings.validate().unwrap();
        settings.taskbar_reminder.monitor = String::new();
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.monitor = "x".repeat(201);
        assert!(settings.validate().is_err());
    }

    #[test]
    fn custom_messages_are_validated() {
        let mut settings = AppSettings::default();
        let custom = |text: &str, label: &str| ReminderItem { id: "c-1".into(), kind: ITEM_CUSTOM.into(), text: text.into(), label: label.into(), enabled: true, ..ReminderItem::default() };
        settings.taskbar_reminder.items = vec![custom("Stay focused", "")];
        settings.validate().unwrap();
        settings.taskbar_reminder.items = vec![custom("   ", "")];
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.items = vec![custom(&"ক".repeat(201), "")];
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.items = vec![custom(&"ক".repeat(200), "")];
        settings.validate().unwrap();
        settings.taskbar_reminder.items = vec![custom("two\nlines", "")];
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.items = vec![custom("ok", ""), custom("dup id", "")];
        assert!(settings.validate().is_err());
        let library = |text: &str, label: &str| ReminderItem { id: "0198f0c2-1234-7abc-8def-0123456789ab".into(), kind: ITEM_LIBRARY.into(), text: text.into(), label: label.into(), ..ReminderItem::default() };
        settings.taskbar_reminder.items = vec![library(&"অ".repeat(1000), "Sahih Muslim 1")];
        assert!(settings.validate().is_ok(), "a 1000-character library item with a uuid id is fine");
        settings.taskbar_reminder.items = vec![library(&"অ".repeat(1001), "")];
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.items = vec![library("two
lines", "")];
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.items = vec![library("ok", &"r".repeat(121))];
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.items = vec![ReminderItem { kind: "other".into(), ..custom("x", "") }];
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.items = Vec::new();
        settings.validate().unwrap();
    }

    #[test]
    fn corrupt_file_recovers_defaults_without_overwriting_source() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        fs::write(&path, b"not valid json").unwrap();
        let loaded = load_from(&path).unwrap();
        assert!(loaded.recovered_from_corruption);
        assert_eq!(fs::read(&path).unwrap(), b"not valid json");
        assert_eq!(loaded.settings, AppSettings::default());
    }

    #[test]
    fn future_version_and_invalid_values_fail_closed() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut settings = AppSettings::default();
        settings.schema_version = 2;
        assert!(save_to(&path, &settings).is_err());
        settings.schema_version = 1;
        settings.widget.opacity = 0.1;
        assert!(save_to(&path, &settings).is_err());
        settings.widget.opacity = 0.96;
        settings.prayer.offsets.fajr = 121;
        assert!(save_to(&path, &settings).is_err());
    }

    #[test]
    fn new_reminder_options_are_validated_and_default_sensibly() {
        let mut settings = AppSettings::default();
        let reminder = &settings.taskbar_reminder;
        assert_eq!(reminder.ui_language, "en");
        assert!(!reminder.shuffle && !reminder.favorites_only && reminder.snoozed_until == 0 && !reminder.schedule.enabled);
        assert_eq!(reminder.items.last().map(|item| item.kind.as_str()), Some(ITEM_PRAYER), "the countdown ships in the default list");
        settings.validate().unwrap();
        for minutes in [0, 15, 30, 60, 120, 240, 1440] { settings.taskbar_reminder.interval_minutes = minutes; settings.validate().unwrap(); }
        settings.taskbar_reminder.interval_minutes = 45;
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.interval_minutes = 60;
        settings.taskbar_reminder.ui_language = "fr".into();
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.ui_language = "bn".into();
        settings.taskbar_reminder.schedule.days = vec![true; 6];
        assert!(settings.validate().is_err(), "a schedule needs seven days");
        settings.taskbar_reminder.schedule.days = vec![true; 7];
        settings.taskbar_reminder.schedule.end_minute = 1440;
        assert!(settings.validate().is_err());
        settings.taskbar_reminder.schedule.end_minute = 1439;
        settings.taskbar_reminder.items.push(ReminderItem { id: "other".into(), kind: ITEM_PRAYER.into(), ..ReminderItem::default() });
        assert!(settings.validate().is_err(), "the prayer countdown has a fixed id (and only one exists)");
    }

    #[test]
    fn a_file_from_before_these_options_loads_with_defaults() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let mut legacy = serde_json::to_value(AppSettings::default()).unwrap();
        let reminder = legacy["taskbarReminder"].as_object_mut().unwrap();
        for key in ["uiLanguage", "shuffle", "favoritesOnly", "snoozedUntil", "schedule", "tipDismissed"] { reminder.remove(key); }
        reminder.insert("items".into(), serde_json::json!([{ "id": "94-5", "kind": "verse", "text": "", "label": "", "enabled": true }]));
        std::fs::write(&path, serde_json::to_string(&legacy).unwrap()).unwrap();
        let loaded = load_from(&path).unwrap().settings.taskbar_reminder;
        assert_eq!(loaded.ui_language, "en");
        assert_eq!(loaded.schedule, ReminderSchedule::default());
        assert!(!loaded.items[0].favorite && loaded.items[0].screen.is_empty());
    }
}
