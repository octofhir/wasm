//! FHIR in the browser: the validator, FHIRPath, SQL on FHIR, FML and UCUM of OctoFHIR, in
//! WebAssembly.
//!
//! Everything goes in and comes out as plain JavaScript values. Failures are rejected with an
//! `Error`.

#![cfg(any(
    feature = "fhir",
    feature = "views",
    feature = "mapping",
    feature = "units"
))]
use serde::Serialize;
use wasm_bindgen::prelude::*;

#[cfg(feature = "fhir")]
mod fhir;
#[cfg(feature = "fhir")]
pub use fhir::*;

#[cfg(feature = "views")]
mod views;
#[cfg(feature = "views")]
pub use views::*;

#[cfg(feature = "mapping")]
mod mapping;
#[cfg(feature = "mapping")]
pub use mapping::*;

#[cfg(feature = "units")]
mod units;
#[cfg(feature = "units")]
pub use units::*;

fn failure(error: impl std::fmt::Display) -> JsError {
    JsError::new(&error.to_string())
}

#[cfg(any(feature = "fhir", feature = "views", feature = "mapping"))]
fn from_js(value: JsValue) -> Result<serde_json::Value, JsError> {
    serde_wasm_bindgen::from_value(value).map_err(failure)
}

fn to_js(value: &impl Serialize) -> Result<JsValue, JsError> {
    value
        .serialize(&serde_wasm_bindgen::Serializer::json_compatible())
        .map_err(failure)
}

#[cfg(feature = "fhir")]
mod package;
#[cfg(feature = "fhir")]
pub use package::*;
