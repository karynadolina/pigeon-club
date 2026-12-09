#!/usr/bin/env bash
# Type check and all tests, in Docker, against a throwaway Postgres.
# Only the test database is removed afterwards; a running `docker compose up` is left alone.
set -uo pipefail
cd "$(dirname "$0")/.."

# Build first: `run` alone would reuse an image built from older sources.
docker compose --profile test build tests || exit 1
docker compose --profile test run --rm tests
status=$?
docker compose --profile test rm --stop --force test-db >/dev/null 2>&1
exit $status
