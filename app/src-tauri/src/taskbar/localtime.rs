//! Local calendar helpers for the reminder's schedule and "once a day" mode.
//! The calendar maths are pure (they take a UTC offset) so they can be tested;
//! `local` asks Windows for the PC's offset at that moment.

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Local {
    /// Days since 1970-01-01 in local time.
    pub day_number: i64,
    /// 0 = Sunday .. 6 = Saturday.
    pub weekday: usize,
    pub second_of_day: u32,
}

impl Local {
    pub fn minute_of_day(&self) -> u32 { self.second_of_day / 60 }
}

/// Calendar position of `epoch_secs` for a zone `offset_secs` ahead of UTC.
pub fn civil(epoch_secs: i64, offset_secs: i64) -> Local {
    let shifted = epoch_secs + offset_secs;
    let day_number = shifted.div_euclid(86_400);
    let second_of_day = shifted.rem_euclid(86_400) as u32;
    // 1970-01-01 was a Thursday.
    let weekday = (day_number + 4).rem_euclid(7) as usize;
    Local { day_number, weekday, second_of_day }
}

/// Year, month and day for a day number (days since 1970-01-01).
pub fn ymd(day_number: i64) -> (i32, u32, u32) {
    let z = day_number + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = (yoe + era * 400 + i64::from(month <= 2)) as i32;
    (year, month, day)
}

/// Seconds from `epoch_secs` until the next local midnight.
pub fn seconds_until_midnight(local: &Local) -> u64 { 86_400 - local.second_of_day as u64 }

/// The PC's current offset from UTC at `epoch_secs`.
#[cfg(windows)]
pub fn pc_offset_secs(epoch_secs: i64) -> i64 {
    use windows::Win32::Foundation::{FILETIME, SYSTEMTIME};
    use windows::Win32::System::Time::{FileTimeToSystemTime, SystemTimeToFileTime, SystemTimeToTzSpecificLocalTime};
    const UNIX_TO_FILETIME_SECS: i64 = 11_644_473_600;
    let ticks = ((epoch_secs + UNIX_TO_FILETIME_SECS).max(0) as u64) * 10_000_000;
    let file_time = FILETIME { dwLowDateTime: ticks as u32, dwHighDateTime: (ticks >> 32) as u32 };
    unsafe {
        let mut utc = SYSTEMTIME::default();
        let mut local = SYSTEMTIME::default();
        if FileTimeToSystemTime(&file_time, &mut utc).is_err() { return 0 }
        if SystemTimeToTzSpecificLocalTime(None, &utc, &mut local).is_err() { return 0 }
        let mut back = FILETIME::default();
        if SystemTimeToFileTime(&local, &mut back).is_err() { return 0 }
        let local_ticks = ((back.dwHighDateTime as u64) << 32) | back.dwLowDateTime as u64;
        ((local_ticks as i128 - ticks as i128) / 10_000_000) as i64
    }
}

#[cfg(not(windows))]
pub fn pc_offset_secs(_epoch_secs: i64) -> i64 { 0 }

pub fn local(epoch_secs: i64) -> Local { civil(epoch_secs, pc_offset_secs(epoch_secs)) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn calendar_position_follows_the_zone_offset() {
        // 2026-11-29 (a Sunday) 18:30:00 UTC.
        let utc = 1_795_977_000;
        let london = civil(utc, 0);
        assert_eq!(london.weekday, 0);
        assert_eq!(london.minute_of_day(), 18 * 60 + 30);
        // In UTC+8 it is already Monday 02:30.
        let wuhan = civil(utc, 8 * 3600);
        assert_eq!(wuhan.weekday, 1);
        assert_eq!(wuhan.minute_of_day(), 2 * 60 + 30);
        assert_eq!(wuhan.day_number, london.day_number + 1);
    }

    #[test]
    fn day_numbers_convert_to_dates() {
        assert_eq!(ymd(0), (1970, 1, 1));
        assert_eq!(ymd(civil(1_795_977_000, 0).day_number), (2026, 11, 29));
        assert_eq!(ymd(19_782), (2024, 2, 29));
    }

    #[test]
    fn epoch_start_is_a_thursday_and_pre_epoch_works() {
        assert_eq!(civil(0, 0).weekday, 4);
        let before = civil(-1, 0);
        assert_eq!(before.weekday, 3);
        assert_eq!(before.second_of_day, 86_399);
        assert_eq!(seconds_until_midnight(&before), 1);
    }
}
