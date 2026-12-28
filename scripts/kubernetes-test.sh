#!/bin/sh
# Release Slopslap to a local Kubernetes cluster and check that it works. Needs Docker, kind, and kubectl.
# Usage: scripts/kubernetes-test.sh [--rehearse]   (expects slopslap-{api,worker,web,operations}:dev)
# With --rehearse, it also releases, rolls back, kills workers, and restores a backup while simulated reviews run. This
# needs the dependencies and a build of this repository, and takes about four minutes more.
# It uses the kind cluster "slopslap-test" if it exists. Otherwise, it creates one and deletes it in the end.
set -eu

cluster=slopslap-test
overlay=deploy/kubernetes/local
cd "$(dirname "$0")/.."
work=$(mktemp -d)
failed=0
created=''
forwards=''

ok() { echo "ok: $1"; }
fail() {
  echo "FAIL: $1"
  failed=1
}

cleanup() {
  status=$?
  # The logs hold no secrets, and after a failure they are the only trace.
  if [ "$status" != 0 ] || [ "$failed" != 0 ]; then
    k get pods -o wide || true
    k get events --sort-by .lastTimestamp | tail -n 20 || true
    for app in api web worker operations; do k logs -l "app=$app" --tail 10 --prefix || true; done
  fi
  for id in $forwards; do kill "$id" 2>/dev/null || true; done
  [ -z "$created" ] || kind delete cluster --name "$cluster"
  rm -rf "$work"
}
trap cleanup EXIT

# Never touch another cluster that kubectl is connected to.
export KUBECONFIG="$work/kubeconfig"
k() { kubectl -n slopslap "$@"; }

if kind get clusters | grep -qx "$cluster"; then
  kind export kubeconfig --name "$cluster"
else
  created=yes
  kind create cluster --name "$cluster" --wait 2m
fi
for app in api web worker operations; do kind load docker-image "slopslap-$app:dev" --name "$cluster"; done

# ---- What an environment provides: a namespace, secrets, and storage ----
kubectl delete namespace slopslap --ignore-not-found
kubectl create namespace slopslap
# Kubernetes rejects containers with more rights than they need.
kubectl label namespace slopslap pod-security.kubernetes.io/enforce=restricted
password=$(openssl rand -hex 16)
webhook_secret=$(openssl rand -hex 32)
openssl genrsa -out "$work/private-key.pem" 2048 2>/dev/null
k create secret generic slopslap-postgres --from-literal=password="$password"
k create secret generic slopslap-storage \
  --from-literal=DATABASE_URL="postgresql://slopslap:$password@postgres:5432/slopslap" \
  --from-literal=REDIS_URL=redis://redis:6379
k create secret generic slopslap-api \
  --from-literal=BETTER_AUTH_SECRET="$(openssl rand -hex 32)" \
  --from-literal=GITHUB_WEBHOOK_SECRET="$webhook_secret" \
  --from-literal=GITHUB_CLIENT_ID=unused --from-literal=GITHUB_CLIENT_SECRET=unused
k create secret generic slopslap-worker --from-literal=OPENROUTER_API_KEY=unused
k create secret generic slopslap-github-app --from-file=private-key.pem="$work/private-key.pem"
k apply -f "$overlay/storage.yaml"
for name in postgres redis; do k rollout status "deployment/$name" --timeout 3m; done

# ---- Release ----
sh scripts/release.sh "$overlay"
ok 'the first release finished'

# Without the function k, so that $! is kubectl itself and not a shell around it.
kubectl -n slopslap port-forward service/api 13000:3000 >/dev/null &
forwards="$forwards $!"
kubectl -n slopslap port-forward service/web 13001:3000 >/dev/null &
forwards="$forwards $!"
fetch() { curl -fsS --retry 10 --retry-delay 1 --retry-connrefused "$1"; }

body=$(fetch http://localhost:13000/health/ready || true)
[ "$body" = '{"dashboard":true,"reviews":true}' ] && ok 'the API can use the migrated database' \
  || fail "/health/ready returned '$body'"
fetch http://localhost:13001/ | grep -q '<title>Slopslap</title>' && ok 'the dashboard opens' || fail 'dashboard'
k logs -l app=worker --tail -1 | grep -q 'Waiting for reviews' && ok 'a worker waits for reviews' || fail 'worker'

# ---- Network: only the API, the worker, and migrations reach the storage ----
connects() {
  k exec "deployment/$1" -- node -e "
    const socket = require('node:net').connect($3, '$2');
    socket.setTimeout(3000, () => process.exit(1));
    socket.on('connect', () => process.exit(0)).on('error', () => process.exit(1));"
}
connects worker postgres 5432 && ok 'the worker reaches the database' || fail 'the worker cannot reach the database'
for target in 'postgres 5432' 'redis 6379'; do
  # shellcheck disable=SC2086 # Two arguments on purpose.
  connects web $target && fail "the dashboard reaches $target" || ok "the dashboard cannot reach $target"
done

# ---- A failed migration must not change the apps ----
versions() { k get deployments -o jsonpath='{range .items[*]}{.metadata.name}={.metadata.generation} {end}'; }
before=$(versions)
use_password() {
  k patch secret slopslap-storage \
    -p "{\"stringData\":{\"DATABASE_URL\":\"postgresql://slopslap:$1@postgres:5432/slopslap\"}}"
}
use_password wrong
if sh scripts/release.sh "$overlay" >"$work/failed.log" 2>&1; then fail 'a release without a migration finished'; fi
grep -q 'The migration failed' "$work/failed.log" || fail 'the failed migration was not reported'
[ "$(versions)" = "$before" ] && ok 'a failed migration leaves the apps alone' || fail 'the apps changed'
use_password "$password"

sh scripts/release.sh "$overlay"
[ "$(versions)" = "$before" ] && ok 'releasing the same version again changes nothing' || fail 'the apps changed'

restarts=$(k get pods -o jsonpath='{.items[*].status.containerStatuses[*].restartCount}')
[ -z "$(echo "$restarts" | tr -d ' 0')" ] && ok 'nothing restarted' || fail "restarts: $restarts"

# ---- Releases and failures while reviews run ----
if [ "${1:-}" = --rehearse ]; then
  # The next release: the same apps, and a migration that the current version does not know.
  mkdir "$work/next"
  echo 'ALTER TABLE "Review" ADD COLUMN "rehearsal" TEXT;' >"$work/next/migration.sql"
  docker build -q -t slopslap-operations:next -f - "$work/next" <<'DOCKERFILE'
FROM slopslap-operations:dev
COPY migration.sql /app/prisma/migrations/29990101000000_rehearsal/migration.sql
DOCKERFILE
  for app in api web worker; do docker tag "slopslap-$app:dev" "slopslap-$app:next"; done
  for app in api web worker operations; do kind load docker-image "slopslap-$app:next" --name "$cluster"; done

  network() { docker network inspect kind -f "{{range .IPAM.Config}}{{println $1}}{{end}}" | grep -F . | head -n 1; }
  NODE_ADDRESS=$(docker inspect "$cluster-control-plane" -f '{{.NetworkSettings.Networks.kind.IPAddress}}') \
    GATEWAY_ADDRESS=$(network .Gateway) POSTGRES_PASSWORD="$password" GITHUB_WEBHOOK_SECRET="$webhook_secret" \
    pnpm --filter @slopslap/api rehearse && ok 'the rehearsal passed' || fail 'the rehearsal'
fi

exit "$failed"
