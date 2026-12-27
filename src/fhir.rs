use super::{failure, from_js, to_js};
use octofhir_fhirpath::evaluator::create_function_registry;
use octofhir_fhirpath::{Collection, EvaluationContext, FhirPathEngine};
use octofhir_fhirschema::{
    FhirSchema, FhirSchemaErrorCode, FhirSchemaModelProvider, FhirValidator, FhirVersion,
    InMemorySchemaProvider, ModelFhirVersion, PreparedValidation, SchemaProvider,
    StructureDefinition, ValidationResult, get_schemas, translate,
};
use serde_json::Value;
use std::borrow::Cow;
use std::collections::HashSet;
use std::sync::Arc;
use wasm_bindgen::prelude::*;

fn versions(version: &str) -> Result<(FhirVersion, ModelFhirVersion), JsError> {
    let found = match version {
        "R4" => (FhirVersion::R4, ModelFhirVersion::R4),
        "R4B" => (FhirVersion::R4B, ModelFhirVersion::R4B),
        "R5" => (FhirVersion::R5, ModelFhirVersion::R5),
        "R6" => (FhirVersion::R6, ModelFhirVersion::R6),
        other => return Err(failure(format!("Unknown FHIR version {other}"))),
    };
    // A build for one version holds no definitions of the others.
    if get_schemas(found.0).is_empty() {
        return Err(failure(format!(
            "This build has no {version}: use @octofhir/wasm, which has all four"
        )));
    }
    Ok(found)
}

/// The core of a FHIR version and the profiles given to it.
#[wasm_bindgen]
pub struct Fhir {
    engine: Arc<FhirPathEngine>,
    #[cfg(feature = "mapping")]
    pub(crate) mapping: crate::mapping::Mapping,
    validator: FhirValidator,
    provider: Arc<InMemorySchemaProvider>,
    model: Arc<FhirSchemaModelProvider>,
}

#[wasm_bindgen]
impl Fhir {
    /// `version` is `R4`, `R4B`, `R5` or `R6`. `profiles` is an array of StructureDefinitions.
    pub async fn create(version: String, profiles: JsValue) -> Result<Fhir, JsError> {
        let mut resources = optional_resources(profiles)?;
        for profile in &mut resources {
            if let Some(obj) = profile.as_object_mut() {
                obj.entry("resourceType")
                    .or_insert("StructureDefinition".into());
            }
        }
        Self::build(version, resources).await
    }

    /// Load an array of IG .tgz Uint8Arrays and optional extra resources.
    #[wasm_bindgen(js_name=fromPackages)]
    pub async fn from_packages(
        version: String,
        archives: Vec<js_sys::Uint8Array>,
        extra: Option<Vec<JsValue>>,
    ) -> Result<Fhir, JsError> {
        versions(&version)?;
        let mut resources = crate::package::load(&version, archives)?;
        for value in extra.unwrap_or_default() {
            resources.push(from_js(value)?);
        }
        Self::build(version, resources).await
    }
}

fn optional_resources(value: JsValue) -> Result<Vec<Value>, JsError> {
    if value.is_null() || value.is_undefined() {
        return Ok(vec![]);
    }
    serde_wasm_bindgen::from_value(value).map_err(failure)
}

