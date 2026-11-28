'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Bot, Copy, Check, Link2, Plus, Trash2, Unlink } from 'lucide-react';
import { authHeaders } from '@/lib/authHeaders';

type McpKeyView = {
  id: string;
  name: string;
  hint: string;
  isOwner: boolean;
  createdAt: string | null;
  lastUsedAt: string | null;
  accounts: Array<{ uid: string; email: string | null; isOwner: boolean; isMe: boolean }>;
};

const inputCls =
  'w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-brand-500 focus:border-transparent';
const secondaryBtn =
  'py-2 px-3 rounded-lg text-sm font-medium border border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-200 bg-gray-50 dark:bg-gray-700/50 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center justify-center disabled:opacity-50';

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-1">
      <div className="text-xs font-medium text-gray-600 dark:text-gray-300">{label}</div>
      <div className="flex gap-2">
        <code className="flex-1 min-w-0 break-all rounded-md bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 px-2 py-1.5 text-xs text-gray-800 dark:text-gray-100">
          {value}
        </code>
        <button
          type="button"
          onClick={() => {
            void navigator.clipboard.writeText(value).then(() => {
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            });
          }}
          className="shrink-0 w-9 rounded-md border border-gray-200 dark:border-gray-700 flex items-center justify-center text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
          aria-label={`Zkopírovat ${label}`}
        >
          {copied ? <Check className="w-4 h-4 text-green-600" /> : <Copy className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

export function McpAccessSection() {
  const [keys, setKeys] = useState<McpKeyView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [linkValue, setLinkValue] = useState('');
  const [mode, setMode] = useState<'none' | 'create' | 'link'>('none');
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [linkMessage, setLinkMessage] = useState<string | null>(null);
  const [linkCode, setLinkCode] = useState<{ keyId: string; code: string; expiresAt: string } | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://uctarna.eu';

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/mcp-keys', { headers: await authHeaders() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Nepodařilo se načíst MCP klíče.');
      setKeys(data.keys);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Nepodařilo se načíst MCP klíče.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const call = async (input: string, init: RequestInit) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(input, {
        ...init,
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()), ...(init.headers ?? {}) },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Akce se nepodařila.');
      return data;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Akce se nepodařila.');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const createKey = async () => {
    const data = await call('/api/mcp-keys', { method: 'POST', body: JSON.stringify({ name: newName.trim() || 'MCP klíč' }) });
    if (data?.key) {
      setCreatedKey(data.key);
      setNewName('');
      setMode('none');
      await load();
    }
  };

  const linkKey = async () => {
    const data = await call('/api/mcp-keys/link', { method: 'POST', body: JSON.stringify({ key: linkValue.trim() }) });
    if (data?.ok) {
      setLinkValue('');
      setMode('none');
      setLinkMessage('Účet je připojený. Klíč teď vidí i prodejny tohoto účtu.');
      await load();
    }
  };

  const makeLinkCode = async (key: McpKeyView) => {
    const data = await call(`/api/mcp-keys/${key.id}/link-code`, { method: 'POST' });
    if (data?.code) setLinkCode({ keyId: key.id, code: data.code, expiresAt: data.expiresAt });
  };

  const removeKey = async (key: McpKeyView, uid?: string) => {
    const question = uid
      ? 'Odpojit tento účet od klíče? Klíč přestane vidět jeho prodejny.'
      : key.isOwner
        ? `Zrušit klíč „${key.name}“? Přestane fungovat ve všech aplikacích a pro všechny připojené účty.`
        : `Odpojit tento účet od klíče „${key.name}“?`;
    if (!window.confirm(question)) return;
    const qs = uid ? `?uid=${encodeURIComponent(uid)}` : '';
    const data = await call(`/api/mcp-keys/${key.id}${qs}`, { method: 'DELETE' });
    if (data?.ok) await load();
  };

  return (
    <div className="space-y-3 pt-2 border-t border-gray-200 dark:border-gray-700">
      <div className="flex items-center text-sm font-medium text-gray-700 dark:text-gray-300">
        <Bot className="w-4 h-4 mr-2 text-brand-600 dark:text-brand-400" />
        MCP přístup (AI aplikace)
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">
        AI aplikace (Claude, ChatGPT, Cursor…) může číst všechny prodeje a statistiky, posílat uzávěrky, upravovat produkty
        a měnit nastavení. Nejjednodušší je přidat v ní konektor s adresou <code>{origin}/api/mcp</code> a přihlásit se – klíč
        se vytvoří sám. Jeden klíč může mít přístup k více účtům: u klíče zvolte „Připojit další účet“ a kód vložte v druhém účtu.
      </p>

      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
      {linkMessage && <p className="text-sm text-green-600 dark:text-green-400">{linkMessage}</p>}

      {createdKey && (
        <div className="space-y-3 rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/20 p-3">
          <p className="text-sm text-amber-900 dark:text-amber-100">
            <strong>Klíč si teď zkopírujte</strong> – celý ho ukážeme jen jednou.
          </p>
          <CopyField label="MCP klíč" value={createdKey} />
          <CopyField label="Adresa serveru (klíč posílejte v hlavičce Authorization: Bearer …)" value={`${origin}/api/mcp`} />
          <CopyField label="Adresa s klíčem (pro konektory v Claude.ai / ChatGPT bez hlaviček)" value={`${origin}/api/mcp/${createdKey}`} />
          <CopyField
            label="Claude Code"
            value={`claude mcp add --transport http uctarna ${origin}/api/mcp --header "Authorization: Bearer ${createdKey}"`}
          />
          <button type="button" onClick={() => setCreatedKey(null)} className={`${secondaryBtn} w-full`}>
            Mám uloženo
          </button>
        </div>
      )}

      {keys === null && !error && <p className="text-xs text-gray-500 dark:text-gray-400">Načítám…</p>}
      {keys && keys.length > 0 && (
        <ul className="space-y-2">
          {keys.map((k) => (
            <li key={k.id} className="rounded-lg border border-gray-200 dark:border-gray-700 p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-gray-900 dark:text-white truncate">{k.name}</div>
                  <div className="text-xs text-gray-500 dark:text-gray-400">
                    <code>{k.hint}</code> · {k.isOwner ? 'vytvořen v tomto účtu' : 'připojený klíč'}
                  </div>
                  <div className="text-xs text-gray-500 dark:text-gray-400">
                    Vytvořen {formatDate(k.createdAt)} · naposledy použit {formatDate(k.lastUsedAt)}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void removeKey(k)}
                  className="shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50"
                  aria-label={k.isOwner ? 'Zrušit klíč' : 'Odpojit účet'}
                  title={k.isOwner ? 'Zrušit klíč' : 'Odpojit tento účet'}
                >
                  {k.isOwner ? <Trash2 className="w-4 h-4" /> : <Unlink className="w-4 h-4" />}
                </button>
              </div>
              <div className="space-y-1">
                <div className="text-xs font-medium text-gray-600 dark:text-gray-300">Účty s přístupem</div>
                {k.accounts.map((a) => (
                  <div key={a.uid} className="flex items-center justify-between text-xs text-gray-700 dark:text-gray-300">
                    <span className="truncate">
                      {a.email ?? a.uid}
                      {a.isMe && ' (tento účet)'}
                      {a.isOwner && ' · vlastník'}
                    </span>
                    {k.isOwner && !a.isOwner && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void removeKey(k, a.uid)}
                        className="text-red-600 dark:text-red-400 hover:underline disabled:opacity-50"
                      >
                        Odpojit
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {k.isOwner && (
                linkCode?.keyId === k.id ? (
                  <div className="space-y-1 rounded-md bg-gray-50 dark:bg-gray-700/40 p-2">
                    <CopyField label="Kód pro připojení dalšího účtu" value={linkCode.code} />
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Přihlaste se do druhého účtu a vložte kód do „Připojit existující klíč“. Platí do{' '}
                      {new Date(linkCode.expiresAt).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' })} a jen jednou.
                    </p>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void makeLinkCode(k)}
                    className="text-xs font-medium text-brand-600 dark:text-brand-400 hover:underline disabled:opacity-50"
                  >
                    + Připojit další účet (kód)
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
      )}

      {mode === 'create' && (
        <div className="space-y-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Název klíče, např. Claude – Adam"
            maxLength={60}
            className={inputCls}
          />
          <div className="flex gap-2">
            <button type="button" onClick={() => setMode('none')} className={`${secondaryBtn} flex-1`}>
              Zrušit
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void createKey()}
              className="flex-1 py-2 px-3 rounded-lg text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50"
            >
              {busy ? 'Vytvářím…' : 'Vytvořit klíč'}
            </button>
          </div>
        </div>
      )}

      {mode === 'link' && (
        <div className="space-y-2">
          <input
            type="password"
            value={linkValue}
            onChange={(e) => setLinkValue(e.target.value)}
            placeholder="Kód uct_link_… nebo klíč uct_mcp_… z jiného účtu"
            autoComplete="off"
            className={inputCls}
          />
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Připojením dáte tomuto klíči plný přístup k prodejnám tohoto účtu. Odpojit ho můžete kdykoli.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={() => setMode('none')} className={`${secondaryBtn} flex-1`}>
              Zrušit
            </button>
            <button
              type="button"
              disabled={busy || linkValue.trim().length < 10}
              onClick={() => void linkKey()}
              className="flex-1 py-2 px-3 rounded-lg text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50"
            >
              {busy ? 'Připojuji…' : 'Připojit účet'}
            </button>
          </div>
        </div>
      )}

      {mode === 'none' && (
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setMode('create');
              setLinkMessage(null);
            }}
            className={`${secondaryBtn} flex-1`}
          >
            <Plus className="w-4 h-4 mr-1.5" />
            Nový klíč
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('link');
              setLinkMessage(null);
            }}
            className={`${secondaryBtn} flex-1`}
          >
            <Link2 className="w-4 h-4 mr-1.5" />
            Připojit existující klíč
          </button>
        </div>
      )}
    </div>
  );
}
