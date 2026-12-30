#!/bin/sh
# Install, update, and operate Slopslap on one Linux machine (ADR 0020).
#
#   ~/.slopslap/config     Settings, secrets, and the keys of the backups
#   ~/.slopslap/backups    One encrypted file for each backup
#   ~/.slopslap/versions   The worker, compose.yaml, Caddyfile, and this script, for each installed version
#   ~/.slopslap/current    Links to the version in use
#   ~/.slopslap/update     The requests of the dashboard for updates and other tasks, and how far they are (ADR 0023, ADR 0025)
#
# PostgreSQL, Redis, the API, and the dashboard run in Docker. The worker is a systemd service of the user.
set -eu

INSTALL_URL=https://raw.githubusercontent.com/pratanflow/slopslap-code-review/main/deploy/linux/install.sh
# Where a release has its images. Tests use another place.
IMAGES=${SLOPSLAP_IMAGES:-ghcr.io/pratanflow/slopslap}
UNIT=slopslap-worker.service
UPDATE_UNIT=slopslap-update.service
UPDATE_PATH_UNIT=slopslap-update.path
UNITS=/etc/systemd/system
home=${SLOPSLAP_HOME:-$HOME/.slopslap}
settings=$home/config/settings.env
log=$home/install.log
update=$home/update
# Set if the dashboard asked for the update, so nobody can enter a password.
unattended=${SLOPSLAP_UNATTENDED:-}
umask 077

usage() {
  cat <<EOF
Usage: slopslap <command>
  status               Show what runs, and the address of the dashboard
  setup-link           Open the link for the first visit, and show it
  logs [api|web|worker|proxy]
  restart              Apply changes in $settings, and look for the AI tools again
  update               Install the newest version
  domain [<name>|off]  Show the domain, open the dashboard at another one, or stop using it
  recordings on|off    Record defects and changes on video. This runs code under review in a sandbox.
  backup               Save an encrypted backup
  restore <file>       Go back to a backup
  uninstall            Remove Slopslap, but keep its data. Add --delete-data to delete everything.
EOF
}

say() { echo "$*"; }
fail() {
  echo "$*" >&2
  exit 1
}

# Use sudo for Docker only if this user may not use it directly.
docker_needs_sudo=
run_docker() {
  if [ -z "$docker_needs_sudo" ]; then
    if docker info >/dev/null 2>&1; then docker_needs_sudo=no; else docker_needs_sudo=yes; fi
  fi
  if [ "$docker_needs_sudo" = no ]; then "$@"; else sudo "$@"; fi
}
installed_version() { basename "$(readlink "$home/current" 2>/dev/null)" 2>/dev/null || true; }
# A domain that is tried before it is saved.
new_domain=
# Run Docker Compose with one version: compose <version> <arguments>
compose() {
  version_in_use=$1
  shift
  run_docker env SLOPSLAP_VERSION="$version_in_use" ${new_domain:+"DOMAIN=$new_domain"} docker compose --env-file "$settings" \
    -f "$home/versions/$version_in_use/compose.yaml" "$@"
}
# Run a command in the image that has the tools for the database: operations <version> <arguments>
operations() {
  operations_version=$1
  shift
  compose "$operations_version" run --rm -T --quiet-pull --user "$(id -u):$(id -g)" \
    -v "$home/config:/config:ro" -v "$home/backups:/backups" operations "$@" </dev/null
}
migrate() { operations "$1" node node_modules/prisma/build/index.js migrate deploy; }
sql() { compose "$(installed_version)" exec -T postgres psql -v ON_ERROR_STOP=1 -q -U slopslap -d postgres -c "$1" </dev/null; }
read_setting() { sed -n "s/^$1=//p" "$settings"; }
write_setting() {
  # The file has every key of this installation, so replace it only with a complete one.
  awk -v name="$1=" 'index($0, name) != 1' "$settings" >"$settings.new" && echo "$1=$2" >>"$settings.new" &&
    mv "$settings.new" "$settings"
}
# A browser does not send the part after # to the server by itself, so the code reaches no log.
setup_link() { echo "$(read_setting WEB_URL)/setup#code=$(read_setting SETUP_CODE)"; }
# Open the link in the browser of this machine. Over SSH and without a screen, nothing happens.
open_setup_link() {
  [ -z "${SSH_CONNECTION:-}" ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ] || return 0
  # wslview opens the browser of Windows.
  for opener in wslview xdg-open; do
    command -v "$opener" >/dev/null || continue
    # In its own session, so that the browser stays open after this terminal.
    setsid "$opener" "$(setup_link)" >/dev/null 2>&1 </dev/null &
    return 0
  done
}
require_installation() { [ -L "$home/current" ] && [ -f "$settings" ] || fail 'Slopslap is not installed.'; }
# Tell the dashboard how far the update is that it asked for: step <name>. The worker knows the same names.
step() {
  [ -n "$unattended" ] || return 0
  echo "running $1" >"$update/state.new"
  mv "$update/state.new" "$update/state"
}
# The same for its other tasks: task_step <name>
task_step() {
  [ -n "$unattended" ] || return 0
  echo "running $1" >"$update/task-state.new"
  mv "$update/task-state.new" "$update/task-state"
}
# Two of these commands at the same time would disturb each other.
lock() {
  exec 9>"$home/lock"
  flock -n 9 || fail 'Another command of Slopslap is still running.'
}

