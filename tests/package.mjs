// Pack the web build, install it offline, and exercise the same archive that npm will publish.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { checkUnits } from "./units.mjs";

const [directory, name] = process.argv.slice(2);
const variants = new Map([
  ["@octofhir/wasm", ["R4", "R4B", "R5", "R6"]],
  ["@octofhir/wasm-r4", ["R4"]],
  ["@octofhir/wasm-r5", ["R5"]],
]);
const expected = variants.get(name);
assert.ok(expected, "Expected a supported npm package name");
const packed = execFileSync("npm", ["pack", "--ignore-scripts", "--json", resolve(directory)], {
  encoding: "utf8",
});
const [archive] = JSON.parse(packed);
assert.equal(archive.name, name);
const consumer = mkdtempSync(resolve("package-test-"));
try {
  execFileSync("npm", [
    "install", "--ignore-scripts", "--offline", "--no-audit", "--no-fund", resolve(archive.filename),
  ], { cwd: consumer });
  const root = join(consumer, "node_modules", name);
  const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  assert.equal(manifest.version, archive.version);
  assert.ok(readFileSync(join(root, manifest.types), "utf8").includes("validateMany"));
  const api = await import(pathToFileURL(join(root, manifest.module ?? manifest.main)));
  await api.default({ module_or_path: readFileSync(join(root, "octofhir_wasm_bg.wasm")) });
  checkUnits(api);
  for (const version of variants.get("@octofhir/wasm")) {
    if (!expected.includes(version)) {
      await assert.rejects(api.Fhir.create(version, []), new RegExp("This build has no " + version));
      continue;
    }
    const fhir = await api.Fhir.create(version, []);
    const patient = { resourceType: "Patient", id: "test", active: true };
    assert.deepEqual(await fhir.evaluate("Patient.id", patient), ["test"]);
    const results = await fhir.validateMany([patient, { ...patient, nonsense: 1 }]);
    assert.deepEqual(results.map((result) => result.valid), [true, false], JSON.stringify(results));
    assert.ok(results[1].errors.some((e) => e.type === "FS1001" && e.path.at(-1) === "nonsense"));
    fhir.free();
  }
  console.log(archive.filename);
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
