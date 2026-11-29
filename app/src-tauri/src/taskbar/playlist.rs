//! Resolves the user's ordered reminder list into what the taskbar shows.
//! Bundled verses come from the verified catalog; custom entries are the
//! user's own words, shown exactly as typed and never labelled as Quran,
//! hadith or a scholar's saying. The prayer entry is a live countdown.

use super::catalog::{Catalog, Shown, Verse};
use super::i18n;
use crate::settings::{ReminderItem, TaskbarReminderSettings, ITEM_CUSTOM, ITEM_LIBRARY, ITEM_PRAYER, ITEM_VERSE};
use serde::Serialize;
use std::sync::atomic::{AtomicU64, Ordering};

/// The next prayer, from the prayer schedule.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NextPrayer {
    pub name: String,
    pub at_ms: i64,
}

/// Things that change from minute to minute.
#[derive(Debug, Clone, Default)]
pub struct Live {
    pub prayer: Option<NextPrayer>,
    pub now_ms: i64,
}

#[derive(Debug, Clone, Copy)]
pub struct Resolved<'a> {
    pub item: &'a ReminderItem,
    pub verse: Option<&'a Verse>,
}

fn is_arabic_script(c: char) -> bool {
    matches!(c as u32, 0x0600..=0x06FF | 0x0750..=0x077F | 0x08A0..=0x08FF | 0xFB50..=0xFDFF | 0xFE70..=0xFEFF)
}

/// Right-to-left when most letters are Arabic-script (custom text may be any language).
pub fn looks_right_to_left(text: &str) -> bool {
    let (mut arabic, mut letters) = (0usize, 0usize);
    for c in text.chars().filter(|c| c.is_alphabetic()) {
        letters += 1;
        if is_arabic_script(c) { arabic += 1 }
    }
    letters > 0 && arabic * 2 > letters
}

impl<'a> Resolved<'a> {
    pub fn is_custom(&self) -> bool { self.verse.is_none() && self.item.kind == ITEM_CUSTOM }
    pub fn is_prayer(&self) -> bool { self.item.kind == ITEM_PRAYER }

    pub fn shown(&self, language: &str, ui_language: &str, live: &Live) -> Shown {
        if let Some(verse) = self.verse {
            let mut shown = verse.shown(language);
            if !i18n::is_bn(ui_language) { shown.reference = verse.reference_en(); }
            return shown;
        }
        if self.is_prayer() {
            let minutes = live.prayer.as_ref().map(|p| ((p.at_ms - live.now_ms).max(0) + 59_999) / 60_000).unwrap_or(0);
            let name = live.prayer.as_ref().map(|p| p.name.as_str()).unwrap_or("");
            return Shown { text: i18n::prayer_line(ui_language, name, minutes), rtl: false, is_excerpt: false, reference: i18n::next_prayer_label(ui_language).to_string() };
        }
        let label = self.item.label.trim();
        Shown {
            text: self.item.text.trim().to_string(),
            rtl: looks_right_to_left(&self.item.text),
            is_excerpt: false,
            // No small line: the taskbar sets the message larger and alone.
            reference: label.to_string(),
        }
    }
}

fn resolve<'a>(item: &'a ReminderItem, catalog: &'a Catalog, live: &Live) -> Option<Resolved<'a>> {
    match item.kind.as_str() {
        ITEM_VERSE => catalog.find(&item.id).map(|verse| Resolved { item, verse: Some(verse) }),
        ITEM_CUSTOM | ITEM_LIBRARY if !item.text.trim().is_empty() => Some(Resolved { item, verse: None }),
        ITEM_PRAYER if live.prayer.is_some() => Some(Resolved { item, verse: None }),
        _ => None,
    }
}

/// Enabled, resolvable entries in the user's order that may show on a screen
/// known by any of `screen_ids` (its stable id and legacy device name). `None`
/// means "do not filter by screen". With "favourites only" on and at least one
/// starred entry, only starred entries remain.
pub fn active<'a>(reminder: &'a TaskbarReminderSettings, catalog: &'a Catalog, live: &Live, screen_ids: Option<&[&str]>) -> Vec<Resolved<'a>> {
    let mut list: Vec<Resolved<'a>> = reminder.items.iter()
        .filter(|item| item.enabled)
        .filter(|item| match screen_ids {
            None => true,
            Some(ids) => item.screen.is_empty() || ids.iter().any(|id| *id == item.screen),
        })
        .filter_map(|item| resolve(item, catalog, live))
        .collect();
    if reminder.favorites_only && list.iter().any(|entry| entry.item.favorite) {
        list.retain(|entry| entry.item.favorite);
    }
    list
}

