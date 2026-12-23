import 'server-only';
import { z, type ZodTypeAny } from 'zod';
import { storeRef } from '@/lib/posTools';

/* Společný základ MCP nástrojů (prodeje, produkty i věrnostní karty). */

export type McpContext = {
  uids: string[];
  /** Rozsahy OAuth tokenu; null = plný přístup (MCP klíč nebo rozsah `mcp`) */
  scopes?: string[] | null;
  /** Veřejná adresa serveru pro odkazy na soubory a náhledy */
  origin?: string;
};
export type ResolvedStore = { uid: string; storeId: string };
export class ToolError extends Error {}

/** Výsledek s obrázky: Claude je uvidí vedle textu. */
export class ToolOutput {
  constructor(public result: unknown, public images: { data: Buffer; mimeType: string }[] = []) {}
}

export type ToolDef<S extends ZodTypeAny> = {
  name: string;
  title: string;
  description: string;
  schema: S;
  readOnly?: boolean;
  destructive?: boolean;
  openWorld?: boolean;
  run: (ctx: McpContext, args: z.infer<S>) => Promise<unknown>;
};
export function defineTool<S extends ZodTypeAny>(def: ToolDef<S>): ToolDef<S> {
  return def;
}

export const storeId = z.string().describe('ID prodejny z list_stores');
export const confirmed = z
  .boolean()
  .default(false)
  .describe('false = jen náhled změny. true = provést; použijte až po výslovném souhlasu uživatele.');
export const date = (d: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe(d);

export async function resolveStore(ctx: McpContext, storeId: string): Promise<ResolvedStore> {
  if (!storeId || storeId.includes('/')) throw new ToolError('Neplatné storeId. Zjistěte ho nástrojem list_stores.');
  for (const uid of ctx.uids) {
    const snap = await storeRef(uid, storeId).get();
    if (snap.exists) return { uid, storeId };
  }
  throw new ToolError(`Prodejna ${storeId} neexistuje nebo k ní tento klíč nemá přístup. Použijte list_stores.`);
}
