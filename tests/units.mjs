// Shared checks for both the complete and the stand-alone unit module.
import assert from "node:assert/strict";

export function checkUnits(api) {
  assert.equal(api.ucumValidate("mg/dL"), true);
  assert.equal(api.ucumValidate("nonsense["), false);
  assert.equal(api.ucumComparable("mg", "kg"), true);
  assert.equal(api.ucumComparable("m", "s"), false);
  assert.equal(api.ucumConvert(90, "km/h", "m/s"), 25);
  assert.ok(Math.abs(api.ucumConvert(20, "Cel", "[degF]") - 68) < 1e-10);
  assert.ok(Math.abs(api.ucumConvert(7, "[pH]", "mol/L") - 1e-7) < 1e-16);
  assert.throws(() => api.ucumConvert(1, "mg", "s"));
  assert.throws(() => api.ucumConvert(Infinity, "mg", "kg"));
  assert.equal(api.ucumAnalyse("km/h").dimension, "L.T-1");
  assert.equal(api.ucumAnalyse("10*1000").factor, "1e1000");
  assert.throws(() => api.ucumAnalyse("not_a_unit"));
}

if (process.argv.includes("--standalone")) {
  const { createRequire } = await import("node:module");
  const api = createRequire(import.meta.url)("../target/units-node/octofhir_wasm.js");
  checkUnits(api);
  for (const name of ["Fhir", "FmlLanguageServer", "fmlTransform", "runView"]) {
    assert.equal(api[name], undefined, name);
  }
  console.log("standalone units ok");
}