# ---- Install and update ----

# State 0A means that a program listens.
is_port_used() { awk '{ print $2, $4 }' /proc/net/tcp /proc/net/tcp6 2>/dev/null | grep -q ":$(printf %04X "$1") 0A"; }

# Check everything before anything changes.
check_machine() {
  problems=
  problem() { problems="$problems
- $*"; }

  [ "$(uname -s)" = Linux ] || problem 'Linux is needed.'
  case $(uname -m) in x86_64 | aarch64) ;; *) problem "A processor of type x86_64 or aarch64 is needed. This one is $(uname -m)." ;; esac
  getconf GNU_LIBC_VERSION >/dev/null 2>&1 || problem 'A system with glibc is needed, such as Ubuntu or Debian.'
  [ -d /run/systemd/system ] || problem 'systemd is needed, because it starts the worker. In WSL, switch it on in /etc/wsl.conf.'
  for tool in sudo flock; do command -v "$tool" >/dev/null || problem "The command $tool is missing."; done
  if ! command -v docker >/dev/null; then
    problem 'Docker is missing. See https://docs.docker.com/engine/install/'
  elif [ "$(readlink -f "$(command -v docker)")" = /usr/bin/snap ]; then
    problem 'Docker from Snap cannot read the files of Slopslap. Install it from https://docs.docker.com/engine/install/'
  elif ! run_docker docker info >/dev/null 2>&1; then
    problem 'Docker does not answer. Is it started?'
  else
    run_docker docker compose version >/dev/null 2>&1 || problem 'The Compose plugin of Docker is missing. See https://docs.docker.com/compose/install/linux/'
    run_docker docker buildx version >/dev/null 2>&1 || problem 'The Buildx plugin of Docker is missing. See https://docs.docker.com/engine/install/'
  fi

  if [ ! -f "$settings" ]; then
    [ "$(awk '/^MemTotal/ { print int($2 / 1000) }' /proc/meminfo)" -ge 3500 ] || problem 'At least 4 GB of memory are needed.'
    [ "$(df -Pk /var/lib | awk 'NR == 2 { print int($4 / 1000000) }')" -ge 10 ] || problem 'At least 10 GB of free space in /var/lib are needed.'
    for port in "$first_port" $((first_port + 1)) $((first_port + 2)) $((first_port + 3)); do
      ! is_port_used "$port" || problem "Port $port is in use. Choose four free ports in a row by setting SLOPSLAP_PORT to the first one."
    done
    if [ -z "$problems" ] && run_docker docker volume inspect slopslap_postgres-data >/dev/null 2>&1; then
      problem "The data of an earlier installation is still there, but not its settings. Put them back into $home/config, or delete the data with: docker volume rm slopslap_postgres-data slopslap_redis-data"
    fi
  fi
  [ -z "$problems" ] || fail "Slopslap cannot be installed yet. Nothing was changed.$problems"
}

random() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

create_settings() {
  cat >"$settings.new" <<EOF
# Settings of Slopslap. Run "slopslap restart" after a change.
# Keep a copy of this directory in a safe place, but not next to the backups. Nobody can restore them without it.

# Where you open the dashboard, and where your browser reaches the API.
WEB_URL=http://localhost:$first_port
API_URL=http://localhost:$((first_port + 1))
# Ports on this machine. None of them accepts connections from another machine.
WEB_PORT=$first_port
API_PORT=$((first_port + 1))
POSTGRES_PORT=$((first_port + 2))
REDIS_PORT=$((first_port + 3))

# Never change these.
POSTGRES_PASSWORD=$(random 24)
BETTER_AUTH_SECRET=$(random 32)
INSTALLATION_KEY=$(random 32)
BACKUP_PASSPHRASE=$(random 32)
SETUP_CODE=$(random 12)
EOF
  mv "$settings.new" "$settings"
}

