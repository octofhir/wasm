// Optional: node tests/sql-databases.mjs after building the Node module.
// Requires duckdb, initdb, pg_ctl and psql. Run as an unprivileged user.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { devNull } from "node:os";
import { join } from "node:path";
import { source, sqlView } from "./sql.mjs";

const { runView, generateSql, generateDdl } = createRequire(import.meta.url)("../pkg-node/octofhir_wasm.js");
const patient = { resourceType: "Patient", active: true };
const data = [
  // A native SQL timestamp rejects partial dates or changes the supplied offset.
  { ...patient, id: "p1", deceasedDateTime: "2024-02", name: [{ family: "O'Neil" }, { family: "Иванов" }] },
  { ...patient, id: "p2", deceasedDateTime: "2024-02-01T12:30:00.250+02:00" },
  { ...patient, id: "p3", active: false },
  { resourceType: "Observation", id: "o1", active: true },
];

function script(dialect) {
  const values = [...data, { ...patient, id: "deleted" }].map(resource => {
    const body = JSON.stringify(resource).replaceAll("'", "''");
    const state = resource.id === "deleted" ? "deleted" : "current";
    return `('${body}', '${state}')`;
  });
  const type = dialect === "postgres" ? "JSONB" : "JSON";
  return `
    CREATE SCHEMA demo;
    CREATE TABLE demo."Source" (body ${type}, state VARCHAR);
    INSERT INTO demo."Source" VALUES ${values.join(", ")};
    ${generateDdl(sqlView, "projection", { dialect })}
    INSERT INTO projection ${generateSql(sqlView, { ...source, dialect })};
  `;
}

function run(command, args, input) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("PG")));
  return execFileSync(command, args, { env, input, encoding: "utf8" });
}

function postgres() {
  // Keep the private Unix socket path short on macOS. Never connect to an
  // existing database, even if a developer has PGHOST or PGSERVICE set.
  const dir = mkdtempSync("/tmp/octofhir-wasm-");
  const db = join(dir, "data");
  try {
    run("initdb", ["-D", db, "-U", "tester", "-E", "UTF8", "--no-locale", "--auth-local=trust", "--auth-host=reject"]);
    run("pg_ctl", ["-D", db, "-l", join(dir, "server.log"), "-o", "-k " + dir + " -h ''", "-w", "start"]);
    try {
      return run("psql", ["-XqAt", "-v", "ON_ERROR_STOP=1", "-h", dir, "-U", "tester", "-d", "postgres"],
        script("postgres") + "\nSELECT json_agg(p) FROM projection p;");
    } finally {
      run("pg_ctl", ["-D", db, "-m", "fast", "-w", "stop"]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function duckdb() {
  return run("duckdb", ["-init", devNull, "-batch", "-bail", "-json", ":memory:"],
    script("duckdb") + "\nSELECT * FROM projection;");
}

function ordered(rows) {
  const key = row => JSON.stringify([row.patient_id, row.family]);
  return rows.sort((a, b) => key(a).localeCompare(key(b)));
}

const expected = ordered((await runView(sqlView, data)).rows);
assert.equal(expected.length, 3);
for (const execute of [duckdb, postgres]) {
  assert.deepEqual(ordered(JSON.parse(execute())), expected);
  console.log(execute.name, expected.length, "materialized rows match runView");
}
