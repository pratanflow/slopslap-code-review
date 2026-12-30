#!/bin/sh
# Decide what CI has to run, and print it as the outputs of a job.
# Usage: scripts/ci-changes.sh all | none | <commit to compare with>
#   base        Compare packages with this commit. Empty means all packages.
#   checks      Typecheck, test, and build
#   images      Build the images and start them
#   installer   Install, update, and uninstall on a new machine
set -eu

base=$1
checks=false images=false installer=false

if [ "$base" = all ]; then
  base='' checks=true images=true installer=true
elif [ "$base" = none ]; then
  base=''
else
  files=$(git diff --name-only --no-renames "$base" HEAD)
  all_packages=
  # A line for each file, because a name can contain spaces.
  while IFS= read -r file; do
    case $file in
      '' | docs/* | *.md) ;;
      .github/* | scripts/ci-changes.sh) all_packages=yes checks=true images=true installer=true ;;
      Dockerfile | .dockerignore) images=true installer=true ;;
      deploy/linux/* | scripts/installer-test.sh | scripts/publish-images.sh | scripts/fixtures/*) installer=true ;;
      # The installer test updates to a version with another migration.
      packages/backend/prisma/*) checks=true images=true installer=true ;;
      apps/api/bench/* | apps/api/vitest.rehearsal.config.ts) checks=true ;;
      scripts/docker-smoke.sh) images=true ;;
      scripts/recorder-smoke.sh) images=true installer=true ;;
      apps/* | packages/*) checks=true images=true ;;
      # Such as the lockfile, which can change every package.
      *) all_packages=yes checks=true images=true ;;
    esac
  done <<FILES
$files
FILES
  [ -z "$all_packages" ] || base=''
fi

printf '%s\n' "base=$base" "checks=$checks" "images=$images" "installer=$installer"
