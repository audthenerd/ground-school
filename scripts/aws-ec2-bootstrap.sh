#!/usr/bin/env bash
# Bootstrap Ground School on a fresh Ubuntu EC2 (Free Tier–friendly).
# Run as root/ubuntu after SSH:  sudo bash aws-ec2-bootstrap.sh
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/ground-school}"
REPO_URL="${REPO_URL:-https://github.com/audthenerd/ground-school.git}"
REPO_BRANCH="${REPO_BRANCH:-main}"
SWAP_GB="${SWAP_GB:-2}"

echo "==> Installing Docker + Compose plugin"
apt-get update -y
apt-get install -y ca-certificates curl git
install -m 0755 -d /etc/apt/keyrings
if [[ ! -f /etc/apt/keyrings/docker.asc ]]; then
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    > /etc/apt/sources.list.d/docker.list
fi
apt-get update -y
apt-get install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
systemctl enable --now docker

if [[ ! -f /swapfile ]]; then
  echo "==> Creating ${SWAP_GB}G swap (needed on 1GB Free Tier for Docker builds)"
  fallocate -l "${SWAP_GB}G" /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "==> Cloning ${REPO_URL} (${REPO_BRANCH}) into ${APP_DIR}"
mkdir -p "$(dirname "$APP_DIR")"
if [[ ! -d "${APP_DIR}/.git" ]]; then
  git clone --branch "$REPO_BRANCH" --depth 1 "$REPO_URL" "$APP_DIR"
else
  git -C "$APP_DIR" fetch origin "$REPO_BRANCH"
  git -C "$APP_DIR" checkout "$REPO_BRANCH"
  git -C "$APP_DIR" pull --ff-only origin "$REPO_BRANCH"
fi

cd "$APP_DIR"

if [[ ! -f .env.local ]]; then
  echo "==> Creating .env.local template — edit before first start"
  PUBLIC_HOST="$(curl -fsS http://169.254.169.254/latest/meta-data/public-ipv4 || true)"
  PUBLIC_HOST="${PUBLIC_HOST:-YOUR_EC2_PUBLIC_IP}"
  cat > .env.local <<EOF
# --- Required for public EC2 demo ---
OPENMAIC_PUBLISH_ADDRESS=0.0.0.0
OPENMAIC_PORT=3000
ACCESS_CODE=CHANGE_ME_LONG_RANDOM
PERSISTENCE_POSTGRES_PASSWORD=ChangeMeLettersAndDigitsOnly1
OPENMAIC_SECRET_KEY=$(openssl rand -base64 32)
AUTH_SESSION_SECRET=$(openssl rand -hex 32)
AUTH_PUBLIC_ORIGIN=http://${PUBLIC_HOST}:3000
TRUST_PROXY_HEADERS=true
COOKIE_SECURE=0

# Google OAuth (copy from your local .env.local)
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
ADMIN_EMAILS=

# Gemini (or switch to another provider)
GOOGLE_API_KEY=
GOOGLE_MODELS=gemini-3.5-flash-lite,gemini-2.5-flash,gemini-2.5-pro
DEFAULT_MODEL=google:gemini-3.5-flash-lite
EOF
  chmod 600 .env.local
  echo "Wrote ${APP_DIR}/.env.local — fill secrets, then run:"
  echo "  cd ${APP_DIR} && docker compose up -d --build"
  exit 0
fi

echo "==> Building and starting (this can take 15–30+ minutes on Free Tier)"
docker compose up -d --build
docker compose ps
echo "==> Done. Open http://$(curl -fsS http://169.254.169.254/latest/meta-data/public-ipv4):3000"
echo "    Add Google redirect: http://<public-ip>:3000/api/auth/google/callback"
