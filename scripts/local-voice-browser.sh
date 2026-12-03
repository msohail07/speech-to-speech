#!/bin/bash
# Run the upstream voice server and browser demo together on this Mac.
set -eu

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

if [ ! -x .venv/bin/speech-to-speech ] || [ ! -x .venv/bin/python ]; then
  echo 'Missing Python environment. Run: uv sync --python 3.11 --extra kokoro --no-dev' >&2
  exit 1
fi
if [ ! -d demo/node_modules/@openai/agents ]; then
  echo 'Missing browser dependencies. Run: npm ci --prefix demo' >&2
  exit 1
fi
.venv/bin/python - <<'PY'
import socket
import sys

for port in (7860, 8765):
    with socket.socket() as sock:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            sock.bind(("127.0.0.1", port))
        except OSError:
            sys.exit(f"Port {port} is already in use. Stop that service and try again.")
PY

speech_pid=''
browser_pid=''
cleanup() {
  trap - INT TERM EXIT
  echo 'Stopping local voice services...'
  [ -z "$browser_pid" ] || kill "$browser_pid" 2>/dev/null || true
  [ -z "$speech_pid" ] || kill "$speech_pid" 2>/dev/null || true
  [ -z "$browser_pid" ] || wait "$browser_pid" 2>/dev/null || true
  [ -z "$speech_pid" ] || wait "$speech_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 0' INT TERM

echo 'Loading local voice models; this may take a little while...'
.venv/bin/speech-to-speech serve --tts kokoro --smart_turn_max_wait_ms 3500 --host 127.0.0.1 &
speech_pid=$!
SPEECH_TO_SPEECH_URL=ws://localhost:8765/v1/realtime \
  .venv/bin/python -m uvicorn --app-dir demo server:app --host 127.0.0.1 --port 7860 &
browser_pid=$!

while ! curl --silent --max-time 1 http://127.0.0.1:8765/ >/dev/null || \
      ! curl --silent --fail --max-time 1 http://127.0.0.1:7860/api/config >/dev/null; do
  if ! kill -0 "$speech_pid" 2>/dev/null || ! kill -0 "$browser_pid" 2>/dev/null; then
    echo 'A local service exited before startup completed. Check the messages above.' >&2
    exit 1
  fi
  sleep 1
done
if ! kill -0 "$browser_pid" 2>/dev/null; then
  echo 'The browser service exited. Check the messages above.' >&2
  exit 1
fi
echo 'Ready: open http://localhost:7860/ and click the orb to start.'
echo 'Keep this terminal open; press Control-C here to stop both services.'
while kill -0 "$speech_pid" 2>/dev/null && kill -0 "$browser_pid" 2>/dev/null; do
  sleep 1
done
echo 'A local service stopped unexpectedly. Check the messages above.' >&2
exit 1
