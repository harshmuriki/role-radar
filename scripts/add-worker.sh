#!/usr/bin/env bash
# Create an isolated Role Radar worker for one account.
# Usage: scripts/add-worker.sh <name> <email>
#   <name>  short label, e.g. alice (used for .env.<name> and the Compose project)
#   <email> the email the person signs in to the dashboard with
set -euo pipefail
cd "$(dirname "$0")/.."

name="${1:-}"; email="${2:-}"
if [[ ! "$name" =~ ^[a-z0-9][a-z0-9-]*$ || "$email" != *@* ]]; then
  echo "Usage: $0 <name: lowercase letters, digits, dashes> <email>" >&2
  exit 1
fi
[[ -f .env ]] || { echo "Create .env from .env.example first (it holds the shared Supabase settings)." >&2; exit 1; }

env_file=".env.$name"
if [[ -e "$env_file" ]]; then
  echo "$env_file already exists; leaving it unchanged."
else
  cat > "$env_file" <<ENV
ROLE_RADAR_USER_EMAIL=$email
EMAIL_TO=$email
EMAIL_STATE_FILE=/var/lib/role-radar/$name-email-state.json
ENV
  echo "Wrote $env_file."
fi

compose=(docker compose --env-file .env --env-file "$env_file" -p "role-radar-$name")
"${compose[@]}" build
"${compose[@]}" run --rm --no-deps role-radar-worker python grant_access.py "$email"
"${compose[@]}" up -d
echo
echo "Worker role-radar-$name is starting. Ask $email to sign in to the dashboard once;"
echo "until they do, the worker waits and /health reports the reason."
echo "Logs: docker compose -p role-radar-$name logs -f"
echo "(Using sigillo instead? Put these values in a sigillo config and run: sigillo run ... -- docker compose -p role-radar-$name up -d --build)"
