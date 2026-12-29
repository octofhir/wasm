<p align="center"><img src=".github/banner.png" alt="octo/wasm — FHIR in the browser, no server behind it" width="100%"></p>

<p align="center"><b>The validator, FHIRPath, SQL on FHIR, FML and UCUM of OctoFHIR, in one WebAssembly module.</b></p>

<p align="center">
  <a href="https://github.com/octofhir/wasm/actions/workflows/ci.yml"><img src="https://github.com/octofhir/wasm/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="#license"><img src="https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg" alt="License: MIT OR Apache-2.0"></a>
</p>

The FHIR definitions of R4, R4B, R5 and R6 are inside: nothing is fetched, and nothing leaves the
page. That makes it fit for tools that handle patient data in the browser, for editors, and for
documentation with examples that really run.

## Evaluate and validate a Patient

```sh
npm install @octofhir/wasm
```

For a smaller download, install and import `@octofhir/wasm-r4` or
`@octofhir/wasm-r5` instead. With the R5 package, pass `"R5"` to
`Fhir.create` and use R5 profiles.

Run this ES module in a browser with a bundler that serves the package's Wasm file.
Create the engine once for the selected FHIR version and reuse it across requests.

```js
import init, { Fhir } from "@octofhir/wasm";

await init();
const fhir = await Fhir.create("R4", []);
try {
  const patient = {
    resourceType: "Patient",
    name: [{
      given: ["Ann", "Marie", null],
      _given: [null, null, {
        extension: [{
          url: "http://hl7.org/fhir/StructureDefinition/data-absent-reason",
          valueCode: "unknown",
        }],
      }],
    }],
    birthDate: "1990-02-04",
  };
  console.log(await fhir.evaluate("name.given.where(hasValue())", patient)); // ["Ann", "Marie"]
  console.log(await fhir.evaluate("Patient.birthDate.pathname(true)", patient)); // ["Patient.birthDate"]
  const [valid, invalid] = await fhir.validateMany([
    patient,
    { ...patient, contact: [{ gender: "female" }] },
  ]);
  console.log(valid.valid); // true
  console.log(invalid.errors.map(e => e["constraint-key"])); // ["pat-1"]
} finally {
  fhir.free();
}
```

A primitive can carry an extension even when its value is missing. In this
example, the third given name has a null placeholder
paired with an entry in `_given`. Use `name.given.where(hasValue())` for just the
two strings, or `name.given.extension.value` to read the absence reason.

Validation checks reference structure and conditional query syntax locally.
A valid result does not establish that an external resource exists or conforms
to its target profile.

## API

| Function | Result |
|---|---|
| `Fhir.create(version, profiles?)` | `R4`, `R4B`, `R5` or `R6`, with StructureDefinitions to validate against |
| `fhir.evaluate(expression, resource?)` | FHIRPath: an array of values |
| `fhir.validate(resource, profile?)` | `{valid, errors, warnings}`. Code bindings are not checked: that takes a terminology server |
| `fhir.validateMany(resources, profile?)` | One validation result per resource in input order |
| `fhir.validateManyJson(text, profile?)` | Validate a JSON array supplied as text and return the same ordered reports |
| `runView(view, resources)` | SQL on FHIR: `{columns, rows}` |
| `runViewJson(view, text)` | Same result from a JSON array string. Pass the original text to distinguish `1.0` from `1` for boundary functions. Additional trailing zeros may still be lost. |
| `generateSql(view, options?)` | SQL on FHIR `SELECT` for PostgreSQL or DuckDB |
| `generateDdl(view, table, options?)` | `CREATE TABLE` for the projected rows |
| `fmlCheck(text, version)` | FML diagnostics: syntax, paths and types |
| `fmlTransform(text, input, version)` | `{target, log, warnings, produced}` |
| `fmlFormat(text)`, `fmlCompile(text, version)`, `fmlPrint(structureMap)` | FML formatted, compiled to a StructureMap (R4 form for `R4` and `R4B`), and a StructureMap printed as FML |
| `new FmlLanguageServer(version)`, `.handle(message)` | The FML language server for an editor in the page: takes an LSP message, returns the replies |
| `ucumValidate(unit)`, `ucumComparable(left, right)` | Check UCUM codes and compatibility |
| `ucumConvert(value, from, to)`, `ucumConvertMany(values, from, to)` | Convert a measurement or a series |

