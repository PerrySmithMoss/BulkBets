#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
root=$PWD
fixture=$(mktemp -d)
api_pid=
cleanup() {
  code=$?
  trap - EXIT
  if [ "$code" -ne 0 ]; then
    for log in postgres api; do
      if [ -f "$fixture/$log.log" ]; then tail -100 "$fixture/$log.log" >&2; fi
    done
  fi
  if [ -n "$api_pid" ]; then
    kill -CONT "$api_pid" 2>/dev/null || true
    kill "$api_pid" 2>/dev/null || true
    wait "$api_pid" 2>/dev/null || true
  fi
  if [ -f "$fixture/db/postmaster.pid" ]; then
    pg_ctl -D "$fixture/db" -m immediate -w stop >/dev/null 2>&1 || true
  fi
  rm -rf "$fixture"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM

export CI=true NEXT_TELEMETRY_DISABLED=1 EXPO_NO_TELEMETRY=1
export EXPO_PUBLIC_API_URL=http://127.0.0.1:18080/api/v1
npm --prefix web ci
npm --prefix mobile ci
node --test scripts/production-smoke.test.mjs scripts/production-promotion.test.mjs security/picomatch.test.mjs
node security/picomatch.mjs audit npm web --omit=dev --audit-level=high
node security/picomatch.mjs audit npm mobile --omit=dev --audit-level=high
npm --prefix web run lint
npm --prefix web run typecheck
npm --prefix web run typecheck:tools
npm --prefix web test
npm --prefix mobile run lint
npm --prefix mobile run typecheck
EXPO_PUBLIC_API_URL=https://bulkbets-api.perrysmithmoss.com/api/v1 npm --prefix mobile run export:native

cd server
go run golang.org/x/vuln/cmd/govulncheck@v1.9.0 ./...
go test ./...
go vet ./...
go build -o "$fixture/api" ./cmd/api
go build -o "$fixture/migrate" ./cmd/migrate

printf '%s\n' e2e-password > "$fixture/password"
initdb -D "$fixture/db" -U admin --auth-local=trust --auth-host=scram-sha-256 \
  --pwfile="$fixture/password" >/dev/null
pg_ctl -D "$fixture/db" -l "$fixture/postgres.log" -o "-h 127.0.0.1 -k $fixture" -w start
export DB_HOST=127.0.0.1 DB_NAME=bulk_bets
BULKBETS_PROVISION_TEST_DSN=postgres://admin:e2e-password@127.0.0.1:5432/postgres?sslmode=disable \
  go test -race ./internal/provision -run TestIntegration -v
DB_USER=bulkbets DB_PASSWORD=e2e-password-for-app DB_ADMIN_USER=admin DB_ADMIN_PASSWORD=e2e-password \
  "$fixture/migrate" -action provision
owner_dsn=postgres://bulkbets:e2e-password-for-app@127.0.0.1:5432/bulk_bets?sslmode=disable
(
  cd cmd/migrate
  export DB_ADDR="$owner_dsn" ADMIN_USER_PASSWORD=e2e-password
  "$fixture/migrate" -action up
  "$fixture/migrate" -action seed
  psql -h "$fixture" -U admin -d bulk_bets -v ON_ERROR_STOP=1 \
    -c "CREATE ROLE bulkbets_runtime LOGIN PASSWORD 'e2e-runtime-password';"
  "$fixture/migrate" -action runtime-grants
)
BULKBETS_TEST_DSN="$owner_dsn" go test -race ./internal/store -run TestIntegration -v
psql -h "$fixture" -U admin -d bulk_bets -v ON_ERROR_STOP=1 -f "$root/scripts/fixture-markets.sql"

(
  export DB_USER=bulkbets_runtime DB_PASSWORD=e2e-runtime-password SMTP_ADDR= SMTP_FROM=
  export APP_HOST=127.0.0.1 APP_PORT=18080 APP_CLIENT_URL=http://127.0.0.1:3100
  export CORS_ALLOWED_ORIGINS=http://127.0.0.1:3100,http://127.0.0.1:3101
  export ACCESS_TOKEN_SECRET=e2e-access-secret REFRESH_TOKEN_SECRET=e2e-refresh-secret
  exec "$fixture/api"
) >"$fixture/api.log" 2>&1 &
api_pid=$!
for attempt in $(seq 1 60); do
  kill -0 "$api_pid"
  if curl --fail --silent --max-time 2 http://127.0.0.1:18080/api/v1/health >/dev/null; then break; fi
  sleep 1
done
curl --fail --show-error --max-time 2 http://127.0.0.1:18080/api/v1/health >/dev/null

cd "$root/web"
export BULKBETS_FIXTURE_PG_SOCKET="$fixture" BULKBETS_FIXTURE_API_PID="$api_pid"
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium ./node_modules/.bin/playwright test
