#!/usr/bin/env bash
# One command to run before saying "done". Mirrors the quality-gates job in
# .github/workflows/ci.yml, run from v0/: lint, both typechecks, the
# dependency audit and the Vitest suite in the same 10 shards CI uses.
#
#   scripts/check.sh           lint + tsc + type-check + audit-ci + vitest
#   scripts/check.sh --build   also runs `npm run build` (CI runs it too)
#
# Playwright E2E and the iOS jobs are not run here.
set -euo pipefail

cd "$(dirname "$0")/../v0"

run_build=0
for arg in "$@"; do
  case "$arg" in
    --build) run_build=1 ;;
    -h|--help) sed -n '2,9p' "$0"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [ ! -d node_modules ]; then
  echo "v0/node_modules is missing. Run: (cd v0 && npm ci)" >&2
  exit 1
fi

step() { printf '\n==> %s\n' "$1"; }
start=$(date +%s)

step "Lint (npm run lint)"
npm run lint

step "Typecheck (npx tsc --noEmit)"
npx tsc --noEmit

step "Typecheck, strict config with API routes (npm run type-check)"
npm run type-check

step "Dependency audit (audit-ci --moderate)"
npx --no-install audit-ci --moderate --config .audit-ci.jsonc

step "Unit tests (vitest, 10 shards like CI)"
for shard in $(seq 1 10); do
  echo "Vitest shard ${shard}/10"
  NODE_OPTIONS=--max-old-space-size=4096 npm run test -- --run --shard="${shard}/10"
done

if [ "$run_build" -eq 1 ]; then
  step "Build (npm run build)"
  NODE_ENV=production npm run build
fi

printf '\ncheck.sh: all steps passed in %ss\n' "$(( $(date +%s) - start ))"
