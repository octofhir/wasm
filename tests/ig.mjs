import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

function pack(name, resources, version = "4.0.1") {
  const cwd = mkdtempSync(join(tmpdir(), "wasm-ig-"));
  try {
    mkdirSync(join(cwd, "package"));
    const files = {package: {name, version:"1.0.0", fhirVersions:[version]}, ...resources};
    for (const [key, value] of Object.entries(files)) {
      writeFileSync(join(cwd, "package", key + ".json"), JSON.stringify(value));
    }
    return execFileSync("tar", ["-czf", "-", "package"], {cwd});
  } finally {
    rmSync(cwd, {recursive:true, force:true});
  }
}

export async function checkIG({Fhir, readPackage, fmlCompile}, profile) {
  const library = field => fmlCompile(`map "http://example.org/lib" = "lib"
group Copy(source src, target tgt) {
  src.${field} as d where ($this.exists()) -> tgt.birthDate = d "date";
}`, "R4");
  const concepts = code => ({resourceType:"ConceptMap", url:"http://example.org/sex",
    group:[{source:"http://example.org/codes", target:"http://hl7.org/fhir/administrative-gender",
      element:[{code:"F", target:[{code, equivalence:"equivalent"}]}]}]});
  const lib = library("dob");
  const cm = concepts("female");
  const ig = pack("test.ig", {profile, lib});
  const dep = pack("test.dep", {cm});
  const info = readPackage(ig);
  assert.equal(info.manifest.name, "test.ig");
  assert.equal(info.resources.length, 2);
  assert.throws(() => readPackage(ig.subarray(0, 18)));
  await assert.rejects(Fhir.fromPackages("R4", [pack("bad", {}, "5.0.0")]), /does not support/);
  await assert.rejects(Fhir.fromPackages("R4", [ig,ig]), /Duplicate profile/);
  const model = {
    resourceType: "StructureDefinition", url: "http://example.org/Input",
    type: "Input", name: "Input", kind: "logical", status: "active",
    abstract: false, derivation: "specialization",
    baseDefinition: "http://hl7.org/fhir/StructureDefinition/Element",
    snapshot: {element: [
      {id:"Input", path:"Input", min:0, max:"*"},
      {id:"Input.dob", path:"Input.dob", min:0, max:"1", type:[{code:"date"}]},
    ]},
  };
  const ctx = await Fhir.fromPackages("R4", [ig,dep], [model]);
  const typed = `map "http://example.org/typed" = "typed"
uses "http://example.org/Input" alias Input as source
uses "http://hl7.org/fhir/StructureDefinition/Patient" as target
group Main(source src : Input, target tgt : Patient) {
  src.dob as d -> tgt.birthDate = d;
}`;
  assert.deepEqual(ctx.fmlCheck(typed), []);
  const typo = typed.replace("src.dob", "src.dobb");
  assert.match(ctx.fmlCheck(typo)[0].message, /dobb/);
  const map = `map "http://example.org/main" = "main"
uses "http://hl7.org/fhir/StructureDefinition/Patient" as target
imports "http://example.org/lib"
group Main(source src, target tgt : Patient) {
  src.person as p then Copy(p,tgt) "person";
  src.sex as g -> tgt.gender = translate(g, 'http://example.org/sex', 'code') "gender";
}`;
  const source = {person:{dob:"2000-01-02"},sex:"F"};
  // Same canonical URLs, different group implementation and translation table.
  const alternate = await Fhir.create("R4", [library("alternateDate"), concepts("unknown")]);
  try {
    const input = { person: { ...source.person, alternateDate: "1999-12-31" }, sex: "F" };
    const broken = map.replace("Copy(p,tgt)", "Missing(p,tgt)");
    const [first, second, failure, traced] = await Promise.allSettled([
      ctx.fmlTransform(map, input),
      alternate.fmlTransform(fmlCompile(map, "R4"), input),
      ctx.fmlTransform(broken, input),
      alternate.fmlTransform(broken, input, true),
    ]);
    assert.equal(first.status, "fulfilled");
    assert.equal(second.status, "fulfilled");
    assert.deepEqual(first.value.target, {resourceType:"Patient", birthDate:"2000-01-02", gender:"female"});
    assert.deepEqual(second.value.target, {resourceType:"Patient", birthDate:"1999-12-31", gender:"unknown"});
    assert.equal(failure.status, "rejected");
    assert.match(failure.reason.message, /Missing/);
    assert.equal(traced.status, "fulfilled");
    assert.match(traced.value.error, /Missing/);
    assert.equal(traced.value.trace.parameter.find(p => p.name === "traceStatus")?.valueCode, "stopped");
    // Neither a partial target nor debug mode should survive the failed call.
    assert.deepEqual(await alternate.fmlTransform(map, source), {
      target: {resourceType:"Patient", gender:"unknown"}, produced: [], warnings: [], log: [],
    });
  } finally {
    alternate.free();
  }
  const result = await ctx.fmlTransform(map,source,true);
  assert.deepEqual(result.target, {resourceType:"Patient", birthDate:"2000-01-02", gender:"female"},JSON.stringify(result.error));
  assert.ok(result.trace.parameter.some(p=>p.name==="trace"));
  assert.equal((await ctx.validate(result.target,profile.url)).valid,true);
  assert.equal((await ctx.validate({resourceType:"Patient"},profile.url)).valid,false);
  const compiled = await ctx.fmlTransform(fmlCompile(map,"R4"),source);
  assert.deepEqual(compiled.target,result.target);
  const lsp = ctx.fmlLanguageServer();
  lsp.handle({jsonrpc:"2.0", id:1, method:"initialize", params:{capabilities:{}}});
  const [opened] = lsp.handle({
    jsonrpc:"2.0", method:"textDocument/didOpen",
    params:{textDocument:{uri:"file:///test.fml", languageId:"fml", version:1, text:typo}},
  });
  assert.match(opened.params.diagnostics[0].message, /dobb/);
  lsp.free();
  ctx.free();
  console.log("IG + imported map + ConceptMap + trace ok");
}
