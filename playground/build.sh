#!/usr/bin/env bash
# Build the self-contained R4 demo. The npm packages are independent of this build.
set -euo pipefail
cd "$(dirname "$0")/.."
profile=--release
if [[ "${1:-}" == "--dev" ]]; then profile=--dev; fi
export OCTOFHIR_FHIR_VERSIONS=R4
wasm-pack build "$profile" --target web --out-dir target/playground/engine \
  --locked --no-default-features --features fhir,views,units
cp playground/{index.html,mark.svg,play.css,*.js} target/playground/
