#!/usr/bin/env bash
# One-shot deploy/update for the free Oracle VPS (Ubuntu + Docker).
# Usage on the server:
#   git clone https://github.com/hassanelsayed91/saudi-vat-advisor.git app && cd app
#   bash scripts/deploy-vps.sh [your-domain.com]
# Without a domain it still starts the app on 127.0.0.1:3000 (use an SSH tunnel
# or Cloudflare Tunnel to reach it); pass a domain to enable automatic HTTPS.
set -euo pipefail

DOMAIN="${1:-}"
cd "$(dirname "$0")/.."

echo "==> Docker"
if ! command -v docker >/dev/null 2>&1; then
  sudo apt-get update -y && sudo apt-get install -y docker.io docker-compose-v2 git
  sudo systemctl enable --now docker
  sudo usermod -aG docker "$USER" || true
fi
if docker compose version >/dev/null 2>&1; then DC="docker compose"; else DC="docker-compose"; fi
# fresh sessions may lack docker group membership yet — fall back to sudo
if ! docker info >/dev/null 2>&1; then DC="sudo $DC"; fi

echo "==> .env"
if [ ! -f .env ]; then
  TOKEN="$(node -e "console.log(require('crypto').randomBytes(24).toString('hex'))" 2>/dev/null || openssl rand -hex 24)"
  cp .env.example .env
  # replace the placeholder admin token with a strong generated one
  sed -i "s/^ADMIN_TOKEN=.*/ADMIN_TOKEN=$TOKEN/" .env
  echo "Generated ADMIN_TOKEN written to .env — save it somewhere safe!"
fi
mkdir -p data
# container runs as uid 1000 (node) — the bind-mounted data dir must be writable by it
sudo chown 1000:1000 data || chmod 777 data

echo "==> Caddyfile"
if [ -n "$DOMAIN" ]; then
  sed -i "s|^[^#].* {|${DOMAIN} {|" Caddyfile
  echo "Domain set to $DOMAIN (point its DNS A record to this server)."
else
  echo "No domain given — Caddy HTTPS stays off; app listens on 127.0.0.1:3000."
  # keep caddy from failing certificate attempts for the placeholder domain
  sed -i "s|^[^#].* {|localhost {|" Caddyfile
fi

echo "==> Build & start ($DC)"
$DC up -d --build

echo "==> Health check"
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    echo "OK: VAT Advisor is up -> http://127.0.0.1:3000/"
    $DC ps
    exit 0
  fi
  sleep 2
done
echo "Health check failed; logs:" >&2
$DC logs --tail=50 >&2 || true
exit 1
