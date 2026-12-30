import 'server-only';
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { FieldValue, type DocumentReference, type Transaction, type WriteBatch } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { HttpError, compact } from '@/lib/eet/db';
import type { CardState, Lot, ProgramConfig, SaleLoyaltyDiscount } from '../config';

/*
 * Základ serverové části věrnostních karet. Všechny kolekce `loyalty*` čte a zapisuje jen server
 * (firestore.rules je klientům zakazují). Časy jsou ISO řetězce.
 */

export { HttpError, compact };
export const db = adminDb;

export const col = {
  programs: () => db.collection('loyaltyPrograms'),
  slugs: () => db.collection('loyaltySlugs'),
  codes: () => db.collection('loyaltyCodes'),
  assets: () => db.collection('loyaltyAssets'),
  customers: () => db.collection('loyaltyCustomers'),
  emails: () => db.collection('loyaltyEmails'),
  passkeys: () => db.collection('loyaltyPasskeys'),
  sessions: () => db.collection('loyaltySessions'),
  otps: () => db.collection('loyaltyOtps'),
  claims: () => db.collection('loyaltyClaims'),
  consents: () => db.collection('loyaltyConsents'),
  events: () => db.collection('loyaltyEvents'),
  push: () => db.collection('loyaltyPush'),
  rate: () => db.collection('loyaltyRate'),
  reports: () => db.collection('loyaltyReports'),
  config: () => db.collection('loyaltyConfig'),
  footprints: () => db.collection('loyaltyFootprints'),
};
export const programRef = (pid: string) => col.programs().doc(pid);
export const cardsCol = (pid: string) => programRef(pid).collection('loyaltyCards');
export const txCol = (pid: string) => programRef(pid).collection('loyaltyTx');
export const auditCol = (pid: string) => programRef(pid).collection('loyaltyAudit');
export const versionsCol = (pid: string) => programRef(pid).collection('loyaltyVersions');
export const campaignsCol = (pid: string) => programRef(pid).collection('loyaltyCampaigns');
export const storeDoc = (uid: string, storeId: string) => db.doc(`users/${uid}/stores/${storeId}`);
export const saleDoc = (uid: string, storeId: string, saleId: string) => db.doc(`users/${uid}/stores/${storeId}/sales/${saleId}`);
/** Fronta dokladů k připsání. Leží pod `state`, kam smí zapisovat i pokladna offline. */
export const outboxPath = (uid: string, storeId: string, saleId: string) => `users/${uid}/stores/${storeId}/state/loyalty/loyaltyOutbox/${saleId}`;

/* ————— Typy dokumentů ————— */

export interface StorePage {
  slug: string;
  name: string;
  address: string;
  hours: string;
}
export type ProgramStatus = 'off' | 'active' | 'ending' | 'archived';

export interface ProgramDoc {
  id: string;
  ownerUid: string;
  storeIds: string[];
  status: ProgramStatus;
  slug: string | null;
  storePages: Record<string, StorePage>;
  draft: ProgramConfig;
  published: ProgramConfig | null;
  version: number;
  /** Roste s každou změnou konceptu (souběžná úprava ve dvou oknech) */
  draftRev: number;
  /** Stará pravidla pro karty založené před změnou, když podnik zvolil „doběhnou“ */
  legacy: { config: ProgramConfig; until: string; before: string } | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  endsAt: string | null;
  members: number;
  /** Podpis webhooků */
  webhookSecret: string;
  /** Příprava na tarify: limity a zapnuté funkce */
  plan: { tier: string; maxMembers: number; maxMessagesPerMonth: number };
  /** Zpracovatelská doložka odsouhlasená podnikem při prvním publikování */
  agreement: { version: string; acceptedAt: string; uid: string; source: string } | null;
  messages: { month: string; sent: number };
}

/** Otisk zrušené karty smí vést až podnik, který přijal doložku od verze 1.1 (čl. 4.3). */
export const keepsFootprint = (p: Pick<ProgramDoc, 'agreement'>) => !!p.agreement && p.agreement.version !== '1.0';

