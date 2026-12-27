// Run in a fresh Node process. The WASM memory buffer can grow but never shrinks.
import assert from "node:assert/strict";
import api from "../pkg-node/octofhir_wasm.js";

// The validation assertions also run with bindings that hide linear memory.
const bytes = () => api.__wasm?.memory?.buffer?.byteLength ?? null;
const fhir = await api.Fhir.create("R4", []);
try {
  const extras = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ["extra" + i, "x"]));
  const valid = { resourceType: "Patient", id: "example" };
  const invalid = { ...valid, ...extras };
  const expected = [await fhir.validate(valid), await fhir.validate(invalid)];
  assert.equal(expected[0].valid, true);
  assert.equal(expected[1].errors.length, 12);

  const records = Array.from({ length: 2048 }, (_, i) => ({
    ...(i % 8 === 0 ? valid : invalid), id: "test-" + i,
  }));
  const before = bytes();
  const results = await fhir.validateMany(records);
  const after = bytes();
  assert.equal(results.length, records.length);
  for (const [i, result] of results.entries()) {
    assert.deepEqual(result, expected[i % 8 === 0 ? 0 : 1]);
  }
  // No shared arrays, even when diagnostics repeat across records.
  results[1].errors.length = 0;
  assert.deepEqual(results[2], expected[1]);
  console.log(JSON.stringify({
    node: process.version, records: records.length,
    beforeBytes: before, afterBytes: after, growthBytes: after === null || before === null ? null : after - before,
  }));
} finally {
  fhir.free();
}
