import 'server-only';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import { MCP_KEYS, type McpKeyDoc } from '@/lib/mcp/keys';

/*
 * OAuth 2.1 pro MCP konektory (Claude.ai, ChatGPT…): dynamická registrace klienta,
 * authorization code + PKCE (S256), rotující refresh token. Přístupový token je
 * navázaný na MCP klíč (`mcpKeys/{keyId}`), takže dědí jeho účty; zrušením klíče
 * přestanou fungovat i všechny jeho OAuth tokeny. Kolekce jsou jen pro Admin SDK.
 */

export const OAUTH_CLIENTS = 'oauthClients';
export const OAUTH_CODES = 'oauthCodes';
export const OAUTH_TOKENS = 'oauthTokens';

export const ACCESS_TOKEN_TTL_S = 60 * 60;
export const REFRESH_TOKEN_TTL_S = 90 * 24 * 60 * 60;
const CODE_TTL_S = 5 * 60;

/** `mcp` = plný přístup; `loyalty:*` jen věrnostní program (čtení / i změny). */
export const SCOPES = ['mcp', 'loyalty:read', 'loyalty:write'];
/** Klient bez rozsahu (nebo s neznámým) dostane plný přístup jako dřív; užší rozsah platí, jen když si o něj výslovně řekne. */
export function normalizeScope(raw: string | null | undefined): string {
  const list = (raw ?? '').split(/\s+/).filter((s) => SCOPES.includes(s));
  return !list.length || list.includes('mcp') ? 'mcp' : [...new Set(list)].join(' ');
}

const ACCESS_PREFIX = 'uct_at_';
const REFRESH_PREFIX = 'uct_rt_';
const CODE_PREFIX = 'uct_code_';

export type OAuthClientDoc = {
  clientName: string;
  redirectUris: string[];
  createdAt: Timestamp;
};

type CodeDoc = {
  clientId: string;
  keyId: string;
  uid: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string | null;
  scope?: string;
  expiresAt: Timestamp;
};

type TokenDoc = {
  type: 'access' | 'refresh';
  clientId: string;
  keyId: string;
  uid: string;
  resource: string | null;
  scope?: string;
  expiresAt: Timestamp;
  createdAt: Timestamp;
};

export class OAuthError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message);
  }
}

const sha256hex = (v: string) => createHash('sha256').update(v).digest('hex');
const random = (prefix: string) => prefix + randomBytes(32).toString('base64url');
const inSeconds = (s: number) => Timestamp.fromMillis(Date.now() + s * 1000);

/** Veřejný origin z požadavku (Vercel posílá x-forwarded-*). */
export function publicOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? url.host;
  const proto = request.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '');
  return `${proto.split(',')[0].trim()}://${host.split(',')[0].trim()}`;
}

export function mcpResourceUrl(origin: string) {
  return `${origin}/api/mcp`;
}

export function protectedResourceMetadataUrl(origin: string) {
  return `${origin}/.well-known/oauth-protected-resource/api/mcp`;
}

export function authorizationServerMetadata(origin: string) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: SCOPES,
    service_documentation: `${origin}/`,
  };
}

export function protectedResourceMetadata(origin: string) {
  return {
    resource: mcpResourceUrl(origin),
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: SCOPES,
    resource_name: 'Účtárna',
  };
}

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Max-Age': '86400',
};

export function oauthJson(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', Pragma: 'no-cache', ...CORS_HEADERS, ...extra },
  });
}

export function oauthErrorReply(e: unknown, context: string) {
  if (e instanceof OAuthError) return oauthJson({ error: e.code, error_description: e.message }, e.status);
  console.error(`OAuth ${context}:`, e);
  return oauthJson({ error: 'server_error', error_description: 'Interní chyba serveru' }, 500);
}

// --- Registrace klienta (RFC 7591) -----------------------------------------------

function isAllowedRedirectUri(uri: string): boolean {
  let u: URL;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.hash) return false;
  if (u.protocol === 'https:') return true;
  // Lokální klienti (Claude Code, MCP Inspector) používají http://localhost.
  return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
}