export interface CardDoc {
  id: string;
  programId: string;
  customerId: string | null;
  number: string;
  token: string;
  /** Tajný klíč pro budoucí Apple Wallet web service */
  authToken: string;
  status: 'active' | 'blocked' | 'deleted' | 'merged';
  blockedReason?: string;
  mergedInto?: string;
  name: string;
  nameKey: string;
  email: string;
  phone: string;
  lang: 'cs' | 'en';
  state: CardState;
  tierId: string | null;
  verified: boolean;
  marketing: boolean;
  termsVersion: number;
  termsAt: string | null;
  source: { type: 'web' | 'pos' | 'import' | 'physical'; storeId: string | null };
  welcome: 'pending' | 'done' | 'none';
  referredBy: string | null;
  referral: 'pending' | 'done' | 'none';
  /** MM-DD, volitelné */
  birthday: string | null;
  birthdayYear: string | null;
  /** Kdy bylo datum zadané; bonus se dává nejdřív 30 dní potom */
  birthdaySetAt?: string | null;
  /** Datum opravil obchod; účet zákazníka ho už nepřepisuje */
  birthdayBy?: 'shop' | null;
  /** Kolik odměn za doporučení karta dostala v daném měsíci */
  referrals?: { month: string; n: number };
  /** `qr` = zákazník ukázal aktuální proměnlivý QR nebo vedoucí zadal PIN, odměny jde uplatnit */
  hold: { session: string; storeId: string; until: string; qr?: boolean } | null;
  recent: { at: string; storeId: string }[];
  spentTotal: number;
  savedTotal: number;
  createdAt: string;
  updatedAt: string;
  lastPurchaseAt: string | null;
  /** Poslední aktivita kvůli retenci */
  activeAt: string;
  reactivatedAt: string | null;
  expiryNoticeFor: string | null;
  retentionNoticeAt: string | null;
  /** Verze vzhledu, se kterou zákazník naposledy stáhl obrázek */
  galleryVersion: number | null;
}

export type TxType = 'purchase' | 'refund' | 'adjust' | 'welcome' | 'referral' | 'birthday' | 'expire' | 'import' | 'merge';
export interface TxDoc {
  returnTerms?: import('../returns').ReturnBasis['terms'];
  itemReturn?: boolean;
  id: string;
  cardId: string;
  /** `${cardId}_${at}` – historie karty bez složeného indexu */
  cardAt: string;
  at: string;
  type: TxType;
  storeId: string | null;
  storeName: string;
  saleId: string | null;
  receiptNo: string | null;
  /** Zaplaceno v Kč bez spropitného */
  amount: number;
  earned: number;
  spent: number;
  delta: number;
  balanceAfter: number;
  unit: 'points' | 'stamps';
  discounts: SaleLoyaltyDiscount[];
  counts: Record<string, number>;
  grantedDelta: Record<string, number>;
  /** Změna razítek čekajících na slevu z políčka (kvůli vrácení) */
  pendingDelta?: number;
  purchase: number;
  exp: string;
  used: Lot[];
  welcomeAmount: number;
  /** `capped` = doporučitel už měl měsíční strop, bonus dostal jen nový zákazník */
  referral: { cardId: string; amount: number; capped?: boolean } | null;
  reversedAt: string | null;
  reverseReason: string | null;
  reversalBalance: number | null;
  late: boolean;
  note: string;
  actor: string;
}

/** Kdo změnu provedl – jde do audit logu. */
export interface Actor {
  uid: string | null;
  source: 'admin' | 'mcp' | 'pos' | 'system' | 'customer';
}
export const actorLabel = (a: Actor) => ({ admin: 'Administrace', mcp: 'MCP / Claude', pos: 'Pokladna', system: 'Systém', customer: 'Zákazník' })[a.source];

/* ————— Pomůcky ————— */

export const nowIso = () => new Date().toISOString();
const ALNUM = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
/** Náhodné ID; 224 = 4 × 56 není potřeba, bajty mimo násobek délky abecedy se zahodí. */
export function rid(length = 20): string {
  let out = '';
  const max = 256 - (256 % ALNUM.length);
  while (out.length < length) for (const b of randomBytes(length * 2)) if (b < max && out.length < length) out += ALNUM[b % ALNUM.length];
  return out;
}
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const normEmail = (s: string) => s.trim().toLowerCase();
/** Adresa bez aliasu za plusem: `jana+1@…` a `jana@…` je tatáž schránka. */
export const plainEmail = (s: string) => normEmail(s).replace(/^([^+@]+)\+[^@]*@/, '$1@');
export const normPhone = (s: string) => {
  const d = s.replace(/[^\d+]/g, '');
  if (!d) return '';
  if (d.startsWith('00')) return `+${d.slice(2)}`;
  if (d.startsWith('+')) return d;
  return d.length === 9 ? `+420${d}` : `+${d}`;
};
export const normName = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
export const emailKey = (email: string) => sha256(`loyalty-email:${normEmail(email)}`);