# Run a step whose output only matters if it fails.
quietly() {
  "$@" >>"$log" 2>&1 && return
  tail -n 25 "$log" >&2
  return 1
}

# The recorder is large, and only needed if the user wants recordings.
has_recordings() { [ -f "$settings" ] && [ "$(read_setting RECORDINGS)" = on ]; }

# Download what is missing: download_images <version> <targets>
# It fails if there are no images for this version or processor. Then this machine has to build them.
download_images() {
  tag=$1
  shift
  for target in "$@"; do
    # An earlier attempt may have got it.
    ! run_docker docker image inspect "slopslap-$target:$tag" >/dev/null 2>&1 || continue
    image=$IMAGES:$target-$tag-$(uname -m)
    # A connection that hangs must not stop an update forever.
    run_docker timeout --foreground 900 docker pull --quiet "$image" >>"$log" 2>&1 || return 1
    # From now on, it has the same name as one that was built here.
    run_docker docker tag "$image" "slopslap-$target:$tag" || return 1
    run_docker docker image rm "$image" >/dev/null 2>&1 || true
  done
}

# Build with a builder of our own, because its files are larger than Slopslap itself. Deleting it frees them, and leaves
# the files of other projects alone.
builder=slopslap-build
buildkit=moby/buildkit:buildx-stable-1
start_builder() {
  # An interrupted build may have left it.
  run_docker docker buildx rm "$builder" >/dev/null 2>&1 || true
  has_buildkit=yes
  run_docker docker image inspect "$buildkit" >/dev/null 2>&1 || has_buildkit=
  trap 'stop_builder; exit 130' INT TERM
  run_docker docker buildx create --name "$builder" --driver docker-container --driver-opt "image=$buildkit" --bootstrap >>"$log" 2>&1
}
stop_builder() {
  run_docker docker buildx rm "$builder" >/dev/null 2>&1 || true
  [ -n "$has_buildkit" ] || run_docker docker image rm "$buildkit" >/dev/null 2>&1 || true
  trap - INT TERM
}

# Build what is missing: build_images <directory of the code> <version> <targets>
build_images() {
  code=$1
  tag=$2
  shift 2
  missing=
  for target in "$@"; do
    # An earlier attempt may have built it.
    run_docker docker image inspect "slopslap-$target:$tag" >/dev/null 2>&1 || missing="$missing $target"
  done
  [ -n "$missing" ] || return 0
  # If it does not start, the usual builder of this machine also works, but keeps its files.
  if start_builder; then with=$builder; else with=; fi
  built=yes
  for target in $missing; do
    quietly run_docker docker buildx build ${with:+--builder "$with"} --load --target "$target" -t "slopslap-$target:$tag" "$code" || {
      built=no
      break
    }
  done
  stop_builder
  [ "$built" = yes ]
}

# The worker runs outside of Docker, but with the files and the Node.js of its image. So nobody has to install Node.js.
unpack_worker() {
  directory=$home/versions/$version
  rm -rf "$directory"
  mkdir -p "$directory/lib"
  container=$(run_docker docker create "slopslap-worker:$version")
  copy() { run_docker docker cp -L "$container:$1" -; }
  # The library that this Node.js needs is not on every machine. In the image, its name is a link.
  copy /app | tar -x -C "$directory" && copy /usr/local/bin/node | tar -x -C "$directory" &&
    copy "/usr/lib/$(uname -m)-linux-gnu/libatomic.so.1" | tar -x -O >"$directory/lib/libatomic.so.1" &&
    copied=yes || copied=no
  run_docker docker rm "$container" >/dev/null
  [ "$copied" = yes ] || return 1
  LD_LIBRARY_PATH=$directory/lib "$directory/node" --version >>"$log" 2>&1 || return 1
  cp "$source/deploy/linux/compose.yaml" "$source/deploy/linux/Caddyfile" "$source/deploy/linux/slopslap.sh" "$directory/"
  chmod 700 "$directory/slopslap.sh"
}

