import api from "../pkg-node/octofhir_wasm.js";
import { checkPrimitiveExists, measurePrimitiveExists } from "./primitive-exists.mjs";

const version = process.argv[2] ?? "R4";
const fhir = await api.Fhir.create(version, []);
try {
  await checkPrimitiveExists(fhir);
  const samples = await measurePrimitiveExists(fhir);
  const medianMs = {};
  for (const [scenario, timings] of Object.entries(samples)) {
    medianMs[scenario] = {};
    for (const [name, values] of Object.entries(timings)) {
      medianMs[scenario][name] = [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
    }
  }
  console.log(JSON.stringify({ version, node: process.version, medianMs, samples }));
} finally {
  fhir.free();
}
