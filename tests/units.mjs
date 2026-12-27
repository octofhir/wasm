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
  for (const [from, to, readings] of [
    ["km/h", "m/s", [0, 18, 36, 90]],
    ["Cel", "[degF]", [-40, 0, 20]],
    ["[pH]", "mol/L", [5, 7, 7.4]],
    ["[IU]/mL", "[IU]/L", [0, 1, 2.5]],
    ["kPa", "mm[Hg]", [2, 100]],
  ]) {
    const input = new Float64Array(readings);
    const expected = input.map(value => api.ucumConvert(value, from, to));
    assert.deepEqual(api.ucumConvertMany(input, from, to), expected);
    const converter = new api.UcumConverter(from, to);
    try {
      const bad = new Float64Array([readings[0], NaN]);
      const original = bad.slice();
      assert.deepEqual(converter.convertMany(input), expected);
      assert.throws(() => converter.convertMany(bad), /values\[1\]/);
      assert.deepEqual(bad, original);
      assert.deepEqual(converter.convertMany(new Float64Array()), new Float64Array());
      assert.deepEqual(converter.convertMany(input), expected);
    } finally {
      converter.free();
    }
    assert.deepEqual(input, new Float64Array(readings));
  }
  assert.throws(() => new api.UcumConverter("mg", "s"));
  const readings = new Float64Array([NaN, 36, 72, Infinity]);
  assert.deepEqual(api.ucumConvertMany(readings.subarray(1, 3), "km/h", "m/s"), new Float64Array([10, 20]));
  assert.deepEqual(api.ucumConvertMany([1, 2], "[IU]/mL", "[IU]/L"), new Float64Array([1000, 2000]));
  assert.throws(() => api.ucumConvertMany([1, Number.MAX_VALUE], "kg", "mg"), /values\[1\]/);
  const empty = new Float64Array();
  assert.deepEqual(api.ucumConvertMany(empty, "mg", "kg"), empty);
  assert.throws(() => api.ucumConvertMany(empty, "mg", "s"));
  assert.throws(() => api.ucumConvertMany(empty, "[IU]/mL", "/mL"));
  for (const bad of [NaN, Infinity, -Infinity, 0, -1]) {
    const input = new Float64Array([1e-7, bad, 1]);
    const copy = input.slice();
    assert.throws(() => api.ucumConvertMany(input, "mol/L", "[pH]"), /values\[1\]/);
    assert.deepEqual(input, copy);
  }
  assert.deepEqual(api.ucumAnalyse("Cel"), {
    code: "Cel", dimension: "Θ", dimensionless: false, special: true,
    factor: "1", scale: "1", offset: "273.15", arbitrary: [],
  });
  assert.deepEqual(api.ucumAnalyse("[IU]").arbitrary, [["[iU]", 1]]);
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