remove_version() {
  rm -rf "$home/versions/$1"
  for target in api worker web operations recorder; do
    run_docker docker image rm "slopslap-$target:$1" >/dev/null 2>&1 || true
  done
}

# The service starts without the settings of a terminal, so note where this user has the AI tools.
save_path() { [ -n "$unattended" ] || printf '%s\n' "$HOME/.local/bin:$PATH" >"$home/config/path"; }

# Print what systemd has to know: describe_unit <name>
describe_unit() {
  case $1 in
    "$UNIT")
      cat <<EOF
[Unit]
Description=Slopslap worker
Wants=docker.service network-online.target
After=docker.service network-online.target
# The database may start later.
StartLimitIntervalSec=0

[Service]
User=$(id -un)
ExecStart=/bin/sh "$home/current/slopslap.sh" run-worker
Environment="SLOPSLAP_HOME=$home"
Restart=always
RestartSec=5
# Let the worker end by itself, and then stop the AI tools that are left.
KillMode=mixed
TimeoutStopSec=180

[Install]
WantedBy=multi-user.target
EOF
      ;;
    "$UPDATE_UNIT")
      cat <<EOF
[Unit]
Description=Slopslap update that the dashboard asked for
After=docker.service network-online.target

[Service]
# Not part of the worker, which ends during the update.
Type=oneshot
User=$(id -un)
ExecStart=/bin/sh "$home/current/slopslap.sh" requested-update
Environment="SLOPSLAP_HOME=$home"
# It never needs sudo.
NoNewPrivileges=yes
EOF
      ;;
    "$UPDATE_PATH_UNIT")
      cat <<EOF
[Unit]
Description=Slopslap waits for the dashboard to ask for an update

[Path]
PathExists=$update/request

[Install]
WantedBy=multi-user.target
EOF
      ;;
  esac
}

has_services() {
  for name in "$UNIT" "$UPDATE_UNIT" "$UPDATE_PATH_UNIT"; do
    [ "$(describe_unit "$name")" = "$(cat "$UNITS/$name" 2>/dev/null)" ] || return 1
  done
  systemctl is-enabled --quiet "$UNIT" && systemctl is-active --quiet "$UPDATE_PATH_UNIT"
}

install_services() {
  if has_services; then return; fi
  for name in "$UNIT" "$UPDATE_UNIT" "$UPDATE_PATH_UNIT"; do
    describe_unit "$name" | sudo tee "$UNITS/$name" >/dev/null
  done
  sudo systemctl daemon-reload
  sudo systemctl enable --quiet "$UNIT"
  sudo systemctl enable --quiet --now "$UPDATE_PATH_UNIT"
}

start_apps() {
  compose "$1" up -d --wait --wait-timeout 180 api web || return 1
  [ -n "$(read_setting DOMAIN)" ] || return 0
  # Without it, the dashboard still works on this machine.
  compose "$1" up -d proxy || echo 'The proxy for the domain did not start.' >&2
}
worker_process() { systemctl show -P MainPID "$UNIT"; }
# Start the worker, or replace the running one. It belongs to this user, and systemd starts it again when it ends. So
# this only needs sudo if somebody stopped the service.
start_worker() {
  old=$(worker_process)
  waited=0
  # systemd names process 0 if none runs. A signal to 0 would end this script.
  if [ "${old:-0}" != 0 ]; then
    kill -TERM "$old" 2>/dev/null || true
    while [ "$(worker_process)" = "$old" ]; do
      # It gets this time to finish its reviews.
      [ "$waited" -lt 180 ] || kill -KILL "$old" 2>/dev/null || true
      sleep 1
      waited=$((waited + 1))
    done
  else
    case $(systemctl is-active "$UNIT" || true) in
      # systemd is about to start it.
      active | activating | deactivating) ;;
      *) sudo systemctl start "$UNIT" || return 1 ;;
    esac
  fi
  waited=0
  until new=$(worker_process) && [ "$new" != 0 ] && [ "$new" != "$old" ]; do
    [ "$waited" -lt 30 ] || return 1
    sleep 1
    waited=$((waited + 1))
  done
  # A worker that cannot start ends within a moment.
  sleep 5
  [ "$(worker_process)" = "$new" ] && systemctl is-active --quiet "$UNIT"
}

