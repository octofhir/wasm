// Node R4 build. One shared instance, distinct records and complete result comparisons.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import api from "../pkg-node/octofhir_wasm.js";

const require = createRequire(import.meta.url);
const profile = require("./birth-date-profile.json");
const patient = require("./patient.json");
const { birthDate, ...missing } = patient;
const fixtures = [
  patient,
  missing,
  { ...patient, contact: [{ gender: "female" }] },
  { ...patient, managingOrganization: { reference: "Organization?identifier" } },
];
const records = Array.from({ length: 67 }, (_, i) => ({
  ...structuredClone(fixtures[i % fixtures.length]), id: "test-" + i,
}));
const fhir = await api.Fhir.create("R4", [profile]);

async function validate(size, key) {
  const results = [];
  if (!size) {
    for (const resource of records) results.push(await fhir.validate(resource, key));
  } else {
    for (let i = 0; i < records.length; i += size) {
      results.push(...await fhir.validateMany(records.slice(i, i + size), key));
    }
  }
  return results;
}

try {
  const exact = profile.url + "|" + profile.version;
  const expected = await validate(0, exact);
  const base = await validate(0);
  assert.deepEqual(expected.slice(0, 4).map(r => r.valid), [true, false, false, false]);
  assert.ok(expected[1].errors.some(e => e.type === "FS1011"));
  assert.ok(expected[2].errors.some(e => e["constraint-key"] === "pat-1"));
  assert.ok(expected[3].errors.some(e => e.type === "FS1014"));
  assert.equal(base[1].valid, true);
  const explicit = await validate(0, profile.baseDefinition);
  const text = JSON.stringify(records);
  const cases = [
    ["single", expected, () => validate(0, exact)],
    ["batch8", expected, () => validate(8, exact)],
    ["batch32", expected, () => validate(32, exact)],
    ["batchAll", expected, () => validate(records.length, exact)],
    ["parseThenBatch", expected, () => fhir.validateMany(JSON.parse(text), exact)],
    ["jsonBatch", expected, () => fhir.validateManyJson(text, exact)],
    ["implicitCore", base, () => validate(32)],
    ["explicitCore", explicit, () => validate(32, profile.baseDefinition)],
  ];
  const samples = Object.fromEntries(cases.map(([name]) => [name, []]));
  for (let round = 0; round <= 12; round++) {
    for (const [name, reference, run] of cases) {
      const start = performance.now();
      const results = await run();
      const elapsed = performance.now() - start;
      assert.deepEqual(results, reference, name);
      if (round) samples[name].push(elapsed);
    }
    cases.push(cases.shift());
  }
  const medianMs = {};
  for (const [name, times] of Object.entries(samples)) {
    const sorted = [...times].sort((a, b) => a - b);
    const mid = sorted.length / 2;
    medianMs[name] = (sorted[mid - 1] + sorted[mid]) / 2;
  }
  // Selecting the resource's own core definition must not repeat issues.
  assert.deepEqual(explicit, base);
  const errorCount = rows => rows.reduce((sum, r) => sum + r.errors.length, 0);
  console.log(JSON.stringify({
    node: process.version, records: records.length, medianMs, samples,
    implicitCoreErrors: errorCount(base), explicitCoreErrors: errorCount(explicit),
  }));
} finally {
  fhir.free();
}
