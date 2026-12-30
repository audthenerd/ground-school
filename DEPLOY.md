# Deploying Ground School

This guide covers deploying Ground School with Docker and PostgreSQL for production use.

## Prerequisites

- Docker and Docker Compose (v2.20+)
- A domain or server IP for your deployment
- Google Cloud Console access for OAuth setup

## Quick Start (Local Development)

For the full onboarding path (team-shared secrets, pnpm/Corepack, pitfalls), see **[README.md](README.md)**.

```bash
# Start the development database
pnpm db:up

# Configure environment (prefer team-shared .env.local + openmaic.yml)
cp .env.example .env.local
# Edit .env.local with your settings (see Configuration below)

# Run the development server
pnpm dev
```

## Production Deployment with Docker Compose

### 1. Clone and Configure

```bash
git clone <repository-url>
cd ground-school
cp .env.example .env.local
```

### 2. Configure Environment Variables

Edit `.env.local` with the following required settings:

#### Database (required)

```bash
# When using the bundled PostgreSQL (default):
# Set a strong password - letters and digits only
PERSISTENCE_POSTGRES_PASSWORD=your-secure-password-here

# Or use an external PostgreSQL database:
# DATABASE_URL=postgres://user:password@host:5432/ground_school
```

#### Access Control (required for production)

```bash
# Site-wide access password - share this with approved users
# Use a long random value (at least 16 characters)
ACCESS_CODE=your-long-random-access-code

# Admin emails - comma-separated, case-insensitive
# These users can approve curriculum and view learner analytics
ADMIN_EMAILS=admin@example.com,instructor@example.com
```

#### Google OAuth (required for user authentication)

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project or select an existing one
3. Navigate to **APIs & Services → Credentials**
4. Click **Create Credentials → OAuth client ID**
5. Select **Web application**
6. Add authorized redirect URIs:
   - `http://localhost:3000/api/auth/google/callback` (development)
   - `https://your-domain.com/api/auth/google/callback` (production)
7. Set consent screen to **External** (or Internal for Workspace)

```bash
GOOGLE_OAUTH_CLIENT_ID=your-client-id.apps.googleusercontent.com
GOOGLE_OAUTH_CLIENT_SECRET=your-client-secret
AUTH_SESSION_SECRET=$(openssl rand -hex 32)
AUTH_PUBLIC_ORIGIN=https://your-domain.com
```

**Note**: Users sign in with any Gmail account. There is no domain restriction. Access is controlled via the ACCESS_CODE (which you share with approved users) and admin privileges are granted via ADMIN_EMAILS.

#### LLM Provider (at least one required for content generation)

Configure at least one provider for course generation. Example with OpenAI:

```bash
OPENAI_API_KEY=sk-...
OPENAI_MODELS=gpt-4o,gpt-4o-mini
DEFAULT_MODEL=openai:gpt-4o
```

See `.env.example` for other providers (Anthropic, Google, DeepSeek, etc.).

#### Managing models in the app

With Google OAuth on, admins manage every AI provider and its key on the
**Models** admin page (`/admin/models`).

1. Start the app. If you already have an `openmaic.yml` and provider keys, keep
   them in place for now; without them, you add the first service in the app.
2. As an admin, open **Models**. Choose **Test and use these** to take over the
   services the server already has, or add your first AI service. The
   **Get started** list on the Curriculum and Models pages shows what is left.
3. Back up the encryption key. The app creates it with the first saved service,
   in `data/instance-secret.key`, and stored keys cannot be read without it.
   Keep the copy apart from the database.
4. Remove the provider keys, `openmaic.yml` and `OPENMAIC_CONFIG` from the
   server. From the import on, the database is the only source of model
   configuration, and changes apply without a restart.

Set `OPENMAIC_SECRET_KEY` yourself (`openssl rand -base64 32`, at least 32
characters) when the app runs on more than one instance, or on a host that does
not keep the `data` directory between deployments. Use the same value on every
instance. To move from the generated key, use the contents of its file.

Local services, proxies and Amazon Bedrock stay operator-configured. The
import keeps them, and **Use the Kokoro voice** on the **Characters & voices** page adds the service at
`SPEECH_SERVICE_URL` with its two voices, and uses it for narration if no voice
service is chosen yet. Keep `SPEECH_SERVICE_URL` and
`SPEECH_SERVICE_START_SCRIPT` in the server's environment after the import: the
**Start voice** and **Stop voice** buttons still read them.