install() {
  source=$1
  version=$2
  first_port=${SLOPSLAP_PORT:-4400}
  [ "$(id -u)" != 0 ] || fail 'Run this without sudo, as the user who is signed in to Claude Code or Codex. Nothing was changed.'
  check_machine
  previous=$(installed_version)
  [ "$version" != "$previous" ] || {
    say "Slopslap $version is installed already."
    exit
  }
  if ! has_services; then
    step terminal
    [ -z "$unattended" ] || fail 'This version changes the services of the machine. Run slopslap update in a terminal.'
    say 'Slopslap needs sudo to start its worker with the machine.'
    sudo true || fail 'sudo did not work. Nothing was changed.'
  fi

  mkdir -p "$home/config" "$home/backups" "$home/versions" "$update"
  lock
  : >"$log"
  [ -f "$settings" ] || create_settings
  save_path
  targets="api worker web operations$(! has_recordings || echo ' recorder')"
  say "Downloading the images of version $version"
  if ! download_images "$version" $targets; then
    step build
    say 'They cannot be downloaded, so this machine builds them. This takes a few minutes.'
    build_images "$source" "$version" $targets ||
      fail "The build failed. $log has the details.${previous:+ Version $previous is still running.}"
  fi
  unpack_worker || fail "The worker could not be unpacked. $log has the details."
  if [ ! -f "$home/config/backup-public.pem" ]; then
    quietly run_docker docker run --rm --user "$(id -u):$(id -g)" --env-file "$settings" -v "$home/config:/config" \
      "slopslap-operations:$version" node dist/backup/cli.js keys /config || fail 'The keys for the backups could not be created.'
  fi

  saved=
  if [ -n "$previous" ]; then
    step backup
    say 'Saving a backup'
    saved=$(save_backup "$previous") || fail "The backup failed, so nothing was updated. Version $previous is still running."
  fi
  step migrate
  say 'Preparing the database'
  if ! quietly migrate "$version"; then
    [ -n "$previous" ] || fail 'The database could not be prepared. Run the installer again after correcting the cause.'
    remove_version "$version"
    fail "The database could not be migrated. Version $previous is still running.
If the next update fails as well, go back to the backup first: slopslap restore $saved"
  fi

  step start
  say "Starting.${previous:+ A busy worker gets up to three minutes to finish its reviews.}"
  ln -sfn "versions/$version" "$home/current"
  mkdir -p "$HOME/.local/bin"
  ln -sfn "$home/current/slopslap.sh" "$HOME/.local/bin/slopslap"
  install_services
  if ! quietly start_apps "$version" || ! start_worker; then
    [ -n "$previous" ] || fail 'Slopslap did not start. See slopslap logs, and try again with: slopslap restart'
    # The previous version works with the migrated database (ADR 0019).
    ln -sfn "versions/$previous" "$home/current"
    quietly start_apps "$previous" && start_worker || fail "Neither the new nor the previous version started. See: slopslap logs"
    remove_version "$version"
    fail "Version $version did not start, so version $previous is running again. $log has the details."
  fi
  [ -z "$previous" ] || remove_version "$previous"

  if [ -n "$previous" ]; then
    say "Slopslap was updated from $previous to $version."
    return
  fi
  cat <<EOF

Slopslap is running and starts with this machine.

Set it up in the browser. If it did not open, open this link. Do not share it before you have finished:
  $(setup_link)

From another computer, first open a tunnel there, and keep it open:
  ssh -L $(read_setting WEB_PORT):localhost:$(read_setting WEB_PORT) -L $(read_setting API_PORT):localhost:$(read_setting API_PORT) $(id -un)@<this machine>

Keep a copy of $home/config in a safe place. It has the keys for your data and your backups.
To see what you can do, run: $(command -v slopslap || echo "$HOME/.local/bin/slopslap")
EOF
  open_setup_link
}

update() {
  require_installation
  installer=$(mktemp)
  trap 'rm -f "$installer"' EXIT
  curl -fsSL "${SLOPSLAP_INSTALLER:-$INSTALL_URL}" -o "$installer" || fail 'The download failed. Nothing was changed.'
  # The installer brings its own version of this script, which knows what the update needs.
  sh "$installer"
}

# Do what the dashboard asked for. The request is a word, and for one of them a domain. No content asks for an update.
requested() {
  unattended=yes
  export SLOPSLAP_UNATTENDED=yes
  request=$(cat "$update/request" 2>/dev/null || true)
  case $request in
    '') requested_update ;;
    *) requested_task "$request" ;;
  esac
}

