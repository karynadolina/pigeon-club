#!/usr/bin/env bash
# End-to-end check on a clean machine with nothing but Docker.
# It uses its own compose project and port, so it does not touch a running `docker compose up`.
#
#   ./scripts/smoke.sh
#
# What it proves:
#   1. the images build and the stack starts with health checks green
#   2. the failure scenarios (test/scenarios) give the known answers over real HTTP
#   3. data survives `docker compose down` + `up`
#   4. a simulated season agrees with the simulator's ground truth
set -euo pipefail
cd "$(dirname "$0")/.."

PROJECT=pigeon-club-smoke
export APP_PORT="${SMOKE_PORT:-18080}"
PREFIX="smoke-$(date +%s)-"

compose() { docker compose -p "$PROJECT" --profile check "$@"; }
cleanup() { compose down -v --remove-orphans >/dev/null 2>&1 || true; }
trap cleanup EXIT
cleanup

echo "── 1/5 build images, start database and app"
compose build
compose up -d --wait db app

echo "── 2/5 play the failure scenarios and compare with the known answers"
compose run --rm --no-deps checker npm run --silent scenario -- --url http://app:8080 --prefix "$PREFIX"

echo "── 3/5 docker compose down, then up again (the volume stays)"
compose down
compose up -d --wait db app

echo "── 4/5 the same results must still be there"
compose run --rm --no-deps checker npm run --silent scenario -- --url http://app:8080 --prefix "$PREFIX" --verify-only

echo "── 5/5 a short simulated season, compared with what really happened"
compose run --rm --no-deps \
  -e SIM_SEASON_RACES=8 -e SIM_BACKLOG_RACES=8 -e SIM_EXIT_AFTER_SEASON=1 \
  simulator

echo "── smoke test passed"