Amazon Polly's key is an IAM access key pair; enter its two parts in the
**accessKeyId** and **accessKeySecret** boxes.

Personal LLMs are off by default. An admin can turn them on and approve the
providers users may add a key for. Users then choose a personal model under
**Settings → Chat model**. It is used only for their own chat; grading, course
generation and voice keep the shared models.

To rotate `OPENMAIC_SECRET_KEY`, move the old value to
`OPENMAIC_SECRET_KEY_PREVIOUS` and set a new one. Keys are re-encrypted the
next time their configuration is saved, so keep the previous value until then.

### 3. Run with Docker Compose

```bash
# Build and start all services
docker compose up -d --build

# View logs
docker compose logs -f ground-school
```

The app will be available at `http://localhost:3000` by default (loopback only).

### 4. Expose to the Network

By default, Docker Compose publishes only to `127.0.0.1`. To expose to the network:

```bash
# In .env.local, set:
OPENMAIC_PUBLISH_ADDRESS=0.0.0.0
OPENMAIC_PORT=3000

# IMPORTANT: Always set ACCESS_CODE before exposing to a network
```

### 5. Database Migrations

The app automatically creates required tables on first start. No manual migration is needed.

## Access Control Model

Ground School uses a two-layer access control:

1. **ACCESS_CODE** (site password): Anyone who knows this code can access the application. Share it only with approved users. Users enter this code once and it's remembered for 7 days.

2. **Google OAuth + ADMIN_EMAILS**: Users sign in with their Gmail account. Those whose email is in `ADMIN_EMAILS` get admin privileges (curriculum approval, learner analytics).

**Security notes**:
- Without `ACCESS_CODE`, the site is open to anyone (server logs a warning)
- Use at least 16 random characters for `ACCESS_CODE`
- The access code gate applies to all API routes except health check and auth endpoints

## Production Checklist

- [ ] Set a strong `ACCESS_CODE` (16+ random characters)
- [ ] Set a strong `PERSISTENCE_POSTGRES_PASSWORD`
- [ ] Configure Google OAuth with production redirect URI
- [ ] Set `AUTH_PUBLIC_ORIGIN` to your production URL
- [ ] Set and back up `OPENMAIC_SECRET_KEY`
- [ ] Configure at least one LLM provider
- [ ] Set `ADMIN_EMAILS` with admin user addresses
- [ ] Place behind a reverse proxy with TLS (nginx, Caddy, etc.)
- [ ] Back up the PostgreSQL data volume regularly

## Recommended Low-Cost Hosting Options

### Option 1: Railway.app
- Managed PostgreSQL included
- Simple Docker deployment
- ~$5-20/month depending on usage
- Auto-scaling and sleep on inactivity

```bash
# Install Railway CLI
npm install -g @railway/cli

# Deploy
railway login
railway init
railway up
```

### Option 2: Fly.io
- Generous free tier (3 shared VMs)
- Managed PostgreSQL add-on
- Global edge deployment

```bash
# Install Fly CLI
curl -L https://fly.io/install.sh | sh

# Deploy
fly launch
fly postgres create
fly deploy
```

### Option 3: DigitalOcean App Platform
- Managed PostgreSQL included
- $12/month basic tier
- Simple GitHub integration

### Option 4: Self-Hosted VPS
- Any VPS provider (DigitalOcean, Linode, Vultr, Hetzner)
- ~$5-10/month for a basic VPS
- Full control over infrastructure

```bash
# On your VPS:
apt update && apt install docker.io docker-compose-plugin
git clone <repository-url>
cd ground-school
cp .env.example .env.local
# Configure .env.local
docker compose up -d
```

## TLS/HTTPS Setup

For production, place Ground School behind a reverse proxy with TLS:

### Using Caddy (recommended for simplicity)

```bash
# Caddyfile
your-domain.com {
    reverse_proxy localhost:3000
}
```

Caddy automatically obtains and renews Let's Encrypt certificates.

### Using nginx + certbot

```nginx
server {
    listen 443 ssl;
    server_name your-domain.com;
    
    ssl_certificate /etc/letsencrypt/live/your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/your-domain.com/privkey.pem;
    
    location / {
        proxy_pass http://localhost:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

When using a reverse proxy, set `TRUST_PROXY_HEADERS=true` in `.env.local` to enable rate limiting based on client IP.

## Data Persistence

Data is stored in two Docker volumes:
- `ground-school-postgres`: PostgreSQL database
- `ground-school-data`: Uploaded materials and generated assets

**Backup the PostgreSQL volume regularly:**

```bash
# Backup
docker exec ground-school-postgres-1 pg_dump -U ground_school ground_school > backup.sql

