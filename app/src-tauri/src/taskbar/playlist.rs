//! Resolves the user's ordered reminder list into what the taskbar shows.
//! Bundled verses come from the verified catalog; custom entries are the
//! user's own words, shown exactly as typed and never labelled as Quran,
//! hadith or a scholar's saying.

use super::catalog::{Catalog, Shown, Verse};
use crate::settings::{ReminderItem, TaskbarReminderSettings, ITEM_CUSTOM, ITEM_VERSE};
use serde::Serialize;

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
    pub fn is_custom(&self) -> bool { self.verse.is_none() }

    pub fn shown(&self, language: &str) -> Shown {
        match self.verse {
            Some(verse) => verse.shown(language),
            None => {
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
    }
}

fn resolve<'a>(item: &'a ReminderItem, catalog: &'a Catalog) -> Option<Resolved<'a>> {
    match item.kind.as_str() {
        ITEM_VERSE => catalog.find(&item.id).map(|verse| Resolved { item, verse: Some(verse) }),
        ITEM_CUSTOM if !item.text.trim().is_empty() => Some(Resolved { item, verse: None }),
        _ => None,
    }
}

/// Enabled, resolvable entries in the user's order.
pub fn active<'a>(reminder: &'a TaskbarReminderSettings, catalog: &'a Catalog) -> Vec<Resolved<'a>> {
    reminder.items.iter().filter(|item| item.enabled).filter_map(|item| resolve(item, catalog)).collect()
}

/// The entry for the saved id, or the first active entry if it is gone or disabled.
pub fn current<'a>(reminder: &'a TaskbarReminderSettings, catalog: &'a Catalog) -> Option<Resolved<'a>> {
    let list = active(reminder, catalog);
    list.iter().find(|entry| entry.item.id == reminder.current_item_id).copied().or_else(|| list.first().copied())
}

/// The id that follows `id`, wrapping around. None when nothing is active.
pub fn next_id(reminder: &TaskbarReminderSettings, catalog: &Catalog, id: &str) -> Option<String> {
    let list = active(reminder, catalog);
    if list.is_empty() { return None }
    let next = match list.iter().position(|entry| entry.item.id == id) {
        Some(index) => list[(index + 1) % list.len()],
        None => list[0],
    };
    Some(next.item.id.clone())
}

/// Plain data for the detail card and the settings preview.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ReminderView {
    pub id: String,
    /// "verse" or "custom".
    pub kind: String,
    /// What the taskbar line shows.
    pub text: String,
    pub rtl: bool,
    pub reference: String,
    pub is_excerpt: bool,
    pub verse: Option<VerseView>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct VerseView {
    pub id: String,
    pub arabic: String,
    pub meaning_bn: Option<String>,
}

pub fn view(reminder: &TaskbarReminderSettings, catalog: &Catalog) -> Option<ReminderView> {
    let entry = current(reminder, catalog)?;
    let shown = entry.shown(&reminder.language);
    Some(ReminderView {
        id: entry.item.id.clone(),
        kind: if entry.is_custom() { ITEM_CUSTOM } else { ITEM_VERSE }.to_string(),
        text: shown.text,
        rtl: shown.rtl,
        reference: shown.reference,
        is_excerpt: shown.is_excerpt,
        verse: entry.verse.map(|verse| VerseView { id: verse.id.clone(), arabic: verse.arabic_display().to_string(), meaning_bn: verse.meaning_bn.clone() }),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn custom(id: &str, text: &str, label: &str, enabled: bool) -> ReminderItem {
        ReminderItem { id: id.into(), kind: ITEM_CUSTOM.into(), text: text.into(), label: label.into(), enabled }
    }
    fn reminder(items: Vec<ReminderItem>) -> TaskbarReminderSettings {
        TaskbarReminderSettings { items, ..TaskbarReminderSettings::default() }
    }

    #[test]
    fn user_order_is_the_rotation_order_and_custom_text_is_verbatim() {
        let catalog = Catalog::bundled();
        let r = reminder(vec![custom("c-1", "  আজ একটু বেশি ধৈর্য  ", "", true), ReminderItem::verse("94-5"), custom("c-2", "Drink water", "— me", true)]);
        let order: Vec<_> = active(&r, catalog).iter().map(|e| e.item.id.clone()).collect();
        assert_eq!(order, ["c-1", "94-5", "c-2"]);
        assert_eq!(next_id(&r, catalog, "c-1").as_deref(), Some("94-5"));
        assert_eq!(next_id(&r, catalog, "c-2").as_deref(), Some("c-1"), "wraps to the start");
        let shown = active(&r, catalog)[0].shown("bn");
        assert_eq!(shown.text, "আজ একটু বেশি ধৈর্য");
        assert_eq!(shown.reference, "", "no small line unless the user wrote one");
        assert!(!shown.is_excerpt && !shown.rtl);
        assert_eq!(active(&r, catalog)[2].shown("bn").reference, "— me");
    }

    #[test]
    fn custom_text_is_never_presented_as_a_verse() {
        let catalog = Catalog::bundled();
        let r = reminder(vec![custom("c-1", "Some quote", "", true)]);
        let view = view(&r, catalog).unwrap();
        assert_eq!(view.kind, "custom");
        assert!(view.verse.is_none());
        assert!(view.reference.is_empty());
    }

    #[test]
    fn disabled_unknown_and_empty_entries_are_skipped() {
        let catalog = Catalog::bundled();
        let r = TaskbarReminderSettings {
            current_item_id: "c-off".into(),
            items: vec![custom("c-off", "hidden", "", false), ReminderItem::verse("999-1"), custom("c-blank", "  ", "", true), custom("c-ok", "visible", "", true)],
            ..TaskbarReminderSettings::default()
        };
        assert_eq!(active(&r, catalog).len(), 1);
        assert_eq!(current(&r, catalog).unwrap().item.id, "c-ok", "a disabled current item falls back to the first active one");
        assert_eq!(next_id(&r, catalog, "c-ok").as_deref(), Some("c-ok"));
    }

    #[test]
    fn an_empty_or_fully_disabled_list_shows_nothing() {
        let catalog = Catalog::bundled();
        assert!(view(&reminder(vec![]), catalog).is_none());
        assert!(view(&reminder(vec![custom("c-1", "x", "", false)]), catalog).is_none());
        assert!(next_id(&reminder(vec![]), catalog, "").is_none());
    }

    #[test]
    fn default_list_contains_every_bundled_verse() {
        let r = TaskbarReminderSettings::default();
        assert_eq!(active(&r, Catalog::bundled()).len(), Catalog::bundled().verses.len());
        assert_eq!(current(&r, Catalog::bundled()).unwrap().item.id, Catalog::bundled().verses[0].id);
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
        let view = view(&TaskbarReminderSettings::default(), catalog).unwrap();
        assert_eq!(view.kind, "verse");
        let verse = view.verse.unwrap();
        assert!(verse.meaning_bn.is_none());
        assert_eq!(view.text, verse.arabic);
    }
}
