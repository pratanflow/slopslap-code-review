#!/bin/sh
# Install, update, break, restore, and uninstall Slopslap on a machine that is thrown away afterwards, such as in CI.
# Usage: scripts/installer-test.sh   (as a user with sudo. It installs the last commit into ~/.slopslap.)
# It asks neither GitHub nor a model.
set -eu

cd "$(dirname "$0")/.."
home=$HOME/.slopslap
[ ! -e "$home" ] || { echo "$home exists already. This test would change it." >&2; exit 1; }
# The proxy for the domain needs these ports.
if sudo ss -Hltnp '( sport = :80 or sport = :443 )' | grep .; then
  echo 'Something listens on port 80 or 443 already.' >&2
  exit 1
fi
work=$(mktemp -d)
trap 'rm -rf "$work"; docker rm -f -v test-registry >/dev/null 2>&1 || true' EXIT
# Nothing listens there at first, so the first installation has to build.
package=localhost:5000/slopslap
export SLOPSLAP_IMAGES="$package"
slopslap=$HOME/.local/bin/slopslap

ok() { echo "ok: $*"; }
fail() {
  echo "FAIL: $*" >&2
  tail -n 30 "$work/output" "$home/install.log" >&2 || true
  "$slopslap" logs >&2 || true
  exit 1
}
expect() { grep -q -- "$1" "$work/output" || fail "the output has no \"$1\""; }

