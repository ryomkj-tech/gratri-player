#!/usr/bin/env bash
# Serves the app locally, drives it in headless Chromium (scrubbing, range, landscape, offline start,
# then the library: import, collection / できる技, naming, favourites, resume, delete), and checks that the frames shown
# on screen match the sample clip's source frames.
# Needs: python3 (Pillow, numpy), node with playwright, a Chromium that plays H.264 or VP9.
# Optional: ./tests/run.sh <url> to test a deployed copy instead of a local server.
# Optional: SHOTS=<dir> saves screenshots of the library screens there.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WORK="$(mktemp -d)"
PORT="${PORT:-8765}"
SERVER=""
cleanup() { [ -n "$SERVER" ] && kill "$SERVER" 2>/dev/null || true; rm -rf "$WORK"; }
trap cleanup EXIT

mkdir -p "$WORK/out" "$WORK/frames"
python3 "$ROOT/tools/gen_sample.py" "$WORK/frames" >/dev/null

URL="${1:-}"
if [ -z "$URL" ]; then
  (cd "$ROOT" && exec python3 -m http.server "$PORT" >/dev/null 2>&1) &
  SERVER=$!
  sleep 1
  URL="http://localhost:$PORT/"
fi

node "$ROOT/tests/scrub.test.js" "$URL" "$WORK/out"
# a tall copy of the sample, shaped like an iPhone screen recording (for the お手本 guess)
SCREEN=""
if command -v ffmpeg >/dev/null 2>&1; then
  ffmpeg -loglevel error -y -i "$ROOT/media/sample.mp4" -vf "crop=250:540:180:0,scale=444:960" \
    -c:v libx264 -pix_fmt yuv420p -r 60 "$WORK/screen.mp4" && SCREEN="$WORK/screen.mp4"
fi
node "$ROOT/tests/library.test.js" "$URL" "$WORK/out" "$ROOT/media/sample.mp4" "$SCREEN" ${SHOTS:-}
python3 -I "$ROOT/tests/compare_frames.py" "$WORK/frames" "$WORK/out"
