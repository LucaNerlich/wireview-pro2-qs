//! Complete status reading across the hwmon and SNI sources.
//!
//! One module owns source precedence, the app-running overlay, the tri-state
//! unavailable outcome, and reconnecting the SNI connection, so the one-shot
//! `status` path and the streaming `watch` path cannot drift apart.

use crate::{
    app, hwmon, sni,
    status::{Reading, Status},
};

/// Reads complete status snapshots, preferring the hwmon chip when present.
#[derive(Debug)]
pub struct StatusReader {
    watcher: Option<sni::SniWatcher>,
    needs_reconnect: bool,
    app_running: bool,
}

impl Default for StatusReader {
    fn default() -> Self {
        Self::new()
    }
}

impl StatusReader {
    /// Creates a reader and opens the session-bus connection it will use.
    pub fn new() -> Self {
        let mut reader = Self {
            watcher: None,
            needs_reconnect: false,
            app_running: false,
        };
        reader.connect();
        reader
    }

    fn connect(&mut self) {
        self.watcher = sni::session().ok().map(sni::SniWatcher::new);
    }

    fn reconnect(&mut self) {
        if let Some(old) = self.watcher.take() {
            let _ = old.into_connection().close();
        }
        self.connect();
    }

    /// Reads one complete status. Every returned status carries the current
    /// app-running fact; unavailable means the bus failed and the caller should
    /// hold its last known status.
    pub fn read(&mut self) -> Reading {
        if self.needs_reconnect {
            self.needs_reconnect = false;
            self.reconnect();
        }

        let app_running = app::is_running();
        self.app_running = app_running;
        if let Some(sensors) = hwmon::discover() {
            if reconnect_after(self.watcher.is_some(), None) {
                self.needs_reconnect = true;
            }
            return combine(Some(&sensors), None, app_running);
        }

        let reading = self.watcher.as_mut().map(|watcher| watcher.read_status());
        if reconnect_after(self.watcher.is_some(), reading.as_ref()) {
            self.needs_reconnect = true;
        }
        combine(None, reading, app_running)
    }

    /// One-shot complete status: an unavailable bus collapses to off while
    /// still carrying the app-running fact from the same read.
    pub fn read_complete(&mut self) -> Status {
        let reading = self.read();
        complete_status(reading, self.app_running)
    }
}

fn reconnect_after(watcher_present: bool, reading: Option<&Reading>) -> bool {
    !watcher_present || matches!(reading, Some(Reading::Unavailable))
}

fn complete_status(reading: Reading, app_running: bool) -> Status {
    match reading {
        Reading::Status(status) => *status,
        Reading::Unavailable => Status::off().with_app_running(app_running),
    }
}

/// One-shot status for the `status` command.
pub fn current_status() -> Status {
    StatusReader::new().read_complete()
}

fn combine(
    sensors: Option<&hwmon::Sensors>,
    reading: Option<Reading>,
    app_running: bool,
) -> Reading {
    if let Some(sensors) = sensors {
        return Reading::Status(Box::new(
            Status::from_sensors(sensors).with_app_running(app_running),
        ));
    }
    match reading.unwrap_or(Reading::Unavailable) {
        Reading::Status(status) => Reading::Status(Box::new(status.with_app_running(app_running))),
        Reading::Unavailable => Reading::Unavailable,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::status::State;

    fn sensors() -> hwmon::Sensors {
        hwmon::Sensors {
            voltage_v: [12.0; 6],
            current_a: [1.5; 6],
            power_w: [18.0; 6],
            sum_current_a: 9.0,
            sum_power_w: 108.0,
            temp_in_c: None,
            temp_out_c: None,
            ext1_c: None,
            ext2_c: None,
            fan_duty: None,
            voltage_avg_v: None,
            fault_status: 0,
            fault_log: 0,
            psu_cap_w: None,
        }
    }

    #[test]
    fn overlays_app_running_on_sni_live_status() {
        let status = Status::from_title(Some("WireView Pro II - 43 W")).unwrap();
        let Reading::Status(complete) =
            combine(None, Some(Reading::Status(Box::new(status))), true)
        else {
            panic!("expected a status");
        };
        assert_eq!(complete.state, State::Live);
        assert_eq!(complete.watts, Some(43.0));
        assert!(complete.app_running);
    }

    #[test]
    fn overlays_app_running_on_identity_status() {
        let status = Status::from_title(Some("WireView Pro II")).unwrap();
        let Reading::Status(complete) =
            combine(None, Some(Reading::Status(Box::new(status))), true)
        else {
            panic!("expected a status");
        };
        assert_eq!(complete.state, State::Na);
        assert!(complete.app_running);
    }

    #[test]
    fn hwmon_status_carries_app_running_and_sensors() {
        let sensors = sensors();
        let Reading::Status(complete) = combine(Some(&sensors), None, true) else {
            panic!("expected a status");
        };
        assert_eq!(complete.state, State::Live);
        assert_eq!(complete.watts, Some(108.0));
        assert!(complete.app_running);
        assert!(complete.sensors.is_some());
    }

    #[test]
    fn unavailable_and_missing_source_are_unavailable() {
        assert!(matches!(
            combine(None, Some(Reading::Unavailable), true),
            Reading::Unavailable
        ));
        assert!(matches!(combine(None, None, false), Reading::Unavailable));
    }

    #[test]
    fn reconnect_is_needed_when_watcher_missing_or_read_unavailable() {
        let live = Reading::Status(Box::new(
            Status::from_title(Some("WireView Pro II - 43 W")).unwrap(),
        ));
        assert!(
            reconnect_after(false, None),
            "no watcher while hwmon is live"
        );
        assert!(reconnect_after(true, Some(&Reading::Unavailable)));
        assert!(!reconnect_after(true, Some(&live)));
    }

    #[test]
    fn one_shot_unavailable_keeps_app_running_fact() {
        let status = complete_status(Reading::Unavailable, true);
        assert!(matches!(status.state, State::Off));
        assert!(status.app_running);
        let Reading::Status(live) = combine(
            None,
            Some(Reading::Status(Box::new(
                Status::from_title(Some("WireView Pro II - 10 W")).unwrap(),
            ))),
            false,
        ) else {
            panic!("expected a status");
        };
        let status = complete_status(Reading::Status(live), false);
        assert_eq!(status.watts, Some(10.0));
    }
}
