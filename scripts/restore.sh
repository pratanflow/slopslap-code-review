#!/bin/sh
# Restore a backup into a new, empty database and switch the apps to it.
# Usage: DATABASE_URL=<new database> BACKUP_PASSPHRASE=<passphrase> scripts/restore.sh <namespace> <file> <private key>
# <file> is the name of a backup in the volume "backups".
# It uses the current kubectl context. The apps stop until the restore is done. If it fails, they stay stopped.
set -eu

namespace=${1:?Usage: scripts/restore.sh <namespace> <file> <private key>}
file=${2:?Name the backup file.}
key=${3:?Name the private key file.}
# Not as arguments, because every user of the computer can see those.
: "${DATABASE_URL:?Set DATABASE_URL to the new database.}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE.}"
k() { kubectl -n "$namespace" "$@"; }

secrets=$(mktemp -d)
cleanup() {
  rm -rf "$secrets"
  # Whoever can read the backups must not find the key next to them.
  k delete secret slopslap-restore slopslap-restore-key --ignore-not-found
}
trap cleanup EXIT

replicas=$(k get deployments api worker -o jsonpath='{range .items[*]}{.metadata.name}={.spec.replicas} {end}')
# A failed restore left them at 0. Start as many as the base has.
replicas=$(printf %s "$replicas" | sed 's/=0 /=2 /g')
k scale deployment api worker --replicas 0
# A worker that still finishes a review would write to the old database.
k wait pod -l 'app in (api, worker)' --for delete --timeout 5m

printf %s "$DATABASE_URL" >"$secrets/DATABASE_URL"
printf %s "$file" >"$secrets/BACKUP_FILE"
printf %s "$BACKUP_PASSPHRASE" >"$secrets/BACKUP_PASSPHRASE"
k delete job restore --ignore-not-found
k create secret generic slopslap-restore --from-file "$secrets"
k create secret generic slopslap-restore-key --from-file backup-private.pem="$key"
k create job restore --from cronjob/restore
state=''
until [ "$state" = Complete ]; do
  sleep 1
  state=$(k get job restore -o jsonpath='{.status.conditions[?(@.status=="True")].type}')
  state=${state##* }
  if [ "$state" = Failed ]; then
    k logs job/restore --tail 20 || true
    echo "The restore failed. The apps are stopped and still use the old database. Correct the cause and run this again." >&2
    exit 1
  fi
done

encoded=$(base64 <"$secrets/DATABASE_URL" | tr -d '\n')
printf '{"data":{"DATABASE_URL":"%s"}}' "$encoded" >"$secrets/patch.json"
k patch secret slopslap-storage --patch-file "$secrets/patch.json"
for one in $replicas; do k scale deployment "${one%=*}" --replicas "${one#*=}"; done
for one in $replicas; do k rollout status "deployment/${one%=*}" --timeout 10m; done
echo 'The apps use the restored database.'
