// Shared fixture for the ordinary smoke test and the optional database checks.
import assert from "node:assert/strict";

export const sqlView = {
  resourceType: "ViewDefinition",
  status: "active",
  resource: "Patient",
  where: [{ path: "active = true" }],
  select: [
    { column: [
      { name: "patient_id", path: "id" },
      { name: "is_active", path: "active", type: "boolean" },
      { name: "deceased_at", path: "deceasedDateTime", type: "dateTime" },
      { name: "families", path: "name.family", collection: true },
    ] },
    { forEachOrNull: "name", column: [{ name: "family", path: "family" }] },
  ],
};

export const source = {
  schema: "demo", table: "Source", resourceColumn: "body", statusColumn: "state",
};

export function checkSql({ generateSql, generateDdl }) {
  const sql = generateSql(sqlView);
  assert.equal(sql, generateSql(sqlView, { dialect: "postgres" }));
  assert.match(sql, /FROM "patient"/);
  assert.match(sql, /"resource" AS resource/);
  assert.match(sql, /'resourceType'/);
  assert.doesNotMatch(sql, /deleted/);
  const duck = generateSql(sqlView, { ...source, dialect: "duckdb" });
  assert.match(duck, /FROM "demo"\."Source"/);
  assert.match(duck, /"body" AS resource/);
  assert.match(duck, /'\$\.resourceType'/);
  assert.match(duck, /"state" <> 'deleted'/);

  const pgDdl = generateDdl(sqlView, "projection");
  const igView = {
    ...sqlView, resourceType: "https://sql-on-fhir.org/ig/StructureDefinition/ViewDefinition",
  };
  assert.equal(generateSql(igView), sql);
  assert.equal(generateDdl(igView, "projection"), pgDdl);
  assert.match(pgDdl, /CREATE TABLE "projection"/);
  for (const column of ["patient_id", "families", "family"]) {
    // Undeclared scalars as well as collections must survive INSERT SELECT.
    assert.ok(pgDdl.includes('"' + column + '" JSONB'));
  }
  const duckDdl = generateDdl(sqlView, "projection", { dialect: "duckdb" });
  assert.match(duckDdl, /"patient_id" JSON\b/);
  assert.match(duckDdl, /"is_active" BOOLEAN/);
  assert.match(pgDdl, /"deceased_at" TEXT/);
  assert.match(duckDdl, /"deceased_at" VARCHAR/);

  for (const name of ["", "a.b", "a b", "1", "a'", 'a"', "a\0b", "a".repeat(64)]) {
    for (const key of Object.keys(source)) {
      assert.throws(() => generateSql(sqlView, { [key]: name }));
    }
    assert.throws(() => generateDdl(sqlView, name));
  }
  assert.doesNotThrow(() => generateDdl(sqlView, "a".repeat(63)));
  for (const options of [null, [], { dialect: "ansi" }, { status_column: "state" }, { table: 42 }]) {
    assert.throws(() => generateSql(sqlView, options));
  }
  assert.throws(() => generateDdl(sqlView, "projection", { dialect: "mysql" }));
  assert.throws(() => generateDdl(sqlView, "projection", { table: "Source" }));
  const duplicate = { ...sqlView, select: [{ column: [
    { name: "id", path: "id" }, { name: "ID", path: "id" },
  ] }] };
  for (const view of [
    duplicate,
    { ...sqlView, resourceType: "Patient" },
    { ...sqlView, resourceType: "https://example.org/ig/StructureDefinition/ViewDefinition" },
    { ...sqlView, resource: "Patient'" },
    { ...sqlView, select: [{ column: [{ name: "bad", path: "id.where(" }] }] },
  ]) {
    assert.throws(() => generateSql(view, { dialect: "duckdb" }));
    assert.throws(() => generateDdl(view, "projection", { dialect: "duckdb" }));
  }
}