Async failures reject with an `Error`. Synchronous functions throw an `Error`.

## Generate SQL from a ViewDefinition

After module initialization, both generators return SQL strings synchronously.
They run locally without a database connection. Use `runView` to evaluate the
same view against an array of resources in the browser.

```js
import init, { generateSql, generateDdl } from "@octofhir/wasm";
await init();

const view = {
  resourceType: "ViewDefinition",
  status: "active",
  resource: "Patient",
  where: [{ path: "active = true" }],
  select: [
    { column: [{ name: "patient_id", path: "id", type: "id" }] },
    { forEachOrNull: "name", column: [{ name: "family", path: "family", type: "string" }] },
  ],
};
const dialect = "postgres"; // or "duckdb"
const select = generateSql(view, {
  dialect, schema: "clinic", table: "records",
  resourceColumn: "body", statusColumn: "state",
});
const ddl = generateDdl(view, "patient_names", { dialect });
console.log(ddl);
console.log('INSERT INTO "patient_names" ' + select);
```

By default, `generateSql(view)` reads PostgreSQL JSONB from the `resource`
column of the lowercased resource type table (`patient` here). Use JSON
for DuckDB. The query always filters on the resource's `resourceType`.
Setting `statusColumn` adds a `<> 'deleted'` predicate, which also excludes
rows with a null status. Without it, no status column is required.

Pass schema and table names separately. Source and destination identifiers
must match `[A-Za-z_][A-Za-z0-9_]{0,62}`. Only `dialect` applies to the DDL.
Collections and columns without an explicit type use JSONB or JSON in the
output table. Explicit FHIR `date`, `dateTime`, `instant` and `time` columns use
PostgreSQL `TEXT` or DuckDB `VARCHAR` to preserve partial dates, offsets and
fractional seconds. SQL generation supports a subset of FHIRPath and throws for
unsupported expressions. Review generated SQL before running it with database
permissions.

To check both dialects locally after building the Node module, run
`node tests/sql-databases.mjs` with `duckdb`, `initdb`, `pg_ctl` and `psql`
on your PATH.

## Local implementation guides

Use a browser File or an HTTP response containing a FHIR npm package. The module
reads gzip/tar bytes directly in memory. No registry or filesystem is needed.

```js
import init, { Fhir, fmlCompile } from "@octofhir/wasm";
await init();

async function* mapPatients(file, mapText, inputs, profileUrl) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const fhir = await Fhir.fromPackages("R4", [bytes]);
  try {
    const errors = fhir.fmlCheck(mapText).filter(d => d.severity === "error");
    if (errors.length) throw Error(JSON.stringify(errors));
    const map = fmlCompile(mapText, "R4");
    for await (const input of inputs) {
      const output = await fhir.fmlTransform(map, input);
      const validation = await fhir.validate(output.target, profileUrl);
      yield { output, validation };
    }
  } finally {
    fhir.free();
  }
}
```

Pass a File or Response, FML text, an iterable of records and the target
profile URL. Consume the results with `for await...of`. Check `validation.valid`
and `output.warnings` before accepting each target. A rejected transform stops
the loop. Breaking out early also frees the instance.

- Reuse one instance for records that share a release and guide set. The first
  instance transform initializes the FHIRPath engine for that guide set. Later
  transforms reuse it with fresh input, variables and targets. Create separate
  instances when two guides define different maps at the same URL.
- For inspection alone, `readPackage(bytes)` returns the manifest and FHIR JSON
  resources directly in `package/`. Subdirectories such as examples are skipped.
  Calling it before `fromPackages` would unpack the same archive twice.
- `Fhir.fromPackages(version, [igBytes, dependencyBytes], extraResources?)`
  builds a new instance. Supply dependencies explicitly, leaving out the embedded
  core. It checks the declared FHIR release when present. There is no automatic
  dependency resolution. Use one version per canonical and at most 64 MiB of
  expanded tar data per call. Pass an empty archive array to use only loose resources.
