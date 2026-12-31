//! Backend for the Omarchy Quattro WireView Pro II bar widget.
//!
//! The WireView2 app (Avalonia) publishes its power reading in the `Title`
//! property of a StatusNotifierItem on the session bus. This crate reads that
//! property over DBus directly, independent of whether the tray host accepts
//! the item, and drives the app's process lifecycle for the QML frontend.
//! (wireview-linux 1.6.0.1 fixed the app's invalid SNI `Status` property, which
//! used to make strict tray hosts reject the item; reading `Title` works on
//! both old and new versions.)

pub mod app;
pub mod current;
pub mod hwmon;
pub mod open;
pub mod pinned_dir;
pub mod sni;
pub mod status;
pub mod watch;
