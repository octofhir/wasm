// Run after the Node build. Each sample includes two sequential transforms.
import api from "../pkg-node/octofhir_wasm.js";
import { checkMapping } from "./mapping.mjs";

const version = process.argv[2] ?? "R4";
const fhir = await api.Fhir.create(version, []);
try {
  const samples = await checkMapping(api, fhir, version, 21);
  const medians = {};
  for (const [name, values] of Object.entries(samples)) {
    medians[name] = [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
  }
  console.log(JSON.stringify({ version, node: process.version, medianMsPerRecord: medians, samples }));
} finally {
  fhir.free();
}
