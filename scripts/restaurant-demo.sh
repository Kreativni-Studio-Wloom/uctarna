#!/usr/bin/env bash
# Izolovaná kopie bez .env a bez závislosti na dostupnosti node_modules v iCloudu.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -x "$HOME/.nvm/versions/node/v22.15.0/bin/node" ]]; then
  export PATH="$HOME/.nvm/versions/node/v22.15.0/bin:$PATH"
fi
work="$(mktemp -d "${TMPDIR:-/tmp}/uctarna-restaurant.XXXXXXXX")"
trap 'rm -rf -- "$work"' EXIT
if git rev-parse --verify HEAD >/dev/null 2>&1 && git diff --quiet HEAD -- public; then
  git archive HEAD public | tar -x -C "$work"
else
  cp -R public "$work/"
fi
cp -R src pravni package.json package-lock.json tsconfig.json next.config.ts \
  tailwind.config.ts postcss.config.mjs firestore.rules firestore.indexes.json firebase.sandbox.json "$work/"
mkdir "$work/scripts"
cp scripts/stripe-sandbox.sh scripts/restaurant-demo.cjs "$work/scripts/"
cd "$work"
npm ci --prefer-offline --no-audit --no-fund
npm run dev:sandbox
