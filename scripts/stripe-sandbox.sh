#!/usr/bin/env bash
set -eu
if [ -d /opt/homebrew/opt/openjdk/bin ]; then
  export PATH="/opt/homebrew/opt/openjdk/bin:$PATH"
fi
export NEXT_PUBLIC_FIREBASE_EMULATORS=1 NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-uctarna-sandbox
export FIREBASE_SERVICE_ACCOUNT_KEY='' FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 FIRESTORE_EMULATOR_HOST=127.0.0.1:8099
export STRIPE_APP_URL=http://localhost:3000 NEXT_DIST_DIR=.next-sandbox
exec firebase emulators:exec --config firebase.sandbox.json --project demo-uctarna-sandbox --only auth,firestore 'node scripts/restaurant-demo.cjs && node_modules/.bin/next dev --hostname localhost --port 3000'