- StructureDefinitions feed validation, FHIRPath evaluation, FML type checking,
  execution and `fhir.fmlLanguageServer()`. Imported StructureMaps and ConceptMaps
  are available to the transform engine. Terminology binding validation and
  custom profile support inside FML's embedded FHIRPath `conformsTo()` are not provided.
- `fhir.fmlTransform(textOrStructureMap, input, true)` adds a FHIR Parameters
  `trace`. Execution failures with a trace return `{error, trace}`. Other failures
  reject. Traces can contain input values. Only enable them when appropriate.
- The standalone FML functions still use core definitions. Instance FML methods
  require both the `fhir` and `mapping` features.

## Building

```sh
wasm-pack build --release --target web --out-dir pkg
```

For applications using one FHIR release, `@octofhir/wasm-r4` and `@octofhir/wasm-r5`
include only the corresponding definitions.

`shims/moka` stands in for the moka cache, which reads a clock that panics on
`wasm32-unknown-unknown`.

## Build only the engines you need

Feature switches are available since 0.1.5. `validateManyJson` and `ucumConvertMany` are available since 0.1.7.

| Cargo feature | JavaScript exports |
| --- | --- |
| `fhir` | `Fhir.create`, `evaluate`, `validate`, `validateMany` and `validateManyJson` |
| `views` | `runView`, `runViewJson`, `generateSql`, `generateDdl` |
| `mapping` | Mapping functions and `FmlLanguageServer` |
| `units` | `ucumValidate`, `ucumComparable`, `ucumAnalyse`, `ucumConvert`, `ucumConvertMany` and `UcumConverter` |

The default enables all four. For a stand-alone converter, build with only
`units`. The resulting module has no FHIR definitions or mapping engine.

```sh
wasm-pack build --release --target web --out-dir pkg --locked --no-default-features --features units
```

```js
import init, { ucumAnalyse, ucumConvert, ucumConvertMany } from "./pkg/octofhir_wasm.js";
await init();
console.log(ucumConvert(90, "km/h", "m/s")); // 25
const readings = new Float64Array([18, 36, 90]);
console.log(ucumConvertMany(readings, "km/h", "m/s")); // Float64Array [5, 10, 25]
console.log(ucumAnalyse("km/h").dimension); // L.T-1
```

The analysis returns decimal factors as strings. Use `ucumConvert` for
measurements, including temperatures and nonlinear units. Incompatible
dimensions and non-finite inputs raise an error.

For a series, `ucumConvertMany` prepares the unit pair once. Pass a
`Float64Array` or an array of numbers. The returned `Float64Array` follows
input order. The original array stays unchanged. An invalid reading throws
with its zero-based index, for example `values[1]`. No partial result is
returned. An empty array still checks the units.

Since 0.1.8, you can reuse a converter across small blocks with the same
units. The constructor checks the unit pair. A bad reading
rejects only its own block. Release the converter after the last block.

```js
import init, { UcumConverter } from "@octofhir/wasm";

await init();
const converter = new UcumConverter("mg/dL", "g/L");
try {
  for (const block of [[100, 200], [50]]) {
    console.log(converter.convertMany(block));
  }
} finally {
  converter.free();
}
```

To compare scalar, batch and prepared conversions locally, run these commands from the checkout.

```sh
wasm-pack build --release --target nodejs --out-dir target/units-node --locked --no-default-features --features units
node tests/units-bench.mjs
```

### Validate several resources

```js
const fhir = await Fhir.create("R4", [profile]);
try {
  const results = await fhir.validateMany([firstPatient, secondPatient], profile.url);
  console.log(results.map(result => result.valid));
} finally {
  fhir.free();
}
```

When checking only core rules, omit the second argument. The resource type
already selects the core schema. Pass the URL when you need an additional
profile, even if it appears in `meta.profile`.

If an HTTP response already contains a JSON array of resources, pass the text
directly to avoid building JavaScript objects and copying each field into Wasm.
Use this call inside the same `try` block in place of `validateMany`.

