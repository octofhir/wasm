//! SQL text only. Keep raw relation and filter templates inside the binding.
use crate::{failure, from_js};
use octofhir_sof::{Dialect, GeneratedSql, SqlGenerator, ViewDefinition, create_table};
use serde_json::Value;
use std::collections::HashSet;
use wasm_bindgen::prelude::*;

#[wasm_bindgen(typescript_custom_section)]
const SQL_TYPES: &str = r#"
export interface DdlOptions {
    dialect?: "postgres" | "duckdb";
}
export interface SqlOptions extends DdlOptions {
    table?: string;
    schema?: string;
    resourceColumn?: string;
    statusColumn?: string;
}
"#;

/// Generate a SELECT query locally. No database connection is opened.
#[wasm_bindgen(js_name = generateSql)]
pub fn generate_sql(
    view: JsValue,
    #[wasm_bindgen(unchecked_optional_param_type = "SqlOptions")] options: JsValue,
) -> Result<String, JsError> {
    let (query, _) = generate(view, options, false)?;
    Ok(query.sql)
}

/// Generate a CREATE TABLE statement for the view's output.
#[wasm_bindgen(js_name = generateDdl)]
pub fn generate_ddl(
    view: JsValue,
    table: &str,
    #[wasm_bindgen(unchecked_optional_param_type = "DdlOptions")] options: JsValue,
) -> Result<String, JsError> {
    check_identifier(table)?;
    let (query, dialect) = generate(view, options, true)?;
    Ok(create_table(table, &query.columns, dialect))
}

fn generate(
    view: JsValue,
    options: JsValue,
    ddl: bool,
) -> Result<(GeneratedSql, Dialect), JsError> {
    let value = from_js(view)?;
    if value.get("resourceType").is_some_and(|v| {
        v != "ViewDefinition"
            && v != "https://sql-on-fhir.org/ig/StructureDefinition/ViewDefinition"
    }) {
        return Err(failure("Expected a ViewDefinition"));
    }
    let view: ViewDefinition = serde_json::from_value(value).map_err(failure)?;
    check_identifier(&view.resource)?;
    let options = if options.is_undefined() {
        Value::Object(Default::default())
    } else {
        from_js(options)?
    };
    let opts = options
        .as_object()
        .ok_or_else(|| failure("Expected a SQL options object"))?;
    for (key, value) in opts {
        if key != "dialect"
            && (ddl
                || !matches!(
                    key.as_str(),
                    "schema" | "table" | "resourceColumn" | "statusColumn"
                ))
        {
            return Err(failure(format!("Unknown SQL option {key}")));
        }
        let text = value
            .as_str()
            .ok_or_else(|| failure(format!("{key} must be a string")))?;
        if key != "dialect" {
            check_identifier(text)?;
        }
    }
    let dialect = match options["dialect"].as_str().unwrap_or("postgres") {
        "postgres" => Dialect::Postgres,
        "duckdb" => Dialect::DuckDb,
        _ => return Err(failure("dialect must be postgres or duckdb")),
    };
    let mut generator = SqlGenerator::new().with_dialect(dialect);
    if !ddl {
        let default_table = view.resource.to_ascii_lowercase();
        let table = options["table"].as_str().unwrap_or(&default_table);
        let source = match options["schema"].as_str() {
            Some(schema) => format!(r#""{schema}"."{table}""#),
            None => format!(r#""{table}""#),
        };
        let column = options["resourceColumn"].as_str().unwrap_or("resource");
        let path = if dialect == Dialect::DuckDb {
            "$.resourceType"
        } else {
            "resourceType"
        };
        let mut relation = format!(
            r#"(SELECT "{column}" AS resource FROM {source} WHERE ("{column}" ->> '{path}') = '{}'"#,
            view.resource
        );
        if let Some(status) = options["statusColumn"].as_str() {
            relation.push_str(&format!(r#" AND "{status}" <> 'deleted'"#));
        }
        relation.push(')');
        generator = generator.with_source(relation).with_row_filter(None);
    }
    let query = generator.generate(&view).map_err(failure)?;
    let mut seen = HashSet::new();
    for column in &query.columns {
        check_identifier(&column.name)?;
        let key = if dialect == Dialect::DuckDb {
            column.name.to_ascii_lowercase()
        } else {
            column.name.clone()
        };
        if !seen.insert(key) {
            return Err(failure(
                "SQL column names must be unique in the selected dialect",
            ));
        }
    }
    Ok((query, dialect))
}

// Match the Python binding's portable subset, including PostgreSQL's byte limit.
fn check_identifier(name: &str) -> Result<(), JsError> {
    if name.len() <= 63
        && name.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_')
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    {
        Ok(())
    } else {
        Err(failure(
            "Expected a SQL identifier matching [A-Za-z_][A-Za-z0-9_]{0,62}",
        ))
    }
}
