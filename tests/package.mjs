// Pack the web build, install it offline, and exercise the same archive that npm will publish.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkUnits } from "./units.mjs";
import { checkMapping } from "./mapping.mjs";
import { checkProfileSelection } from "./profile-selection.mjs";
import { checkPrimitiveExists } from "./primitive-exists.mjs";
import { checkPatient } from "./patient.mjs";

const [directory, name] = process.argv.slice(2);
const variants = new Map([
  ["@octofhir/wasm", ["R4", "R4B", "R5", "R6"]],
  ["@octofhir/wasm-r4", ["R4"]],
  ["@octofhir/wasm-r5", ["R5"]],
]);
const expected = variants.get(name);
assert.ok(expected, "Expected a supported npm package name");
const source = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
assert.equal(source.name, name);
// npm 11 and 12 return different JSON shapes. Both print the filename in silent mode.
const filename = execFileSync("npm", ["pack", "--ignore-scripts", "--silent", resolve(directory)], {
  encoding: "utf8",
}).trim();
assert.equal(filename, name.slice(1).replace("/", "-") + "-" + source.version + ".tgz");
const consumer = mkdtempSync(resolve("package-test-"));
try {
  execFileSync("npm", [
    "--prefix", consumer, "install", "--ignore-scripts", "--offline", "--no-audit", "--no-fund", resolve(filename),
  ], { cwd: consumer });
  const root = join(consumer, "node_modules", name);
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(manifest.name, name);
  assert.equal(manifest.version, source.version);
  const types = readFileSync(join(root, manifest.types), "utf8");
  assert.match(types, /\bvalidateMany\(/);
  assert.match(types, /\bvalidateManyJson\(/);
  assert.match(types, /\bucumAnalyse\([^)]*\): UcumAnalysis;/);
  assert.match(types, /\bucumConvertMany\([^)]*\): Float64Array;/);
  assert.match(types, /export class UcumConverter\b/);
  assert.match(types, /\bconvertMany\(values: Float64Array \| number\[\]\): Float64Array;/);
  const api = await import(pathToFileURL(join(root, manifest.module ?? manifest.main)));
  await api.default({ module_or_path: readFileSync(join(root, "octofhir_wasm_bg.wasm")) });
  checkUnits(api);
  assert.equal(typeof api.readPackage, "function");
  assert.equal(typeof api.Fhir.fromPackages, "function");
  for (const version of variants.get("@octofhir/wasm")) {
    if (!expected.includes(version)) {
      await assert.rejects(api.Fhir.create(version, []), new RegExp("This build has no " + version));
      continue;
    }
    await checkProfileSelection(api, version);
    const fhir = await api.Fhir.create(version, []);
    if (version === "R4") await checkPatient(fhir);
    await checkPrimitiveExists(fhir);
    await checkMapping(api, fhir, version);
    const context = await api.Fhir.fromPackages(version, []);
    const mapping = `map "http://example.org/simple" = "simple"
uses "http://hl7.org/fhir/StructureDefinition/Patient" as target
group Main(source src, target tgt : Patient) {
  src.dob as d -> tgt.birthDate = d;
}`;
    assert.deepEqual(context.fmlCheck(mapping), []);
    const output = await context.fmlTransform(mapping, {dob:"2000-01-01"});
    assert.equal(output.target.birthDate, "2000-01-01");
    context.free();
    if (version === "R5") {
      // Element.ele-1 must not leak through Base onto a resource with only an id.
      const minimal = await fhir.validate({ resourceType: "Patient", id: "test" });
      assert.equal(minimal.valid, true, JSON.stringify(minimal));
    }
    const patient = { resourceType: "Patient", id: "test", active: true };
    assert.deepEqual(await fhir.evaluate("Patient.id", patient), ["test"]);
    const results = await fhir.validateMany([patient, { ...patient, nonsense: 1 }]);
    assert.deepEqual(results.map((result) => result.valid), [true, false], JSON.stringify(results));
    assert.ok(results[1].errors.some((e) => e.type === "FS1001" && e.path.at(-1) === "nonsense"));
    fhir.free();
  }
  console.log(filename);
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
