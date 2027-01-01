import 'server-only';
import { HttpError } from '@/lib/eet/db';

const productionProject = 'prodejni-system-uctarna';
const sandboxProject = 'uctarna-sandbox-7f29';

export function connectLive() {
  return process.env.STRIPE_CONNECT_MODE === 'live';
}

// Never infer the mode from the key or fall back to the subscription credentials.
export function getStripeConnectKey(): string | null {
  const live = connectLive();
  const key = (live ? process.env.STRIPE_CONNECT_LIVE_KEY : process.env.STRIPE_CONNECT_SANDBOX_KEY)?.trim();
  if (!key) return null;
  const project = process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const emulator = !!process.env.FIRESTORE_EMULATOR_HOST;
  const mode = process.env.STRIPE_CONNECT_MODE || 'sandbox';
  const secret = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  const adminProject = secret ? JSON.parse(secret).project_id : null;
  if (live) {
    if (
      emulator ||
      process.env.NEXT_PUBLIC_FIREBASE_EMULATORS === '1' ||
      process.env.FIREBASE_AUTH_EMULATOR_HOST ||
      process.env.VERCEL_ENV !== 'production' ||
      project !== productionProject ||
      adminProject !== productionProject ||
      process.env.STRIPE_CONNECT_APP_URL?.trim() !== 'https://app.uctarna.eu' ||
      process.env.STRIPE_CONNECT_SANDBOX_KEY
    ) {
      throw new HttpError(503, 'connect_environment', 'Ostré platby vyžadují produkční prostředí Účtárny.');
    }
  } else if (
    mode !== 'sandbox' ||
    process.env.STRIPE_CONNECT_LIVE_KEY ||
    (!emulator && (project !== sandboxProject || (secret && adminProject !== sandboxProject)))
  ) {
    throw new HttpError(503, 'connect_environment', 'Testovací platby vyžadují izolovaný Firebase sandbox.');
  }
  if (!key.startsWith(live ? 'rk_live_' : 'rk_test_')) {
    throw new HttpError(
      503,
      'stripe_restricted_key_required',
      'Neplatný omezený klíč Stripe Connect pro zvolený režim.',
    );
  }
  return key;
}

export function isStripeConnectConfigured(): boolean {
  try {
    return Boolean(getStripeConnectKey());
  } catch {
    return false;
  }
}

export function connectWebhookSecret() {
  const secret = (
    connectLive() ? process.env.STRIPE_CONNECT_LIVE_WEBHOOK_SECRET : process.env.STRIPE_CONNECT_WEBHOOK_SECRET
  )?.trim();
  if (!secret?.startsWith('whsec_') || secret === process.env.STRIPE_WEBHOOK_SECRET?.trim()) return null;
  if (connectLive() && secret === process.env.STRIPE_CONNECT_WEBHOOK_SECRET?.trim()) return null;
  return secret;
}

export function isStripeConnectWebhookConfigured() {
  return !!connectWebhookSecret();
}
