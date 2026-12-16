<p align="center">
  <img src="assets/ground-school-mark-minimal.svg" alt="Ground School" width="96" height="96"/>
</p>

# Ground School

Ground School is an interactive multi-agent classroom app for ops immersion and RSAF Commands curriculum work. It is a fork of [OpenMAIC](https://github.com/THU-MAIC/OpenMAIC): describe a topic or attach materials, and the app generates slides, quizzes, and classroom sessions with AI teachers and peers.

This README is the local developer onboarding guide for the [`audthenerd/ground-school`](https://github.com/audthenerd/ground-school) fork. For production deployment, see [DEPLOY.md](DEPLOY.md).

## Prerequisites

- **Node.js** `>= 22.19`
- **pnpm** `10.28.0` (use Corepack so the version matches `package.json`)
- **Docker Desktop** (required for the local Postgres started by `pnpm db:up`)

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

`.env.local` and `openmaic.yml` are **gitignored**. A bare clone will not run until you add both files at the repo root.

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

2. **LLM keys that match your `openmaic.yml`.** The team operator config typically needs `NVIDIA_API_KEY`, and may also use `TTS_MERALION_API_KEY` (primary classroom TTS), `TTS_ELEVENLABS_API_KEY` (automatic failover), and `GOOGLE_API_KEY`. If you keep the example `openmaic.yml`, set `OPENAI_API_KEY` (or change the file to a provider you have).

3. **Google sign-in** (all four together, or leave all unset):

   ```env
   GOOGLE_OAUTH_CLIENT_ID=...
   GOOGLE_OAUTH_CLIENT_SECRET=...
   AUTH_SESSION_SECRET=   # e.g. openssl rand -hex 32
   AUTH_PUBLIC_ORIGIN=http://localhost:3000
   ADMIN_EMAILS=you@example.com
   ```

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

## Verify it works

- The home page loads.
- If Google OAuth is configured, you can sign in; add your email to `ADMIN_EMAILS` for admin routes (curriculum console, analytics).
- If the server exits immediately, read the `[boot]` line in the terminal — common causes are a missing `DATABASE_URL`, a partial Google OAuth set (all four vars required or all unset), or an `openmaic.yml` `${VAR}` that is empty in `.env.local`.

## Common pitfalls

- Forgot to uncomment / set `DATABASE_URL`, or never ran `pnpm db:up`.
- Missing `openmaic.yml` while using team provider keys in `.env.local`.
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
| `pnpm sync:question-bank` | Refresh the curriculum question bank from source data |

## Production

For Docker Compose, `ACCESS_CODE`, production OAuth redirect URIs, and hosting checklist, see **[DEPLOY.md](DEPLOY.md)**.

## Upstream and license

Based on [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC). Licensed under the [MIT License](LICENSE).

Deep configuration and deployment reference (upstream docs, still useful):

- [Configuration](packages/docs/content/docs/configuration.mdx)
- [Deployment](packages/docs/content/docs/deployment.mdx)
- [Hosting and identity](packages/docs/content/docs/hosting.mdx)

Chinese product docs in [README-zh.md](README-zh.md) still track upstream OpenMAIC and are not the setup guide for this fork.
