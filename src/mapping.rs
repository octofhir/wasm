use super::{failure, from_js, to_js};
use fml_check::{CoreDefinitions, Release};
use fml_engine::{Engine, FhirPathExpressions};
use serde_json::{Value, json};
use std::sync::Arc;
use wasm_bindgen::prelude::*;

fn release(version: &str) -> Result<Release, JsError> {
    match version {
        "R4" => Ok(Release::R4),
        "R4B" => Ok(Release::R4B),
        "R5" => Ok(Release::R5),
        "R6" => Ok(Release::R6),
        other => Err(failure(format!("Unknown FHIR version {other}"))),
    }
}

/// Check a FHIR Mapping Language map: its syntax, and its paths and types against `version`.
/// An array of `{severity, message, start, end}`, offsets in bytes.
#[wasm_bindgen(js_name = fmlCheck)]
pub fn fml_check(source: &str, version: &str) -> Result<JsValue, JsError> {
    let definitions = CoreDefinitions::new(release(version)?);
    let parsed = fml_syntax::parse(source);
    let found: Vec<Value> = parsed
        .diagnostics()
        .iter()
        .chain(&fml_check::check(&parsed.tree(), &definitions))
        .map(|diagnostic| {
            json!({
                "severity": format!("{:?}", diagnostic.severity).to_lowercase(),
                "message": diagnostic.message,
                "start": u32::from(diagnostic.range.start()),
                "end": u32::from(diagnostic.range.end()),
            })
        })
        .collect();
    to_js(&found)
}

/// Run a FHIR Mapping Language map over a resource: `{target, log, warnings, produced}`.
#[wasm_bindgen(js_name = fmlTransform)]
pub async fn fml_transform(
    source: String,
    input: JsValue,
    version: String,
) -> Result<JsValue, JsError> {
    let release = release(&version)?;
    let compiled = fml_model::compile(&source);
    if let Some(error) = compiled.diagnostics.first() {
        return Err(failure(&error.message));
    }
    let definitions = CoreDefinitions::new(release);
    let expressions = FhirPathExpressions::new(release).await.map_err(failure)?;
    let output = Engine::new(&definitions, expressions)
        .transform(&compiled.map, &from_js(input)?)
        .await
        .map_err(failure)?;
    to_js(&json!({
        "target": output.target,
        "log": output.log,
        "warnings": output.warnings,
        "produced": output.produced,
    }))
}

/// Format a FHIR Mapping Language map. Rejected when the map has syntax errors.
#[wasm_bindgen(js_name = fmlFormat)]
pub fn fml_format(source: &str) -> Result<String, JsError> {
    fml_syntax::format(source, &fml_syntax::FormatOptions::default()).map_err(|error| match error {
        fml_syntax::FormatError::Syntax(diagnostics) => failure(
            diagnostics
                .iter()
                .map(|d| d.message.as_str())
                .collect::<Vec<_>>()
                .join("; "),
        ),
        other => failure(format!("{other:?}")),
    })
}

/// Compile a FHIR Mapping Language map to a StructureMap: the R4 form for `R4` and `R4B`, the R5
/// form otherwise.
#[wasm_bindgen(js_name = fmlCompile)]
pub fn fml_compile(source: &str, version: &str) -> Result<JsValue, JsError> {
    let release = release(version)?;
    let compiled = fml_model::compile(source);
    if let Some(error) = compiled
        .diagnostics
        .iter()
        .find(|d| d.severity == fml_syntax::Severity::Error)
    {
        return Err(failure(&error.message));
    }
    let map = match release {
        Release::R4 | Release::R4B => fml_model::to_r4(&compiled.map).json,
        _ => serde_json::to_value(&compiled.map).map_err(failure)?,
    };
    to_js(&map)
}

/// Print a StructureMap (R4 or R5) as FML.
#[wasm_bindgen(js_name = fmlPrint)]
pub fn fml_print(map: JsValue) -> Result<String, JsError> {
    let map = fml_model::from_json(from_js(map)?).map_err(failure)?;
    Ok(fml_model::print(&map))
}

/// The FML language server, for an editor in the page: completion, hover, go to definition,
/// references, rename, signature help, outline, formatting and semantic tokens, over the core
/// definitions of a FHIR version. Messages are Language Server Protocol JSON-RPC objects.
#[wasm_bindgen]
pub struct FmlLanguageServer {
    server: fml_lsp::Server,
}

#[wasm_bindgen]
impl FmlLanguageServer {
    #[wasm_bindgen(constructor)]
    pub fn new(version: &str) -> Result<FmlLanguageServer, JsError> {
        let definitions = Arc::new(CoreDefinitions::new(release(version)?));
        Ok(Self {
            server: fml_lsp::Server::new(definitions),
        })
    }

    /// Handle a message from the editor; the replies to send back, as an array: the response to
    /// a request, and notifications such as `textDocument/publishDiagnostics`.
    pub fn handle(&mut self, message: JsValue) -> Result<JsValue, JsError> {
        to_js(&self.server.handle(&from_js(message)?))
    }
}
