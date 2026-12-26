from __future__ import annotations

import base64
import hmac
import io
import json
import math
import os
import struct
import subprocess
import tempfile
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Protocol

MAX_BODY_BYTES = 12 * 1024 * 1024
MAX_TEXT_CHARS = 4_000
STT_TIMEOUT_SEC = 180
TTS_TIMEOUT_SEC = 90


class VoiceWorkerError(Exception):
    def __init__(self, code: str, message: str, status: int = 400):
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


class VoiceEngine(Protocol):
    mode: str

    def health(self) -> dict:
        ...

    def transcribe(self, audio: bytes, mime_type: str) -> dict:
        ...

    def synthesize(self, text: str) -> dict:
        ...


def _tone_wav(seconds: float = 0.3, frequency: int = 440) -> bytes:
    frames = int(16_000 * seconds)
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(16_000)
        samples = bytearray()
        for index in range(frames):
            value = int(8_000 * math.sin(2 * math.pi * frequency * index / 16_000))
            samples.extend(struct.pack("<h", value))
        handle.writeframes(bytes(samples))
    return buffer.getvalue()


class MockVoiceEngine:
    mode = "mock"

    def health(self) -> dict:
        return {
            "mode": self.mode,
            "stt_configured": True,
            "tts_configured": True,
            "provider": "mock",
        }

    def transcribe(self, audio: bytes, mime_type: str) -> dict:
        if not audio:
            raise VoiceWorkerError("EMPTY_AUDIO", "Audio payload is empty.")
        return {
            "text": f"Mock transcript for {len(audio)} bytes of {mime_type}.",
            "language": "en",
            "untrusted_model_output": True,
        }

    def synthesize(self, text: str) -> dict:
        if not text.strip():
            raise VoiceWorkerError("EMPTY_TEXT", "Text is required.")
        return {
            "audio_base64": base64.b64encode(_tone_wav()).decode("ascii"),
            "mime_type": "audio/wav",
            "untrusted_model_output": True,
        }


class LocalVoiceEngine:
    mode = "local"

    def __init__(self) -> None:
        self.whisper_bin = os.environ.get("TEJAURA_WHISPER_BIN", "").strip()
        self.whisper_model = os.environ.get("TEJAURA_WHISPER_MODEL", "").strip()
        self.whisper_language = os.environ.get("TEJAURA_WHISPER_LANGUAGE", "auto").strip() or "auto"
        self.piper_bin = os.environ.get("TEJAURA_PIPER_BIN", "").strip()
        self.piper_model = os.environ.get("TEJAURA_PIPER_MODEL", "").strip()

    def health(self) -> dict:
        return {
            "mode": self.mode,
            "stt_configured": bool(self.whisper_bin and self.whisper_model),
            "tts_configured": bool(self.piper_bin and self.piper_model),
            "provider": "whisper.cpp+piper",
        }

    def transcribe(self, audio: bytes, mime_type: str) -> dict:
        if not audio:
            raise VoiceWorkerError("EMPTY_AUDIO", "Audio payload is empty.")
        if not self.health()["stt_configured"]:
            raise VoiceWorkerError(
                "STT_NOT_CONFIGURED",
                "Set TEJAURA_WHISPER_BIN and TEJAURA_WHISPER_MODEL.",
                503,
            )
        with tempfile.TemporaryDirectory(prefix="tejaura-stt-") as directory:
            audio_path = Path(directory) / "input.wav"
            output_prefix = Path(directory) / "transcript"
            audio_path.write_bytes(audio)
            command = [
                self.whisper_bin,
                "-m",
                self.whisper_model,
                "-f",
                str(audio_path),
                "-l",
                self.whisper_language,
                "-otxt",
                "-oj",
                "-of",
                str(output_prefix),
                "-np",
            ]
            self._run(command, STT_TIMEOUT_SEC)
            transcript_path = output_prefix.with_suffix(".txt")
            if not transcript_path.exists():
                raise VoiceWorkerError("STT_OUTPUT_MISSING", "Whisper produced no transcript.", 502)
            text = transcript_path.read_text(encoding="utf-8", errors="replace").strip()
            if not text:
                raise VoiceWorkerError("EMPTY_TRANSCRIPT", "Whisper returned an empty transcript.", 422)
            segments = self._parse_segments(output_prefix)
            return {
                "text": text,
                "language": self.whisper_language,
                "segments": segments,
                "untrusted_model_output": True,
            }

    @staticmethod
    def _parse_segments(output_prefix: Path) -> list[dict]:
        json_path = output_prefix.with_suffix(".json")
        if not json_path.exists():
            return []
        try:
            payload = json.loads(json_path.read_text(encoding="utf-8", errors="replace"))
        except (OSError, json.JSONDecodeError):
            return []
        entries = payload.get("transcription") if isinstance(payload, dict) else None
        if not isinstance(entries, list):
            return []
        segments: list[dict] = []
        for entry in entries[:1_000]:
            if not isinstance(entry, dict):
                continue
            offsets = entry.get("offsets") if isinstance(entry.get("offsets"), dict) else {}
            text = entry.get("text")
            start = offsets.get("from")
            end = offsets.get("to")
            if not isinstance(text, str) or not text.strip():
                continue
            segments.append(
                {
                    "start_ms": int(start) if isinstance(start, (int, float)) else None,
                    "end_ms": int(end) if isinstance(end, (int, float)) else None,
                    "text": text.strip(),
                }
            )
        return segments

    def synthesize(self, text: str) -> dict:
        if not text.strip():
            raise VoiceWorkerError("EMPTY_TEXT", "Text is required.")
        if len(text) > MAX_TEXT_CHARS:
            raise VoiceWorkerError("TEXT_TOO_LARGE", "Text is too long for one synthesis.", 413)
        if not self.health()["tts_configured"]:
            raise VoiceWorkerError(
                "TTS_NOT_CONFIGURED",
                "Set TEJAURA_PIPER_BIN and TEJAURA_PIPER_MODEL.",
                503,
            )
        with tempfile.TemporaryDirectory(prefix="tejaura-tts-") as directory:
            output_path = Path(directory) / "speech.wav"
            command = [
                self.piper_bin,
                "--model",
                self.piper_model,
                "--output_file",
                str(output_path),
            ]
            self._run(command, TTS_TIMEOUT_SEC, stdin=text.encode("utf-8"))
            if not output_path.exists():
                raise VoiceWorkerError("TTS_OUTPUT_MISSING", "Piper produced no audio.", 502)
            return {
                "audio_base64": base64.b64encode(output_path.read_bytes()).decode("ascii"),
                "mime_type": "audio/wav",
                "untrusted_model_output": True,
            }

    def _run(self, command: list[str], timeout: int, stdin: bytes | None = None) -> None:
        try:
            result = subprocess.run(
                command,
                input=stdin,
                capture_output=True,
                timeout=timeout,
                check=False,
            )
        except FileNotFoundError as exc:
            raise VoiceWorkerError("VOICE_BINARY_MISSING", f"Binary not found: {command[0]}", 503) from exc
        except subprocess.TimeoutExpired as exc:
            raise VoiceWorkerError("VOICE_TIMEOUT", "Voice engine timed out.", 504) from exc
        if result.returncode != 0:
            detail = result.stderr.decode("utf-8", errors="replace").strip()[:300]
            raise VoiceWorkerError(
                "VOICE_ENGINE_FAILED",
                f"Voice engine exited with {result.returncode}: {detail}",
                502,
            )