impl Fhir {
    async fn build(release: String, resources: Vec<Value>) -> Result<Self, JsError> {
        let (version, model_version) = versions(&release)?;
        // Core-only and mapping-only instances can borrow the embedded model.
        // Copy definitions on first write so profiles stay local to this instance.
        let mut schemas = Cow::Borrowed(get_schemas(version));
        let mut urls: HashSet<_> = schemas.values().map(|s| s.url.clone()).collect();
        for resource in &resources {
            match resource["resourceType"].as_str() {
                Some("StructureDefinition") => {}
                Some("StructureMap" | "ConceptMap") => continue,
                _ => {
                    return Err(failure(
                        "Expected StructureDefinition, StructureMap or ConceptMap",
                    ));
                }
            }
            let definition: StructureDefinition =
                serde_json::from_value(resource.clone()).map_err(failure)?;
            if !definition.url.contains(':')
                || definition.url.contains('|')
                || definition.url.chars().any(char::is_whitespace)
            {
                return Err(failure(format!("Invalid profile URL {}", definition.url)));
            }
            if !urls.insert(definition.url.clone()) {
                return Err(failure(format!(
                    "Duplicate profile URL {}. Use separate Fhir instances for different versions.",
                    definition.url
                )));
            }
            let schema = translate(definition, None).map_err(failure)?;
            schemas.to_mut().insert(schema.url.clone(), schema);
        }
        // All aliases of a definition share the same allocation. The explicit
        // keys avoid a linear URL scan for every base in the inheritance chain.
        let mut provider = InMemorySchemaProvider::new();
        for (key, schema) in schemas.iter() {
            let shared = Arc::new(schema.clone());
            provider.add_schema(key, shared.clone());
            provider.add_schema(&schema.url, shared.clone());
            if let Some(version) = schema.version.as_deref().filter(|v| !v.is_empty()) {
                provider.add_schema(format!("{}|{version}", schema.url), shared);
            }
        }
        let provider = Arc::new(provider);
        let model = Arc::new(match schemas {
            Cow::Borrowed(_) => FhirSchemaModelProvider::from_embedded(version),
            Cow::Owned(schemas) => FhirSchemaModelProvider::new(schemas, model_version),
        });
        let engine = Arc::new(
            FhirPathEngine::new(Arc::new(create_function_registry()), model.clone())
                .await
                .map_err(failure)?,
        );
        let validator = FhirValidator::new_with_fhirpath(provider.clone(), engine.clone());
        Ok(Self {
            engine,
            #[cfg(feature = "mapping")]
            mapping: crate::mapping::Mapping::new(&release, resources)?,
            validator,
            provider,
            model,
        })
    }
}
#[wasm_bindgen]
impl Fhir {
    /// Evaluate a FHIRPath expression, on a resource when given. The result is an array.
    pub async fn evaluate(
        &self,
        expression: String,
        resource: JsValue,
    ) -> Result<JsValue, JsError> {
        let input = if resource.is_undefined() || resource.is_null() {
            Collection::empty()
        } else {
            Collection::from_json_resource(from_js(resource)?, Some(self.model.clone()))
                .await
                .map_err(failure)?
        };
        let context = EvaluationContext::new(input, self.model.clone(), None, None, None);
        let result = self
            .engine
            .evaluate(&expression, &context)
            .await
            .map_err(failure)?;
        let values: Vec<Value> = result
            .value
            .iter()
            .map(|item| item.to_json_value())
            .collect();
        to_js(&values)
    }

    /// Validate a resource, against a profile too when its canonical URL is given. Code bindings
    /// are not checked: that takes a terminology server.
    pub async fn validate(
        &self,
        resource: JsValue,
        profile: Option<String>,
    ) -> Result<JsValue, JsError> {
        let resource = from_js(resource)?;
        let profile = self.resolve(profile.as_deref()).await?;
        to_js(&self.validate_one(resource, profile.as_ref(), None).await?)
    }

    /// Validate an array in input order with one JS-to-Wasm call. Reuses the
    /// compiled schema and resolves an explicitly selected profile only once.
    #[wasm_bindgen(js_name = validateMany)]
    pub async fn validate_many(
        &self,
        resources: JsValue,
        profile: Option<String>,
    ) -> Result<JsValue, JsError> {
        let Value::Array(resources) = from_js(resources)? else {
            return Err(failure("Expected an array of resources"));
        };
        self.validate_batch(resources, profile.as_deref()).await
    }

    /// Validate a JSON array received as text without building JS objects first.
    #[wasm_bindgen(js_name = validateManyJson)]
    pub async fn validate_many_json(
        &self,
        json: String,
        profile: Option<String>,
    ) -> Result<JsValue, JsError> {
        let resources = serde_json::from_str::<Vec<Value>>(&json).map_err(failure)?;
        drop(json);
        self.validate_batch(resources, profile.as_deref()).await
    }
}

