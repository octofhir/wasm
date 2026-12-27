import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const patient = JSON.parse(readFileSync(new URL("./patient.json", import.meta.url), "utf8"));
const source = `/// url = 'http://example.org/StructureMap/OfficialNames'
/// name = 'OfficialNames'
uses "http://hl7.org/fhir/StructureDefinition/Patient" alias Patient as source
uses "http://hl7.org/fhir/StructureDefinition/Patient" alias Patient as target
group Main(source src : Patient, target tgt : Patient) {
  src.id as i -> tgt.id = i "id";
  src.name as n where (use = 'official') -> tgt.name = n "official";
}`;
const official = { use: "official", ...patient.name[0] };
const other = { use: "usual", given: ["Sam"] };
const inputs = [
  { ...patient, name: [other, official] },
  { resourceType: "Patient", id: "other", name: [other] },
];
const expected = [
  { resourceType: "Patient", id: patient.id, name: structuredClone([official]) },
  { resourceType: "Patient", id: "other" },
].map(target => ({ target, log: [], warnings: [], produced: [] }));

// The second record must never inherit the first record's name or extensions.
export async function checkMapping(api, fhir, version, rounds = 0) {
  const map = api.fmlCompile(source, version);
  // Both calls can enter the lazy initializer before either one completes.
  const concurrent = await Promise.allSettled([
    fhir.fmlTransform(source, inputs[0]),
    fhir.fmlTransform(map, inputs[1]),
  ]);
  assert.deepEqual(concurrent, expected.map(value => ({ status: "fulfilled", value })));

  const run = [
    ["standalone", input => api.fmlTransform(source, input, version)],
    ["instanceText", input => fhir.fmlTransform(source, input)],
    ["instanceMap", input => fhir.fmlTransform(map, input)],
  ];
  const samples = Object.fromEntries(run.map(([name]) => [name, []]));
  for (let round = 0; round <= rounds; round++) {
    for (const [name, transform] of run) {
      const results = [];
      const start = performance.now();
      for (const input of inputs) results.push(await transform(input));
      const elapsed = performance.now() - start;
      assert.deepEqual(results, expected, version + " " + name);
      if (round) samples[name].push(elapsed / inputs.length);
    }
    run.push(run.shift());
  }
  return samples;
}
