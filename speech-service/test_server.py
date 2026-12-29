"""Run with: python -m unittest (no model or packages needed)."""

import json
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from server import Engine, Handler, speakable


class FakeModel:
    def get_voices(self):
        return ["bf_emma"]

    def create(self, text, voice, speed, lang):
        return [0.0], 24000


class SpeakableTest(unittest.TestCase):
    def test_spells_out_acronyms_but_not_plain_words(self):
        self.assertEqual(speakable("The ASCG and ADOCs support the RSAF"), "The A-S-C-G and A-D-O-C's support the RSAF")


class EngineTest(unittest.TestCase):
    def test_loads_on_first_speech_and_unloads_when_idle(self):
        engine = Engine(load=FakeModel, idle_seconds=0)
        self.assertFalse(engine.ready)
        engine.speak("Hello", "bf_emma", 1)
        self.assertTrue(engine.ready)
        engine.unload_if_idle()
        self.assertFalse(engine.ready)

    def test_stays_loaded_until_the_idle_time_passes(self):
        engine = Engine(load=FakeModel, idle_seconds=60)
        engine.speak("Hello", "bf_emma", 1)
        engine.unload_if_idle()
        self.assertTrue(engine.ready)

    def test_stopping_waits_for_the_current_sentence_and_speech_loads_it_again(self):
        speaking, release = threading.Event(), threading.Event()

        class SlowModel(FakeModel):
            def create(self, *args, **kwargs):
                speaking.set()
                release.wait(5)
                return [0.0], 24000

        engine = Engine(load=SlowModel, idle_seconds=60)
        spoken = []
        speech = threading.Thread(target=lambda: spoken.append(engine.speak("Hello", "bf_emma", 1)))
        speech.start()
        self.assertTrue(speaking.wait(5))
        stop = threading.Thread(target=engine.stop)
        stop.start()
        stop.join(0.05)
        self.assertTrue(stop.is_alive())
        release.set()
        speech.join(5)
        stop.join(5)
        self.assertEqual(len(spoken), 1)
        self.assertFalse(engine.ready)
        engine.speak("Hello again", "bf_emma", 1)
        self.assertTrue(engine.ready)

    def test_starting_twice_loads_once(self):
        loads, release = [], threading.Event()

        def load():
            loads.append(1)
            release.wait(5)
            return FakeModel()

        engine = Engine(load=load, idle_seconds=60)
        engine.start()
        engine.start()
        self.assertTrue(engine.loading)
        release.set()
        engine.speak("Hello", "bf_emma", 1)
        self.assertEqual(len(loads), 1)

    def test_reports_a_failed_load_and_can_retry(self):
        def broken():
            raise RuntimeError("model.onnx is missing")

        engine = Engine(load=broken, idle_seconds=60)
        engine.start()
        deadline = time.time() + 5
        while engine.loading and time.time() < deadline:
            time.sleep(0.01)
        self.assertEqual(engine.error, "model.onnx is missing")
        self.assertFalse(engine.loading)


class HttpTest(unittest.TestCase):
    def setUp(self):
        Handler.engine = Engine(load=FakeModel, idle_seconds=60)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()

    def call(self, path, body=None):
        url = f"http://127.0.0.1:{self.server.server_port}{path}"
        data = None if body is None else json.dumps(body).encode()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data)) as res:
                return res.status, json.loads(res.read())
        except urllib.error.HTTPError as error:
            with error:
                return error.code, json.loads(error.read())

    def test_health_reports_that_the_model_is_not_loaded(self):
        self.assertEqual(self.call("/health"), (200, {"ready": False, "loading": False, "error": None}))

    def test_stop_unloads_the_model_and_is_safe_to_repeat(self):
        Handler.engine.speak("Hello", "bf_emma", 1)
        stopped = (200, {"ready": False, "loading": False, "error": None})
        self.assertEqual(self.call("/stop", {}), stopped)
        self.assertEqual(self.call("/stop", {}), stopped)

    def test_refuses_empty_input_and_unknown_voices(self):
        self.assertEqual(self.call("/v1/audio/speech", {"input": " ", "voice": "bf_emma"})[0], 400)
        self.assertEqual(self.call("/v1/audio/speech", {"input": "Hi", "voice": "nobody"})[0], 400)
        self.assertEqual(self.call("/anything", {})[0], 404)


if __name__ == "__main__":
    unittest.main()
