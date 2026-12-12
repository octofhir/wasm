import init, { Fhir, runView, ucumConvert, ucumAnalyse } from "./engine/octofhir_wasm.js";

let fhir;
async function execute(mode, data) {
  if (mode === "units") {
    return {
      value: ucumConvert(data.value, data.from, data.to),
      code: data.to,
      dimension: ucumAnalyse(data.to).dimension,
    };
  }
  if (mode === "view") return runView(data.view, data.resources);
  fhir ??= await Fhir.create("R4");
  if (mode === "validate") return fhir.validate(data.resource);
  return fhir.evaluate(data.expression, data.resource);
}

self.onmessage = async ({data: {mode, data}}) => {
  try {
    const start = performance.now();
    const result = await execute(mode, data);
    self.postMessage({result, elapsed: performance.now() - start});
  } catch (error) {
    self.postMessage({error: String(error?.message || error), restart: error instanceof WebAssembly.RuntimeError});
  }
};
try {
  await init();
  self.postMessage({ready: true});
} catch {
  self.postMessage({error: "Could not load the local WebAssembly module. Run again to retry.", restart: true});
}
