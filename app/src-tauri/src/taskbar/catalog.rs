//! Verified verse catalog. The Arabic text is bundled verbatim from the Tanzil
//! Project (Uthmani, v1.1). Bengali meanings are shown only when an entry in
//! the catalog carries one from a source whose licence permits bundling;
//! Noor never writes its own "translation" or presents unsourced text as an
//! ayah, hadith or scholar's saying.

use serde::{Deserialize, Serialize};

const BUNDLED: &str = include_str!("../../data/taskbar-verses.json");

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ArabicSource {
    pub name: String,
    pub url: String,
    pub notice: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BengaliSource {
    pub name: String,
    pub url: String,
    pub notice: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Verse {
    pub id: String,
    pub surah: u32,
    pub ayah: u32,
    pub surah_name_bn: String,
    #[serde(default)]
    pub surah_name_en: String,
    pub arabic_full: String,
    /// Present only when the taskbar shows part of the ayah.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub arabic_excerpt: Option<String>,
    /// Bengali meaning of the whole ayah or, for excerpts, of the excerpt.
    #[serde(default)]
    pub meaning_bn: Option<String>,
    pub source_url: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Catalog {
    pub catalog_version: u32,
    pub arabic_source: ArabicSource,
    #[serde(default)]
    pub bengali_source: Option<BengaliSource>,
    pub verses: Vec<Verse>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shown {
    pub text: String,
    pub rtl: bool,
    /// True when the text shown is only part of the ayah.
    pub is_excerpt: bool,
    /// "সূরা আশ-শারহ · ৯৪:৫" (plus "· আয়াতের অংশ" for excerpts).
    pub reference: String,
}

impl Verse {
    pub fn arabic_display(&self) -> &str {
        self.arabic_excerpt.as_deref().unwrap_or(&self.arabic_full)
    }
    pub fn is_excerpt(&self) -> bool {
        self.arabic_excerpt.is_some()
    }

    /// "Surah Ash-Sharh · 94:5" (plus "· part of the ayah" for excerpts).
    pub fn reference_en(&self) -> String {
        let name = if self.surah_name_en.is_empty() { self.surah.to_string() } else { self.surah_name_en.clone() };
        let base = format!("Surah {} · {}:{}", name, self.surah, self.ayah);
        if self.is_excerpt() { format!("{base} · part of the ayah") } else { base }
    }

    pub fn reference_bn(&self) -> String {
        let base = format!("সূরা {} · {}:{}", self.surah_name_bn, to_bengali_digits(self.surah), to_bengali_digits(self.ayah));
        if self.is_excerpt() { format!("{base} · আয়াতের অংশ") } else { base }
    }

    /// What the taskbar shows for `language` ("bn" or "ar"). A Bengali request
    /// falls back to the verified Arabic text when no cleared Bengali meaning
    /// is bundled, so the taskbar never shows unsourced wording.
    pub fn shown(&self, language: &str) -> Shown {
        let meaning = if language == "bn" { self.meaning_bn.as_deref() } else { None };
        match meaning {
            Some(text) => Shown { text: text.to_string(), rtl: false, is_excerpt: self.is_excerpt(), reference: self.reference_bn() },
            None => Shown { text: self.arabic_display().to_string(), rtl: true, is_excerpt: self.is_excerpt(), reference: self.reference_bn() },
        }
    }
}

impl Catalog {
    pub fn bundled() -> &'static Catalog {
        static CATALOG: std::sync::OnceLock<Catalog> = std::sync::OnceLock::new();
        CATALOG.get_or_init(|| serde_json::from_str(BUNDLED).expect("bundled verse catalog is valid"))
    }

    pub fn find(&self, id: &str) -> Option<&Verse> {
        self.verses.iter().find(|verse| verse.id == id)
    }

    /// The verse for a saved id; an unknown or empty id resolves to the first verse.
    pub fn resolve(&self, id: &str) -> &Verse {
        self.find(id).unwrap_or(&self.verses[0])
    }

    pub fn next_after(&self, id: &str) -> &Verse {
        let index = self.verses.iter().position(|verse| verse.id == id);
        match index {
            Some(index) => &self.verses[(index + 1) % self.verses.len()],
            None => &self.verses[0],
        }
    }
}

pub fn to_bengali_digits(value: u32) -> String {
    value.to_string().chars().map(|c| match c {
        '0'..='9' => char::from_u32('০' as u32 + (c as u32 - '0' as u32)).unwrap_or(c),
        other => other,
    }).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_catalog_is_valid_and_small() {
        let catalog = Catalog::bundled();
        assert!((5..=12).contains(&catalog.verses.len()));
        let mut ids: Vec<_> = catalog.verses.iter().map(|v| v.id.as_str()).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), catalog.verses.len(), "verse ids are unique");
    }

    #[test]
    fn every_excerpt_is_a_verbatim_part_of_its_full_ayah() {
        for verse in &Catalog::bundled().verses {
            assert!(!verse.arabic_full.trim().is_empty());
            if let Some(excerpt) = &verse.arabic_excerpt {
                assert!(verse.arabic_full.contains(excerpt.as_str()), "{} excerpt is not verbatim", verse.id);
                assert_ne!(excerpt, &verse.arabic_full, "{} excerpt equals the full ayah", verse.id);
            }
            assert_eq!(verse.id, format!("{}-{}", verse.surah, verse.ayah));
            assert_eq!(verse.source_url, format!("https://quran.com/{}/{}", verse.surah, verse.ayah));
        }
    }

    #[test]
    fn excerpts_are_labelled_in_the_reference() {
        let catalog = Catalog::bundled();
        let partial = catalog.verses.iter().find(|v| v.is_excerpt()).expect("an excerpt exists");
        assert!(partial.reference_bn().contains("আয়াতের অংশ"));
        let whole = catalog.verses.iter().find(|v| !v.is_excerpt()).unwrap();
        assert!(!whole.reference_bn().contains("আয়াতের অংশ"));
        assert_eq!(catalog.resolve("94-5").reference_bn(), "সূরা আশ-শারহ · ৯৪:৫");
    }

    #[test]
    fn bengali_request_never_invents_a_meaning() {
        let catalog = Catalog::bundled();
        for verse in &catalog.verses {
            let shown = verse.shown("bn");
            match &verse.meaning_bn {
                Some(meaning) => assert_eq!(&shown.text, meaning),
                None => { assert_eq!(shown.text, verse.arabic_display()); assert!(shown.rtl); }
            }
        }
        // A bundled Bengali meaning requires a recorded, licence-cleared source.
        if catalog.verses.iter().any(|v| v.meaning_bn.is_some()) {
            assert!(catalog.bengali_source.is_some());
        }
    }

    #[test]
    fn rotation_wraps_and_unknown_ids_recover() {
        let catalog = Catalog::bundled();
        let last = &catalog.verses[catalog.verses.len() - 1].id;
        assert_eq!(catalog.next_after(last).id, catalog.verses[0].id);
        assert_eq!(catalog.next_after("missing").id, catalog.verses[0].id);
        assert_eq!(catalog.resolve("").id, catalog.verses[0].id);
    }

    #[test]
    fn digits_are_bengali() {
        assert_eq!(to_bengali_digits(286), "২৮৬");
    }
}
