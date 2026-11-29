//! A small rolling log file so problems on a user's PC can be diagnosed. A GUI
//! app has no console, so without this a failure leaves no trace.

use crate::taskbar::localtime;
use std::io::Write;
use std::path::PathBuf;
use std::sync::Mutex;

const MAX_BYTES: u64 = 256 * 1024;
static FILE: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Choose the log file (`noor.log` inside `directory`). Safe to call once at startup.
pub fn init(directory: PathBuf) {
    let _ = std::fs::create_dir_all(&directory);
    if let Ok(mut slot) = FILE.lock() { *slot = Some(directory.join("noor.log")); }
}

pub fn path() -> Option<PathBuf> { FILE.lock().ok().and_then(|slot| slot.clone()) }

fn stamp() -> String {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let local = localtime::local(now);
    let (year, month, day) = localtime::ymd(local.day_number);
    let s = local.second_of_day;
    format!("{year:04}-{month:02}-{day:02} {:02}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
}

/// Append one line. Never panics and never blocks the caller on I/O errors.
pub fn log(message: &str) {
    eprintln!("{message}");
    let Some(path) = path() else { return };
    if std::fs::metadata(&path).map(|m| m.len() > MAX_BYTES).unwrap_or(false) {
        let _ = std::fs::rename(&path, path.with_extension("log.1"));
    }
    if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(file, "{} {message}", stamp());
    }
}

#[macro_export]
macro_rules! applog {
    ($($arg:tt)*) => { $crate::applog::log(&format!($($arg)*)) };
}
