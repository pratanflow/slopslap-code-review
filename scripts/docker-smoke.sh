#!/bin/sh
# Smoke-test the three runtime images built from the root Dockerfile.
# Usage: scripts/docker-smoke.sh <image tag>   (expects slopslap-{api,worker,web}:<tag>)
set -eu

tag="${1:-dev}"
failed=0
key=$(mktemp)

fail() {
  echo "FAIL: $1"
  failed=1
}

cleanup() {
  docker rm -f smoke-api smoke-web smoke-worker >/dev/null 2>&1 || true
  rm -f "$key"
}
trap cleanup EXIT
cleanup

# The API and worker need a valid key file to start. The container's non-root user must be able to read it.
openssl genrsa -out "$key" 2048 2>/dev/null
chmod 644 "$key"

# The API and worker must stay alive without a reachable database or Redis, so their URLs point nowhere.
# The sign-in values are placeholders. This test never signs in.
docker run -d --name smoke-api -p 13000:3000 \
  -e DATABASE_URL=postgresql://unused:unused@localhost:1/unused \
  -e REDIS_URL=redis://localhost:1 \
  -e API_URL=http://localhost:13000 -e WEB_URL=http://localhost:13001 \
  -e BETTER_AUTH_SECRET=smoke-test-placeholder-not-a-real-secret \
  -e GITHUB_CLIENT_ID=unused -e GITHUB_CLIENT_SECRET=unused \
  -e GITHUB_APP_ID=1 -e GITHUB_APP_PRIVATE_KEY_PATH=/run/secrets/github-app.pem \
  -e GITHUB_WEBHOOK_SECRET=smoke-test-placeholder-not-a-real-secret \
  -v "$key:/run/secrets/github-app.pem:ro" \
  "slopslap-api:$tag" >/dev/null
docker run -d --name smoke-web -p 13001:3000 "slopslap-web:$tag" >/dev/null
docker run -d --name smoke-worker \
  -e DATABASE_URL=postgresql://unused:unused@localhost:1/unused -e REDIS_URL=redis://localhost:1 \
  -e GITHUB_APP_ID=1 -e GITHUB_APP_PRIVATE_KEY_PATH=/run/secrets/github-app.pem \
  -e WEB_URL=http://localhost:13001 -e OPENROUTER_API_KEY=unused -e REVIEW_MODEL=unused/unused \
  -v "$key:/run/secrets/github-app.pem:ro" \
  "slopslap-worker:$tag" >/dev/null
sleep 5

body=$(curl -fsS http://localhost:13000/health || true)
[ "$body" = '{"status":"ok"}' ] && echo "ok: api /health" || fail "api /health returned '$body'"

curl -fsS http://localhost:13001/ | grep -q '<title>Slopslap</title>' \
  && echo "ok: web home page" || fail "web home page"

[ "$(docker exec smoke-api id -un)" = node ] && echo "ok: api runs as non-root" || fail "api runs as root"

[ "$(docker inspect -f '{{.State.Running}}' smoke-worker)" = true ] \
  && echo "ok: worker stays running" || fail "worker exited on its own"

# SIGTERM must stop the worker cleanly. Exit code 137 means Docker had to send SIGKILL.
docker stop -t 10 smoke-worker >/dev/null
code=$(docker inspect -f '{{.State.ExitCode}}' smoke-worker)
[ "$code" = 0 ] && echo "ok: worker shuts down on SIGTERM" || fail "worker exit code $code after SIGTERM"

exit "$failed"
