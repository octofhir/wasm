// Runs the Node build: wasm-pack build --dev --target nodejs --out-dir pkg-node
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { checkUnits } from "./units.mjs";
import { checkSql } from "./sql.mjs";
import { checkProfileSelection } from "./profile-selection.mjs";
import { checkPatient } from "./patient.mjs";

const require = createRequire(import.meta.url);
const {
  Fhir, fmlCheck, fmlTransform, fmlFormat, fmlCompile, fmlPrint, FmlLanguageServer,
  runView, runViewJson,
} = require("../pkg-node/octofhir_wasm.js");

const patient = {
  resourceType: "Patient",
  id: "p",
  gender: "female",
  name: [{ family: "Doe", given: ["Ann"] }],
};

const profile = require("./birth-date-profile.json");

checkUnits(require("../pkg-node/octofhir_wasm.js"));
console.log("ucum ok");

const view = {
  resourceType: "ViewDefinition",
  status: "active",
  resource: "Patient",
  select: [{ column: [{ name: "id", path: "id" }, { name: "gender", path: "gender" }] }],
};
const table = await runView(view, [patient]);
assert.deepEqual(table.rows, [{ id: "p", gender: "female" }]);
assert.deepEqual(await runViewJson(view, JSON.stringify([patient])), table);
await assert.rejects(runViewJson(view, "{}"), /array/);
await assert.rejects(runViewJson(view, "["));
const bounds = {
  ...view, resource: "Observation",
  select: [{ column: ["low", "high"].map(name => ({
    name, type: "decimal", path: `value.ofType(Quantity).value.${name}Boundary()`,
  })) }],
};
const raw = '[{"resourceType":"Observation","valueQuantity":{"value":1.0}}]';
assert.deepEqual((await runViewJson(bounds, raw)).rows, [{ low: 0.95, high: 1.05 }]);
console.log("view ok");
checkSql(require("../pkg-node/octofhir_wasm.js"));
console.log("sql generation ok");

await checkProfileSelection(require("../pkg-node/octofhir_wasm.js"), "R4");
const started = performance.now();
const fhir = await Fhir.create("R4", [profile]);
await checkPatient(fhir);
console.log("create", Math.round(performance.now() - started), "ms");

assert.deepEqual(await fhir.evaluate("name.given.first()", patient), ["Ann"]);
assert.deepEqual(await fhir.evaluate("1 + 2"), [3]);
await assert.rejects(() => fhir.evaluate("1 +"));
console.log("fhirpath ok");

const valid = await fhir.validate(patient);
assert.equal(valid.valid, true, JSON.stringify(valid));
const broken = await fhir.validate({ resourceType: "Patient", nonsense: 1 });
assert.equal(broken.valid, false);
const missing = await fhir.validate(patient, profile.url);
assert.equal(missing.valid, false, JSON.stringify(missing));
const profiled = { ...patient, birthDate: "1990-02-04" };
const exact = profile.url + "|1.2.0";
assert.equal((await fhir.validate(profiled, exact)).valid, true);
assert.equal((await fhir.validate(patient, exact)).valid, false);
await assert.rejects(() => fhir.validate(patient, profile.url + "|1.3.0"), /Unknown profile/);
await assert.rejects(() => fhir.validate(patient, "http://example.org/missing"), /Unknown profile/);
await assert.rejects(() => fhir.validate({resourceType:"Observation"}, exact), /constrains Patient/);
await assert.rejects(() => Fhir.create("R4", [profile, {...profile, version:"2"}]), /Duplicate profile/);
const incomplete = await Fhir.create("R4", [{...profile, baseDefinition:"http://example.org/missing"}]);
await assert.rejects(() => incomplete.validate(profiled, exact), /Unknown baseDefinition/);
incomplete.free();
const inputs = [patient, profiled, {...patient,nonsense:1}];
assert.deepEqual(await fhir.validateMany(inputs,exact), await Promise.all(inputs.map(p=>fhir.validate(p,exact))));
await assert.rejects(() => fhir.validateMany([profiled, {}, patient], exact), /resourceType/);
await assert.rejects(() => fhir.validateMany([profiled, {resourceType:"Observation"}], exact), /constrains Patient/);
assert.deepEqual(await fhir.validateMany([profiled], exact), [await fhir.validate(profiled, exact)]);
assert.deepEqual(await fhir.validateMany([]), []);
await assert.rejects(() => fhir.validateMany({}), /array/);
await assert.rejects(() => fhir.validateMany([], "http://example.org/missing"), /Unknown profile/);
console.log("validate ok", missing.errors[0].message);

const map = `map "http://example.org/StructureMap/copy" = "copy"
uses "http://hl7.org/fhir/StructureDefinition/Patient" as source
uses "http://hl7.org/fhir/StructureDefinition/Patient" as target
group copy(source src : Patient, target tgt : Patient) {
  src.gender as g -> tgt.gender = g;
  src.id -> tgt.id = 'copied' "id";
}
`;
assert.deepEqual(fmlCheck(map, "R4"), []);
const typo = fmlCheck(map.replace("tgt.gender", "tgt.gendr"), "R4");
assert.equal(typo.length, 1, JSON.stringify(typo));
const output = await fmlTransform(map, patient, "R4");
assert.equal(output.target.gender, "female", JSON.stringify(output));
assert.equal(output.target.id, "copied");
console.log("fml ok", typo[0].message);

assert.ok(fmlFormat(map.replace("src.gender as g", "src.gender   as g")).includes("src.gender as g"));
const structureMap = fmlCompile(map, "R4");
assert.equal(structureMap.resourceType, "StructureMap");
assert.ok(fmlPrint(structureMap).includes("group copy("));
const lsp = new FmlLanguageServer("R4");
lsp.handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: { capabilities: {} } });
const opened = lsp.handle({
  jsonrpc: "2.0", method: "textDocument/didOpen",
  params: { textDocument: { uri: "file:///m.fml", languageId: "fml", version: 1, text: map } },
});
assert.deepEqual(opened[0].params.diagnostics, []);
const [completion] = lsp.handle({
  jsonrpc: "2.0", id: 2, method: "textDocument/completion",
  params: { textDocument: { uri: "file:///m.fml" }, position: { line: 4, character: 6 } },
});
assert.ok(completion.result.items.some((item) => item.label === "birthDate"), JSON.stringify(completion));
console.log("fml tools ok");

// A build for one version (OCTOFHIR_FHIR_VERSIONS=R4) says so for the others.
if (process.env.OCTOFHIR_FHIR_VERSIONS === "R4") {
  await assert.rejects(Fhir.create("R5", []), /This build has no R5/);
  console.log("one version ok");
}

import { checkIG } from "./ig.mjs";
await checkIG(require("../pkg-node/octofhir_wasm.js"), profile);