export async function registerClient(body: Record<string, unknown>) {
  const redirectUris = body.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0 || redirectUris.length > 10) {
    throw new OAuthError(400, 'invalid_redirect_uri', 'redirect_uris musí obsahovat 1–10 adres.');
  }
  for (const uri of redirectUris) {
    if (typeof uri !== 'string' || uri.length > 500 || !isAllowedRedirectUri(uri)) {
      throw new OAuthError(400, 'invalid_redirect_uri', `Nepovolená redirect_uri: ${String(uri).slice(0, 100)}`);
    }
  }
  const method = body.token_endpoint_auth_method ?? 'none';
  if (method !== 'none') {
    throw new OAuthError(400, 'invalid_client_metadata', 'Podporujeme jen veřejné klienty (token_endpoint_auth_method none).');
  }
  const grantTypes = (body.grant_types as string[] | undefined) ?? ['authorization_code', 'refresh_token'];
  if (!Array.isArray(grantTypes) || grantTypes.some((g) => !['authorization_code', 'refresh_token'].includes(g))) {
    throw new OAuthError(400, 'invalid_client_metadata', 'Nepodporovaný grant_type.');
  }
  const clientName = typeof body.client_name === 'string' && body.client_name.trim() ? body.client_name.trim().slice(0, 100) : 'MCP klient';

  const clientId = 'uct_client_' + randomBytes(16).toString('base64url');
  await adminDb.collection(OAUTH_CLIENTS).doc(clientId).create({
    clientName,
    redirectUris,
    createdAt: FieldValue.serverTimestamp(),
  });
  return {
    client_id: clientId,
    client_id_issued_at: Math.floor(Date.now() / 1000),
    client_name: clientName,
    redirect_uris: redirectUris,
    grant_types: grantTypes,
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };
}

export async function getClient(clientId: string): Promise<OAuthClientDoc> {
  if (!clientId || clientId.includes('/')) throw new OAuthError(400, 'invalid_client', 'Neznámý klient.');
  const snap = await adminDb.collection(OAUTH_CLIENTS).doc(clientId).get();
  if (!snap.exists) throw new OAuthError(400, 'invalid_client', 'Neznámý klient. Odeberte konektor a přidejte ho znovu.');
  return snap.data() as OAuthClientDoc;
}

// --- Autorizace (souhlas uživatele) ------------------------------------------------

export type AuthorizeParams = {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  state?: string;
  resource?: string;
  scope?: string;
};

/** Ověří parametry autorizace, vrací klienta. Chyby před ověřením redirect_uri se nesmí přesměrovat. */
export async function validateAuthorize(p: AuthorizeParams): Promise<OAuthClientDoc> {
  const client = await getClient(p.clientId);
  if (!client.redirectUris.includes(p.redirectUri)) {
    throw new OAuthError(400, 'invalid_request', 'redirect_uri neodpovídá registraci klienta.');
  }
  if (p.codeChallengeMethod !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(p.codeChallenge)) {
    throw new OAuthError(400, 'invalid_request', 'Chybí PKCE (code_challenge, metoda S256).');
  }
  return client;
}

export function redirectWith(redirectUri: string, params: Record<string, string | undefined>): string {
  const u = new URL(redirectUri);
  for (const [k, v] of Object.entries(params)) if (v !== undefined) u.searchParams.set(k, v);
  return u.toString();
}

export async function issueCode(p: AuthorizeParams & { keyId: string; uid: string }): Promise<string> {
  const code = random(CODE_PREFIX);
  await adminDb.collection(OAUTH_CODES).doc(sha256hex(code)).create({
    clientId: p.clientId,
    keyId: p.keyId,
    uid: p.uid,
    redirectUri: p.redirectUri,
    codeChallenge: p.codeChallenge,
    resource: p.resource ?? null,
    scope: normalizeScope(p.scope),
    expiresAt: inSeconds(CODE_TTL_S),
  } satisfies CodeDoc);
  return code;
}

// --- Tokeny -------------------------------------------------------------------------

async function issueTokens(base: Omit<TokenDoc, 'type' | 'expiresAt' | 'createdAt'>) {
  const access = random(ACCESS_PREFIX);
  const refresh = random(REFRESH_PREFIX);
  const batch = adminDb.batch();
  const now = Timestamp.now();
  batch.create(adminDb.collection(OAUTH_TOKENS).doc(sha256hex(access)), {
    ...base,
    type: 'access',
    expiresAt: inSeconds(ACCESS_TOKEN_TTL_S),
    createdAt: now,
  } satisfies TokenDoc);
  batch.create(adminDb.collection(OAUTH_TOKENS).doc(sha256hex(refresh)), {
    ...base,
    type: 'refresh',
    expiresAt: inSeconds(REFRESH_TOKEN_TTL_S),
    createdAt: now,
  } satisfies TokenDoc);
  await batch.commit();
  return {
    access_token: access,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_S,
    refresh_token: refresh,
    scope: base.scope ?? 'mcp',
  };
}

