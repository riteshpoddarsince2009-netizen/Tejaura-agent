from __future__ import annotations

import argparse
import os
import sys

from voice_protocol import LocalVoiceEngine, MockVoiceEngine, create_voice_server


def main() -> int:
    parser = argparse.ArgumentParser(description="TEJAURA Local Voice Worker Service")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8766, help="Bind port (default: 8766)")
    parser.add_argument(
        "--mode",
        choices=["local", "mock"],
        default="local",
        help="Voice backend mode (local whisper.cpp/piper or mock)",
    )
    args = parser.parse_args()

    token = os.environ.get("TEJAURA_VOICE_WORKER_TOKEN", "").strip()
    if len(token) < 8:
        print(
            "ERROR: TEJAURA_VOICE_WORKER_TOKEN must be set (>= 8 characters). Failing closed.",
            file=sys.stderr,
        )
        return 1

    engine = MockVoiceEngine() if args.mode == "mock" else LocalVoiceEngine()
    server = create_voice_server(args.host, args.port, token, engine)
    bound_host, bound_port = server.server_address[:2]
    print(
        f"TEJAURA voice worker listening on http://{bound_host}:{bound_port} (mode={args.mode})",
        flush=True,
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
