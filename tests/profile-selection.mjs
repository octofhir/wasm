import assert from "node:assert/strict";
import { createRequire } from "node:module";

const { fhirVersion, ...birth } = createRequire(import.meta.url)("./birth-date-profile.json");
const active = {
  ...birth,
  name: "Active",
  url: "http://example.org/StructureDefinition/active",
  differential: { element: [
    { id: "Patient", path: "Patient" },
    { id: "Patient.active", path: "Patient.active", min: 1 },
  ] },
};

export async function checkProfileSelection(api, version) {
  const fhir = await api.Fhir.create(version, [birth, active]);
  const patient = { resourceType: "Patient", id: "test" };
  const inputs = [
    { ...patient, active: false },
    { ...patient, birthDate: "2001-01-01" },
    { ...patient, contact: [{ gender: "male" }, { gender: "female" }] },
    { ...patient, managingOrganization: { reference: "Organization?identifier" } },
    { ...patient, nonsense: 1 },
  ];
  try {
    const base = await fhir.validateMany(inputs);
    const mixed = [patient, { resourceType: "Observation" }, patient];
    const expected = [];
    for (const input of mixed) expected.push(await fhir.validate(input));
    assert.deepEqual(await fhir.validateMany(mixed), expected);
    assert.deepEqual(await fhir.validateManyJson(JSON.stringify(mixed)), expected);
    // A core-only instance must not inherit a profile from another instance.
    const core = await api.Fhir.create(version, []);
    try {
      assert.deepEqual(await core.validateMany(inputs), base);
      await assert.rejects(core.validate(patient, birth.url), /Unknown profile/);
      assert.deepEqual(await core.evaluate("Patient.id", patient), ["test"]);
    } finally {
      core.free();
    }
    const json = JSON.stringify(inputs);
    assert.deepEqual(await fhir.validateManyJson(json), base);
    assert.deepEqual(await fhir.validateManyJson("[]"), []);
    await assert.rejects(fhir.validateManyJson("{}"), /sequence/);
    await assert.rejects(fhir.validateManyJson("[{}]"), /resourceType/);
    await assert.rejects(fhir.validateManyJson("[1,"), /EOF/);
    await assert.rejects(fhir.validateManyJson("[] trailing"), /trailing/);
    await assert.rejects(fhir.validateManyJson("[]", "http://example.org/missing"), /Unknown profile/);
    assert.deepEqual(base.map(r => r.valid), [true, true, false, false, false]);
    // Two failures of the same invariant at different locations must survive.
    const contacts = base[2].errors.filter(e => e["constraint-key"] === "pat-1");
    assert.deepEqual(contacts.map(e => e.path.at(-1)), ["contact[0]", "contact[1]"]);
    assert.ok(base[3].errors.some(e => e.type === "FS1014"));
    assert.ok(base[4].errors.some(e => e.type === "FS1001"));
    for (const [profile, valid, field] of [
      [birth, [false, true], "birthDate"],
      [active, [true, false], "active"],
    ]) {
      const key = profile.url + "|" + profile.version;
      const results = await fhir.validateMany(inputs, key);
      assert.deepEqual(await fhir.validateManyJson(json, key), results);
      for (const [i, input] of inputs.entries()) {
        assert.deepEqual(results[i], await fhir.validate(input, key));
      }
      await assert.rejects(
        fhir.validateMany([patient, { resourceType: "Observation" }], key),
        /constrains Patient, received Observation/,
      );
      await assert.rejects(
        fhir.validateManyJson(JSON.stringify([patient, {}]), key),
        /resourceType/,
      );
      assert.deepEqual(await fhir.validateMany([], key), []);
      assert.deepEqual(results.map(r => r.valid), [...valid, false, false, false]);
      for (const index of [valid.indexOf(false), 2, 3, 4]) {
        assert.ok(results[index].errors.some(e => e.type === "FS1011" && e.message.includes(field)));
      }
      for (const index of [2, 3, 4]) {
        assert.ok(results[index].errors.some(e => e.type === base[index].errors[0].type));
      }
    }
    // A failed profile lookup or compilation must not affect later batches.
    const unknown = [{ resourceType: "UnknownFixture" }, { resourceType: "UnknownFixture" }];
    const fallback = [];
    for (const input of unknown) fallback.push(await fhir.validate(input));
    const wrongType = [{ resourceType: "Observation" }, { resourceType: "Observation" }];
    const selected = birth.url + "|" + birth.version;
    for (const validate of [
      (rows, key) => fhir.validateMany(rows, key),
      (rows, key) => fhir.validateManyJson(JSON.stringify(rows), key),
    ]) {
      const initial = await validate(inputs, selected);
      assert.deepEqual(await validate(unknown), fallback);
      await assert.rejects(validate(wrongType, selected), /constrains Patient/);
      await assert.rejects(validate([patient, {}], birth.url + "|9.9.9"), /Unknown profile/);
      assert.deepEqual(await validate(inputs, selected), initial);
    }
    await assert.rejects(fhir.validate({ resourceType: "Observation" }, birth.baseDefinition), /constrains Patient/);
    assert.deepEqual(await fhir.validateMany(inputs, birth.baseDefinition), base, version);
    assert.deepEqual(await fhir.validate(inputs[2], birth.baseDefinition), base[2], version);
  } finally {
    fhir.free();
  }
}
