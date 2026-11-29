//! Taskbar Reminder: a short, verified Quran excerpt drawn directly on the
//! Windows taskbar by a borderless, per-pixel-alpha overlay window.

pub mod catalog;
#[cfg(windows)]
pub mod controller;
pub mod i18n;
pub mod layout;
pub mod localtime;
pub mod monitors;
pub mod playlist;
pub mod schedule;
#[cfg(windows)]
pub mod overlay;
#[cfg(windows)]
pub mod watcher;
