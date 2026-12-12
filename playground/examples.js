const pretty = value => JSON.stringify(value, null, 2);
const patient = {
  resourceType: "Patient",
  id: "example",
  active: true,
  name: [{ family: "Rivera", given: ["Ari", "Kai"] }],
};
const group = [
  { resourceType: "Patient", id: "a", active: true },
  { resourceType: "Patient", id: "b", active: false },
];
const view = {
  resourceType: "ViewDefinition",
  status: "active",
  resource: "Patient",
  select: [{ column: [{ name: "id", path: "id" }, { name: "active", path: "active" }] }],
};
const jsonField = (id, label, rows) => ({id, label, rows, type: "json"});
const resource = jsonField("resource", "FHIR R4 resource · JSON", 7);

export const examples = {
  fhirpath: {
    title: "Explore a resource with FHIRPath",
    hint: "The result is a collection, even when the expression returns one value.",
    docs: "https://github.com/octofhir/fhirpath-rs",
    fields: [{ id: "expression", label: "Expression" }, resource],
    samples: [
      ["Given names", { expression: "Patient.name.given", resource: patient }],
      ["First family name", { expression: "name.family.first()", resource: patient }],
      ["Filter a collection", { expression: "telecom.where(system = 'email').value",
        resource: { resourceType: "Patient", telecom: [
          { system: "phone", value: "555-0100" },
          { system: "email", value: "demo@example.org" },
        ] } }],
    ],
  },
  validate: {
    title: "Check a resource against FHIR R4",
    hint: "Checks structure and invariants. Terminology services and custom profiles are disabled here.",
    docs: "https://github.com/octofhir/fhirschema-rs/blob/main/docs/OFFICIAL_VALIDATION.md",
    fields: [{...resource, rows: 12}],
    samples: [
      ["Unknown element", { resource: { resourceType: "Patient", id: "example", activ: true } }],
      ["Valid patient", { resource: patient }],
      ["Missing required fields", { resource: { resourceType: "Observation", id: "sample" } }],
    ],
  },
  view: {
    title: "Project resources into a table",
    hint: "Edit the ViewDefinition to change which values become columns in each row.",
    docs: "https://github.com/octofhir/sof",
    fields: [jsonField("view", "ViewDefinition · JSON", 8), jsonField("resources", "FHIR R4 resources · JSON array", 5)],
    samples: [
      ["One row per patient", { view, resources: group }],
      ["Only active patients", { view: {...view, where: [{path: "active = true"}]}, resources: group }],
    ],
  },
  units: {
    title: "Convert between UCUM units",
    hint: "Unit codes are case sensitive. Try changing the measurement or either code.",
    docs: "https://github.com/octofhir/ucum-rs",
    fields: [{ id: "value", type: "number", label: "Value" }, { id: "from", label: "From · UCUM code" }, { id: "to", label: "To · UCUM code" }],
    samples: [
      ["Speed", { value: 90, from: "km/h", to: "m/s" }],
      ["Temperature", { value: 20, from: "Cel", to: "[degF]" }],
      ["Mass", { value: 500, from: "mg", to: "g" }],
      ["Incompatible units", { value: 1, from: "kg", to: "s" }],
    ],
  },
};

export function read(fields) {
  const values = {};
  for (const {id, label, type} of fields) {
    const text = document.getElementById("field-" + id).value;
    if (!text.trim()) throw new Error(label + " is required.");
    if (type === "number") {
      if (!Number.isFinite(Number(text))) throw new Error("Enter a finite number.");
      values[id] = Number(text);
    } else if (type === "json") {
      try { values[id] = JSON.parse(text); }
      catch (error) { throw new Error(label + " — " + error.message); }
      if (id === "resources") {
        if (!Array.isArray(values[id])) throw new Error("Resources must be a JSON array.");
      } else if (!values[id] || typeof values[id] !== "object" || Array.isArray(values[id])) {
        throw new Error(label + " must be a JSON object.");
      }
    } else values[id] = text;
  }
  return values;
}

// Snippets are displayed as plain text and never evaluated by this page.
export function snippet(mode, data) {
  const units = mode === "units";
  const name = {fhirpath: "Fhir", validate: "Fhir", view: "runView", units: "ucumConvert"}[mode];
  const source = units ? "./engine/octofhir_wasm.js" : "@octofhir/wasm-r4";
  const lines = [
    'import init, { ' + name + ' } from ' + pretty(source) + ';',
    'await init();', '',
  ];
  if (mode === "view") {
    lines.push('const view = ' + pretty(data.view) + ';',
      'const resources = ' + pretty(data.resources) + ';',
      'console.log(await runView(view, resources));');
  } else if (units) {
    lines.push('console.log(ucumConvert(' + [data.value, data.from, data.to].map(pretty).join(", ") + '));');
  } else {
    lines.push('const fhir = await Fhir.create("R4");',
      'const resource = ' + pretty(data.resource) + ';',
      mode === "validate" ? 'console.log(await fhir.validate(resource));'
        : 'console.log(await fhir.evaluate(' + pretty(data.expression) + ', resource));',
      'fhir.free();');
  }
  return lines.join("\n");
}
