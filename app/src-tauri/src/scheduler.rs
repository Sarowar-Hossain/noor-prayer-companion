use crate::settings::{AppSettings, PrayerSettings};
use serde::{Deserialize, Serialize};
use std::{collections::HashSet, fs, io::Write, path::Path};

pub const TRIGGER_TOLERANCE_MS: i64 = 60_000;
pub const PRAYER_NAMES: [&str; 5] = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];
const MAX_LEDGER_EVENTS: usize = 400;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrayerScheduleSnapshot {
    pub service_local_date: String,
    pub location_profile_id: String,
    pub time_zone: String,
    pub method_signature: String,
    pub revision: String,
    pub calculated_at: String,
    pub days: Vec<PrayerDaySchedule>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrayerDaySchedule {
    pub service_local_date: String,
    pub times: Vec<PrayerTimeEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrayerTimeEntry {
    pub prayer: String,
    pub base_instant: String,
    pub effective_instant: String,
    pub offset_minutes: i32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum EventStatus {
    Scheduled,
    Playing,
    Stopped,
    Completed,
    Missed,
    Failed,
}

impl EventStatus {
    pub fn is_handled(self) -> bool { self != Self::Scheduled }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrayerEvent {
    pub occurrence_key: String,
    pub location_profile_id: String,
    pub service_local_date: String,
    pub prayer: String,
    pub scheduled_instant: String,
    pub revision: String,
    pub status: EventStatus,
    pub updated_at: i64,
    pub last_attempt_at: Option<i64>,
    pub playback_started_at: Option<i64>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EventLedger {
    pub schema_version: u32,
    pub events: Vec<PrayerEvent>,
}

impl Default for EventLedger {
    fn default() -> Self { Self { schema_version: 1, events: Vec::new() } }
}

impl EventLedger {
    pub fn get(&self, key: &str) -> Option<&PrayerEvent> {
        self.events.iter().find(|event| event.occurrence_key == key)
    }

    pub fn upsert(&mut self, event: PrayerEvent) {
        if let Some(existing) = self.events.iter_mut().find(|item| item.occurrence_key == event.occurrence_key) {
            *existing = event;
        } else {
            self.events.push(event);
        }
    }

    pub fn remove_scheduled(&mut self, key: &str) {
        self.events.retain(|event| event.occurrence_key != key || event.status != EventStatus::Scheduled);
    }

    pub fn last_event(&self) -> Option<&PrayerEvent> {
        self.events.iter().filter(|event| event.status != EventStatus::Scheduled).max_by_key(|event| event.updated_at)
    }

    fn retain_bounded_history(&mut self) {
        if self.events.len() <= MAX_LEDGER_EVENTS { return; }
        self.events.sort_by_key(|event| event.updated_at);
        let excess = self.events.len() - MAX_LEDGER_EVENTS;
        self.events.drain(0..excess);
    }
}

pub fn occurrence_key(location_id: &str, service_local_date: &str, prayer: &str) -> String {
    format!("{location_id}|{service_local_date}|{prayer}")
}

pub fn method_signature(settings: &PrayerSettings) -> String {
    let offsets = &settings.offsets;
    format!(
        "{}|{}|{}|{}|Fajr:{},Dhuhr:{},Asr:{},Maghrib:{},Isha:{}",
        settings.method_version, settings.method_id, settings.madhab, settings.high_latitude_strategy,
        offsets.fajr, offsets.dhuhr, offsets.asr, offsets.maghrib, offsets.isha,
    )
}

pub fn prayer_enabled(settings: &AppSettings, prayer: &str) -> bool {
    let enabled = &settings.audio.per_prayer_enabled;
    match prayer {
        "Fajr" => enabled.fajr,
        "Dhuhr" => enabled.dhuhr,
        "Asr" => enabled.asr,
        "Maghrib" => enabled.maghrib,
        "Isha" => enabled.isha,
        _ => false,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OccurrenceDecision {
    Future,
    Play,
    Missed,
    Disabled,
    Handled,
}

pub fn occurrence_decision(now_ms: i64, effective_ms: i64, enabled: bool, handled: bool) -> OccurrenceDecision {
    if handled { return OccurrenceDecision::Handled; }
    if now_ms < effective_ms { return OccurrenceDecision::Future; }
    if now_ms - effective_ms > TRIGGER_TOLERANCE_MS { return OccurrenceDecision::Missed; }
    if enabled { OccurrenceDecision::Play } else { OccurrenceDecision::Disabled }
}

impl PrayerScheduleSnapshot {
    pub fn validate(&self, settings: &AppSettings) -> Result<(), String> {
        let location = settings.location.as_ref().ok_or("A prayer location is required before scheduling")?;
        if self.location_profile_id != location.id || self.time_zone != location.time_zone {
            return Err("The schedule does not match the active prayer location".into());
        }
        let signature = method_signature(&settings.prayer);
        let revision = format!("{}|{}|{}", location.id, location.updated_at, signature);
        if self.method_signature != signature || self.revision != revision {
            return Err("The schedule was calculated from older prayer settings".into());
        }
        if self.service_local_date.trim().is_empty() || self.days.is_empty() || parse_instant_ms(&self.calculated_at).is_err() {
            return Err("The schedule metadata is invalid".into());
        }
        for day in &self.days {
            if day.service_local_date.trim().is_empty() || day.times.len() != PRAYER_NAMES.len() {
                return Err("Each schedule day must contain exactly five prayers".into());
            }
            let unique = day.times.iter().map(|time| time.prayer.as_str()).collect::<HashSet<_>>();
            if unique.len() != PRAYER_NAMES.len() || PRAYER_NAMES.iter().any(|name| !unique.contains(name)) {
                return Err("The schedule contains an unknown or duplicate prayer".into());
            }
            let mut previous_effective = None;
            for name in PRAYER_NAMES {
                let time = day.times.iter().find(|time| time.prayer == name).ok_or("A prayer is missing")?;
                let base = parse_instant_ms(&time.base_instant)?;
                let effective = parse_instant_ms(&time.effective_instant)?;
                if !(-120..=120).contains(&time.offset_minutes) || effective - base != i64::from(time.offset_minutes) * 60_000 {
                    return Err("A prayer offset does not match its absolute instants".into());
                }
                if previous_effective.is_some_and(|previous| effective <= previous) {
                    return Err("Effective prayer times are not chronological".into());
                }
                previous_effective = Some(effective);
            }
        }
        Ok(())
    }
}

pub fn load_ledger(path: &Path) -> Result<EventLedger, String> {
    if !path.exists() { return Ok(EventLedger::default()); }
    let bytes = fs::read(path).map_err(|error| format!("Could not read the prayer event ledger: {error}"))?;
    let ledger: EventLedger = serde_json::from_slice(&bytes).map_err(|error| format!("The prayer event ledger is invalid: {error}"))?;
    if ledger.schema_version != 1 { return Err("Unsupported prayer event ledger version".into()); }
    Ok(ledger)
}

pub fn save_ledger(path: &Path, ledger: &mut EventLedger) -> Result<(), String> {
    ledger.retain_bounded_history();
    let directory = path.parent().ok_or("Prayer event ledger path has no parent")?;
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    let mut temporary = tempfile::NamedTempFile::new_in(directory).map_err(|error| error.to_string())?;
    serde_json::to_writer_pretty(&mut temporary, ledger).map_err(|error| error.to_string())?;
    temporary.write_all(b"\n").map_err(|error| error.to_string())?;
    temporary.as_file().sync_all().map_err(|error| error.to_string())?;
    temporary.persist(path).map_err(|error| error.to_string())?;
    Ok(())
}

pub fn recover_interrupted(ledger: &mut EventLedger, now_ms: i64) -> bool {
    let mut changed = false;
    for event in &mut ledger.events {
        if event.status == EventStatus::Playing {
            event.status = EventStatus::Failed;
            event.updated_at = now_ms;
            event.reason = Some("Playback was interrupted when Noor stopped".into());
            changed = true;
        }
    }
    changed
}

pub fn parse_instant_ms(value: &str) -> Result<i64, String> {
    let (date_time, offset_seconds) = if let Some(prefix) = value.strip_suffix('Z') {
        (prefix, 0_i64)
    } else {
        let suffix_at = value.char_indices().skip(11).find_map(|(index, character)| {
            if character == '+' || character == '-' { Some(index) } else { None }
        }).ok_or_else(|| format!("Instant has no UTC offset: {value}"))?;
        let sign = if value.as_bytes()[suffix_at] == b'+' { 1_i64 } else { -1_i64 };
        let offset = &value[suffix_at + 1..];
        if offset.len() != 5 || &offset[2..3] != ":" { return Err(format!("Invalid UTC offset: {value}")); }
        let hours = parse_number(&offset[0..2])?;
        let minutes = parse_number(&offset[3..5])?;
        if hours > 23 || minutes > 59 { return Err(format!("Invalid UTC offset: {value}")); }
        (&value[..suffix_at], sign * (hours * 3600 + minutes * 60))
    };
    let (date, time) = date_time.split_once('T').ok_or_else(|| format!("Invalid instant: {value}"))?;
    if date.len() != 10 || &date[4..5] != "-" || &date[7..8] != "-" || time.len() < 8 || &time[2..3] != ":" || &time[5..6] != ":" {
        return Err(format!("Invalid instant: {value}"));
    }
    let year = parse_number(&date[0..4])?;
    let month = parse_number(&date[5..7])?;
    let day = parse_number(&date[8..10])?;
    let hour = parse_number(&time[0..2])?;
    let minute = parse_number(&time[3..5])?;
    let second = parse_number(&time[6..8])?;
    if !(1..=12).contains(&month) || day < 1 || day > days_in_month(year, month) || hour > 23 || minute > 59 || second > 59 {
        return Err(format!("Invalid calendar instant: {value}"));
    }
    let millisecond = if time.len() == 8 { 0 } else {
        let fraction = time.strip_prefix(&time[..8]).and_then(|rest| rest.strip_prefix('.')).ok_or_else(|| format!("Invalid fractional second: {value}"))?;
        if fraction.is_empty() || !fraction.bytes().all(|byte| byte.is_ascii_digit()) { return Err(format!("Invalid fractional second: {value}")); }
        let mut milliseconds = fraction.chars().take(3).collect::<String>();
        while milliseconds.len() < 3 { milliseconds.push('0'); }
        parse_number(&milliseconds)?
    };
    let days = days_from_civil(year, month, day);
    Ok((((days * 24 + hour) * 60 + minute) * 60 + second - offset_seconds) * 1000 + millisecond)
}

fn parse_number(value: &str) -> Result<i64, String> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) { return Err(format!("Invalid number: {value}")); }
    value.parse::<i64>().map_err(|_| format!("Invalid number: {value}"))
}

fn days_in_month(year: i64, month: i64) -> i64 {
    match month {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if year % 4 == 0 && (year % 100 != 0 || year % 400 == 0) => 29,
        2 => 28,
        _ => 0,
    }
}

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let adjusted_year = year - i64::from(month <= 2);
    let era = adjusted_year.div_euclid(400);
    let year_of_era = adjusted_year - era * 400;
    let adjusted_month = month + if month > 2 { -3 } else { 9 };
    let day_of_year = (153 * adjusted_month + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    era * 146_097 + day_of_era - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> AppSettings {
        let mut settings = AppSettings::default();
        settings.location = Some(crate::settings::LocationProfile {
            id: "wuhan-cn".into(), label: "Wuhan".into(), city: Some("Wuhan".into()), region: None, country: None,
            latitude: 30.5928, longitude: 114.3055, time_zone: "Asia/Shanghai".into(), source: "manual_city".into(),
            updated_at: "2026-11-11T00:00:00.000Z".into(),
        });
        settings.audio.master_enabled = true;
        settings.audio.per_prayer_enabled.fajr = true;
        settings
    }

    fn snapshot(settings: &AppSettings, effective_instant: &str) -> PrayerScheduleSnapshot {
        let signature = method_signature(&settings.prayer);
        PrayerScheduleSnapshot {
            service_local_date: "2026-11-11".into(), location_profile_id: "wuhan-cn".into(), time_zone: "Asia/Shanghai".into(),
            revision: format!("wuhan-cn|2026-11-11T00:00:00.000Z|{signature}"), method_signature: signature,
            calculated_at: "2026-11-11T00:00:00Z".into(),
            days: vec![PrayerDaySchedule { service_local_date: "2026-11-11".into(), times: vec![
                PrayerTimeEntry { prayer: "Fajr".into(), base_instant: effective_instant.into(), effective_instant: effective_instant.into(), offset_minutes: 0 },
                PrayerTimeEntry { prayer: "Dhuhr".into(), base_instant: "2026-11-11T05:00:00Z".into(), effective_instant: "2026-11-11T05:00:00Z".into(), offset_minutes: 0 },
                PrayerTimeEntry { prayer: "Asr".into(), base_instant: "2026-11-11T08:00:00Z".into(), effective_instant: "2026-11-11T08:00:00Z".into(), offset_minutes: 0 },
                PrayerTimeEntry { prayer: "Maghrib".into(), base_instant: "2026-11-11T10:00:00Z".into(), effective_instant: "2026-11-11T10:00:00Z".into(), offset_minutes: 0 },
                PrayerTimeEntry { prayer: "Isha".into(), base_instant: "2026-11-11T11:30:00Z".into(), effective_instant: "2026-11-11T11:30:00Z".into(), offset_minutes: 0 },
            ]}],
        }
    }

    #[test]
    fn tolerance_boundary_and_backward_clock_are_deterministic() {
        let trigger = 1_000_000;
        assert_eq!(occurrence_decision(trigger - 1, trigger, true, false), OccurrenceDecision::Future);
        assert_eq!(occurrence_decision(trigger, trigger, true, false), OccurrenceDecision::Play);
        assert_eq!(occurrence_decision(trigger + 60_000, trigger, true, false), OccurrenceDecision::Play);
        assert_eq!(occurrence_decision(trigger + 60_001, trigger, true, false), OccurrenceDecision::Missed);
    }

    #[test]
    fn disabled_occurrences_wait_for_opt_in_within_tolerance() {
        let trigger = 1_000_000;
        assert_eq!(occurrence_decision(trigger + 100, trigger, false, false), OccurrenceDecision::Disabled);
        assert_eq!(occurrence_decision(trigger + 100, trigger, true, false), OccurrenceDecision::Play);
        assert_eq!(occurrence_decision(trigger + 61_000, trigger, false, false), OccurrenceDecision::Missed);
    }

    #[test]
    fn handled_identity_survives_offset_and_method_edits() {
        let original = occurrence_key("wuhan-cn", "2026-11-11", "Fajr");
        let after_offset_edit = occurrence_key("wuhan-cn", "2026-11-11", "Fajr");
        assert_eq!(original, after_offset_edit);
        assert_eq!(occurrence_decision(2_000_000, 1_500_000, true, true), OccurrenceDecision::Handled);
        assert_ne!(original, occurrence_key("another-city", "2026-11-11", "Fajr"));
        assert_ne!(original, occurrence_key("wuhan-cn", "2026-11-12", "Fajr"));
    }

    #[test]
    fn absolute_instants_parse_offsets_fractions_and_leap_days() {
        assert_eq!(parse_instant_ms("1970-01-01T00:00:00Z").unwrap(), 0);
        assert_eq!(parse_instant_ms("1970-01-01T08:00:00+08:00").unwrap(), 0);
        assert_eq!(parse_instant_ms("1970-01-01T00:00:00.1239Z").unwrap(), 123);
        assert_eq!(parse_instant_ms("2024-02-29T00:00:00Z").unwrap(), 1_709_164_800_000);
        assert!(parse_instant_ms("2023-02-29T00:00:00Z").is_err());
        assert!(parse_instant_ms("not-a-date").is_err());
    }

    #[test]
    fn schedule_validation_rejects_stale_revision_and_bad_offsets() {
        let settings = settings();
        let valid = snapshot(&settings, "2026-11-11T00:00:00Z");
        valid.validate(&settings).unwrap();
        let mut stale = valid.clone();
        stale.revision = "older-revision".into();
        assert!(stale.validate(&settings).is_err());
        let mut bad_offset = valid;
        bad_offset.days[0].times[0].offset_minutes = 1;
        assert!(bad_offset.validate(&settings).is_err());
    }

    #[test]
    fn ledger_atomic_round_trip_recovers_interrupted_playback() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("events.json");
        let mut ledger = EventLedger::default();
        ledger.upsert(PrayerEvent {
            occurrence_key: "wuhan-cn|2026-11-11|Fajr".into(), location_profile_id: "wuhan-cn".into(),
            service_local_date: "2026-11-11".into(), prayer: "Fajr".into(), scheduled_instant: "2026-11-11T00:00:00Z".into(),
            revision: "revision".into(), status: EventStatus::Playing, updated_at: 100, last_attempt_at: Some(100),
            playback_started_at: Some(100), reason: None,
        });
        save_ledger(&path, &mut ledger).unwrap();
        fs::write(directory.path().join("stale.tmp"), "partial").unwrap();
        let mut loaded = load_ledger(&path).unwrap();
        assert!(recover_interrupted(&mut loaded, 200));
        assert_eq!(loaded.events[0].status, EventStatus::Failed);
        assert!(loaded.events[0].status.is_handled());
        save_ledger(&path, &mut loaded).unwrap();
        assert_eq!(load_ledger(&path).unwrap().events[0].status, EventStatus::Failed);
    }

    #[test]
    fn corrupt_ledger_fails_closed_without_overwriting_source() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("events.json");
        fs::write(&path, b"incomplete").unwrap();
        assert!(load_ledger(&path).is_err());
        assert_eq!(fs::read(&path).unwrap(), b"incomplete");
    }
}
