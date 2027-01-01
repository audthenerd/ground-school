<p align="center">
  <img src="assets/ground-school-logo.svg" alt="Ground School" width="240" height="240"/>
</p>

# Ground School

Ground School teaches developers how the RSAF operates, through narrated AI-generated lessons, practice activities and quizzes. Admins generate a lesson for each level, review it and approve it for learners. It is a fork of [OpenMAIC](https://github.com/THU-MAIC/OpenMAIC).

This README is the local developer onboarding guide for the [`audthenerd/ground-school`](https://github.com/audthenerd/ground-school) fork. For production deployment, see [DEPLOY.md](DEPLOY.md).

## What's in the app

**Learners** open the live lesson from the home page. A lesson has narrated slides, an interactive activity, flashcards, a quiz marked on the server, and **Wingman**, an AI peer who answers questions. Lessons can be downloaded, for example as PowerPoint or an offline web page.

**Admins** get these pages:

| Page | What it does |
| --- | --- |
| `/admin/curriculum` | Generate, resume, repair, preview and approve lessons for L1, L2 and L3 |
| `/admin/learners` | Track progress and quiz results, set the pass mark, send reminders |
| `/admin/question-bank` | Browse the questions and set their thinking level |
| `/admin/prompts` | Edit the brief given to the AI |
| `/admin/characters` | Edit the instructor and Wingman, choose voices, start or stop the Kokoro voice |
| `/admin/models` | Manage AI services, keys, default models and the backup model |

Quiz questions, assessor probes and the interactive activity come from the question bank in `lib/ground-school/question-bank.json`. AI writes the rest of the lesson, so an admin should check each one before approving it.

Pro mode, a workspace for building courses by chatting with an AI agent, is off by default (`NEXT_PUBLIC_PRO_WORKBENCH_ENABLED`).

## Prerequisites

- **Node.js** `>= 22.19`
- **pnpm** `10.28.0` (use Corepack so the version matches `package.json`)
- **Docker Desktop** (for the local Postgres started by `pnpm db:up`)
- **Python** `>= 3.10` (only if you want to run the Kokoro voice)

```bash
corepack enable
corepack prepare pnpm@10.28.0 --activate
node -v   # should be v22.19+
pnpm -v   # should be 10.28.0
```

## Local development

### 1. Clone and install

```bash
git clone git@github.com:audthenerd/ground-school.git
cd ground-school
pnpm install
```

The first `pnpm install` builds workspace packages via `postinstall` and can take several minutes.

### 2. Configure (preferred: team-shared)

`.env.local` and `openmaic.yml` are **gitignored**, so a fresh clone has neither. The app needs `DATABASE_URL` from `.env.local` to start, and an AI service to generate lessons or answer questions.

Ask a teammate for their working copies of:

- `.env.local` — API keys, `DATABASE_URL`, Google OAuth, admin emails
- `openmaic.yml` — which providers and model slots the server uses

Place both files in the repository root (same directory as `package.json`).

### 2b. Configure (DIY fallback)

If you cannot get team files:

```bash
cp .env.example .env.local
cp openmaic.example.yml openmaic.yml
```

Then edit `.env.local` so at least these are set:

1. **Database** (uncomment):

   ```env
   DATABASE_URL=postgres://ground_school:ground_school-dev@127.0.0.1:5432/ground_school
   ```

2. **The keys your `openmaic.yml` names.** The example file needs `OPENAI_API_KEY`. To use NVIDIA's free service instead, uncomment its `nvidia` block, set `NVIDIA_API_KEY`, list the model you want, and point `slots.llm` at it. If a `${VAR}` in the file is empty, the server will not start.

3. **Google sign-in** (set the first four together, or leave them all unset):

   ```env
   GOOGLE_OAUTH_CLIENT_ID=...
   GOOGLE_OAUTH_CLIENT_SECRET=...
   AUTH_SESSION_SECRET=   # e.g. openssl rand -hex 32
   AUTH_PUBLIC_ORIGIN=http://localhost:3000
   ADMIN_EMAILS=you@example.com
   ```

   In Google Cloud Console, add `http://localhost:3000/api/auth/google/callback` as an authorized redirect URI. `ADMIN_EMAILS` is separate from the four, and lists who can open the admin pages. The admin pages do not work with Google sign-in off, so you need it to generate and approve lessons.

4. **Safari / plain HTTP cookies** (if OAuth fails with `reason=invalid_state`):

   ```env
   COOKIE_SECURE=0
   ```

### 3. Start the database

```bash
pnpm db:up
```

This starts a development Postgres on `127.0.0.1:5432` (Compose project `ground-school-dev-db`). If that port is taken, set `OPENMAIC_DB_PORT` and point `DATABASE_URL` at the same port.

### 4. Run the app

```bash
pnpm dev
```

Open [http://localhost:3000](http://localhost:3000).

### 5. Manage AI services in the app (optional)

An admin can manage AI services and keys at `/admin/models` instead of in files. **Test and use these** imports what the server already has. After that, the database is the only source of model settings, and edits to `openmaic.yml` have no effect. Back up `data/instance-secret.key`, because the saved keys cannot be read without it. See [DEPLOY.md](DEPLOY.md#managing-models-in-the-app).

### 6. Set up the voice (optional)

Lessons are narrated by [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), a free, open-source voice that runs on your own computer. Install it outside the repository:

```bash
python3 -m venv ~/.ground-school-voice/venv
~/.ground-school-voice/venv/bin/pip install -r speech-service/requirements.txt
~/.ground-school-voice/venv/bin/python speech-service/fetch_model.py ~/.ground-school-voice/model
```

Add this to `.env.local`, with the full path to your clone, and restart the app:

```env
SPEECH_SERVICE_URL=http://127.0.0.1:13305
SPEECH_SERVICE_START_SCRIPT=/path/to/ground-school/speech-service/start.sh
```

Then connect it:

- **If you manage AI services in the app:** choose **Use the Kokoro voice** at `/admin/characters`.
- **If you use `openmaic.yml`:** add the `kokoro` provider and `tts` slot shown in [speech-service/README.md](speech-service/README.md#connect-the-app).

The voice starts when an admin generates a lesson, and unloads after 30 minutes without use. Amazon Polly, Azure Speech, ElevenLabs and MERaLiON are also supported.

## Verify it works

- The home page loads.
- If Google OAuth is configured, you can sign in. Admins reach the admin pages from their profile page.
- The home page has no lesson to start until an admin generates one at `/admin/curriculum` and approves it.
- If the server exits immediately, read the `[boot]` line in the terminal — common causes are a missing `DATABASE_URL`, a partial Google OAuth set, or an `openmaic.yml` `${VAR}` that is empty in `.env.local`.

## Common pitfalls

- Forgot to uncomment / set `DATABASE_URL`, or never ran `pnpm db:up`.
- Missing `openmaic.yml` while using team provider keys in `.env.local`.
- Editing `openmaic.yml` after importing its services at `/admin/models` — change them on that page instead.
- Creating the Kokoro virtual environment inside the repository, which makes `next build` fail.
- Only some of `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `AUTH_SESSION_SECRET`, `AUTH_PUBLIC_ORIGIN` set.
- Wrong pnpm major (9.x will not match this repo) — use Corepack as above.
- Port `5432` already in use — set `OPENMAIC_DB_PORT` and update `DATABASE_URL`.

## Useful scripts

| Command | What it does |
| --- | --- |
| `pnpm db:up` | Start local Postgres |
| `pnpm db:down` | Stop local Postgres (keeps data) |
| `pnpm dev` | Next.js development server |
| `pnpm test` | Unit tests (Vitest) |
| `pnpm lint` | ESLint |
| `pnpm check` | Check formatting (`pnpm format` fixes it) |
| `pnpm check:i18n-keys` | Check the translation files |
| `pnpm build` | Production build |
| `pnpm test:e2e` | Browser tests (needs `DATABASE_URL`) |
| `pnpm test:e2e:journeys` | Learner and admin journeys (run `pnpm build` first) |
| `pnpm sync:question-bank -- path/to/export.csv` | Import a question bank CSV export |

See [CONTRIBUTING.md](CONTRIBUTING.md) for the contribution workflow.

## Production

For Docker Compose, `ACCESS_CODE`, production OAuth redirect URIs, quiz emails, and the hosting checklist, see **[DEPLOY.md](DEPLOY.md)**.

## Versions

The app version is `version` in `package.json`. [CHANGELOG.md](CHANGELOG.md) lists what changed in each release, and `/api/health` shows which one a server is running. To make a release, see [CONTRIBUTING.md](CONTRIBUTING.md#app-releases).

## Upstream and license

Based on [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC). Licensed under the [MIT License](LICENSE).

Deep configuration and deployment reference (upstream docs, still useful):

- [Configuration](packages/docs/content/docs/configuration.mdx)
- [Deployment](packages/docs/content/docs/deployment.mdx)
- [Hosting and identity](packages/docs/content/docs/hosting.mdx)

Chinese product docs in [README-zh.md](README-zh.md) still track upstream OpenMAIC and are not the setup guide for this fork.
