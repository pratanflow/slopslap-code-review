#!/bin/sh
# Install Slopslap on this Linux machine, or update it.
#   curl -fsSL https://raw.githubusercontent.com/pratanflow/slopslap-code-review/main/deploy/linux/install.sh | sh
# Read docs/setup.md first. It only downloads the source code. slopslap.sh does the rest.
set -eu

repository=pratanflow/slopslap-code-review

# Find the newest release, and end if this machine has it, or something newer.
find_release() {
  # GitHub redirects to the release, or to the empty list.
  page=$(curl -fsSL -o /dev/null -w '%{url_effective}' "https://github.com/$repository/releases/latest")
  case $page in
    */releases/tag/*) tag=${page##*/releases/tag/} ;;
    *)
      archive=https://codeload.github.com/$repository/tar.gz/refs/heads/main
      return
      ;;
  esac
  archive=https://codeload.github.com/$repository/tar.gz/refs/tags/$tag
  current=$(readlink "${SLOPSLAP_HOME:-$HOME/.slopslap}/current" 2>/dev/null || true)
  installed=${current##*/}
  [ -n "$installed" ] || return 0
  # An older version could not use the database.
  relation=$(curl -fsSL "https://api.github.com/repos/$repository/compare/$installed...$tag?per_page=1" |
    grep -oE '"status": *"(ahead|behind|identical|diverged)"' | head -n 1 || true)
  case $relation in
    *ahead*) ;;
    '') echo 'GitHub did not say whether there is a newer version. Nothing was changed.' >&2; exit 1 ;;
    *) echo "Slopslap $installed is up to date."; exit 0 ;;
  esac
}

# In a function, so that nothing runs if the download of this file breaks off.
main() {
  for tool in curl tar gzip; do
    command -v "$tool" >/dev/null || { echo "Slopslap needs $tool. Nothing was installed." >&2; exit 1; }
  done
  # Another commit, or a file for tests.
  archive=${SLOPSLAP_ARCHIVE:-}
  [ -n "$archive" ] || find_release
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
