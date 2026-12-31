//! Long-running `watch` mode: one JSON status line per change on stdout.

use std::io::{self, Write};
use std::thread;
use std::time::Duration;

use crate::{
    current::StatusReader,
    status::{Reading, Status},
};

const POLL_INTERVAL: Duration = Duration::from_millis(1000);

/// Poll forever, printing a JSON line whenever the status changes.
///
/// Transient session-bus failures hold the last known status instead of
/// emitting a false off line; [`StatusReader`] owns reconnecting the bus.
pub fn watch() {
    let mut reader = StatusReader::new();
    let mut last: Option<Status> = None;

    loop {
        let mut broken = false;
        if let Reading::Status(status) = reader.read() {
            broken = emit(&mut last, &status);
        }
        if broken {
            // The consumer is gone (shell crashed or exited without
            // reaping us); polling the bus forever would leak the
            // process and its session-bus connection.
            return;
        }

        thread::sleep(POLL_INTERVAL);
    }
}

/// Print `status` unless it equals the previously emitted one. Returns true
/// when stdout broke (consumer gone).
fn emit(last: &mut Option<Status>, status: &Status) -> bool {
    if last.as_ref() == Some(status) {
        return false;
    }
    let mut stdout = io::stdout().lock();
    let mut broken = false;
    if let Ok(json) = serde_json::to_string(status) {
        broken = writeln!(stdout, "{json}").is_err();
    }
    // A serialization failure would only mean a bug in Status; the
    // line must still be flushed so the QML parser never stalls.
    broken |= stdout.flush().is_err();
    if !broken {
        *last = Some(status.clone());
    }
    broken
}