# Archive the last commit, with changes, as GitHub does: archive <name> [<path> <file>]...
archive() {
  name=$1
  shift
  export GIT_INDEX_FILE="$work/index"
  git read-tree HEAD
  while [ $# -gt 0 ]; do
    git update-index --add --cacheinfo "100644,$(git hash-object -w "$2"),$1"
    shift 2
  done
  commit=$(echo "$name" | git -c user.name=test -c user.email=test@example.com commit-tree "$(git write-tree)" -p HEAD)
  unset GIT_INDEX_FILE
  git archive --format tar.gz --prefix slopslap/ -o "$work/$name.tar.gz" "$commit"
  echo "$commit" | cut -c 1-12 >"$work/$name.version"
}
install() { SLOPSLAP_ARCHIVE=file://$work/$1.tar.gz sh deploy/linux/install.sh >"$work/output" 2>&1; }
psql() { docker exec slopslap-postgres-1 psql -U slopslap -d slopslap -Atc "$1"; }
expect_version() {
  [ "$(basename "$(readlink "$home/current")")" = "$(cat "$work/$1.version")" ] || fail "the version is not $1"
  systemctl is-active --quiet slopslap-worker || fail 'the worker does not run'
  # It answers this before the setup, too.
  curl -fsS http://localhost:4401/health >/dev/null || fail 'the API does not answer'
  curl -fsS http://localhost:4400/setup | grep -q '<title>' || fail 'the dashboard does not answer'
  docker ps --format '{{.Image}}' | grep -c ":$(cat "$work/$1.version")\$" | grep -qx 2 || fail 'Docker runs another version'
}

cache_before=$(docker system df --format '{{if eq .Type "Build Cache"}}{{.Size}}{{end}}' | tr -d '\n')
migrations=packages/backend/prisma/migrations
echo 'SELECT 1 / 0;' >"$work/failing.sql"
sed 's/^CMD \["node", "dist\/main.js"\]/CMD ["false"]/' Dockerfile >"$work/Dockerfile"
archive first
archive failing "$migrations/29990101000000_test/migration.sql" "$work/failing.sql"
archive broken Dockerfile "$work/Dockerfile"
archive next "$migrations/29990101000000_test/migration.sql" scripts/fixtures/next-migration.sql
archive broken-next "$migrations/29990101000000_test/migration.sql" scripts/fixtures/next-migration.sql \
  Dockerfile "$work/Dockerfile"
archive last "$migrations/29990101000000_test/migration.sql" scripts/fixtures/next-migration.sql

node -e "require('node:net').createServer().listen(4402, '127.0.0.1')" &
blocker=$!
waited=0
until ss -Hltn 'sport = :4402' | grep -q .; do
  [ "$waited" -lt 30 ] || fail 'nothing listens on port 4402'
  sleep 1
  waited=$((waited + 1))
done
if install first; then fail 'it installed although a port is in use'; fi
kill "$blocker"
expect 'Port 4402 is in use'
expect 'Nothing was changed'
[ ! -e "$home" ] || fail 'it left something behind'
ok 'names what is missing and changes nothing'

install first || fail 'the installation'
expect 'this machine builds them'
expect_version first
code=$(sed -n 's/^SETUP_CODE=//p' "$home/config/settings.env")
expect "/setup#code=$code"
[ "$(stat -c %a "$home/config/settings.env")" = 600 ] || fail 'others can read the settings'
ok 'one command installs and starts it, and prints the setup link'

mkdir "$work/bin"
printf '#!/bin/sh\necho "$1" >"%s"\n' "$work/opened" >"$work/bin/xdg-open"
cp "$work/bin/xdg-open" "$work/bin/wslview"
chmod +x "$work/bin/xdg-open" "$work/bin/wslview"
PATH=$work/bin:$PATH DISPLAY=:0 SSH_CONNECTION=1 "$slopslap" setup-link >"$work/output"
sleep 1
[ ! -e "$work/opened" ] || fail 'it opened a browser over SSH'
PATH=$work/bin:$PATH DISPLAY=:0 SSH_CONNECTION='' "$slopslap" setup-link >"$work/output"
expect "/setup#code=$code"
sleep 1
grep -q "/setup#code=$code" "$work/opened" || fail 'the browser did not open'
ok 'the setup link opens in the browser, but not over SSH'

# Only a build leaves some, and publish below keeps its own.
expect_no_build_files() {
  if docker buildx inspect slopslap-build >/dev/null 2>&1; then fail 'the builder is still there'; fi
  [ "$(docker volume ls -q --filter name=buildx_buildkit_slopslap)" = '' ] || fail 'the builder left its files'
  [ "$(docker system df --format '{{if eq .Type "Build Cache"}}{{.Size}}{{end}}' | tr -d '\n')" = "$cache_before" ] ||
    fail 'Docker keeps files of the build'
}
expect_no_build_files
ok 'the build leaves no files behind'

for port in 4400 4401 4402 4403; do
  ss -Hltn "sport = :$port" | awk '{ print $4 }' | grep -qx "127.0.0.1:$port" || fail "port $port is closed"
  [ "$(ss -Hltn "sport = :$port" | wc -l)" = 1 ] || fail "port $port is open to other machines"
done
ok 'it only listens on this machine'

worker=$(systemctl show -P MainPID slopslap-worker)
[ "$(ps -o user= -p "$worker")" = "$(id -un)" ] || fail 'the worker runs as another user'
for name in SETUP_CODE BETTER_AUTH_SECRET BACKUP_PASSPHRASE POSTGRES_PASSWORD; do
  if tr '\0' '\n' <"/proc/$worker/environ" | grep -q "^$name="; then fail "the worker knows $name"; fi
done
ok 'the worker runs as the user, without the secrets of the API'

sudo systemctl restart docker
timeout 90 sh -c 'until curl -fsS http://localhost:4401/health >/dev/null 2>&1; do sleep 1; done' || fail 'it did not start again'
expect_version first
sudo systemctl is-enabled --quiet slopslap-worker || fail 'the worker does not start with the machine'
ok 'it starts again after a restart of Docker'

docker run -d --name test-registry -p 127.0.0.1:5000:5000 registry:3 >"$work/output" 2>&1 || fail 'the registry'
timeout 60 sh -c 'until curl -fsS http://localhost:5000/v2/ >/dev/null 2>&1; do sleep 1; done' || fail 'the registry does not answer'
# Build and publish a version, as a release does: publish <name> <targets>
publish() {
  name=$1
  shift
  version=$(cat "$work/$name.version")
  mkdir "$work/$name"
  tar -xzf "$work/$name.tar.gz" -C "$work/$name" --strip-components 1
  for target in "$@"; do
    docker build --quiet --target "$target" -t "slopslap-$target:$version" "$work/$name" >"$work/output" 2>&1 || fail "the build of $name"
  done
  sh scripts/publish-images.sh "$package" "$version" "$@" >"$work/output" 2>&1 || fail "publishing $name"
  # The installer must download them.
  for target in "$@"; do docker image rm "slopslap-$target:$version" "$package:$target-$version-$(uname -m)" >/dev/null; done
  rm -rf "$work/$name"
}
for name in failing broken broken-next last; do publish "$name" api worker web operations; done
publish next api worker web operations recorder
ok 'finished images can be published'
expect_downloaded() {
  expect 'Downloading'
  if grep -q 'cannot be downloaded' "$work/output"; then fail 'it built images that it could download'; fi
  [ "$(docker images -q "$package")" = '' ] || fail 'the images are there under two names'
}

psql "INSERT INTO \"Repository\" (id, \"githubId\", \"installationId\", owner, name, \"disconnectedAt\", \"updatedAt\") VALUES ('kept', '1', '1', 'o', 'n', now(), now())" >/dev/null
if install failing; then fail 'the failing migration was accepted'; fi
expect 'could not be migrated'
expect_downloaded
expect_version first
backup=$(sed -n 's/.*slopslap restore //p' "$work/output")
ok 'a failing migration leaves the previous version running'

if install next; then fail 'expected the failed migration to block the next one'; fi
expect_version first
psql "DELETE FROM \"Repository\"" >/dev/null
"$slopslap" restore "$backup" >"$work/output" 2>&1 || fail 'the restore'
[ "$(psql 'SELECT id FROM "Repository"')" = kept ] || fail 'the data was not restored'
ok 'a backup brings back the data'

if install broken; then fail 'a version that does not start was accepted'; fi
expect 'is running again'
expect_version first
ok 'a version that does not start is replaced by the previous one'

SLOPSLAP_ARCHIVE=file://$work/next.tar.gz SLOPSLAP_INSTALLER=file://$PWD/deploy/linux/install.sh \
  "$slopslap" update >"$work/output" 2>&1 || fail 'the update'
expect_downloaded
expect_version next
psql "SELECT 1 FROM information_schema.columns WHERE column_name = 'rehearsal'" | grep -qx 1 || fail 'the database was not migrated'
[ "$(docker images -q "slopslap-api:$(cat "$work/first.version")")" = '' ] || fail 'the previous images are still there'
[ "$(psql 'SELECT id FROM "Repository"')" = kept ] || fail 'the update lost data'
ok 'slopslap update migrates the database, and works after the restore'
install next || fail 'installing the same version again'
expect 'installed already'

recorder=slopslap-recorder:$(cat "$work/next.version")
SLOPSLAP_ARCHIVE=file://$work/next.tar.gz "$slopslap" recordings on >"$work/output" 2>&1 || fail 'switching the recordings on'
expect_downloaded
expect_version next
tr '\0' '\n' <"/proc/$(systemctl show -P MainPID slopslap-worker)/environ" | grep -qx "RECORDER_IMAGE=$recorder" || fail 'the worker does not know the recorder'
sh scripts/recorder-smoke.sh "$recorder" >"$work/output" 2>&1 || fail 'the recorder does not record'
"$slopslap" recordings off >"$work/output" 2>&1 || fail 'switching the recordings off'
[ "$(docker images -q "$recorder")" = '' ] || fail 'the recorder is still there'
ok 'recordings can be switched on and off'

# Update as the worker does when the operator asks for it in the dashboard: request_update <name> <expected state>
request_update() {
  sudo mkdir -p /etc/systemd/system/slopslap-update.service.d
  printf '[Service]\nEnvironment="SLOPSLAP_ARCHIVE=file://%s" "SLOPSLAP_INSTALLER=file://%s" "SLOPSLAP_IMAGES=%s"\n' \
    "$work/$1.tar.gz" "$PWD/deploy/linux/install.sh" "$package" |
    sudo tee /etc/systemd/system/slopslap-update.service.d/test.conf >/dev/null
  sudo systemctl daemon-reload
  touch "$home/update/request"
  waited=0
  until [ ! -e "$home/update/request" ] && grep -qE '^(finished|failed)' "$home/update/state"; do
    [ "$waited" -lt 900 ] || fail 'the requested update did not end'
    sleep 1
    waited=$((waited + 1))
  done
  cp "$home/update/output" "$work/output"
  [ "$(cat "$home/update/state")" = "$2" ] || fail "the state is $(cat "$home/update/state")"
}
path=$(cat "$home/config/path")
request_update broken-next 'failed start'
expect 'is running again'
expect_version next
ok 'a failed update from the dashboard leaves the previous version running'

# Ask for something else, as the settings in the dashboard do: request_task <content> <expected state>
request_task() {
  rm -f "$home/update/task-state" "$home/update/detail"
  printf %s "$1" >"$work/request"
  mv "$work/request" "$home/update/request"
  waited=0
  until [ ! -e "$home/update/request" ] && grep -qE '^(finished|failed)' "$home/update/task-state" 2>/dev/null; do
    [ "$waited" -lt 180 ] || fail "\"$1\" did not end"
    sleep 1
    waited=$((waited + 1))
  done
  # The service must end before it notices another request.
  while [ "$(systemctl show -P ActiveState slopslap-update)" = activating ]; do sleep 1; done
  cp "$home/update/output" "$work/output"
  [ "$(cat "$home/update/task-state")" = "$2" ] || fail "\"$1\" ended with $(cat "$home/update/task-state")"
}
set_test_environment() {
  printf '[Service]\nEnvironment="SLOPSLAP_CERTIFICATE_SECONDS=20" "CURL_CA_BUNDLE=%s"\n' "$1" |
    sudo tee /etc/systemd/system/slopslap-update.service.d/test.conf >/dev/null
  sudo systemctl daemon-reload
}
domain=slopslap.localhost
at_domain() { curl -fsS --noproxy '*' --cacert "$work/root.crt" --resolve "$domain:443:127.0.0.1" "https://$domain$1"; }

set_test_environment ''
request_task "domain $domain" 'failed certificate'
[ "$(docker ps -q --filter name=slopslap-proxy)" = '' ] || fail 'the proxy still runs'
if grep -q "$domain" "$home/config/settings.env"; then fail 'the domain was saved'; fi
expect_version next
ok 'a domain without a certificate that others trust changes nothing'

docker run --rm -v slopslap_proxy-data:/data "$(sed -n 's/.*image: \(caddy:.*\)/\1/p' deploy/linux/compose.yaml)" \
  cat /data/caddy/pki/authorities/local/root.crt >"$work/root.crt"
set_test_environment "$work/root.crt"
request_task "domain $domain" finished
expect_version next
at_domain /setup | grep -q '<title>' || fail 'the dashboard does not answer at the domain'
at_domain /backend/health >/dev/null || fail 'the API does not answer at the domain'
ok 'a domain serves the dashboard and the API, and localhost keeps working'

backups=$(find "$home/backups" -name '*.backup' | wc -l)
request_task backup finished
[ "$(find "$home/backups" -name '*.backup' | wc -l)" = $((backups + 1)) ] || fail 'there is no new backup'
request_task 'domain a.example.com;reboot' 'failed prepare'
request_task uninstall 'failed prepare'
expect_version next
ok 'the dashboard can save a backup, and cannot run other commands'

request_update last finished
expect_downloaded
expect_version last
[ "$(cat "$home/config/path")" = "$path" ] || fail 'the update forgot where the AI tools are'
[ "$(psql 'SELECT id FROM "Repository"')" = kept ] || fail 'the requested update lost data'
[ "$(systemctl show -P NoNewPrivileges slopslap-update)" = yes ] || fail 'the update could use sudo'
at_domain /backend/health >/dev/null || fail 'the update forgot the domain'
ok 'an update from the dashboard needs no password'

"$slopslap" domain off >"$work/output" 2>&1 || fail 'the removal of the domain'
[ "$(docker ps -q --filter name=slopslap-proxy)" = '' ] || fail 'the proxy still runs without a domain'
expect_version last
ok 'without the domain, Slopslap only listens on this machine again'

"$slopslap" uninstall >"$work/output" 2>&1 || fail 'the removal'
[ "$(docker ps -q --filter name=slopslap-)" = '' ] || fail 'containers still run'
if systemctl is-active --quiet slopslap-worker; then fail 'the worker still runs'; fi
install last || fail 'installing it again'
expect_downloaded
expect_version last
expect "/setup#code=$code"
[ "$(psql 'SELECT id FROM "Repository"')" = kept ] || fail 'the data is gone'
ok 'uninstalling keeps the data, and a new installation continues with it'

"$slopslap" uninstall --delete-data >"$work/output" 2>&1 || fail 'the removal with the data'
[ ! -e "$home" ] && [ "$(docker volume ls -q --filter name=slopslap_)" = '' ] || fail 'data is still there'
[ "$(docker images -q --filter reference='slopslap-*:*' | sort | uniq | wc -l)" -le "${IMAGES_BEFORE:-0}" ] || fail 'images are still there'
ok 'uninstalling with --delete-data deletes everything'