/// The entry for `position` (a saved id), or the first active entry if it is gone or disabled.
pub fn current<'a>(reminder: &'a TaskbarReminderSettings, catalog: &'a Catalog, live: &Live, screen_ids: Option<&[&str]>, position: &str) -> Option<Resolved<'a>> {
    let list = active(reminder, catalog, live, screen_ids);
    list.iter().find(|entry| entry.item.id == position).copied().or_else(|| list.first().copied())
}

fn random_below(n: usize) -> usize {
    static COUNTER: AtomicU64 = AtomicU64::new(0x9E37_79B9_7F4A_7C15);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos() as u64).unwrap_or(1);
    let mut x = nanos ^ COUNTER.fetch_add(0x2545_F491_4F6C_DD1D, Ordering::Relaxed);
    x ^= x << 13;
    x ^= x >> 7;
    x ^= x << 17;
    (x % n.max(1) as u64) as usize
}

/// The id that follows `id`: the next in list order (wrapping), or a random
/// different one when `shuffle` is on. None when nothing is active.
pub fn next_id(reminder: &TaskbarReminderSettings, catalog: &Catalog, live: &Live, screen_ids: Option<&[&str]>, id: &str) -> Option<String> {
    let list = active(reminder, catalog, live, screen_ids);
    if list.is_empty() { return None }
    let position = list.iter().position(|entry| entry.item.id == id);
    if reminder.shuffle && list.len() > 1 {
        let others: Vec<&Resolved> = list.iter().filter(|entry| entry.item.id != id).collect();
        return Some(others[random_below(others.len())].item.id.clone());
    }
    let next = match position {
        Some(index) => list[(index + 1) % list.len()],
        None => list[0],
    };
    Some(next.item.id.clone())
}

