# Local Testing

## Math tutor on Apple Silicon

Run `./scripts/math-tutor.sh` from the repository root, then open
[the canvas](http://127.0.0.1:7860/math/). See [setup and test steps](demo/README.md#local-math-tutor).
The canvas opens the neural networks course. **Scratchpad** opens the math notebook.
Stop the voice-only pipeline below before starting the tutor.

## Run the voice assistant alone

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
- The terminal-only commands above run independently of the browser tutor.

## Test Checklist

- [ ] Short back-and-forth exchange (audio quality and responsiveness)
- [ ] Interruption / barge-in mid-response

## Stopping the Process

- Press `Ctrl+C` in the Terminal window to request a graceful shutdown. Wait a few seconds for it to release the models and audio devices and return to the prompt.
- Avoid `Ctrl+Z`, which pauses the job instead of stopping it. If pressed accidentally, run `fg` to resume it in the foreground, then press `Ctrl+C`.


----

# Run web app locally
bash scripts/local-voice-browser.sh