requested_task() {
  # Before the request is gone, so that the worker always finds one of the two.
  task_step prepare
  rm -f "$update/request"
  PATH=$(cat "$home/config/path")
  export PATH
  if ! docker info >"$update/output" 2>&1; then
    task_step terminal
  # In a shell of its own, so that a failure ends only that one.
  elif (run_task "$1") >"$update/output" 2>&1; then
    echo finished >"$update/task-state"
    return
  fi
  cat "$update/output" >&2
  sed 's/^running/failed/' "$update/task-state" >"$update/task-state.new"
  mv "$update/task-state.new" "$update/task-state"
  return 1
}

run_task() {
  current=$(installed_version)
  if [ "$1" = logs ]; then
    task_step logs
    save_logs
    return
  fi
  task_step busy
  lock
  task_step prepare
  case $1 in
    backup)
      task_step backup
      save_backup "$current"
      ;;
    restart)
      task_step start
      compose "$current" restart api web
      start_apps "$current" && start_worker
      ;;
    domain) set_domain '' ;;
    'domain '*) set_domain "${1#domain }" ;;
    *) fail 'This task is not known.' ;;
  esac
}

save_logs() {
  for part in api worker proxy; do logs "$part" >"$update/logs-$part" 2>&1 || true; done
}

# Update because the dashboard asked for it. The request has no content, so it cannot choose what is installed.
requested_update() {
  # Before the request is gone, so that the worker always finds one of the two.
  step download
  rm -f "$update/request"
  PATH=$(cat "$home/config/path")
  export PATH
  if ! docker info >"$update/output" 2>&1; then
    # Either Docker does not run, or this user needs sudo for it.
    step terminal
  # In a shell of its own, so that a failure ends only that one.
  elif (update) >"$update/output" 2>&1; then
    echo finished >"$update/state"
    return
  fi
  cat "$update/output" >&2
  # The step at which it ended tells the dashboard what to say.
  sed 's/^running/failed/' "$update/state" >"$update/state.new"
  mv "$update/state.new" "$update/state"
  return 1
}

# ---- Operate ----

is_domain() {
  [ "${#1}" -le 253 ] && printf '%s' "$1" | grep -qxE '([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]' &&
    [ "$(printf '%s' "$1" | wc -l)" = 0 ]
}

# Open the dashboard at a domain, too. Nothing changes until the domain has a certificate, and that proves that the
# internet reaches this machine at the domain: set_domain <name, or nothing to stop>
set_domain() {
  before=$(read_setting DOMAIN)
  current=$(installed_version)
  [ "$1" != "$before" ] || return 0
  if [ -n "$1" ]; then
    is_domain "$1" || fail 'This is not a domain. Write it like slopslap.example.com.'
    if [ -z "$before" ]; then
      task_step ports
      for port in 80 443; do ! is_port_used "$port" || fail "Port $port is in use, but the domain needs it. Nothing was changed."; done
    fi
    task_step certificate
    say "Asking for a certificate for $1. This takes up to two minutes."
    new_domain=$1
    if ! quietly compose "$current" up -d --no-deps proxy || ! wait_for_certificate "$1"; then
      new_domain=
      if [ -n "$before" ]; then
        quietly compose "$current" up -d --no-deps proxy || true
      else
        quietly compose "$current" rm --stop --force proxy || true
      fi
      fail "There is no certificate for $1, so nothing was changed.$([ ! -s "$update/detail" ] || printf '\n%s' "$(cat "$update/detail")")"
    fi
    new_domain=
  fi
  task_step start
  write_setting DOMAIN "$1" || fail 'The settings could not be saved. Nothing was changed.'
  if ! quietly start_apps "$current" || ! start_worker; then
    write_setting DOMAIN "$before"
    quietly start_apps "$current" && start_worker || true
    fail "Slopslap did not start with the new domain, so it uses the previous settings. $log has the details."
  fi
  [ -n "$1" ] || quietly compose "$current" rm --stop --force proxy
  say "Dashboard: $(dashboard_addresses)"
}

