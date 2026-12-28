#!/bin/sh
# Release the versions that a Kubernetes overlay names: migrate the database first, and then replace the apps.
# Usage: scripts/release.sh <overlay directory>   (uses the current kubectl context)
# If the migration fails, the running version stays. To roll back, release the earlier overlay again.
set -eu

overlay=${1:?Usage: scripts/release.sh <overlay directory>}
manifests=$(mktemp)
trap 'rm -f "$manifests"' EXIT
kubectl kustomize "$overlay" >"$manifests"

# A finished job cannot change, so replace it.
kubectl delete -f "$manifests" -l release-step=migrate --ignore-not-found
namespace=$(kubectl apply -f "$manifests" -l release-step=migrate -o jsonpath='{.metadata.namespace}')

# The job has a deadline, so this ends.
state=''
until [ "$state" = Complete ]; do
  sleep 1
  state=$(kubectl get job migrate -n "$namespace" -o jsonpath='{.status.conditions[?(@.status=="True")].type}')
  # Before a job is complete or failed, it announces that it will be.
  state=${state##* }
  if [ "$state" = Failed ]; then
    kubectl logs -n "$namespace" -l app=operations --tail 20 || true
    echo 'The migration failed. The apps were not changed.' >&2
    exit 1
  fi
done
echo 'The database is migrated.'

kubectl apply -f "$manifests" -l '!release-step'
for name in api web worker; do
  kubectl rollout status -n "$namespace" "deployment/$name" --timeout 10m
done
