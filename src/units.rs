use super::{failure, to_js};
use serde_json::json;
use wasm_bindgen::prelude::*;

/// Whether a UCUM expression is valid.
#[wasm_bindgen(js_name = ucumValidate)]
pub fn ucum_validate(expression: &str) -> bool {
    octofhir_ucum::validate(expression).is_ok()
}

/// Whether two UCUM units measure the same property.
#[wasm_bindgen(js_name = ucumComparable)]
pub fn ucum_comparable(left: &str, right: &str) -> Result<bool, JsError> {
    octofhir_ucum::is_comparable(left, right).map_err(failure)
}

/// Convert a finite number between case-sensitive UCUM codes.
#[wasm_bindgen(js_name = ucumConvert)]
pub fn ucum_convert(value: f64, from: &str, to: &str) -> Result<f64, JsError> {
    octofhir_ucum::convert(value, from, to).map_err(failure)
}

/// Convert one series using a single unit pair. Even an empty series checks the units.
/// Wasm owns a copy of the input, so errors never change the caller's array.
#[wasm_bindgen(js_name = ucumConvertMany)]
pub fn ucum_convert_many(mut values: Vec<f64>, from: &str, to: &str) -> Result<Vec<f64>, JsError> {
    let converter = octofhir_ucum::UnitConverter::new(from, to).map_err(failure)?;
    for (index, value) in values.iter_mut().enumerate() {
        *value = converter
            .convert(*value)
            .map_err(|error| failure(format_args!("values[{index}]: {error}")))?;
    }
    Ok(values)
}

#[wasm_bindgen(typescript_custom_section)]
const TYPES: &str = r#"
export interface UcumAnalysis {
    code: string;
    dimension: string;
    dimensionless: boolean;
    factor: string;
    scale: string;
    offset: string;
    special: boolean;
    /** Arbitrary unit codes paired with their exponents. */
    arbitrary: [string, number][];
}
"#;

/// Inspect a code. Factors are decimal strings to avoid losing precision in JS.
/// Use ucumConvert for actual measurements, especially for nonlinear units.
#[wasm_bindgen(js_name = ucumAnalyse, unchecked_return_type = "UcumAnalysis")]
pub fn ucum_analyse(code: &str) -> Result<JsValue, JsError> {
    let analysis = octofhir_ucum::analyse(code).map_err(failure)?;
    to_js(&json!({
        "code":code, "dimension":analysis.dimension.to_string(),
        "dimensionless":analysis.is_dimensionless,
        "factor":analysis.factor.to_string(), "scale":analysis.scale.to_string(), "offset":analysis.offset.to_string(),
        "special":analysis.special.is_some(), "arbitrary":analysis.arbitrary
    }))
}