wait_for_certificate() {
  asked_at=$(date -u +%Y-%m-%dT%H:%M:%SZ)
  waited=0
  rm -f "$update/detail"
  # The certificate must fit, but the way there does not matter: some routers do not let a machine reach itself.
  until curl -fsS --noproxy '*' --max-time 5 --resolve "$1:443:127.0.0.1" -o /dev/null "https://$1/" 2>>"$log"; do
    if [ "$waited" -ge "${SLOPSLAP_CERTIFICATE_SECONDS:-90}" ]; then
      # The certificate authority says what it saw, such as a wrong address or a closed port.
      compose "$current" logs --no-log-prefix --since "$asked_at" proxy 2>/dev/null |
        sed -n 's/.*"detail":"\([^"\\]*\).*/\1/p' | tail -n 1 >"$update/detail" || true
      return 1
    fi
    sleep 3
    waited=$((waited + 3))
  done
}

dashboard_addresses() {
  name=$(read_setting DOMAIN)
  echo "${name:+https://$name, and on this machine }$(read_setting WEB_URL)"
}

# The worker gets what it needs, but not the secrets of the API.
run_worker() {
  # A path can contain anything, so it is not in the settings.
  PATH=$(cat "$home/config/path")
  export PATH
  # Only the first three always exist. The last ones are for the AI tools.
  for name in WEB_URL API_URL INSTALLATION_KEY REVIEW_CHECK_MODEL CLAUDE_CONFIG_DIR ANTHROPIC_API_KEY CLAUDE_CODE_OAUTH_TOKEN CODEX_HOME CODEX_API_KEY; do
    value=$(read_setting "$name")
    [ -z "$value" ] || export "$name=$value"
  done
  # Links lead to the domain, but the checks of the worker stay on this machine.
  WEB_CHECK_URL=$WEB_URL
  name=$(read_setting DOMAIN)
  [ -z "$name" ] || WEB_URL=https://$name
  export WEB_CHECK_URL
  DATABASE_URL=postgresql://slopslap:$(read_setting POSTGRES_PASSWORD)@localhost:$(read_setting POSTGRES_PORT)/slopslap
  REDIS_URL=redis://localhost:$(read_setting REDIS_PORT)
  SLOPSLAP_VERSION=$(installed_version)
  export DATABASE_URL REDIS_URL SLOPSLAP_VERSION NODE_ENV=production
  if has_recordings; then export RECORDER_IMAGE="slopslap-recorder:$SLOPSLAP_VERSION"; fi
  # Only for this Node.js. The AI tools do not get the variable.
  export LD_LIBRARY_PATH="$home/current/lib"
  umask 022
  cd "$(readlink -f "$home/current")/app"
  exec ../node dist/main.js
}

# Allow recordings of defects and changes, or stop doing so: recordings on|off
recordings() {
  version=$(installed_version)
  case ${1:-} in
    on)
      # The worker has no terminal in which it could ask for the password.
      docker info >/dev/null 2>&1 || fail "Recordings need a user who may use Docker without sudo. See https://docs.docker.com/engine/install/linux-postinstall/"
      say 'Downloading the recorder'
      if ! download_images "$version" recorder; then
        source=$(mktemp -d)
        trap 'rm -rf "$source"' EXIT
        say 'It cannot be downloaded, so this machine builds it. This takes a few minutes.'
        curl -fsSL "${SLOPSLAP_ARCHIVE:-https://codeload.github.com/pratanflow/slopslap-code-review/tar.gz/$version}" -o "$source/archive.tar.gz" ||
          fail 'The download failed. Nothing was changed.'
        # The images keep the permissions of these files, and their processes run as other users.
        (umask 022 && mkdir "$source/code" && tar -xzf "$source/archive.tar.gz" -C "$source/code" --strip-components 1) ||
          fail 'The download is not complete. Nothing was changed.'
        build_images "$source/code" "$version" recorder ||
          fail "The build failed, so nothing was changed. $log has the details."
      fi
      ;;
    off) ;;
    *) fail 'Choose on or off: slopslap recordings on' ;;
  esac
  write_setting RECORDINGS "$1" || fail 'The settings could not be saved. Nothing was changed.'
  start_worker || fail 'The worker did not start. See: slopslap logs worker'
  if [ "$1" = off ]; then run_docker docker image rm "slopslap-recorder:$version" >/dev/null 2>&1 || true; fi
  say "Recordings are $1."
}

# Print the path of the new backup.
save_backup() {
  file=$(operations "$1" node dist/backup/cli.js create /backups 2>>"$log") || return 1
  echo "$home/backups/$(basename "$file")"
}

