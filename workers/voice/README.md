# TEJAURA Local Voice Worker

The voice worker runs on owner-controlled local compute and exposes a small, token-authenticated HTTP boundary for speech-to-text and text-to-speech. It uses only the Python standard library and locally installed `whisper.cpp` and `piper` binaries. No paid API is called.

## Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/internal/health` | `GET` | Report mode and whether STT/TTS binaries and models are configured. |
| `/internal/stt` | `POST` | Transcribe base64 WAV audio (`audio_base64`, `mime_type`). |
| `/internal/tts` | `POST` | Synthesize text (`text`) into base64 WAV audio. |

Every request requires `X-TEJAURA-Worker-Token` matching `TEJAURA_VOICE_WORKER_TOKEN` (constant-time comparison). Bodies are capped at 12 MB; TTS text is capped at 4,000 characters.

## Modes

- `mock` returns a deterministic transcript and a short WAV tone. Use it for protocol and UI tests.
- `local` invokes local binaries:
  - `TEJAURA_WHISPER_BIN` and `TEJAURA_WHISPER_MODEL` for STT.
  - `TEJAURA_PIPER_BIN` and `TEJAURA_PIPER_MODEL` for TTS.
  - Optional `TEJAURA_WHISPER_LANGUAGE` (default `auto`).

Missing binaries fail closed with `STT_NOT_CONFIGURED` or `TTS_NOT_CONFIGURED`. The worker never downloads models and never calls the network.

## Run

```bash
TEJAURA_VOICE_WORKER_TOKEN="replace-with-random-local-token" \
  python3 workers/voice/server.py --host 127.0.0.1 --port 8766 --mode mock
```

```bash
TEJAURA_VOICE_WORKER_TOKEN="replace-with-random-local-token" \
TEJAURA_WHISPER_BIN="/usr/local/bin/whisper-cli" \
TEJAURA_WHISPER_MODEL="/models/ggml-base.en.bin" \
TEJAURA_PIPER_BIN="/usr/local/bin/piper" \
TEJAURA_PIPER_MODEL="/models/en_US-lessac-medium.onnx" \
  python3 workers/voice/server.py --host 127.0.0.1 --port 8766 --mode local
```

## Tests

```bash
python3 workers/voice/test_worker.py
```
