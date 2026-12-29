# Speech service

Narrates classrooms with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), an open-source
voice model (Apache 2.0). It needs no account and answers the same `POST /v1/audio/speech` request
the app's `lemonade-tts` preset sends.

The process is small until the voice is needed. The **Start voice** button on the admin curriculum
page, or the first narration request, loads the model. It is dropped again after 30 minutes without
a request (`KOKORO_IDLE_MINUTES`).

An admin who generates, resumes or repairs a classroom also starts it, when the classroom's voice is
this service. The app waits up to 30 seconds for the voice, then goes on without it. Learners never
launch the service.

**Stop voice** ends the process that holds the model, which frees its memory, but the small process keeps answering.
The next narration request loads the model again, so stopping during a lesson doesn't lose lines.

## Connect the app

In `openmaic.yml`, use the address the app reaches the service at:

```yaml
providers:
  kokoro:
    preset: lemonade-tts
    baseUrl: http://127.0.0.1:13305/v1
    voices:
      - { id: bf_emma, name: Emma, language: en-GB, gender: female }
      - { id: bm_george, name: George, language: en-GB, gender: male }
slots:
  tts: kokoro
```

In `.env.local`, set `SPEECH_SERVICE_URL` to the same address without `/v1`. The button appears for
admins once it is set.

## On your own machine

Python 3.10 or newer. Install outside the repository, because a virtual environment inside it makes
`next build` fail:

```sh
python3 -m venv ~/.ground-school-voice/venv
~/.ground-school-voice/venv/bin/pip install -r speech-service/requirements.txt
~/.ground-school-voice/venv/bin/python speech-service/fetch_model.py ~/.ground-school-voice/model
```

Then let the button run it, with an absolute path in `.env.local`:

```sh
SPEECH_SERVICE_URL=http://127.0.0.1:13305
SPEECH_SERVICE_START_SCRIPT=/path/to/ground-school/speech-service/start.sh
```

The app runs only that script, with no arguments and none of its own secrets, and only when
`SPEECH_SERVICE_URL` is on the same machine. Output goes to `ground-school-speech-service.log` in
the system's temporary folder. The service keeps running when the app restarts.

## On a server

The app's container can't start programs on its host, so run the service as its own container and
leave it running. The button then loads the voice model inside it.

```sh
docker compose --profile speech up --build
```

Use `http://speech-service:13305` for `SPEECH_SERVICE_URL` and `http://speech-service:13305/v1` for
`baseUrl`, and leave `SPEECH_SERVICE_START_SCRIPT` unset. On another container platform, build this
folder's `Dockerfile` and use that platform's address.

The service has no login of its own. Keep it on a private network that only the app can reach.

## Pronunciation

Kokoro misreads many acronyms, so capitals such as ADOC are spelled out letter by letter. To have
one read as a word, add it to `PLAIN` in `server.py`.