/// The message for one calendar day in "once a day" mode: the same all day,
/// a different one tomorrow (list order, or a stable pseudo-random pick).
pub fn daily_id(reminder: &TaskbarReminderSettings, catalog: &Catalog, live: &Live, screen_ids: Option<&[&str]>, day_number: i64) -> Option<String> {
    let list = active(reminder, catalog, live, screen_ids);
    if list.is_empty() { return None }
    let index = if reminder.shuffle {
        let mut x = (day_number as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xD1B5_4A32_D192_ED03;
        x ^= x >> 29;
        x = x.wrapping_mul(0xBF58_476D_1CE4_E5B9);
        x ^= x >> 32;
        (x % list.len() as u64) as usize
    } else {
        day_number.rem_euclid(list.len() as i64) as usize
    };
    Some(list[index].item.id.clone())
}

/// Plain data for the detail card and the settings preview.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReminderView {
    pub id: String,
    /// "verse", "custom", "library" or "prayer".
    pub kind: String,
    /// What the taskbar line shows.
    pub text: String,
    pub rtl: bool,
    pub reference: String,
    pub is_excerpt: bool,
    pub favorite: bool,
    /// The monitor this view belongs to.
    pub monitor_id: String,
    pub verse: Option<VerseView>,
    pub prayer: Option<PrayerView>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VerseView {
    pub id: String,
    pub arabic: String,
    pub meaning_bn: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PrayerView {
    pub name: String,
    pub at_ms: i64,
}

pub fn view(reminder: &TaskbarReminderSettings, catalog: &Catalog, live: &Live, screen_ids: Option<&[&str]>, position: &str, monitor_id: &str) -> Option<ReminderView> {
    let entry = current(reminder, catalog, live, screen_ids, position)?;
    let shown = entry.shown(&reminder.language, &reminder.ui_language, live);
    let kind = if entry.is_prayer() { ITEM_PRAYER } else if entry.verse.is_some() { ITEM_VERSE } else if entry.item.kind == ITEM_LIBRARY { ITEM_LIBRARY } else { ITEM_CUSTOM };
    Some(ReminderView {
        id: entry.item.id.clone(),
        kind: kind.to_string(),
        text: shown.text,
        rtl: shown.rtl,
        reference: shown.reference,
        is_excerpt: shown.is_excerpt,
        favorite: entry.item.favorite,
        monitor_id: monitor_id.to_string(),
        verse: entry.verse.map(|verse| VerseView { id: verse.id.clone(), arabic: verse.arabic_display().to_string(), meaning_bn: verse.meaning_bn.clone() }),
        prayer: if entry.is_prayer() { live.prayer.as_ref().map(|p| PrayerView { name: p.name.clone(), at_ms: p.at_ms }) } else { None },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn custom(id: &str, text: &str, label: &str, enabled: bool) -> ReminderItem {
        ReminderItem { id: id.into(), kind: ITEM_CUSTOM.into(), text: text.into(), label: label.into(), enabled, ..ReminderItem::default() }
    }
    fn reminder(items: Vec<ReminderItem>) -> TaskbarReminderSettings {
        TaskbarReminderSettings { items, ..TaskbarReminderSettings::default() }
    }
    fn live() -> Live { Live::default() }
    fn live_with_prayer() -> Live { Live { prayer: Some(NextPrayer { name: "Asr".into(), at_ms: 80 * 60_000 }), now_ms: 0 } }

    #[test]
    fn user_order_is_the_rotation_order_and_custom_text_is_verbatim() {
        let catalog = Catalog::bundled();
        let r = reminder(vec![custom("c-1", "  আজ একটু বেশি ধৈর্য  ", "", true), ReminderItem::verse("94-5"), custom("c-2", "Drink water", "— me", true)]);
        let order: Vec<_> = active(&r, catalog, &live(), None).iter().map(|e| e.item.id.clone()).collect();
        assert_eq!(order, ["c-1", "94-5", "c-2"]);
        assert_eq!(next_id(&r, catalog, &live(), None, "c-1").as_deref(), Some("94-5"));
        assert_eq!(next_id(&r, catalog, &live(), None, "c-2").as_deref(), Some("c-1"), "wraps to the start");
        let shown = active(&r, catalog, &live(), None)[0].shown("bn", "en", &live());
        assert_eq!(shown.text, "আজ একটু বেশি ধৈর্য");
        assert_eq!(shown.reference, "", "no small line unless the user wrote one");
        assert!(!shown.is_excerpt && !shown.rtl);
        assert_eq!(active(&r, catalog, &live(), None)[2].shown("bn", "en", &live()).reference, "— me");
    }

    #[test]
    fn library_items_show_their_text_and_reference_and_report_their_kind() {
        let catalog = Catalog::bundled();
        let id = "0198f0c2-1234-7abc-8def-0123456789ab";
        let item = ReminderItem { id: id.into(), kind: ITEM_LIBRARY.into(), text: "ধৈর্যই সুন্দর।".into(), label: "Sahih al-Bukhari 1".into(), ..ReminderItem::default() };
        let r = reminder(vec![item, custom("c-1", "x", "", true)]);
        let view = view(&r, catalog, &live(), None, id, "m").unwrap();
        assert_eq!(view.kind, "library");
        assert_eq!(view.text, "ধৈর্যই সুন্দর।");
        assert_eq!(view.reference, "Sahih al-Bukhari 1");
        assert!(view.verse.is_none());
        let empty = ReminderItem { id: "e".into(), kind: ITEM_LIBRARY.into(), ..ReminderItem::default() };
        assert!(active(&reminder(vec![empty]), catalog, &live(), None).is_empty(), "an empty library item is skipped");
    }

    #[test]
    fn custom_text_is_never_presented_as_a_verse() {
        let catalog = Catalog::bundled();
        let r = reminder(vec![custom("c-1", "Some quote", "", true)]);
        let view = view(&r, catalog, &live(), None, "", "m").unwrap();
        assert_eq!(view.kind, "custom");
        assert!(view.verse.is_none() && view.prayer.is_none());
        assert!(view.reference.is_empty());
    }

    #[test]
    fn disabled_unknown_and_empty_entries_are_skipped() {
        let catalog = Catalog::bundled();
        let r = TaskbarReminderSettings {
            items: vec![custom("c-off", "hidden", "", false), ReminderItem::verse("999-1"), custom("c-blank", "  ", "", true), custom("c-ok", "visible", "", true)],
            ..TaskbarReminderSettings::default()
        };
        assert_eq!(active(&r, catalog, &live(), None).len(), 1);
        assert_eq!(current(&r, catalog, &live(), None, "c-off").unwrap().item.id, "c-ok", "a disabled current item falls back to the first active one");
        assert_eq!(next_id(&r, catalog, &live(), None, "c-ok").as_deref(), Some("c-ok"));
    }

    #[test]
    fn an_empty_or_fully_disabled_list_shows_nothing() {
        let catalog = Catalog::bundled();
        assert!(view(&reminder(vec![]), catalog, &live(), None, "", "m").is_none());
        assert!(view(&reminder(vec![custom("c-1", "x", "", false)]), catalog, &live(), None, "", "m").is_none());
        assert!(next_id(&reminder(vec![]), catalog, &live(), None, "").is_none());
    }

    #[test]
    fn default_list_contains_every_bundled_verse_and_the_prayer_countdown() {
        let r = TaskbarReminderSettings::default();
        assert_eq!(active(&r, Catalog::bundled(), &live(), None).len(), Catalog::bundled().verses.len(), "no prayer schedule yet, so the countdown is skipped");
        assert_eq!(active(&r, Catalog::bundled(), &live_with_prayer(), None).len(), Catalog::bundled().verses.len() + 1);
        assert_eq!(current(&r, Catalog::bundled(), &live(), None, "").unwrap().item.id, Catalog::bundled().verses[0].id);
    }

    #[test]
    fn right_to_left_is_detected_from_the_text_itself() {
        assert!(looks_right_to_left("الصبر مفتاح الفرج"));
        assert!(!looks_right_to_left("Stay calm"));
        assert!(!looks_right_to_left("ধৈর্য ধরো"));
        assert!(!looks_right_to_left("123 !!"));
        assert!(looks_right_to_left("صبر جميل ok"), "mostly Arabic letters");
    }

    #[test]
    fn verse_view_reports_arabic_and_missing_meaning() {
        let catalog = Catalog::bundled();
        let view = view(&TaskbarReminderSettings::default(), catalog, &live(), None, "", "m").unwrap();
        assert_eq!(view.kind, "verse");
        let verse = view.verse.unwrap();
        assert!(verse.meaning_bn.is_none());
        assert_eq!(view.text, verse.arabic);
    }

    #[test]
    fn verse_reference_follows_the_interface_language() {
        let catalog = Catalog::bundled();
        let mut r = TaskbarReminderSettings::default();
        let english = view(&r, catalog, &live(), None, "94-5", "m").unwrap();
        assert_eq!(english.reference, "Surah Ash-Sharh · 94:5");
        r.ui_language = "bn".into();
        let bengali = view(&r, catalog, &live(), None, "94-5", "m").unwrap();
        assert_eq!(bengali.reference, "সূরা আশ-শারহ · ৯৪:৫");
    }

    #[test]
    fn prayer_entry_is_a_live_countdown() {
        let catalog = Catalog::bundled();
        let r = reminder(vec![ReminderItem::prayer()]);
        let shown = active(&r, catalog, &live_with_prayer(), None)[0].shown("bn", "en", &live_with_prayer());
        assert_eq!(shown.text, "Asr · in 1 h 20 min");
        assert_eq!(shown.reference, "Next prayer");
        let view = view(&r, catalog, &live_with_prayer(), None, "", "m").unwrap();
        assert_eq!(view.kind, "prayer");
        assert_eq!(view.prayer.unwrap().name, "Asr");
    }

    #[test]
    fn favourites_only_keeps_starred_entries_when_there_are_any() {
        let catalog = Catalog::bundled();
        let mut starred = custom("c-2", "two", "", true);
        starred.favorite = true;
        let mut r = reminder(vec![custom("c-1", "one", "", true), starred, custom("c-3", "three", "", true)]);
        r.favorites_only = true;
        assert_eq!(active(&r, catalog, &live(), None).len(), 1);
        r.items[1].favorite = false;
        assert_eq!(active(&r, catalog, &live(), None).len(), 3, "nothing starred: do not hide everything");
    }

    #[test]
    fn items_can_be_limited_to_a_screen() {
        let catalog = Catalog::bundled();
        let mut tied = custom("c-2", "second screen only", "", true);
        tied.screen = "monitor-b".into();
        let r = reminder(vec![custom("c-1", "everywhere", "", true), tied]);
        assert_eq!(active(&r, catalog, &live(), Some(&["monitor-a"])).len(), 1);
        assert_eq!(active(&r, catalog, &live(), Some(&["monitor-b", "\\\\.\\DISPLAY2"])).len(), 2);
        assert_eq!(active(&r, catalog, &live(), None).len(), 2);
    }

    #[test]
    fn shuffle_never_repeats_the_current_message_and_daily_is_stable() {
        let catalog = Catalog::bundled();
        let mut r = reminder(vec![custom("c-1", "a", "", true), custom("c-2", "b", "", true), custom("c-3", "c", "", true)]);
        r.shuffle = true;
        for _ in 0..50 { assert_ne!(next_id(&r, catalog, &live(), None, "c-2").as_deref(), Some("c-2")); }
        assert_eq!(daily_id(&r, catalog, &live(), None, 20_000), daily_id(&r, catalog, &live(), None, 20_000));
        r.shuffle = false;
        let first = daily_id(&r, catalog, &live(), None, 20_000).unwrap();
        let second = daily_id(&r, catalog, &live(), None, 20_001).unwrap();
        assert_ne!(first, second, "a new message the next day");
    }
}