restore() {
  [ -f "${1:-}" ] || fail 'Name the file of the backup: slopslap restore <file>'
  current=$(installed_version)
  # The container only sees this directory.
  file=$home/backups/$(basename "$1")
  [ -f "$file" ] || cp "$1" "$file"
  say 'Stopping'
  sudo systemctl stop "$UNIT"
  compose "$current" stop api
  if saved=$(save_backup "$current"); then say "The data of this moment is in $saved"; else saved=; fi
  replaced=slopslap_replaced_$(date +%s)
  sql "ALTER DATABASE slopslap RENAME TO $replaced"
  sql 'CREATE DATABASE slopslap'
  say 'Restoring'
  if operations "$current" node dist/backup/cli.js restore "/backups/$(basename "$file")" >>"$log" && quietly migrate "$current"; then
    # Without a backup, it may be the only copy.
    [ -z "$saved" ] || sql "DROP DATABASE $replaced"
    restored=yes
  else
    sql 'DROP DATABASE slopslap'
    sql "ALTER DATABASE $replaced RENAME TO slopslap"
    restored=no
  fi
  start_apps "$current" && start_worker || fail 'Slopslap did not start. See: slopslap logs'
  [ "$restored" = yes ] || fail 'The restore failed, so nothing was changed.'
  say 'Restored. Everybody must sign in again.'
}

status() {
  current=$(installed_version)
  say "Version    $current"
  say "Dashboard  $(dashboard_addresses)"
  say "Worker     $(systemctl is-active "$UNIT" || true)"
  compose "$current" ps --all --format 'table {{.Service}}\t{{.Status}}'
}

logs() {
  case ${1:-all} in
    worker) journalctl -u "$UNIT" -n 100 --no-pager -o cat ;;
    api | web | proxy) compose "$(installed_version)" logs --tail 100 --no-log-prefix "$1" ;;
    all)
      logs api
      logs worker
      ;;
    *) fail 'Choose api, web, worker, or proxy.' ;;
  esac
}

uninstall() {
  case ${1:-} in '' | --delete-data) ;; *) fail "The only option is --delete-data." ;; esac
  current=$(installed_version)
  sudo systemctl disable --now --quiet "$UPDATE_PATH_UNIT" "$UNIT" || true
  sudo rm -f "$UNITS/$UNIT" "$UNITS/$UPDATE_UNIT" "$UNITS/$UPDATE_PATH_UNIT"
  sudo systemctl daemon-reload
  if [ "${1:-}" = --delete-data ]; then compose "$current" down --volumes; else compose "$current" down; fi
  remove_version "$current"
  rm -f "$home/current" "$HOME/.local/bin/slopslap"
  if [ "${1:-}" = --delete-data ]; then
    # Only what Slopslap created, in case the directory holds something else.
    rm -rf "$home/config" "$home/backups" "$home/versions" "$update" "$log" "$home/lock"
    rmdir "$home" 2>/dev/null || true
    say 'Slopslap and its data were deleted.'
  else
    say "Slopslap was removed. Its data is still in Docker and in $home, and a new installation continues with it."
  fi
}

main() {
  command=${1:-}
  [ $# = 0 ] || shift
  case $command in
    install) install "$@" ;;
    run-worker) run_worker ;;
    requested-update) requested ;;
    update) update ;;
    status | logs | domain | backup | restore | restart | recordings | setup-link | uninstall)
      require_installation
      [ "$(id -u)" != 0 ] || fail 'Run this as the user who installed Slopslap, without sudo.'
      case $command in domain | backup | restore | restart | recordings | uninstall) lock ;; esac
      case $command in
        status) status ;;
        logs) logs "$@" ;;
        domain)
          case ${1:-} in
            '') say "Dashboard: $(dashboard_addresses)" ;;
            off) set_domain '' ;;
            *) set_domain "$1" ;;
          esac
          ;;
        backup) save_backup "$(installed_version)" || fail "The backup failed. $log has the details." ;;
        restore) restore "$@" ;;
        restart)
          save_path
          start_apps "$(installed_version)" && start_worker || fail 'Slopslap did not start. See: slopslap logs'
          ;;
        recordings) recordings "$@" ;;
        setup-link)
          setup_link
          open_setup_link
          ;;
        uninstall) uninstall "$@" ;;
      esac
      ;;
    '' | help | --help | -h) usage ;;
    *)
      usage >&2
      exit 1
      ;;
  esac
}

main "$@"
