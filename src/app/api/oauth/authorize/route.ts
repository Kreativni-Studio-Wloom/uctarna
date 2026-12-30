import { requirePlan } from '@/lib/server/plan';
import { z } from 'zod';
import { errorReply, parseJson, reply, requireUser } from '@/lib/eet/http';
import { HttpError } from '@/lib/eet/db';
import { createKeyForUser, listKeysForUser } from '@/lib/mcp/keys';
import { OAuthError, issueCode, normalizeScope, redirectWith, validateAuthorize } from '@/lib/mcp/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const Params = z.object({
  client_id: z.string().max(200),
  redirect_uri: z.string().max(500),
  code_challenge: z.string().max(200),
  code_challenge_method: z.string().max(10).optional(),
  state: z.string().max(1000).optional(),
  resource: z.string().max(500).optional(),
  scope: z.string().max(200).optional(),
});

const Body = Params.extend({
  decision: z.enum(['allow', 'deny']).default('allow'),
  keyId: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  newKeyName: z.string().trim().min(1).max(60).optional(),
  infoOnly: z.boolean().optional(),
});

function toParams(b: z.infer<typeof Params>) {
  return {
    clientId: b.client_id,
    redirectUri: b.redirect_uri,
    codeChallenge: b.code_challenge,
    codeChallengeMethod: b.code_challenge_method ?? 'plain',
    state: b.state,
    resource: b.resource,
    scope: b.scope,
  };
}

/**
 * POST /api/oauth/authorize – volá stránka /oauth/authorize za přihlášeného uživatele.
 * infoOnly: ověří parametry a vrátí název klienta + klíče účtu. Jinak vydá kód
 * navázaný na vybraný (nebo nově založený) MCP klíč a vrátí adresu pro přesměrování.
 */
export async function POST(request: Request) {
  try {
    const uid = await requireUser(request);
    await requirePlan(uid);
    const body = await parseJson(request, Body);
    const params = toParams(body);

    let client;
    try {
      client = await validateAuthorize(params);
    } catch (e) {
      if (e instanceof OAuthError) throw new HttpError(400, e.code, e.message);
      throw e;
    }

    if (body.infoOnly) {
      return reply({ clientName: client.clientName, scope: normalizeScope(params.scope), redirectHost: new URL(params.redirectUri).host, keys: await listKeysForUser(uid) });
    }

    if (body.decision === 'deny') {
      return reply({ redirect: redirectWith(params.redirectUri, { error: 'access_denied', state: params.state }) });
    }

    let keyId = body.keyId;
    if (keyId) {
      const keys = await listKeysForUser(uid);
      if (!keys.some((k) => k.id === keyId)) throw new HttpError(404, 'key_not_found', 'Vybraný MCP klíč neexistuje.');
    } else {
      keyId = (await createKeyForUser(uid, body.newKeyName ?? client.clientName)).id;
    }

    const code = await issueCode({ ...params, keyId, uid });
    return reply({ redirect: redirectWith(params.redirectUri, { code, state: params.state }) });
  } catch (e) {
    return errorReply(e, 'oauth/authorize');
  }
}