function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  const computed = Buffer.from(createHash('sha256').update(verifier).digest('base64url'));
  const expected = Buffer.from(challenge);
  return computed.length === expected.length && timingSafeEqual(computed, expected);
}

async function keyStillValid(keyId: string, uid: string): Promise<boolean> {
  const snap = await adminDb.collection(MCP_KEYS).doc(keyId).get();
  const data = snap.data() as McpKeyDoc | undefined;
  return !!data && data.uids.includes(uid);
}

export async function exchangeToken(form: URLSearchParams) {
  const grantType = form.get('grant_type');
  const clientId = form.get('client_id') ?? '';

  if (grantType === 'authorization_code') {
    const code = form.get('code') ?? '';
    const ref = adminDb.collection(OAUTH_CODES).doc(sha256hex(code));
    // Kód je jednorázový: přečtení a smazání v jedné transakci.
    const data = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      tx.delete(ref);
      return snap.data() as CodeDoc;
    });
    if (!data || data.expiresAt.toMillis() < Date.now()) throw new OAuthError(400, 'invalid_grant', 'Kód je neplatný nebo vypršel.');
    if (data.clientId !== clientId) throw new OAuthError(400, 'invalid_grant', 'Kód patří jinému klientovi.');
    if (data.redirectUri !== form.get('redirect_uri')) throw new OAuthError(400, 'invalid_grant', 'redirect_uri neodpovídá.');
    if (!pkceMatches(form.get('code_verifier') ?? '', data.codeChallenge)) throw new OAuthError(400, 'invalid_grant', 'Neplatný code_verifier.');
    if (!(await keyStillValid(data.keyId, data.uid))) throw new OAuthError(400, 'invalid_grant', 'MCP klíč byl mezitím zrušen.');
    return issueTokens({ clientId, keyId: data.keyId, uid: data.uid, resource: data.resource, scope: data.scope ?? 'mcp' });
  }

  if (grantType === 'refresh_token') {
    const token = form.get('refresh_token') ?? '';
    if (!token.startsWith(REFRESH_PREFIX)) throw new OAuthError(400, 'invalid_grant', 'Neplatný refresh token.');
    const ref = adminDb.collection(OAUTH_TOKENS).doc(sha256hex(token));
    // Rotace: starý refresh token se spotřebuje.
    const data = await adminDb.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      tx.delete(ref);
      return snap.data() as TokenDoc;
    });
    if (!data || data.type !== 'refresh' || data.expiresAt.toMillis() < Date.now()) {
      throw new OAuthError(400, 'invalid_grant', 'Refresh token je neplatný nebo vypršel.');
    }
    if (data.clientId !== clientId) throw new OAuthError(400, 'invalid_grant', 'Token patří jinému klientovi.');
    if (!(await keyStillValid(data.keyId, data.uid))) throw new OAuthError(400, 'invalid_grant', 'MCP klíč byl zrušen.');
    return issueTokens({ clientId, keyId: data.keyId, uid: data.uid, resource: data.resource, scope: data.scope ?? 'mcp' });
  }

  throw new OAuthError(400, 'unsupported_grant_type', 'Podporujeme authorization_code a refresh_token.');
}

export async function revokeToken(token: string) {
  if (!token.startsWith(ACCESS_PREFIX) && !token.startsWith(REFRESH_PREFIX)) return;
  await adminDb.collection(OAUTH_TOKENS).doc(sha256hex(token)).delete();
}

export function looksLikeAccessToken(value: string | null | undefined): value is string {
  return !!value && value.startsWith(ACCESS_PREFIX);
}

/** Ověří OAuth přístupový token a vrátí MCP klíč (id), na který je navázaný, a jeho rozsahy. */
export async function resolveAccessToken(token: string): Promise<{ keyId: string; scopes: string[] } | null> {
  const snap = await adminDb.collection(OAUTH_TOKENS).doc(sha256hex(token)).get();
  const data = snap.data() as TokenDoc | undefined;
  if (!data || data.type !== 'access' || data.expiresAt.toMillis() < Date.now()) return null;
  return { keyId: data.keyId, scopes: (data.scope ?? 'mcp').split(' ') };
}

/** Při zrušení MCP klíče smaže i jeho OAuth tokeny. */
export async function deleteTokensForKey(keyId: string): Promise<void> {
  const snap = await adminDb.collection(OAUTH_TOKENS).where('keyId', '==', keyId).get();
  if (snap.empty) return;
  const batch = adminDb.batch();
  snap.docs.forEach((d) => batch.delete(d.ref));
  await batch.commit();
}
