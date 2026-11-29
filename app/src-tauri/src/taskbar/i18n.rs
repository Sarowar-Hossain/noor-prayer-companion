//! Native strings for the reminder (overlay menu and the next-prayer line), in
//! the same two languages as the dashboard page: English and Bengali.

use super::catalog::to_bengali_digits;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MenuLabels {
    pub next: String,
    pub pause: String,
    pub resume: String,
    pub snooze_hour: String,
    pub snooze_today: String,
    pub favorite_on: String,
    pub favorite_off: String,
    pub remove: String,
    pub change_every: String,
    pub settings: String,
    pub hide: String,
    pub intervals: Vec<(u32, String)>,
}

pub fn is_bn(language: &str) -> bool { language == "bn" }

pub fn interval_label(language: &str, minutes: u32) -> String {
    let bn = is_bn(language);
    match (minutes, bn) {
        (0, false) => "Manually only".into(),
        (0, true) => "শুধু নিজে বদলালে".into(),
        (15, false) => "Every 15 minutes".into(),
        (15, true) => "প্রতি ১৫ মিনিটে".into(),
        (30, false) => "Every 30 minutes".into(),
        (30, true) => "প্রতি ৩০ মিনিটে".into(),
        (60, false) => "Every hour".into(),
        (60, true) => "প্রতি ঘণ্টায়".into(),
        (120, false) => "Every 2 hours".into(),
        (120, true) => "প্রতি ২ ঘণ্টায়".into(),
        (240, false) => "Every 4 hours".into(),
        (240, true) => "প্রতি ৪ ঘণ্টায়".into(),
        (_, false) => "Once a day".into(),
        (_, true) => "দিনে একবার".into(),
    }
}

pub fn menu_labels(language: &str) -> MenuLabels {
    let bn = is_bn(language);
    let pick = |en: &str, bn_text: &str| if bn { bn_text.to_string() } else { en.to_string() };
    MenuLabels {
        next: pick("Next message", "পরের বাণী"),
        pause: pick("Pause changes", "বদলানো থামাও"),
        resume: pick("Resume changes", "আবার বদলাতে দাও"),
        snooze_hour: pick("Hide for 1 hour", "১ ঘণ্টা লুকাও"),
        snooze_today: pick("Hide for today", "আজকের জন্য লুকাও"),
        favorite_on: pick("Add to favourites", "প্রিয়তে রাখো"),
        favorite_off: pick("Remove from favourites", "প্রিয় থেকে সরাও"),
        remove: pick("Don't show this again", "এটি আর দেখিও না"),
        change_every: pick("Change message", "বার্তা বদলানো"),
        settings: pick("Reminder settings…", "রিমাইন্ডার সেটিংস…"),
        hide: pick("Turn reminder off", "রিমাইন্ডার বন্ধ করো"),
        intervals: [0u32, 15, 30, 60, 120, 240, 1440].into_iter().map(|m| (m, interval_label(language, m))).collect(),
    }
}

pub fn paused_prefix(language: &str) -> &'static str { if is_bn(language) { "⏸ বিরতি" } else { "⏸ Paused" } }

pub fn tray_toggle_label(language: &str, shown: bool) -> &'static str {
    match (is_bn(language), shown) {
        (false, true) => "Hide Taskbar Reminder",
        (false, false) => "Show Taskbar Reminder",
        (true, true) => "টাস্কবার রিমাইন্ডার লুকাও",
        (true, false) => "টাস্কবার রিমাইন্ডার দেখাও",
    }
}

pub fn prayer_name(language: &str, prayer: &str) -> String {
    if is_bn(language) {
        match prayer { "Fajr" => "ফজর", "Dhuhr" => "যোহর", "Asr" => "আসর", "Maghrib" => "মাগরিব", "Isha" => "ইশা", other => other }.to_string()
    } else {
        prayer.to_string()
    }
}

pub fn next_prayer_label(language: &str) -> &'static str { if is_bn(language) { "পরের নামাজ" } else { "Next prayer" } }

/// "Asr · in 1 h 20 min" or "আসর · ১ ঘণ্টা ২০ মিনিট বাকি".
pub fn prayer_line(language: &str, prayer: &str, minutes_left: i64) -> String {
    let name = prayer_name(language, prayer);
    let minutes = minutes_left.max(0);
    let (hours, rest) = (minutes / 60, minutes % 60);
    if is_bn(language) {
        if minutes == 0 { return format!("{name} · এখনই") }
        let mut parts = Vec::new();
        if hours > 0 { parts.push(format!("{} ঘণ্টা", to_bengali_digits(hours as u32))) }
        if rest > 0 { parts.push(format!("{} মিনিট", to_bengali_digits(rest as u32))) }
        format!("{name} · {} বাকি", parts.join(" "))
    } else {
        if minutes == 0 { return format!("{name} · now") }
        let mut parts = Vec::new();
        if hours > 0 { parts.push(format!("{hours} h")) }
        if rest > 0 { parts.push(format!("{rest} min")) }
        format!("{name} · in {}", parts.join(" "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prayer_line_is_localised() {
        assert_eq!(prayer_line("en", "Asr", 80), "Asr · in 1 h 20 min");
        assert_eq!(prayer_line("en", "Fajr", 45), "Fajr · in 45 min");
        assert_eq!(prayer_line("en", "Isha", 120), "Isha · in 2 h");
        assert_eq!(prayer_line("en", "Dhuhr", 0), "Dhuhr · now");
        assert_eq!(prayer_line("bn", "Asr", 80), "আসর · ১ ঘণ্টা ২০ মিনিট বাকি");
        assert_eq!(prayer_line("bn", "Maghrib", 5), "মাগরিব · ৫ মিনিট বাকি");
        assert_eq!(prayer_line("bn", "Fajr", 0), "ফজর · এখনই");
    }

    #[test]
    fn every_menu_label_exists_in_both_languages() {
        for language in ["en", "bn"] {
            let labels = menu_labels(language);
            assert!(!labels.next.is_empty() && !labels.hide.is_empty() && !labels.settings.is_empty());
            assert_eq!(labels.intervals.len(), 7);
        }
        assert_ne!(menu_labels("en").next, menu_labels("bn").next);
    }
}
