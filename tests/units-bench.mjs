// Build the standalone units module for Node into target/units-node first.
import assert from "node:assert/strict";
import api from "../target/units-node/octofhir_wasm.js";

for (const [from, to] of [["mg/dL", "g/L"], ["Cel", "[degF]"], ["[pH]", "mol/L"]]) {
  const converter = new api.UcumConverter(from, to);
  for (const count of [1, 32, 1024]) {
    const input = Float64Array.from({ length: count }, (_, i) => 5 + (i % 32) / 10);
    const single = () => input.map(value => api.ucumConvert(value, from, to));
    const batch = () => api.ucumConvertMany(input, from, to);
    const expected = single();
    const samples = { single: [], batch: [], prepared: [] };
    const cases = [["single", single], ["batch", batch], ["prepared", () => converter.convertMany(input)]];
    const repeats = Math.ceil(1024 / count);
    for (let round = 0; round < 32; round++) {
      for (const [key, convert] of cases) {
        const start = performance.now();
        let output;
        for (let i = 0; i < repeats; i++) output = convert();
        const ns = (performance.now() - start) * 1e6 / (repeats * count);
        assert.deepEqual(output, expected);
        if (round >= 8) samples[key].push(ns);
      }
      cases.push(cases.shift());
    }
    const median = xs => {
      xs.sort((a, b) => a - b);
      return (xs[11] + xs[12]) / 2;
    };
    console.log(JSON.stringify({
      from, to, count, singleNs: median(samples.single), batchNs: median(samples.batch),
      preparedNs: median(samples.prepared),
    }));
  }
  converter.free();
}
