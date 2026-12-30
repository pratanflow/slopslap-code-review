#!/bin/sh
# Push images of this machine, so that the installer can download them instead of building them.
# Usage: scripts/publish-images.sh <package> <version> <target>...   (expects slopslap-<target>:<version>)
# One package holds all of them, because its owner has to make each new package public by hand.
set -eu

package=$1
version=$2
shift 2
for target in "$@"; do
  # Keep this name in sync with download_images in deploy/linux/slopslap.sh.
  image=$package:$target-$version-$(uname -m)
  docker tag "slopslap-$target:$version" "$image"
  docker push --quiet "$image"
done