```js
const results = await fhir.validateManyJson(await response.text(), profile.url);
```

The call rejects malformed JSON and top-level objects, including Bundles. For objects already in JavaScript, use `validateMany`. Both methods
parse or copy the whole batch before validation.

For large inputs, send bounded slices to `validateMany` and consume each
result array before requesting the next. Each call transfers the full slice
and resolves the selected profile once. The validator releases each input
resource after checking it and retains all reports until the batch finishes.
The results follow input order. An invalid resource has its own validation
issues. Invalid arguments such as a missing resource type reject the request.
An explicit profile can be a canonical URL or `URL|version`. A missing profile
or base, wrong version or mismatched resource type also rejects the request.
Load a single version of each canonical per instance. To compare versions,
create a separate instance for each.

## One FHIR version

`@octofhir/wasm-r4` and `@octofhir/wasm-r5` hold one version each: about half the size (R4: 5.8 MB,
1.2 MB with brotli). `Fhir.create` with another version rejects. To build one yourself:

```sh
OCTOFHIR_FHIR_VERSIONS=R4 wasm-pack build --release --target web --out-dir pkg
```

## Tests

```sh
wasm-pack build --dev --target nodejs --out-dir pkg-node
node tests/smoke.mjs
node tests/mapping-bench.mjs R4
node tests/validation-bench.mjs
node tests/validation-memory.mjs
node tests/primitive-bench.mjs R4
```

The primitive benchmark times three ways to look for a given name with a
scalar value. It tests an early match, a late match and no match across
64 HumanName entries. Each call includes JS-to-Wasm input conversion.
`name.given.exists()` also counts extension-only entries. Use
`name.given.exists(hasValue())` when you need an actual value.

The R4 validation benchmark compares individual calls with batches of 8, 32
and all 67 records. It checks complete results against individual calls for
each profile selection, including the final partial batch. Timings are in
milliseconds for all 67 records. The two core-only cases report raw error
counts separately to expose duplicate diagnostics.

Run the memory check in a fresh Node process. It compares 2,048 results
with single-resource validation using synthetic R4 Patients, most with
12 unknown properties. It reports growth of the Wasm linear memory buffer
during the batch. This excludes the JS heap and depends on allocator reuse,
so compare identical build modes and Node versions.

For batch mapping timings, repeat the Node build with `--release` in place of
`--dev`. The benchmark checks complete outputs for two alternating Patients,
including an extension-only given name and a filter with no matches. It rotates
the order of three calls over 21 measured rounds after one warm-up round.
JSON output reports median milliseconds per record. Instance creation and
`fmlCompile` happen before timing. Passing a StructureMap still transfers and
decodes JSON on each call. Compare the results with your own map and release
before choosing between text and StructureMap input.

`tests/browser.html` runs the web build in a browser.

## License

MIT or Apache-2.0, at your option.

## Browser playground

[Try the R4 playground](https://octofhir.com/try/). Edit a synthetic patient,
validate JSON, run a ViewDefinition or convert units. Computation happens in a
Web Worker. The page does not send inputs to a server or save them in URLs or
browser storage. The theme preference is stored locally. Use sample data.

The playground uses the R4 build with `fhir`, `views` and `units`. To host
your own copy, run these commands from the repository root.

```sh
./playground/build.sh
python3 -m http.server 8178 --bind 127.0.0.1 --directory target/playground
```

Open [the local playground](http://127.0.0.1:8178/). To run the browser
checks in another shell, set `CHROME_BIN` to a Chrome or Chromium executable.

```sh
npm install --prefix target/browser --ignore-scripts --no-audit --no-fund playwright-core@1.66.0
NODE_PATH="$PWD/target/browser/node_modules" node tests/playground.mjs
```

For deployment, serve `target/playground` from one origin over HTTPS with
the `.wasm` file served as `application/wasm`. No API keys are needed.

Keep third-party scripts out of the page when using a CDN. On the public
instance the HTML document uses [Cache-Control: public, no-transform](https://developers.cloudflare.com/web-analytics/get-started/)
to prevent automatic analytics injection. The module can still be compressed.
