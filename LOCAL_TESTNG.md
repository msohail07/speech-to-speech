# Local Testing

_Updated: Nov 30_

## Run Locally

### With headphones (recommended for first test)

```bash
cd /Users/mustafasohail/Work/realtimetutor
uv run --no-sync speech-to-speech local --tts kokoro
```

### With laptop speakers (echo cancellation)

```bash
cd /Users/mustafasohail/Work/realtimetutor
uv run --no-sync speech-to-speech local --tts kokoro --echo-cancellation
```

## Usage Notes

- Allow microphone access if macOS prompts.
- Speak after the pipeline finishes starting up.
- Press `Ctrl+C` to stop.

## Current Status

- Running as a generic voice assistant pipeline.
- Math tutor and canvas are not built yet.

## Test Checklist

- [ ] Short back-and-forth exchange (audio quality and responsiveness)
- [ ] Interruption / barge-in mid-response

## Stopping the Process

- Press `Ctrl+C` in the Terminal window to request a graceful shutdown. Wait a few seconds for it to release the models and audio devices and return to the prompt.
- Avoid `Ctrl+Z`, which pauses the job instead of stopping it. If pressed accidentally, run `fg` to resume it in the foreground, then press `Ctrl+C`.


----

# Run web app locally
bash scripts/local-voice-browser.sh
