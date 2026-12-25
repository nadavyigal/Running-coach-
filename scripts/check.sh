#!/usr/bin/env bash
# One command to run before saying "done". Mirrors the quality-gates job in
# .github/workflows/ci.yml, run from v0/: lint, both typechecks, the
# dependency audit and the Vitest suite in the same 10 shards CI uses.
# Steps that do not depend on each other run side by side; CI runs them in a row.
# Every check runs to the end, and any failure fails the script. The optional
# build runs only when all checks passed.
#
#   scripts/check.sh           lint + tsc + type-check + audit-ci + vitest
#   scripts/check.sh --build   also runs `npm run build` (CI runs it too)
#   CHECK_JOBS=1 scripts/check.sh   one shard at a time (default 3)
#
# Playwright E2E and the iOS jobs are not run here.
set -euo pipefail

self="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
cd "$(dirname "$self")/../v0"

run_build=0
for arg in "$@"; do
  case "$arg" in
    --build) run_build=1 ;;
    -h|--help) sed -n '2,13p' "$self"; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [ ! -d node_modules ]; then
  echo "v0/node_modules is missing. Run: (cd v0 && npm ci)" >&2
  exit 1
fi

step() { printf '\n==> %s\n' "$1"; }
start=$(date +%s)

jobs="${CHECK_JOBS:-3}"
case "$jobs" in
  ''|*[!0-9]*|0) echo "CHECK_JOBS must be a whole number above 0" >&2; exit 2 ;;
esac
logs="$(mktemp -d "${TMPDIR:-/tmp}/coachrunner-check.XXXXXX")"
echo "Full logs: $logs"

# run_logged <name> <command...>: output goes to a log, one result line to the
# terminal, and the end of the log too when the command fails.
run_logged() {
  local name="$1" t0 rc=0
  shift
  t0=$(date +%s)
  "$@" >"$logs/$name.log" 2>&1 || rc=$?
  if [ "$rc" -eq 0 ]; then
    echo "ok    $name ($(( $(date +%s) - t0 ))s)"
  else
    echo "FAIL  $name (exit $rc, $logs/$name.log)"
    tail -n 60 "$logs/$name.log"
  fi
  return "$rc"
}

run_shard() {
  run_logged "vitest-$1" npm run test -- --run --shard="$1/10"
}
export logs
export -f run_logged run_shard

step "Lint, typecheck, strict typecheck with API routes, dependency audit"
pids=()
run_logged lint npm run lint & pids+=($!)
run_logged tsc npx tsc --noEmit & pids+=($!)
run_logged type-check npm run type-check & pids+=($!)
run_logged audit npx --no-install audit-ci --moderate --config .audit-ci.jsonc & pids+=($!)
failed=0
for pid in "${pids[@]}"; do wait "$pid" || failed=1; done

step "Unit tests (vitest, the same 10 shards as CI, $jobs at a time)"
seq 1 10 | xargs -P "$jobs" -I{} bash -c 'run_shard "$1"' _ {} || failed=1

# A shard that never reported its tests is a failure, not a pass.
reported=$({ grep -lE 'Test Files .*passed' "$logs"/vitest-*.log || true; } | wc -l | tr -d ' ')
if [ "$reported" -ne 10 ]; then
  echo "Only $reported of 10 shards reported passed tests." >&2
  failed=1
fi

if [ "$failed" -ne 0 ]; then
  printf '\ncheck.sh: FAILED after %ss, see above\n' "$(( $(date +%s) - start ))" >&2
  exit 1
fi

if [ "$run_build" -eq 1 ]; then
  step "Build (npm run build)"
  NODE_ENV=production npm run build
fi

printf '\ncheck.sh: all steps passed in %ss\n' "$(( $(date +%s) - start ))"
