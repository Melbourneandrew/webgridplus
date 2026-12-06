#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
case "${1:-}" in
  staging) env_args=(--env "") ;;
  production) env_args=(--env production) ;;
  *) echo "Usage: $0 staging|production" >&2; exit 2 ;;
esac
git fetch --quiet origin main
sha=$(git rev-parse HEAD)
if [[ "$sha" != "$(git rev-parse origin/main)" || -n "$(git status --porcelain)" ]]; then
  echo "Deploy from a clean worktree at the exact origin/main SHA." >&2
  exit 1
fi
npm ci
npm run verify
[[ -z "$(git status --porcelain)" && "$sha" == "$(git ls-remote origin refs/heads/main | cut -f1)" ]]
if [[ -n "${WORKER_SECRETS_JSON:-}" ]]; then
  env_args+=(--secrets-file "$WORKER_SECRETS_JSON")
fi
npx --no-install wrangler deploy --no-autoconfig --config wrangler.jsonc "${env_args[@]}" --keep-vars --message "Verified origin/main $sha" --tag "${sha:0:12}"
