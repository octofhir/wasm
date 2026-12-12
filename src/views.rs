use super::{failure, from_js, to_js};
use octofhir_sof::ViewDefinition;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

/// Run a ViewDefinition over an array of resources: `{columns, rows}`.
#[wasm_bindgen(js_name = runView)]
pub async fn run_view(view: JsValue, resources: JsValue) -> Result<JsValue, JsError> {
    let view = ViewDefinition::from_json(&from_js(view)?).map_err(failure)?;
    let resources = from_js(resources)?;
    let resources = resources
        .as_array()
        .ok_or_else(|| failure("resources is an array"))?;
    let result = octofhir_sof::execute(&view, resources)
        .await
        .map_err(failure)?;
    let columns: Vec<&str> = result.columns.iter().map(|c| c.name.as_str()).collect();
    let rows: Vec<Value> = result
        .data
        .iter()
        .map(|row| {
            columns
                .iter()
                .zip(row)
                .map(|(name, value)| ((*name).to_owned(), value.clone()))
                .collect()
        })
        .collect();
    to_js(&json!({"columns": columns, "rows": rows}))
}
