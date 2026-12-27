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
  if (rounds === 0) {
    await checkAlias(api, fhir, version);
    await checkRecordScope(api, fhir, version);
  }
  return samples;
}

// A filter can read the current HumanName, its alias and the enclosing Patient.
async function checkAlias(api, fhir, version) {
  const text = source.replace(
    "where (use = 'official')",
    "where (src.id.exists() and family = n.family and n.use = 'official') check (family = %n.family)",
  );
  const compiled = api.fmlCompile(text, version);
  const last = { ...official, family: "Last" };
  const name = [official, { ...other, family: "Skip" }, last];
  const withId = { resourceType: "Patient", id: "p", name };
  const withoutId = { resourceType: "Patient", name };
  const selected = { resourceType: "Patient", id: "p", name: structuredClone([official, last]) };
  const empty = { resourceType: "Patient" };
  for (const [map, input, target] of [
    [text, withId, selected], [compiled, withoutId, empty],
    [compiled, withId, selected], [text, withoutId, empty],
  ]) {
    assert.deepEqual(await fhir.fmlTransform(map, input), { target, log: [], warnings: [], produced: [] });
  }
}

// Alternate outer bindings without changing the candidate names or the compiled map.
async function checkRecordScope(api, fhir, version) {
  const text = source.replace("use = 'official'", "n.family = src.id and family = %n.family");
  const compiled = api.fmlCompile(text, version);
  const name = [
    { ...official, family: "A" },
    { ...other, family: "B" },
    { family: "A", given: ["Last"] },
  ];
  const snapshot = structuredClone(name);
  for (const [id, map, indexes] of [
    ["A", text, [0, 2]], ["B", compiled, [1]], ["C", text, []], ["A", compiled, [0, 2]],
  ]) {
    const input = { resourceType: "Patient", id, name };
    const target = { resourceType: "Patient", id };
    if (indexes.length) target.name = indexes.map(index => snapshot[index]);
    const result = await fhir.fmlTransform(map, input);
    assert.deepEqual(result, { target, warnings: [], log: [], produced: [] });
    if (id === "A") result.target.name[0]._given[2].extension[0].valueCode = "changed";
    assert.deepEqual(input, { resourceType: "Patient", id, name: snapshot });
  }
}
