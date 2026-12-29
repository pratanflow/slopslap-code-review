#!/bin/sh
# Record a race with the image of the recorder, in the same sandbox as the worker uses.
# Usage: scripts/recorder-smoke.sh <image>
set -eu

job=$(mktemp -d)
trap 'rm -rf "$job"' EXIT
mkdir "$job/repo"
echo 'export async function buy(store) { const left = await store.read(); if (left) await store.write(left - 1); return left > 0; }' >"$job/repo/buy.js"
cat >"$job/scenario.json" <<'JSON'
{"title":"Two customers buy the last item.","browser":false,"stubs":[],"script":"import { check, race, wait } from 'recorder'; import { buy } from '/repo/buy.js'; let left = 1; const store = { read: async () => { await wait(200); return left; }, write: async (n) => { await wait(200); left = n; } }; const sold = await race({ A: () => buy(store), B: () => buy(store) }); await fetch('https://example.com').then(() => { throw new Error('It has a network.'); }, () => {}); await check('Sold once', 1, sold.filter(Boolean).length);"}
JSON
chmod -R a+rX "$job"

# Keep these options in sync with apps/worker/src/recordings/recorder.ts.
result=$(docker run --rm --init --pull never --network none --cap-drop ALL --security-opt no-new-privileges \
  --read-only --tmpfs /tmp:size=256m,mode=1777 --user 1000:1000 --memory 1g --memory-swap 1g --cpus 2 --pids-limit 256 \
  --log-driver none --mount "type=bind,source=$job,target=/job,readonly" "$1")
case $result in
  *'"actual":"2","isMet":false'*'"image":"iVBOR'*'"video":"GkXf'*) echo 'ok: the recorder shows a race, without a network' ;;
  *)
    echo "FAIL: the recorder printed: $(printf %s "$result" | cut -c 1-500)"
    exit 1
    ;;
esac
