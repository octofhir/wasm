import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const patient = JSON.parse(readFileSync(new URL("./patient.json", import.meta.url), "utf8"));

export async function checkPatient(fhir) {
  // The third given name has an extension but no scalar value. Its index is significant.
  for (const [expression, expected] of [
    ["name.given.where(hasValue())", ["Ann", "Marie"]],
    ["name.given.extension.value", ["unknown"]],
    ["Patient.name.given.pathname()", [0, 1, 2].map(i => `Patient.name[0].given[${i}]`)],
    ["birthDate", ["1990-02-04"]],
    ["birthDate.pathname(true)", ["Patient.birthDate"]],
    ["Patient.birthDate.pathname(true)", ["Patient.birthDate"]],
  ]) {
    assert.deepEqual(await fhir.evaluate(expression, patient), expected, expression);
  }

  const [valid, contact, reference] = await fhir.validateMany([
    patient,
    { ...patient, contact: [{ gender: "female" }] },
    { ...patient, managingOrganization: { reference: "Organization?identifier" } },
  ]);
  assert.equal(valid.valid, true, JSON.stringify(valid));
  assert.equal(contact.valid, false);
  assert.ok(contact.errors.some(e => e["constraint-key"] === "pat-1"), JSON.stringify(contact));
  assert.equal(reference.valid, false);
  assert.ok(reference.errors.some(e =>
    e.type === "FS1014" && e.path.join(".") === "Patient.managingOrganization.reference"
  ), JSON.stringify(reference));
}
