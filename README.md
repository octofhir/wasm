<p align="center"><img src=".github/banner.png" alt="octo/wasm — FHIR in the browser, no server behind it" width="100%"></p>

<p align="center"><b>The validator, FHIRPath, SQL on FHIR, FML and UCUM of OctoFHIR, in one WebAssembly module.</b></p>

<p align="center">
  <a href="https://github.com/octofhir/wasm/actions/workflows/ci.yml"><img src="https://github.com/octofhir/wasm/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="#license"><img src="https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg" alt="License: MIT OR Apache-2.0"></a>
</p>

The FHIR definitions of R4, R4B, R5 and R6 are inside: nothing is fetched, and nothing leaves the
page. That makes it fit for tools that handle patient data in the browser, for editors, and for
documentation with examples that really run.

```js
import init, { Fhir, runView, fmlCheck, fmlTransform, ucumValidate } from "@octofhir/wasm";

await init();
const fhir = await Fhir.create("R4", [profile]);   // profiles are optional

await fhir.evaluate("name.given.first()", patient);
await fhir.validate(patient, profile.url);
await runView(viewDefinition, [patient]);
fmlCheck(mapText, "R4");
await fmlTransform(mapText, patient, "R4");
ucumValidate("mg/dL");
```

| Function | Result |
|---|---|
| `Fhir.create(version, profiles?)` | `R4`, `R4B`, `R5` or `R6`, with StructureDefinitions to validate against |
| `fhir.evaluate(expression, resource?)` | FHIRPath: an array of values |
| `fhir.validate(resource, profile?)` | `{valid, errors, warnings}`. Code bindings are not checked: that takes a terminology server |
| `runView(view, resources)` | SQL on FHIR: `{columns, rows}` |
| `fmlCheck(text, version)` | FML diagnostics: syntax, paths and types |
| `fmlTransform(text, input, version)` | `{target, log, warnings, produced}` |
| `fmlFormat(text)`, `fmlCompile(text, version)`, `fmlPrint(structureMap)` | FML formatted, compiled to a StructureMap (R4 form for `R4` and `R4B`), and a StructureMap printed as FML |
| `new FmlLanguageServer(version)`, `.handle(message)` | The FML language server for an editor in the page: takes an LSP message, returns the replies |
| `ucumValidate(unit)`, `ucumComparable(left, right)` | UCUM |

Failures reject with an `Error`.

## Building

```sh
wasm-pack build --release --target web --out-dir pkg
```

The module is 12 MB, 2.5 MB with gzip and 1.6 MB with brotli; most of that is the definitions of the
four FHIR versions.

`shims/moka` stands in for the moka cache, which reads a clock that panics on
`wasm32-unknown-unknown`.

## Build only the engines you need

The feature switches and new methods below are available from `main`.
The published 0.1.3 npm packages retain the original API above.

| Cargo feature | JavaScript exports |
| --- | --- |
| `fhir` | `Fhir.create`, `evaluate`, `validate` and `validateMany` |
| `views` | `runView` |
| `mapping` | Mapping functions and `FmlLanguageServer` |
| `units` | `ucumValidate`, `ucumComparable`, `ucumAnalyse` and `ucumConvert` |

The default enables all four. For a stand-alone converter, build with only
`units`. The resulting module has no FHIR definitions or mapping engine.

```sh
wasm-pack build --release --target web --out-dir pkg --locked --no-default-features --features units
```

```js
import init, { ucumAnalyse, ucumConvert } from "./pkg/octofhir_wasm.js";
await init();
console.log(ucumConvert(90, "km/h", "m/s")); // 25
console.log(ucumAnalyse("km/h").dimension); // L.T-1
```

The analysis returns decimal factors as strings. Use `ucumConvert` for
measurements, including temperatures and nonlinear units. Incompatible
dimensions and non-finite inputs raise an error.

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
```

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
