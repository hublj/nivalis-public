//! Git helpers shared by RPC surfaces (badge, status) and the native Git tools.

pub mod badge;
pub mod executor;
pub mod push;
pub mod readonly;
pub mod secrets;
pub mod tools;
pub mod vcsstore;

#[cfg(test)]
mod badge_test;
#[cfg(test)]
mod tools_test;
