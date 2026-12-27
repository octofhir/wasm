import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const patient = JSON.parse(readFileSync(new URL("./patient.json", import.meta.url), "utf8"));
const metadata = patient.name[0]._given[2];
const extensionOnly = { given: [null], _given: [metadata] };
const expressions = {
  filter: "name.given.where(hasValue()).exists()",
  flat: "name.given.exists(hasValue())",
  nested: "name.exists(given.exists(hasValue()))",
};

export async function checkPrimitiveExists(fhir) {
  for (const [names, present, scalar] of [
    [undefined, false, false],
    [[{ family: "Doe" }], false, false],
    [[extensionOnly], true, false],
    [[{ _given: [metadata] }], true, false],
    [[extensionOnly, ...patient.name], true, true],
    [[...patient.name, extensionOnly], true, true],
    [[extensionOnly], true, false],
  ]) {
    const input = names ? { resourceType: "Patient", name: names } : { resourceType: "Patient" };
    assert.deepEqual(await fhir.evaluate("name.given.exists()", input), [present]);
    for (const expr of Object.values(expressions)) {
      assert.deepEqual(await fhir.evaluate(expr, input), [scalar], expr);
    }
  }
}

export async function measurePrimitiveExists(fhir) {
  const samples = {};
  for (const [scenario, match] of [["first", 0], ["last", 63], ["none", -1]]) {
    const input = {
      resourceType: "Patient",
      name: Array.from({ length: 64 }, (_, i) =>
        i === match ? { given: ["Ann"] } : structuredClone(extensionOnly)),
    };
    const cases = Object.entries(expressions);
    const timings = samples[scenario] = {};
    for (const [name] of cases) timings[name] = [];
    for (let round = 0; round <= 15; round++) {
      for (const [name, expr] of cases) {
        const results = [];
        const start = performance.now();
        for (let i = 0; i < 5; i++) results.push(await fhir.evaluate(expr, input));
        const elapsed = performance.now() - start;
        for (const result of results) assert.deepEqual(result, [match >= 0], expr);
        if (round) timings[name].push(elapsed / results.length);
      }
      cases.push(cases.shift());
    }
  }
  return samples;
}
