#!/usr/bin/env bash
# Apple Silicon, one local learner. Keep both services on loopback.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ "$(uname -s)" != Darwin || "$(uname -m)" != arm64 ]]; then
  echo "This launcher needs Apple Silicon macOS and a native arm64 shell. See demo/README.md for the web app." >&2
  exit 1
fi
if (( $(sw_vers -productVersion | cut -d. -f1) < 14 )); then
  echo "The pinned MLX wheels need macOS 14 or newer." >&2
  exit 1
fi
for command in uv npm; do
  if ! command -v "$command" >/dev/null; then
    echo "Install $command first. See demo/README.md." >&2
    exit 1
  fi
done

# Keep the tutor's Python and optional TTS dependencies separate from a developer's .venv.
export UV_PROJECT_ENVIRONMENT="$PWD/.venv-math"
uv sync --python 3.11 --extra kokoro
bin="$UV_PROJECT_ENVIRONMENT/bin"
# Kokoro's English phonemizer otherwise runs an untargeted uv pip install,
# which can put the model in .venv. Sync may prune it, so install after sync.
uv pip install --python "$bin/python" \
  https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl
if [[ ! -f demo/node_modules/@openai/agents-realtime/dist/bundle/openai-realtime-agents.umd.js ||
      demo/package-lock.json -nt demo/node_modules/.package-lock.json ]]; then
  npm ci --prefix demo
fi

"$bin/python" - <<'PY'
import socket
for port in (7860, 8765):
    with socket.socket() as sock:
        if sock.connect_ex(("127.0.0.1", port)) == 0:
            raise SystemExit(f"Port {port} is in use. Stop the existing service and retry.")
PY

export SPEECH_TO_SPEECH_URL=ws://127.0.0.1:8765/v1/realtime
"$bin/python" -m uvicorn --app-dir demo server:app --host 127.0.0.1 --port 7860 &
web=$!
trap 'kill "$web" 2>/dev/null || true; wait "$web" 2>/dev/null || true' EXIT
echo "Canvas: http://127.0.0.1:7860/math/ — wait for the speech server on port 8765 before talking."
"$bin/speech-to-speech" serve --host 127.0.0.1 --port 8765 \
  --stt parakeet-tdt --llm_backend mlx-lm --model_name mlx-community/Qwen3.5-4B-4bit \
  --tts kokoro --kokoro_voice bm_fable --chat_size 8 --compact_history false \
  --llm_gen_max_new_tokens 192 --stream_batch_sentences 1