let secretKey: Buffer | null = null;
/** Klíč pro podpisy (odkazy, dynamický QR). Odvozený ze serverového tajemství, nic nového se nenastavuje. */
function secret(): Buffer {
  if (!secretKey) {
    const base = process.env.LOYALTY_SECRET || process.env.EET_MASTER_KEY || process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
    if (!base) {
      if (process.env.NODE_ENV === 'production' && !process.env.FIRESTORE_EMULATOR_HOST) throw new Error('Chybí serverové tajemství pro podpisy');
      secretKey = Buffer.from('loyalty-dev-only-secret-000000000');
    } else secretKey = Buffer.from(hkdfSync('sha256', base, 'uctarna-loyalty', 'sign-v1', 32));
  }
  return secretKey;
}
export const hmac = (purpose: string, data: string) => createHmac('sha256', secret()).update(`${purpose}\n${data}`).digest();
export const sign = (purpose: string, data: string) => hmac(purpose, data).toString('base64url').slice(0, 32);
export function verifySign(purpose: string, data: string, got: string): boolean {
  const a = Buffer.from(sign(purpose, data));
  const b = Buffer.from(String(got ?? ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

export function audit(w: Transaction | WriteBatch | null, pid: string, actor: Actor, action: string, detail: string, extra: { cardId?: string; saleId?: string; amount?: number; alert?: boolean; data?: Record<string, unknown> } = {}) {
  const doc = compact({ at: nowIso(), actorUid: actor.uid, source: actor.source, sourceLabel: actorLabel(actor), action, detail: detail.slice(0, 1000), ...extra });
  const ref = auditCol(pid).doc();
  if (w) (w as WriteBatch).set(ref, doc);
  else return ref.set(doc);
}

export type EventType = 'card.created' | 'card.updated' | 'card.deleted' | 'program.updated' | 'reward.redeemed' | 'points.earned' | 'points.reversed';
export interface EventDoc {
  id: string;
  type: EventType;
  programId: string;
  cardId: string | null;
  at: string;
  /** Mění se na 'done' po rozeslání do všech kanálů (push, e-mail, webhook, později Wallet) */
  status: 'pending' | 'done' | 'failed';
  attempts: number;
  data: Record<string, unknown>;
  done: string[];
}
/** Zápis do fronty událostí ve stejné transakci jako změna karty – událost se nemůže ztratit. */
export function emit(w: Transaction | WriteBatch, type: EventType, programId: string, cardId: string | null, data: Record<string, unknown> = {}): string {
  const id = rid(20);
  (w as WriteBatch).set(col.events().doc(id), compact({ id, type, programId, cardId, at: nowIso(), status: 'pending', attempts: 0, data, done: [] }));
  return id;
}

/** Pevné okno v databázi, platí napříč instancemi. Vyhodí 429. */
export async function rateLimit(key: string, max: number, windowSec: number): Promise<void> {
  const slot = Math.floor(Date.now() / (windowSec * 1000));
  const ref = col.rate().doc(sha256(`${key}:${slot}`).slice(0, 40));
  const count = await db.runTransaction(async (t) => {
    const s = await t.get(ref);
    const n = ((s.data()?.n as number) ?? 0) + 1;
    if (n <= max + 1) t.set(ref, { n, exp: new Date((slot + 2) * windowSec * 1000).toISOString() });
    return n;
  });
  if (count > max) throw new HttpError(429, 'rate_limited', 'Příliš mnoho pokusů. Zkuste to za chvíli znovu.');
}
const memory = new Map<string, { slot: number; n: number }>();
/** Lehký limit v paměti instance pro pokladnu – nestojí žádný dotaz do databáze. */
export function rateLimitLocal(key: string, max: number, windowSec: number): void {
  const slot = Math.floor(Date.now() / (windowSec * 1000));
  const m = memory.get(key);
  const n = m?.slot === slot ? m.n + 1 : 1;
  if (memory.size > 5000) memory.clear();
  memory.set(key, { slot, n });
  if (n > max) throw new HttpError(429, 'rate_limited', 'Příliš mnoho požadavků z této pokladny. Zkuste to za chvíli.');
}

export const clientIp = (r: Request) => r.headers.get('x-real-ip') ?? r.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';

export { FieldValue };
export type { DocumentReference, Transaction, WriteBatch };
