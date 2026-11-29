//! Whether the reminder may show at a given local day and time.

use super::localtime::Local;
use crate::settings::ReminderSchedule;

/// True when the schedule is off, or `local` falls inside the chosen days/hours.
/// A window whose start is after its end runs overnight and belongs to the day it
/// started on (Friday 22:00 to 02:00 includes Saturday 01:00 if Friday is chosen).
pub fn allows(schedule: &ReminderSchedule, local: &Local) -> bool {
    if !schedule.enabled { return true }
    let day_on = |weekday: usize| schedule.days.get(weekday).copied().unwrap_or(false);
    let minute = local.minute_of_day();
    let (start, end) = (schedule.start_minute, schedule.end_minute);
    if start == end { return day_on(local.weekday) }
    if start < end {
        return day_on(local.weekday) && minute >= start && minute < end;
    }
    if minute >= start { return day_on(local.weekday) }
    if minute < end { return day_on((local.weekday + 6) % 7) }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(weekday: usize, hour: u32, minute: u32) -> Local {
        Local { day_number: 20_000, weekday, second_of_day: hour * 3600 + minute * 60 }
    }
    fn schedule(days: [bool; 7], start: u32, end: u32) -> ReminderSchedule {
        ReminderSchedule { enabled: true, days: days.to_vec(), start_minute: start, end_minute: end }
    }

    #[test]
    fn disabled_schedule_always_allows() {
        let off = ReminderSchedule { enabled: false, days: vec![false; 7], start_minute: 0, end_minute: 1 };
        assert!(allows(&off, &at(3, 12, 0)));
    }

    #[test]
    fn daytime_window_respects_days_and_hours() {
        let weekdays = schedule([false, true, true, true, true, true, false], 9 * 60, 17 * 60);
        assert!(allows(&weekdays, &at(1, 9, 0)));
        assert!(allows(&weekdays, &at(5, 16, 59)));
        assert!(!allows(&weekdays, &at(5, 17, 0)), "end is exclusive");
        assert!(!allows(&weekdays, &at(1, 8, 59)));
        assert!(!allows(&weekdays, &at(0, 12, 0)), "Sunday is off");
    }

    #[test]
    fn overnight_window_belongs_to_the_day_it_started() {
        let friday_night = schedule([false, false, false, false, false, true, false], 22 * 60, 2 * 60);
        assert!(allows(&friday_night, &at(5, 23, 0)));
        assert!(allows(&friday_night, &at(6, 1, 0)), "Saturday 01:00 is still Friday's window");
        assert!(!allows(&friday_night, &at(6, 23, 0)));
        assert!(!allows(&friday_night, &at(5, 1, 0)), "Friday 01:00 belongs to Thursday's window");
        assert!(!allows(&friday_night, &at(5, 12, 0)));
    }

    #[test]
    fn equal_start_and_end_means_the_whole_day() {
        let all_day = schedule([true; 7], 600, 600);
        assert!(allows(&all_day, &at(2, 3, 0)));
    }
}