# Restore
docker exec -i ground-school-postgres-1 psql -U ground_school ground_school < backup.sql
```

## Troubleshooting

### "Access code required" on every request
- Check that `ACCESS_CODE` is set in `.env.local`
- Verify the cookie is being set (requires HTTPS in production, or set `COOKIE_SECURE=0` for HTTP)

### Google sign-in not working
- Verify all four Google OAuth variables are set
- Check redirect URI matches exactly in Google Console (including `http` vs `https`, host, and port)
- Ensure `AUTH_PUBLIC_ORIGIN` matches your deployment URL exactly (e.g. `http://YOUR_IP.nip.io:3000`)
- On plain HTTP, set `COOKIE_SECURE=0` (or any `http://` `AUTH_PUBLIC_ORIGIN`). Otherwise the OAuth state cookie is marked `Secure`, the browser never sends it back, and login fails with `reason=invalid_state`
- Do not paste/replay the Google callback URL — the `code` is single-use and needs the browser cookie from `/api/auth/google/start`

### Database connection errors
- For bundled PostgreSQL: check `PERSISTENCE_POSTGRES_PASSWORD` uses only letters/digits
- For external PostgreSQL: verify `DATABASE_URL` format and connectivity

### Container startup issues
```bash
# Check logs
docker compose logs ground-school
docker compose logs postgres

# Restart services
docker compose restart
```

## Environment Variables Reference

See `.env.example` for the complete list of environment variables with descriptions.

Key variables for deployment:

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes* | PostgreSQL connection string |
| `PERSISTENCE_POSTGRES_PASSWORD` | Yes* | Bundled PostgreSQL password |
| `ACCESS_CODE` | Recommended | Site access password |
| `ADMIN_EMAILS` | Recommended | Comma-separated admin emails |
| `GOOGLE_OAUTH_CLIENT_ID` | For OAuth | Google OAuth client ID |
| `GOOGLE_OAUTH_CLIENT_SECRET` | For OAuth | Google OAuth client secret |
| `AUTH_SESSION_SECRET` | For OAuth | Session signing secret |
| `AUTH_PUBLIC_ORIGIN` | For OAuth | Public URL of deployment |
| `OPENMAIC_SECRET_KEY` | For app-managed models | Encrypts stored provider keys |
| `OPENMAIC_SECRET_KEY_PREVIOUS` | Optional | Previous key while rotating |
| `DEFAULT_MODEL` | Before import | Default LLM model |
| `OPENAI_API_KEY` | Provider-dependent | OpenAI API key |
| `SMTP_USER` | For result emails | Gmail address that sends quiz result emails |
| `SMTP_APP_PASSWORD` | For result emails | Google app password for `SMTP_USER` |
| `EMAIL_FROM` | Optional | Display name on the From line |
| `QUIZ_PASS_PERCENT` | Optional | Fallback pass mark, 0-100 (default 80), until an admin saves one on the Learners page |

*Either `DATABASE_URL` (external) or `PERSISTENCE_POSTGRES_PASSWORD` (bundled) is required.

### Quiz result emails

When a learner signed in with Google finishes a quiz, they are emailed their score and whether they passed. Emails go through Gmail SMTP and are free:

1. Use a dedicated Gmail account and turn on 2-step verification.
2. Create an app password at https://myaccount.google.com/apppasswords.
3. Set `SMTP_USER` to that address and `SMTP_APP_PASSWORD` to the app password, then restart.

Admins set the pass mark on the Learners page. Until they save one, emails use `QUIZ_PASS_PERCENT`, or 80 if that is unset.

The Learners page lists three email types: unfinished-quiz reminders for learners who have not finished every quiz, individual quiz reminders for one chosen learner, and quiz result emails sent after grading. Admins can send either reminder type, and they can resend a result email when the first send failed or never went out. Reminder and resend mail use the stored learner email, not the admin's session.

Leave both unset to disable emails. Gmail allows about 500 recipients per day on personal accounts and about 2000 on Google Workspace. Each graded attempt sends one email (a retry sends another). Reminder sends count toward the same daily cap. Learner email addresses and names are processed and stored for this feature, so include it in your data-handling notes.
