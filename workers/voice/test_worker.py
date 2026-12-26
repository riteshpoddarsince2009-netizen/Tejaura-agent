from __future__ import annotations

import base64
import http.client
import json
import tempfile
import threading
import unittest
from pathlib import Path

from voice_protocol import LocalVoiceEngine, MockVoiceEngine, create_voice_server


class VoiceWorkerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.token = "test-voice-token"
        cls.server = create_voice_server("127.0.0.1", 0, cls.token, MockVoiceEngine())
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()
        cls.host, cls.port = cls.server.server_address[:2]

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def request(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        token: str | None = None,
    ) -> tuple[int, dict]:
        connection = http.client.HTTPConnection(self.host, self.port, timeout=5)
        headers = {"X-TEJAURA-Worker-Token": token if token is not None else self.token}
        payload = None
        if body is not None:
            payload = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        connection.request(method, path, body=payload, headers=headers)
        response = connection.getresponse()
        data = json.loads(response.read().decode("utf-8"))
        connection.close()
        return response.status, data

    def test_health_requires_token(self) -> None:
        status, data = self.request("GET", "/internal/health", token="wrong-token")
        self.assertEqual(status, 401)
        self.assertEqual(data["code"], "UNAUTHORIZED")

    def test_health_reports_mock_mode(self) -> None:
        status, data = self.request("GET", "/internal/health")
        self.assertEqual(status, 200)
        self.assertEqual(data["mode"], "mock")
        self.assertTrue(data["stt_configured"])
        self.assertTrue(data["tts_configured"])

    def test_stt_returns_deterministic_transcript(self) -> None:
        status, data = self.request(
            "POST",
            "/internal/stt",
            {"audio_base64": base64.b64encode(b"audio-bytes").decode("ascii"), "mime_type": "audio/webm"},
        )
        self.assertEqual(status, 200)
        self.assertIn("Mock transcript for 11 bytes", data["text"])
        self.assertTrue(data["untrusted_model_output"])

    def test_stt_rejects_invalid_audio(self) -> None:
        status, data = self.request("POST", "/internal/stt", {"audio_base64": "not-base64!"})
        self.assertEqual(status, 400)
        self.assertEqual(data["code"], "INVALID_AUDIO")

    def test_local_whisper_json_offsets_become_timestamp_segments(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            prefix = Path(directory) / "transcript"
            prefix.with_suffix(".json").write_text(
                json.dumps(
                    {
                        "transcription": [
                            {
                                "offsets": {"from": 0, "to": 3000},
                                "text": " The launch is approved.",
                            },
                            {
                                "offsets": {"from": 3000, "to": 5200},
                                "text": " Budget is 4200.",
                            },
                        ]
                    }
                ),
                encoding="utf-8",
            )
            segments = LocalVoiceEngine._parse_segments(prefix)
        self.assertEqual(
            segments,
            [
                {"start_ms": 0, "end_ms": 3000, "text": "The launch is approved."},
                {"start_ms": 3000, "end_ms": 5200, "text": "Budget is 4200."},
            ],
        )

    def test_tts_returns_wav(self) -> None:
        status, data = self.request("POST", "/internal/tts", {"text": "Hello owner"})
        self.assertEqual(status, 200)
        self.assertEqual(data["mime_type"], "audio/wav")
        audio = base64.b64decode(data["audio_base64"])
        self.assertEqual(audio[:4], b"RIFF")
        self.assertEqual(audio[8:12], b"WAVE")

    def test_tts_rejects_empty_text(self) -> None:
        status, data = self.request("POST", "/internal/tts", {"text": "   "})
        self.assertEqual(status, 400)
        self.assertEqual(data["code"], "EMPTY_TEXT")

    def test_unknown_endpoint(self) -> None:
        status, data = self.request("GET", "/internal/unknown")
        self.assertEqual(status, 404)
        self.assertEqual(data["code"], "NOT_FOUND")


if __name__ == "__main__":
    unittest.main()
