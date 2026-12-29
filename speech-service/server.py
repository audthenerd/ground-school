"""Kokoro narration behind an OpenAI-style POST /v1/audio/speech.

The process stays small until the voice model is needed. POST /start (the admin
page's button) or the first speech request loads it. It is dropped again by
POST /stop or after KOKORO_IDLE_MINUTES without a request. See README.md.
"""

import gc
import io
import json
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MODEL_DIR = os.environ.get("KOKORO_MODEL_DIR", "model")
HOST = os.environ.get("KOKORO_HOST", "127.0.0.1")
PORT = int(os.environ.get("KOKORO_PORT", "13305"))
IDLE_SECONDS = float(os.environ.get("KOKORO_IDLE_MINUTES", "30")) * 60
MAX_BODY_BYTES = 256 * 1024

# Kokoro misreads many acronyms, so capitals are spelled out letter by letter.
# Words listed here are read as words instead.
PLAIN = {"RSAF", "NATO", "NOT", "AND", "OR", "ALL", "ONLY", "MUST"}


def speakable(text):
    def spell(match):
        word, plural = match[1], match[2]
        return match[0] if word in PLAIN else "-".join(word) + ("'s" if plural else "")

    return re.sub(r"\b([A-Z]{2,5})(s?)\b", spell, text)


def load_kokoro():
    from kokoro_onnx import Kokoro

    return Kokoro(os.path.join(MODEL_DIR, "model.onnx"), os.path.join(MODEL_DIR, "voices.npz"))


class Engine:
    """The voice model, loaded on demand. One request is spoken at a time."""

    def __init__(self, load=load_kokoro, idle_seconds=IDLE_SECONDS):
        self._load, self._idle_seconds = load, idle_seconds
        self._lock = threading.Lock()
        self._model = None
        self._last_used = 0.0
        self.loading = False
        self.error = None

    @property
    def ready(self):
        return self._model is not None

    def _ensure(self):
        self._last_used = time.monotonic()
        if self._model is None:
            self.loading, self.error = True, None
            try:
                self._model = self._load()
            except Exception as error:
                self.error = str(error) or type(error).__name__
                raise
            finally:
                self.loading = False
        return self._model

    def start(self):
        """Load in the background; a second call while loading does nothing."""
        if self.ready or self.loading:
            return
        self.loading = True

        def run():
            try:
                with self._lock:
                    self._ensure()
            except Exception as error:
                print("model failed to load:", error, flush=True)

        threading.Thread(target=run, daemon=True).start()

    def speak(self, text, voice, speed):
        with self._lock:
            model = self._ensure()
            if voice not in model.get_voices():
                raise ValueError(f"unknown voice: {voice}")
            result = model.create(speakable(text), voice=voice, speed=speed, lang="en-gb" if voice[0] == "b" else "en-us")
            self._last_used = time.monotonic()
            return result

    def stop(self):
        """Drop the model once the current sentence is spoken. The next speech request loads it again."""
        with self._lock:
            self._model = None
            gc.collect()

    def unload_if_idle(self):
        with self._lock:
            if self._model is not None and time.monotonic() - self._last_used >= self._idle_seconds:
                self._model = None
                gc.collect()


class Handler(BaseHTTPRequestHandler):
    engine = None

    def reply(self, status, body, content_type="application/json"):
        data = body if isinstance(body, bytes) else json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def health(self):
        e = self.engine
        return {"ready": e.ready, "loading": e.loading, "error": e.error}

    def do_GET(self):
        self.reply(200, self.health()) if self.path == "/health" else self.reply(404, {"error": "not found"})

    def do_POST(self):
        if self.path == "/start":
            self.engine.start()
            return self.reply(202, self.health())
        if self.path == "/stop":
            self.engine.stop()
            return self.reply(200, self.health())
        if self.path != "/v1/audio/speech":
            return self.reply(404, {"error": "not found"})
        try:
            length = int(self.headers.get("Content-Length") or 0)
            if not 0 < length <= MAX_BODY_BYTES:
                raise ValueError("missing or oversized body")
            body = json.loads(self.rfile.read(length))
            text, voice = str(body.get("input") or "").strip(), str(body.get("voice") or "")
            if not text:
                raise ValueError("input is empty")
            # Kokoro's own range; the app allows a wider one.
            speed = min(2.0, max(0.5, float(body.get("speed") or 1)))
            audio, rate = self.engine.speak(text, voice, speed)
        except (ValueError, AttributeError, TypeError) as error:
            return self.reply(400, {"error": str(error)})
        except Exception as error:
            print("speech failed:", error, flush=True)
            return self.reply(500, {"error": "speech failed"})
        import soundfile

        out = io.BytesIO()
        soundfile.write(out, audio, rate, format="WAV", subtype="PCM_16")
        self.reply(200, out.getvalue(), "audio/wav")

    def log_message(self, *args):
        pass


def main():
    Handler.engine = Engine()
    # Before the server answers, so its first health report already says loading.
    if "--load" in sys.argv[1:]:
        Handler.engine.start()

    def sweep():
        while True:
            time.sleep(60)
            Handler.engine.unload_if_idle()

    threading.Thread(target=sweep, daemon=True).start()
    print(f"speech service on {HOST}:{PORT}", flush=True)
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