def create_voice_server(
    host: str,
    port: int,
    token: str,
    engine: VoiceEngine,
) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        server_version = "TejauraVoiceWorker/1.0"

        def do_GET(self) -> None:
            if not self._authorized():
                return
            if self.path == "/internal/health":
                self._json(200, {"ok": True, **engine.health()})
                return
            self._json(404, {"ok": False, "code": "NOT_FOUND", "error": "Unknown endpoint."})

        def do_POST(self) -> None:
            if not self._authorized():
                return
            try:
                body = self._read_json()
                if self.path == "/internal/stt":
                    audio_b64 = body.get("audio_base64")
                    if not isinstance(audio_b64, str) or not audio_b64:
                        raise VoiceWorkerError("INVALID_AUDIO", "audio_base64 is required.")
                    try:
                        audio = base64.b64decode(audio_b64, validate=True)
                    except ValueError as exc:
                        raise VoiceWorkerError("INVALID_AUDIO", "audio_base64 is invalid.") from exc
                    mime_type = body.get("mime_type")
                    result = engine.transcribe(
                        audio,
                        mime_type if isinstance(mime_type, str) else "audio/wav",
                    )
                    self._json(200, {"ok": True, **result})
                    return
                if self.path == "/internal/tts":
                    text = body.get("text")
                    if not isinstance(text, str):
                        raise VoiceWorkerError("INVALID_TEXT", "text is required.")
                    self._json(200, {"ok": True, **engine.synthesize(text)})
                    return
                self._json(404, {"ok": False, "code": "NOT_FOUND", "error": "Unknown endpoint."})
            except VoiceWorkerError as exc:
                self._json(exc.status, {"ok": False, "code": exc.code, "error": exc.message})
            except Exception:
                self._json(500, {"ok": False, "code": "INTERNAL_ERROR", "error": "Voice worker failed."})

        def _authorized(self) -> bool:
            supplied = self.headers.get("X-TEJAURA-Worker-Token", "")
            if not hmac.compare_digest(supplied, token):
                self._json(401, {"ok": False, "code": "UNAUTHORIZED", "error": "Worker token is invalid."})
                return False
            return True

        def _read_json(self) -> dict:
            length_header = self.headers.get("Content-Length", "0")
            try:
                length = int(length_header)
            except ValueError as exc:
                raise VoiceWorkerError("INVALID_LENGTH", "Content-Length is invalid.") from exc
            if length <= 0 or length > MAX_BODY_BYTES:
                raise VoiceWorkerError("INVALID_BODY_SIZE", "Request body size is invalid.", 413)
            raw = self.rfile.read(length)
            try:
                parsed = json.loads(raw.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError) as exc:
                raise VoiceWorkerError("INVALID_JSON", "Request body must be JSON.") from exc
            if not isinstance(parsed, dict):
                raise VoiceWorkerError("INVALID_JSON", "Request body must be a JSON object.")
            return parsed

        def _json(self, status: int, payload: dict) -> None:
            encoded = json.dumps(payload).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(encoded)))
            self.end_headers()
            self.wfile.write(encoded)

        def log_message(self, _format: str, *_args: object) -> None:
            return

    if len(token) < 8:
        raise ValueError("Voice worker token must be at least 8 characters.")
    return ThreadingHTTPServer((host, port), Handler)
