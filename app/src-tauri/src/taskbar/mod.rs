//! Taskbar Reminder: a short, verified Quran excerpt drawn directly on the
//! Windows taskbar by a borderless, per-pixel-alpha overlay window.

pub mod catalog;
#[cfg(windows)]
pub mod controller;
pub mod layout;
pub mod monitors;
pub mod playlist;
#[cfg(windows)]
pub mod overlay;
#[cfg(windows)]
pub mod watcher;
