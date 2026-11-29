use crate::scheduler::{
    occurrence_decision, occurrence_key, parse_instant_ms, prayer_enabled, recover_interrupted, save_ledger,
    EventLedger, EventStatus, OccurrenceDecision, PrayerEvent, PrayerScheduleSnapshot,
};
use crate::settings::AppSettings;
use rodio::{Decoder, OutputStream, OutputStreamBuilder, Sink};
use serde::Serialize;
use std::{
    io::Cursor,
    path::PathBuf,
    sync::{Arc, Condvar, Mutex, MutexGuard},
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::AppHandle;
#[cfg(not(test))]
use tauri::{menu::{Menu, MenuItem}, Emitter};

const BUNDLED_AUDIO: &[u8] = include_bytes!("../assets/adhan-beautiful-adam-synagda.wav");

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum PlaybackKind { Preview, Scheduled }

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct NextTrigger {
    pub occurrence_key: String,
    pub prayer: String,
    pub effective_instant: String,
    pub service_local_date: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioStatus {
    pub playback_state: String,
    pub source: Option<PlaybackKind>,
    pub prayer: Option<String>,
    pub message: Option<String>,
    pub schedule_ready: bool,
    pub schedule_revision: Option<String>,
    pub next_trigger: Option<NextTrigger>,
    pub last_event: Option<PrayerEvent>,
}

struct Playback {
    kind: PlaybackKind,
    prayer: Option<String>,
    occurrence_key: Option<String>,
    _stream: OutputStream,
    sink: Sink,
}

struct Inner {
    settings: AppSettings,
    schedule: Option<PrayerScheduleSnapshot>,
    ledger: EventLedger,
    ledger_available: bool,
    dispatch_blocked: bool,
    runtime_error: Option<String>,
    playback: Option<Playback>,
    published_status: Option<AudioStatus>,
}

pub struct Coordinator {
    #[cfg_attr(test, allow(dead_code))]
    app: Option<AppHandle>,
    ledger_path: PathBuf,
    inner: Mutex<Inner>,
    wake: Condvar,
}

impl Coordinator {
    #[cfg(not(test))]
    pub fn new(app: AppHandle, settings: AppSettings, ledger_path: PathBuf) -> Arc<Self> {
        Self::create(Some(app), settings, ledger_path)
    }

    #[cfg(test)]
    fn new_for_test(settings: AppSettings, ledger_path: PathBuf) -> Arc<Self> {
        Self::create(None, settings, ledger_path)
    }

    fn create(app: Option<AppHandle>, settings: AppSettings, ledger_path: PathBuf) -> Arc<Self> {
        let (mut ledger, ledger_available, mut runtime_error) = match crate::scheduler::load_ledger(&ledger_path) {
            Ok(ledger) => (ledger, true, None),
            Err(error) => (EventLedger::default(), false, Some(error)),
        };
        if ledger_available && recover_interrupted(&mut ledger, now_ms()) {
            if let Err(error) = save_ledger(&ledger_path, &mut ledger) { runtime_error = Some(error); }
        }
        Arc::new(Self {
            app,
            ledger_path,
            inner: Mutex::new(Inner {
                settings,
                schedule: None,
                ledger,
                ledger_available,
                dispatch_blocked: false,
                runtime_error,
                playback: None,
                published_status: None,
            }),
            wake: Condvar::new(),
        })
    }

    pub fn start(self: &Arc<Self>) {
        let coordinator = Arc::clone(self);
        thread::spawn(move || {
            loop {
                let guard = coordinator.lock();
                let timeout = if guard.playback.is_some() { Duration::from_millis(200) } else { Duration::from_secs(1) };
                let (guard, _) = coordinator.wake.wait_timeout(guard, timeout).unwrap_or_else(|poisoned| poisoned.into_inner());
                drop(guard);
                coordinator.reconcile(now_ms());
            }
        });
        self.publish();
    }

    fn lock(&self) -> MutexGuard<'_, Inner> { self.inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner()) }

    pub fn status(&self) -> AudioStatus { status_for(&self.lock(), now_ms()) }

    /// The next prayer after `now_ms` in the current schedule, as (name, instant in ms).
    pub fn next_prayer(&self, now_ms: i64) -> Option<(String, i64)> {
        let inner = self.lock();
        let snapshot = inner.schedule.as_ref()?;
        snapshot.days.iter().flat_map(|day| day.times.iter())
            .filter_map(|time| parse_instant_ms(&time.effective_instant).ok().map(|at| (time.prayer.clone(), at)))
            .filter(|(_, at)| *at > now_ms)
            .min_by_key(|(_, at)| *at)
    }

    pub fn replace_schedule(&self, snapshot: PrayerScheduleSnapshot) -> Result<(), String> {
        let mut inner = self.lock();
        snapshot.validate(&inner.settings)?;
        if inner.schedule.as_ref() == Some(&snapshot) { return Ok(()); }
        inner.schedule = Some(snapshot);
        inner.dispatch_blocked = false;
        inner.runtime_error = None;
        inner.published_status = None;
        self.publish_locked(&mut inner);
        drop(inner);
        self.wake.notify_all();
        Ok(())
    }

    pub fn update_settings(&self, settings: AppSettings) -> Result<(), String> {
        let mut inner = self.lock();
        let schedule_changed = inner.settings.location != settings.location || inner.settings.prayer != settings.prayer;
        let master_muted = inner.settings.audio.master_enabled && !settings.audio.master_enabled;
        inner.settings = settings;
        if schedule_changed {
            inner.schedule = None;
            inner.ledger.events.retain(|event| event.status != EventStatus::Scheduled);
        }
        if master_muted {
            self.stop_locked(&mut inner, "Automatic adhan was muted")?;
        }
        if let Some(playback) = &inner.playback {
            playback.sink.set_volume(inner.settings.audio.app_volume as f32);
        }
        inner.dispatch_blocked = false;
        inner.runtime_error = None;
        inner.published_status = None;
        self.publish_locked(&mut inner);
        drop(inner);
        self.wake.notify_all();
        Ok(())
    }

    pub fn preview(&self, prayer: Option<String>) -> Result<(), String> {
        if let Some(prayer) = &prayer {
            if !crate::scheduler::PRAYER_NAMES.contains(&prayer.as_str()) { return Err("Unknown prayer preview".into()); }
        }
        let mut inner = self.lock();
        if inner.playback.as_ref().is_some_and(|playback| playback.kind == PlaybackKind::Scheduled) {
            return Err("Scheduled adhan is already playing. Stop it before starting a preview.".into());
        }
        self.stop_playback_only(&mut inner);
        match open_playback(inner.settings.audio.app_volume as f32) {
            Ok((stream, sink)) => {
                inner.playback = Some(Playback {
                    kind: PlaybackKind::Preview,
                    prayer,
                    occurrence_key: None,
                    _stream: stream,
                    sink,
                });
                inner.runtime_error = None;
            }
            Err(error) => inner.runtime_error = Some(format!("Audio preview failed: {error}")),
        }
        inner.published_status = None;
        self.publish_locked(&mut inner);
        drop(inner);
        self.wake.notify_all();
        if let Some(error) = &self.lock().runtime_error { Err(error.clone()) } else { Ok(()) }
    }

    pub fn stop(&self) -> Result<(), String> {
        let mut inner = self.lock();
        self.stop_locked(&mut inner, "Stopped by the user")?;
        inner.published_status = None;
        self.publish_locked(&mut inner);
        drop(inner);
        self.wake.notify_all();
        Ok(())
    }

    pub fn clear_diagnostic_history(&self) -> Result<usize, String> {
        let mut inner = self.lock();
        if inner.playback.is_some() {
            return Err("Stop audio before clearing diagnostic history".into());
        }
        let active_keys = inner.schedule.as_ref().map(|snapshot| {
            snapshot.days.iter().flat_map(|day| {
                day.times.iter().map(|time| occurrence_key(&snapshot.location_profile_id, &day.service_local_date, &time.prayer))
            }).collect::<std::collections::HashSet<_>>()
        }).unwrap_or_default();
        let previous = inner.ledger.clone();
        let before = inner.ledger.events.len();
        inner.ledger.events.retain(|event| {
            event.status.is_handled() && active_keys.contains(&event.occurrence_key)
        });
        let removed = before - inner.ledger.events.len();
        if let Err(error) = save_ledger(&self.ledger_path, &mut inner.ledger) {
            inner.ledger = previous;
            inner.dispatch_blocked = true;
            inner.runtime_error = Some(error.clone());
            inner.published_status = None;
            self.publish_locked(&mut inner);
            return Err(error);
        }
        inner.dispatch_blocked = false;
        inner.runtime_error = None;
        inner.published_status = None;
        self.publish_locked(&mut inner);
        drop(inner);
        self.wake.notify_all();
        Ok(removed)
    }

    fn stop_locked(&self, inner: &mut Inner, reason: &str) -> Result<(), String> {
        let Some(playback) = inner.playback.take() else { return Ok(()); };
        playback.sink.stop();
        if playback.kind == PlaybackKind::Scheduled {
            if let Some(key) = playback.occurrence_key {
                if let Some(event) = inner.ledger.events.iter_mut().find(|event| event.occurrence_key == key) {
                    event.status = EventStatus::Stopped;
                    event.updated_at = now_ms();
                    event.reason = Some(reason.into());
                }
                if let Err(error) = save_ledger(&self.ledger_path, &mut inner.ledger) {
                    inner.dispatch_blocked = true;
                    inner.runtime_error = Some(error.clone());
                    return Err(error);
                }
            }
        }
        Ok(())
    }

    fn stop_playback_only(&self, inner: &mut Inner) {
        if let Some(playback) = inner.playback.take() { playback.sink.stop(); }
    }

    fn reconcile(&self, now: i64) {
        let mut inner = self.lock();
        if inner.playback.as_ref().is_some_and(|playback| playback.sink.empty()) {
            let playback = inner.playback.take().expect("checked playback");
            playback.sink.stop();
            if playback.kind == PlaybackKind::Scheduled {
                if let Some(key) = playback.occurrence_key {
                    if let Some(event) = inner.ledger.events.iter_mut().find(|event| event.occurrence_key == key) {
                        event.status = EventStatus::Completed;
                        event.updated_at = now;
                        event.reason = None;
                    }
                    if let Err(error) = save_ledger(&self.ledger_path, &mut inner.ledger) {
                        inner.dispatch_blocked = true;
                        inner.runtime_error = Some(error);
                    }
                }
            }
            inner.published_status = None;
        }
        if !inner.ledger_available || inner.dispatch_blocked {
            self.publish_locked(&mut inner);
            return;
        }
        let Some(snapshot) = inner.schedule.clone() else {
            self.publish_locked(&mut inner);
            return;
        };

        let location_id = snapshot.location_profile_id.clone();
        let valid_keys = snapshot.days.iter().flat_map(|day| {
            let location_id = location_id.clone();
            day.times.iter().map(move |time| occurrence_key(&location_id, &day.service_local_date, &time.prayer))
        }).collect::<std::collections::HashSet<_>>();
        let before = inner.ledger.events.len();
        inner.ledger.events.retain(|event| {
            event.status != EventStatus::Scheduled || valid_keys.contains(&event.occurrence_key)
        });
        let mut dirty = inner.ledger.events.len() != before;
        let mut claim: Option<(PrayerEvent, f32)> = None;

        for day in &snapshot.days {
            for time in &day.times {
                let key = occurrence_key(&snapshot.location_profile_id, &day.service_local_date, &time.prayer);
                let existing = inner.ledger.get(&key).cloned();
                let handled = existing.as_ref().is_some_and(|event| event.status.is_handled());
                let enabled = inner.settings.audio.master_enabled && prayer_enabled(&inner.settings, &time.prayer);
                let Ok(effective_ms) = parse_instant_ms(&time.effective_instant) else {
                    inner.dispatch_blocked = true;
                    inner.runtime_error = Some("The active schedule contains an invalid trigger instant".into());
                    self.publish_locked(&mut inner);
                    return;
                };
                match occurrence_decision(now, effective_ms, enabled, handled) {
                    OccurrenceDecision::Handled => {}
                    OccurrenceDecision::Future => {
                        let metadata_changed = existing.as_ref().is_none_or(|event| {
                            event.status != EventStatus::Scheduled || event.scheduled_instant != time.effective_instant || event.revision != snapshot.revision
                        });
                        if metadata_changed {
                            inner.ledger.upsert(scheduled_event(&snapshot, &day.service_local_date, time, key, now));
                            dirty = true;
                        }
                    }
                    OccurrenceDecision::Disabled => {
                        if existing.as_ref().is_some_and(|event| event.status == EventStatus::Scheduled) {
                            inner.ledger.remove_scheduled(&key);
                            dirty = true;
                        }
                    }
                    OccurrenceDecision::Missed => {
                        let mut event = existing.unwrap_or_else(|| scheduled_event(&snapshot, &day.service_local_date, time, key, now));
                        event.status = EventStatus::Missed;
                        event.updated_at = now;
                        event.reason = Some("More than 60 seconds late; stale adhan was not played".into());
                        inner.ledger.upsert(event);
                        dirty = true;
                    }
                    OccurrenceDecision::Play if claim.is_none() && inner.playback.as_ref().is_none_or(|playback| playback.kind == PlaybackKind::Preview) => {
                        let mut event = existing.unwrap_or_else(|| scheduled_event(&snapshot, &day.service_local_date, time, key, now));
                        event.status = EventStatus::Playing;
                        event.updated_at = now;
                        event.last_attempt_at = Some(now);
                        event.playback_started_at = Some(now);
                        event.reason = None;
                        claim = Some((event, inner.settings.audio.app_volume as f32));
                    }
                    OccurrenceDecision::Play => {}
                }
            }
        }

        if let Some((event, volume)) = claim {
            let key = event.occurrence_key.clone();
            let prayer = event.prayer.clone();
            inner.ledger.upsert(event);
            if let Err(error) = save_ledger(&self.ledger_path, &mut inner.ledger) {
                inner.dispatch_blocked = true;
                inner.runtime_error = Some(error);
            } else {
                self.stop_playback_only(&mut inner);
                match open_playback(volume) {
                    Ok((stream, sink)) => {
                        inner.playback = Some(Playback {
                            kind: PlaybackKind::Scheduled,
                            prayer: Some(prayer),
                            occurrence_key: Some(key),
                            _stream: stream,
                            sink,
                        });
                        inner.runtime_error = None;
                    }
                    Err(error) => {
                        if let Some(event) = inner.ledger.events.iter_mut().find(|event| event.occurrence_key == key) {
                            event.status = EventStatus::Failed;
                            event.updated_at = now;
                            event.reason = Some(error.clone());
                        }
                        inner.runtime_error = Some(format!("Scheduled adhan could not play: {error}"));
                        if let Err(save_error) = save_ledger(&self.ledger_path, &mut inner.ledger) {
                            inner.dispatch_blocked = true;
                            inner.runtime_error = Some(save_error);
                        }
                    }
                }
            }
            inner.published_status = None;
        } else if dirty {
            if let Err(error) = save_ledger(&self.ledger_path, &mut inner.ledger) {
                inner.dispatch_blocked = true;
                inner.runtime_error = Some(error);
            }
            inner.published_status = None;
        }
        self.publish_locked(&mut inner);
    }

    fn publish(&self) {
        let mut inner = self.lock();
        inner.published_status = None;
        self.publish_locked(&mut inner);
    }

    fn publish_locked(&self, inner: &mut Inner) {
        let status = status_for(inner, now_ms());
        if inner.published_status.as_ref() == Some(&status) { return; }
        inner.published_status = Some(status.clone());
        #[cfg(not(test))]
        if let Some(app) = &self.app {
            // Reconcile runs on the scheduler thread. Emitting events and replacing the
            // Win32 tray menu must be dispatched to the UI thread without holding its lock.
            let dispatcher = app.clone();
            let app_handle = app.clone();
            let settings = inner.settings.clone();
            let _ = dispatcher.run_on_main_thread(move || {
                let _ = app_handle.emit("noor:audio-changed", status.clone());
                sync_tray(&app_handle, &settings, &status);
            });
        }
    }
}

fn scheduled_event(
    snapshot: &PrayerScheduleSnapshot,
    service_local_date: &str,
    time: &crate::scheduler::PrayerTimeEntry,
    key: String,
    now: i64,
) -> PrayerEvent {
    PrayerEvent {
        occurrence_key: key,
        location_profile_id: snapshot.location_profile_id.clone(),
        service_local_date: service_local_date.into(),
        prayer: time.prayer.clone(),
        scheduled_instant: time.effective_instant.clone(),
        revision: snapshot.revision.clone(),
        status: EventStatus::Scheduled,
        updated_at: now,
        last_attempt_at: None,
        playback_started_at: None,
        reason: None,
    }
}

fn status_for(inner: &Inner, now: i64) -> AudioStatus {
    let next_trigger = if inner.settings.audio.master_enabled {
        inner.schedule.as_ref().and_then(|snapshot| {
            snapshot.days.iter().flat_map(|day| day.times.iter().map(move |time| (day, time)))
                .filter(|(day, time)| {
                    let key = occurrence_key(&snapshot.location_profile_id, &day.service_local_date, &time.prayer);
                    let handled = inner.ledger.get(&key).is_some_and(|event| event.status.is_handled());
                    !handled && prayer_enabled(&inner.settings, &time.prayer)
                        && parse_instant_ms(&time.effective_instant).is_ok_and(|instant| instant > now)
                })
                .min_by_key(|(_, time)| parse_instant_ms(&time.effective_instant).unwrap_or(i64::MAX))
                .map(|(day, time)| NextTrigger {
                    occurrence_key: occurrence_key(&snapshot.location_profile_id, &day.service_local_date, &time.prayer),
                    prayer: time.prayer.clone(),
                    effective_instant: time.effective_instant.clone(),
                    service_local_date: day.service_local_date.clone(),
                })
        })
    } else { None };
    AudioStatus {
        playback_state: if inner.runtime_error.is_some() && inner.playback.is_none() { "failed".into() }
            else if inner.playback.is_some() { "playing".into() } else { "idle".into() },
        source: inner.playback.as_ref().map(|playback| playback.kind),
        prayer: inner.playback.as_ref().and_then(|playback| playback.prayer.clone()),
        message: inner.runtime_error.clone(),
        schedule_ready: inner.schedule.is_some(),
        schedule_revision: inner.schedule.as_ref().map(|schedule| schedule.revision.clone()),
        next_trigger,
        last_event: inner.ledger.last_event().cloned(),
    }
}

#[cfg(not(test))]
fn sync_tray(app: &AppHandle, settings: &AppSettings, status: &AudioStatus) {
    let Some(tray) = app.tray_by_id("noor-tray") else { return; };
    let items = (
        MenuItem::with_id(app, "open", "Open Dashboard", true, None::<&str>),
        MenuItem::with_id(app, "toggle-widget", if settings.widget.shown { "Hide Widget" } else { "Show Widget" }, true, None::<&str>),
        MenuItem::with_id(app, "toggle-mute", if settings.audio.master_enabled { "Mute Adhan" } else { "Unmute Adhan" }, true, None::<&str>),
        MenuItem::with_id(app, "stop-audio", "Stop Audio", status.playback_state == "playing", None::<&str>),
        MenuItem::with_id(app, "quit", "Quit Noor", true, None::<&str>),
    );
    if let (Ok(open), Ok(toggle), Ok(mute), Ok(stop), Ok(quit)) = items {
        if let Ok(menu) = Menu::with_items(app, &[&open, &toggle, &mute, &stop, &quit]) { let _ = tray.set_menu(Some(menu)); }
    }
}

fn open_playback(volume: f32) -> Result<(OutputStream, Sink), String> {
    let decoder = Decoder::new(Cursor::new(BUNDLED_AUDIO)).map_err(|error| format!("The bundled recitation is invalid: {error}"))?;
    let stream = OutputStreamBuilder::open_default_stream().map_err(|error| format!("The system default audio output is unavailable: {error}"))?;
    let sink = Sink::connect_new(stream.mixer());
    sink.set_volume(volume.clamp(0.0, 1.0));
    sink.append(decoder);
    sink.play();
    Ok((stream, sink))
}

pub fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis().min(i64::MAX as u128) as i64
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::scheduler::{load_ledger, method_signature, PrayerDaySchedule, PrayerTimeEntry};

    fn test_settings() -> AppSettings {
        let mut settings = AppSettings::default();
        settings.location = Some(crate::settings::LocationProfile {
            id: "wuhan-cn".into(), label: "Wuhan".into(), city: Some("Wuhan".into()), region: None, country: None,
            latitude: 30.5928, longitude: 114.3055, time_zone: "Asia/Shanghai".into(), source: "manual_city".into(),
            updated_at: "2026-11-11T00:00:00.000Z".into(),
        });
        settings.audio.master_enabled = true;
        settings.audio.per_prayer_enabled.fajr = true;
        settings.audio.per_prayer_enabled.dhuhr = true;
        settings
    }

    fn test_snapshot(settings: &AppSettings) -> PrayerScheduleSnapshot {
        let signature = method_signature(&settings.prayer);
        let entry = |prayer: &str, instant: &str| PrayerTimeEntry {
            prayer: prayer.into(), base_instant: instant.into(), effective_instant: instant.into(), offset_minutes: 0,
        };
        PrayerScheduleSnapshot {
            service_local_date: "2026-11-11".into(), location_profile_id: "wuhan-cn".into(), time_zone: "Asia/Shanghai".into(),
            revision: format!("wuhan-cn|2026-11-11T00:00:00.000Z|{signature}"), method_signature: signature,
            calculated_at: "2026-11-10T00:00:00Z".into(),
            days: vec![PrayerDaySchedule { service_local_date: "2026-11-11".into(), times: vec![
                entry("Fajr", "2026-11-11T00:00:00Z"), entry("Dhuhr", "2026-11-11T05:00:00Z"),
                entry("Asr", "2026-11-11T08:00:00Z"), entry("Maghrib", "2026-11-11T10:00:00Z"),
                entry("Isha", "2026-11-11T11:30:00Z"),
            ]}],
        }
    }

    #[test]
    fn bundled_recitation_decodes_and_corrupt_audio_is_controlled() {
        let mut decoder = Decoder::new(Cursor::new(BUNDLED_AUDIO)).expect("bundled WAV must decode");
        assert!(decoder.next().is_some());
        assert!(Decoder::new(Cursor::new(&b"not an audio stream"[..])).is_err());
    }

    #[test]
    fn scheduled_playback_preempts_preview_and_stop_and_mute_are_durable() {
        let directory = tempfile::tempdir().unwrap();
        let ledger_path = directory.path().join("events.json");
        let settings = test_settings();
        let coordinator = Coordinator::new_for_test(settings.clone(), ledger_path.clone());
        coordinator.replace_schedule(test_snapshot(&settings)).unwrap();
        let fajr = parse_instant_ms("2026-11-11T00:00:00Z").unwrap();

        coordinator.preview(Some("Fajr".into())).unwrap();
        assert_eq!(coordinator.status().source, Some(PlaybackKind::Preview));
        coordinator.reconcile(fajr);
        assert_eq!(coordinator.status().source, Some(PlaybackKind::Scheduled));
        assert_eq!(coordinator.status().prayer.as_deref(), Some("Fajr"));
        assert_eq!(load_ledger(&ledger_path).unwrap().get("wuhan-cn|2026-11-11|Fajr").unwrap().status, EventStatus::Playing);
        coordinator.reconcile(fajr + 100);
        assert_eq!(coordinator.status().source, Some(PlaybackKind::Scheduled));

        coordinator.stop().unwrap();
        assert_eq!(coordinator.status().playback_state, "idle");
        assert_eq!(load_ledger(&ledger_path).unwrap().get("wuhan-cn|2026-11-11|Fajr").unwrap().status, EventStatus::Stopped);
        coordinator.reconcile(fajr + 200);
        assert_eq!(coordinator.status().playback_state, "idle");

        let dhuhr = parse_instant_ms("2026-11-11T05:00:00Z").unwrap();
        coordinator.reconcile(dhuhr);
        assert_eq!(coordinator.status().prayer.as_deref(), Some("Dhuhr"));
        let mut muted = settings;
        muted.audio.master_enabled = false;
        coordinator.update_settings(muted.clone()).unwrap();
        assert_eq!(coordinator.status().playback_state, "idle");
        assert_eq!(load_ledger(&ledger_path).unwrap().get("wuhan-cn|2026-11-11|Dhuhr").unwrap().status, EventStatus::Stopped);
        coordinator.reconcile(dhuhr + 200);
        assert_eq!(coordinator.status().playback_state, "idle");

        coordinator.preview(None).unwrap();
        coordinator.stop().unwrap();
        assert_eq!(load_ledger(&ledger_path).unwrap().last_event().unwrap().prayer, "Dhuhr");
    }

    #[test]
    fn clearing_history_preserves_current_deduplication_outcomes() {
        let directory = tempfile::tempdir().unwrap();
        let ledger_path = directory.path().join("events.json");
        let settings = test_settings();
        let coordinator = Coordinator::new_for_test(settings.clone(), ledger_path.clone());
        let snapshot = test_snapshot(&settings);
        coordinator.replace_schedule(snapshot.clone()).unwrap();
        {
            let mut inner = coordinator.lock();
            let day = &snapshot.days[0];
            let mut current = scheduled_event(&snapshot, &day.service_local_date, &day.times[0], "wuhan-cn|2026-11-11|Fajr".into(), 1);
            current.status = EventStatus::Stopped;
            let mut old = current.clone();
            old.occurrence_key = "wuhan-cn|2026-11-01|Fajr".into();
            old.service_local_date = "2026-11-01".into();
            let mut scheduled = scheduled_event(&snapshot, &day.service_local_date, &day.times[1], "wuhan-cn|2026-11-11|Dhuhr".into(), 2);
            scheduled.status = EventStatus::Scheduled;
            inner.ledger.upsert(current);
            inner.ledger.upsert(old);
            inner.ledger.upsert(scheduled);
            save_ledger(&coordinator.ledger_path, &mut inner.ledger).unwrap();
        }

        assert_eq!(coordinator.clear_diagnostic_history().unwrap(), 2);
        let ledger = load_ledger(&ledger_path).unwrap();
        assert_eq!(ledger.events.len(), 1);
        assert_eq!(ledger.events[0].occurrence_key, "wuhan-cn|2026-11-11|Fajr");
        assert_eq!(ledger.events[0].status, EventStatus::Stopped);
    }
}
