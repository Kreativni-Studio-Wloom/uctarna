import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { adminAuth, adminDb } from '@/lib/firebase-admin';

/*
 * MCP klíče. Jeden klíč může mít přístup k více účtům Účtárny:
 * vytvoří ho jeden účet (owner) a další účty se k němu připojí tím, že klíč
 * vloží u sebe v nastavení (tím souhlasí s přístupem). Klíč v plném znění
 * ukážeme jen jednou; ve Firestore je jen jeho SHA-256 (id dokumentu).
 * Kolekce `mcpKeys` je dostupná jen přes Admin SDK (pravidla ji klientům zakazují).
 */

export const MCP_KEYS = 'mcpKeys';
export const MAX_KEYS_PER_OWNER = 10;
export const MAX_ACCOUNTS_PER_KEY = 20;
const KEY_PREFIX = 'uct_mcp_';

export type McpKeyDoc = {
  ownerUid: string;
  name: string;
  /** Začátek klíče pro rozpoznání v UI (např. uct_mcp_Ab12…). */
  hint: string;
  uids: string[];
  createdAt: Timestamp;
  lastUsedAt?: Timestamp | null;
};

export type McpKeyView = {
  id: string;
  name: string;
  hint: string;
  isOwner: boolean;
  createdAt: string | null;
  lastUsedAt: string | null;
  accounts: Array<{ uid: string; email: string | null; isOwner: boolean; isMe: boolean }>;
};

export function hashKey(rawKey: string): string {
  return createHash('sha256').update(rawKey.trim()).digest('hex');
}

export function generateKey(): { raw: string; id: string; hint: string } {
  const raw = KEY_PREFIX + randomBytes(32).toString('base64url');
  return { raw, id: hashKey(raw), hint: `${raw.slice(0, KEY_PREFIX.length + 4)}…${raw.slice(-4)}` };
}

export function looksLikeKey(value: string): boolean {
  return value.trim().startsWith(KEY_PREFIX) && value.trim().length > KEY_PREFIX.length + 20;
}

/** Ověří klíč z požadavku. Vrací id klíče a účty, ke kterým má přístup, jinak null. */
export async function resolveMcpKey(rawKey: string | null | undefined): Promise<{ keyId: string; uids: string[] } | null> {
  if (!rawKey || !looksLikeKey(rawKey)) return null;
  const id = hashKey(rawKey);
  const snap = await adminDb.collection(MCP_KEYS).doc(id).get();
  if (!snap.exists) return null;
  const data = snap.data() as McpKeyDoc;
  if (!Array.isArray(data.uids) || data.uids.length === 0) return null;

  // lastUsedAt zapisujeme nejvýš jednou za 5 minut, ať nepřidáváme zápis ke každému volání.
  const last = data.lastUsedAt?.toMillis() ?? 0;
  if (Date.now() - last > 5 * 60 * 1000) {
    snap.ref.update({ lastUsedAt: FieldValue.serverTimestamp() }).catch(() => undefined);
  }
  return { keyId: id, uids: data.uids };
}

async function emailsFor(uids: string[]): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  if (uids.length === 0) return map;
  const result = await adminAuth.getUsers(uids.map((uid) => ({ uid })));
  for (const user of result.users) map.set(user.uid, user.email ?? null);
  return map;
}

function iso(value: unknown): string | null {
  return value instanceof Timestamp ? value.toDate().toISOString() : null;
}

/** Klíče, které vlastní nebo ke kterým je připojený daný účet. */
export async function listKeysForUser(uid: string): Promise<McpKeyView[]> {
  const snap = await adminDb.collection(MCP_KEYS).where('uids', 'array-contains', uid).get();
  const docs = snap.docs.map((d) => ({ id: d.id, data: d.data() as McpKeyDoc }));
  const emails = await emailsFor([...new Set(docs.flatMap((d) => d.data.uids))]);

  return docs
    .map(({ id, data }) => {
      const isOwner = data.ownerUid === uid;
      return {
        id,
        name: data.name,
        hint: data.hint,
        isOwner,
        createdAt: iso(data.createdAt),
        lastUsedAt: iso(data.lastUsedAt),
        // Kdo je připojený, vidí jen vlastník; připojený účet vidí sebe a vlastníka.
        accounts: data.uids
          .filter((u) => isOwner || u === uid || u === data.ownerUid)
          .map((u) => ({ uid: u, email: emails.get(u) ?? null, isOwner: u === data.ownerUid, isMe: u === uid })),
      };
    })
    .sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''));
}
