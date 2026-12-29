use super::{failure, from_js, to_js};
use octofhir_sof::ViewDefinition;
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

mod sql;
pub use sql::*;

/// Run a ViewDefinition over an array of resources: `{columns, rows}`.
#[wasm_bindgen(js_name = runView)]
pub async fn run_view(view: JsValue, resources: JsValue) -> Result<JsValue, JsError> {
    let view = ViewDefinition::from_json(&from_js(view)?).map_err(failure)?;
    execute(view, from_js(resources)?).await
}

/// Run a view directly on JSON text, before JS collapses e.g. 1.0 to 1.
#[wasm_bindgen(js_name = runViewJson)]
pub async fn run_view_json(view: JsValue, resources: &str) -> Result<JsValue, JsError> {
    let view = ViewDefinition::from_json(&from_js(view)?).map_err(failure)?;
    execute(view, serde_json::from_str(resources).map_err(failure)?).await
}

async fn execute(view: ViewDefinition, resources: Value) -> Result<JsValue, JsError> {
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
