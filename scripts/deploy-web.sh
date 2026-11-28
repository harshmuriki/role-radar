#!/usr/bin/env bash
# Build the static dashboard and publish it to the nginx container behind the
# roleradar.harshmuriki.com Cloudflare tunnel (~/docker-apps/role-radar-web).
# Run with the public Supabase settings in the environment, e.g.:
#   sigillo run -p 01M20VC8WEVBXZR4BQRZYQ28KA --env prod -- scripts/deploy-web.sh
set -euo pipefail
cd "$(dirname "$0")/.."
SITE_DIR="${ROLE_RADAR_SITE_DIR:-$HOME/docker-apps/role-radar-web/site}"
: "${NEXT_PUBLIC_SUPABASE_URL:?set NEXT_PUBLIC_SUPABASE_URL}"
: "${NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY:?set NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}"
[[ -d "$SITE_DIR" ]] || { echo "Site folder $SITE_DIR not found." >&2; exit 1; }

# Build in Node 22 (the repo's Vitest/Next need it) as the current user, so no root-owned files are left behind.
# Docker Desktop only mounts shared folders (not /tmp), so build under the home cache.
mkdir -p "${XDG_CACHE_HOME:-$HOME/.cache}"
build_dir=$(mktemp -d -p "${XDG_CACHE_HOME:-$HOME/.cache}" role-radar-build.XXXXXX)
trap 'rm -rf "$build_dir"' EXIT
git archive HEAD | tar -x -C "$build_dir"
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$build_dir:/app" -w /app \
  -e NEXT_PUBLIC_SUPABASE_URL -e NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \
  node:22-slim sh -c "npm ci --silent && npx next build"
[[ -f "$build_dir/out/index.html" ]] || { echo "Build produced no out/index.html" >&2; exit 1; }

backup="$SITE_DIR.bak-$(date +%Y%m%d-%H%M%S)"
cp -a "$SITE_DIR" "$backup"
rsync -a --delete "$build_dir/out/" "$SITE_DIR/"
echo "Deployed $(git rev-parse --short HEAD) to $SITE_DIR (previous site saved at $backup)."
echo "Roll back with: rsync -a --delete '$backup/' '$SITE_DIR/'"
