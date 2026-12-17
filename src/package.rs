//! Read FHIR npm archives in memory, without filesystem or registry access.
use crate::{failure, to_js};
use flate2::read::GzDecoder;
use serde::Serialize;
use serde_json::Value;
use std::io::Read;
use wasm_bindgen::prelude::*;

const LIMIT: u64 = 64 * 1024 * 1024;

#[derive(Serialize)]
pub(crate) struct Package {
    pub manifest: Value,
    pub resources: Vec<Value>,
}

/// Inspect a .tgz Uint8Array. Returns {manifest, resources} for the package directory.
#[wasm_bindgen(js_name = readPackage)]
pub fn read_package(bytes: &[u8]) -> Result<JsValue, JsError> {
    to_js(&parse(bytes, &mut { LIMIT })?)
}

pub(crate) fn parse(bytes: &[u8], remaining: &mut u64) -> Result<Package, JsError> {
    // Read through the gzip trailer (CRC), even if tar ends earlier.
    let mut tar = Vec::new();
    GzDecoder::new(bytes)
        .take(*remaining + 1)
        .read_to_end(&mut tar)
        .map_err(failure)?;
    *remaining = remaining
        .checked_sub(tar.len() as u64)
        .ok_or_else(|| failure("Packages exceed 64 MiB expanded"))?;
    let mut archive = tar::Archive::new(tar.as_slice());
    let mut manifest = None;
    let mut resources = Vec::new();
    for entry in archive.entries().map_err(failure)? {
        let entry = entry.map_err(failure)?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let path = entry.path_bytes().into_owned();
        let path = std::str::from_utf8(&path).map_err(failure)?;
        let Some(name) = path.trim_start_matches("./").strip_prefix("package/") else {
            continue;
        };
        if name.contains('/') || name.starts_with('.') || !name.ends_with(".json") {
            continue;
        }
        let value: Value = serde_json::from_reader(entry).map_err(failure)?;
        if name == "package.json" {
            if manifest.replace(value).is_some() {
                return Err(failure("Duplicate package.json"));
            }
        } else if value["resourceType"].is_string() {
            resources.push(value);
        }
    }
    let manifest = manifest.ok_or_else(|| failure("Missing package/package.json"))?;
    for field in ["name", "version"] {
        if manifest[field].as_str().is_none_or(str::is_empty) {
            return Err(failure(format!("Missing package {field}")));
        }
    }
    Ok(Package {
        manifest,
        resources,
    })
}

pub(crate) fn load(
    version: &str,
    archives: Vec<js_sys::Uint8Array>,
) -> Result<Vec<Value>, JsError> {
    let mut remaining = LIMIT;
    let mut resources = Vec::new();
    for archive in archives {
        if archive.length() as u64 > LIMIT {
            return Err(failure("Archive exceeds 64 MiB"));
        }
        let package = parse(&archive.to_vec(), &mut remaining)?;
        let manifest = &package.manifest;
        if let Some(versions) = manifest
            .get("fhirVersions")
            .or_else(|| manifest.get("fhir-version-list"))
        {
            let prefix = match version {
                "R4" => "4.0.",
                "R4B" => "4.3.",
                "R5" => "5.",
                "R6" => "6.",
                _ => return Err(failure("Unknown FHIR release")),
            };
            if !versions.as_array().is_some_and(|v| {
                v.iter()
                    .any(|s| s.as_str().is_some_and(|s| s.starts_with(prefix)))
            }) {
                return Err(failure(format!(
                    "{} does not support {version}",
                    manifest["name"]
                )));
            }
        }
        resources.extend(package.resources.into_iter().filter(|r| {
            matches!(
                r["resourceType"].as_str(),
                Some("StructureDefinition" | "StructureMap" | "ConceptMap")
            )
        }));
    }
    Ok(resources)
}