impl Fhir {
    async fn validate_batch(
        &self,
        resources: Vec<Value>,
        profile: Option<&str>,
    ) -> Result<JsValue, JsError> {
        let profile = self.resolve(profile).await?;
        // A plan is local to one batch. Mixed input and compilation failures
        // use the single-record path, preserving the order of diagnostics.
        let plan = if let [first, rest @ ..] = resources.as_slice()
            && !rest.is_empty()
            && let Some(kind) = first["resourceType"].as_str().filter(|s| !s.is_empty())
            && profile.as_ref().is_none_or(|p| p.schema.type_name == kind)
            && rest
                .iter()
                .all(|r| r["resourceType"].as_str() == Some(kind))
        {
            let roots = profile
                .as_ref()
                .map_or_else(|| vec![kind.to_owned()], ResolvedProfile::roots);
            self.validator.prepare_validation(roots).await.ok()
        } else {
            None
        };
        // Keep the input snapshot across awaits, but release each resource
        // after validation to make its storage available for later reports.
        let mut results = Vec::with_capacity(resources.len());
        for resource in resources {
            results.push(
                self.validate_one(resource, profile.as_ref(), plan.as_ref())
                    .await?,
            );
        }
        to_js(&results)
    }
}

struct ResolvedProfile {
    schema: Arc<FhirSchema>,
    is_core: bool,
}

impl ResolvedProfile {
    fn roots(&self) -> Vec<String> {
        if self.is_core {
            vec![self.schema.type_name.clone()]
        } else {
            vec![self.schema.type_name.clone(), self.schema.url.clone()]
        }
    }
}

impl Fhir {
    // General resource validation treats missing profile canonicals as a
    // warning. A caller that explicitly asked for one expects it to run.
    async fn resolve(&self, profile: Option<&str>) -> Result<Option<ResolvedProfile>, JsError> {
        let Some(key) = profile else { return Ok(None) };
        let requested = self
            .provider
            .get_schema(key)
            .await
            .ok_or_else(|| failure(format!("Unknown profile {key}")))?;
        let mut schema = requested.clone();
        let mut visited = HashSet::new();
        loop {
            if !visited.insert(schema.url.clone()) {
                return Err(failure(format!("Cyclic baseDefinition for {key}")));
            }
            let Some(base) = schema.base.as_deref() else {
                if schema.derivation.as_deref() == Some("constraint") {
                    return Err(failure(format!(
                        "Missing baseDefinition for {}",
                        schema.url
                    )));
                }
                break;
            };
            schema = self
                .provider
                .get_schema(base)
                .await
                .ok_or_else(|| failure(format!("Unknown baseDefinition {base} for {key}")))?;
        }
        // The type name and canonical aliases of a core definition share one Arc.
        // Resolve this once per batch. Profiles with the same type have their own Arc.
        let is_core = self
            .provider
            .get_schema(&requested.type_name)
            .await
            .is_some_and(|core| Arc::ptr_eq(&core, &requested));
        Ok(Some(ResolvedProfile {
            schema: requested,
            is_core,
        }))
    }

    async fn validate_one(
        &self,
        resource: Value,
        profile: Option<&ResolvedProfile>,
        plan: Option<&PreparedValidation<'_>>,
    ) -> Result<ValidationResult, JsError> {
        let kind = resource["resourceType"]
            .as_str()
            .filter(|kind| !kind.is_empty())
            .ok_or_else(|| failure("The resource has no resourceType"))?;
        if let Some(selected) = profile
            && selected.schema.type_name != kind
        {
            return Err(failure(format!(
                "{} constrains {}, received {kind}",
                selected.schema.url, selected.schema.type_name
            )));
        }
        // Share the owned input with FHIRPath's root binding instead of cloning its JSON.
        let result = if let Some(plan) = plan {
            plan.validate_shared(&Arc::new(resource)).await
        } else {
            let roots = profile.map_or_else(|| vec![kind.to_owned()], ResolvedProfile::roots);
            self.validator
                .validate_shared(&Arc::new(resource), roots)
                .await
        };
        if profile.is_some()
            && let Some(warning) = result
                .warnings
                .iter()
                .find(|issue| issue.error_type == FhirSchemaErrorCode::UnknownSchema.to_string())
        {
            return Err(failure(
                warning
                    .message
                    .as_deref()
                    .unwrap_or("Profile compilation failed"),
            ));
        }
        Ok(result)
    }
}
