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
    check(source, &definitions)
}

fn check(source: &str, definitions: &dyn fml_check::Definitions) -> Result<JsValue, JsError> {
    let parsed = fml_syntax::parse(source);
    let found: Vec<Value> = parsed
        .diagnostics()
        .iter()
        .chain(&fml_check::check(&parsed.tree(), definitions))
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

#[cfg(feature = "fhir")]
pub(crate) use context::Mapping;

#[cfg(feature = "fhir")]
mod context {
    use super::*;
    use crate::Fhir;
    use fml_check::PackageDefinitions;
    use fml_engine::{ConceptMapSet, DebugReport, MapSet, debug_parameters, no_spans};
    use std::collections::HashSet;

    pub(crate) struct Mapping {
        definitions: Arc<PackageDefinitions<CoreDefinitions>>,
        maps: MapSet,
        concepts: ConceptMapSet,
        version: Release,
        expressions: std::cell::OnceCell<FhirPathExpressions>,
    }

    impl Mapping {
        pub(crate) fn new(version: &str, resources: Vec<Value>) -> Result<Self, JsError> {
            let version = release(version)?;
            let mut definitions = PackageDefinitions::new(CoreDefinitions::new(version));
            let mut maps = MapSet::new();
            let mut concepts = ConceptMapSet::new();
            let mut seen = HashSet::new();
            for resource in resources {
                if definitions.add(&resource).map_err(failure)? {
                    continue;
                }
                let url = resource["url"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| failure("Map is missing url"))?;
                if !seen.insert((resource["resourceType"].clone(), url.to_owned())) {
                    return Err(failure(format!("Duplicate map URL {url}")));
                }
                if resource["resourceType"] == "StructureMap" {
                    maps.add(fml_model::from_json(resource).map_err(failure)?);
                } else {
                    concepts.add(resource);
                }
            }
            Ok(Self {
                definitions: Arc::new(definitions),
                maps,
                concepts,
                version,
                expressions: std::cell::OnceCell::new(),
            })
        }
    }

    #[wasm_bindgen]
    impl Fhir {
        /// Check FML against core and loaded definitions.
        #[wasm_bindgen(js_name=fmlCheck)]
        pub fn check_map(&self, source: &str) -> Result<JsValue, JsError> {
            check(source, self.mapping.definitions.as_ref())
        }

        /// Start a language server over this instance's definitions.
        #[wasm_bindgen(js_name=fmlLanguageServer)]
        pub fn language_server(&self) -> FmlLanguageServer {
            FmlLanguageServer {
                server: fml_lsp::Server::new(self.mapping.definitions.clone()),
            }
        }

        /// Execute FML or a StructureMap. Set debug=true to include a Parameters trace.
        #[wasm_bindgen(js_name=fmlTransform)]
        pub async fn transform_map(
            &self,
            source: JsValue,
            input: JsValue,
            debug: Option<bool>,
        ) -> Result<JsValue, JsError> {
            let map = if let Some(text) = source.as_string() {
                let compiled = fml_model::compile(&text);
                if let Some(error) = compiled
                    .diagnostics
                    .iter()
                    .find(|d| d.severity == fml_syntax::Severity::Error)
                {
                    return Err(failure(&error.message));
                }
                compiled.map
            } else {
                fml_model::from_json(from_js(source)?).map_err(failure)?
            };
            let ctx = &self.mapping;
            // The release and template profiles are fixed for this Fhir instance.
            // Never hold a borrow across initialization or cache a failed attempt.
            let expressions = if let Some(expressions) = ctx.expressions.get() {
                expressions.clone()
            } else {
                let fresh = FhirPathExpressions::with_templates(
                    ctx.version,
                    ctx.definitions.template_profiles().clone(),
                )
                .await
                .map_err(failure)?;
                ctx.expressions.get_or_init(|| fresh).clone()
            };
            let output = Engine::new(ctx.definitions.as_ref(), expressions)
                .with_maps(&ctx.maps)
                .with_concept_maps(&ctx.concepts)
                .with_trace(debug.unwrap_or(false))
                .transform(&map, &from_js(input)?)
                .await;
            let output = match output {
                Ok(v) => v,
                Err(e) => {
                    if let Some(trace) = e.trace.as_deref() {
                        let report = DebugReport {
                            result: None,
                            trace,
                            error: Some(&e),
                            warnings: &[],
                        };
                        return to_js(
                            &json!({"error":e.message,"trace":debug_parameters(&report, &no_spans)}),
                        );
                    }
                    return Err(failure(e));
                }
            };
            let mut result = json!({"target":output.target,"produced":output.produced,"warnings":output.warnings,"log":output.log});
            if let Some(trace) = &output.trace {
                let report = DebugReport {
                    result: None,
                    trace,
                    error: None,
                    warnings: &output.warnings,
                };
                result["trace"] = debug_parameters(&report, &no_spans);
            }
            to_js(&result)
        }
    }
}
