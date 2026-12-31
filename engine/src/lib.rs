//! The same Rust engine runs on desktop and in the Android process.
mod accounts;
mod ai;
mod archives;
mod banks;
mod common;
mod documents;
mod domain;
mod http;
mod imports;
mod network;
mod pdf;
mod store;
mod study;

pub use http::run;

#[cfg(target_os = "android")]
mod android;

#[cfg(test)]
mod regression;
