#!/bin/sh
# Install Slopslap on this Linux machine, or update it.
#   curl -fsSL https://raw.githubusercontent.com/pratanflow/slopslap-code-review/main/deploy/linux/install.sh | sh
# Read docs/setup.md first. It only downloads the source code. slopslap.sh does the rest.
set -eu

# In a function, so that nothing runs if the download of this file breaks off.
main() {
  # Another commit, or a file for tests.
  archive=${SLOPSLAP_ARCHIVE:-https://codeload.github.com/pratanflow/slopslap-code-review/tar.gz/refs/heads/main}
  for tool in curl tar gzip; do
    command -v "$tool" >/dev/null || { echo "Slopslap needs $tool. Nothing was installed." >&2; exit 1; }
  done
  source=$(mktemp -d)
  trap 'rm -rf "$source"' EXIT
  trap 'exit 1' INT TERM
  echo 'Downloading Slopslap'
  curl -fsSL "$archive" -o "$source/archive.tar.gz"
  # Git writes the commit into the archives that it creates.
  version=$(gzip -dc "$source/archive.tar.gz" 2>/dev/null | head -c 1024 | grep -a -o 'comment=[0-9a-f]\{40\}' | cut -c 9-20)
  [ -n "$version" ] || { echo 'The download is not an archive of Slopslap. Nothing was changed.' >&2; exit 1; }
  # The images keep the permissions of these files, and their processes run as other users. "slopslap update" starts this
  # script with a stricter umask.
  umask 022
  mkdir "$source/code"
  tar -xzf "$source/archive.tar.gz" -C "$source/code" --strip-components 1
  # Not the rest of this script, which the shell may still be reading.
  sh "$source/code/deploy/linux/slopslap.sh" install "$source/code" "$version" </dev/null
}

main
