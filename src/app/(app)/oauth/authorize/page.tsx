'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Bot, KeyRound, Plus, ShieldCheck } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { LoginForm } from '@/components/auth/LoginForm';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { authHeaders } from '@/lib/authHeaders';

type KeyView = {
  id: string;
  name: string;
  hint: string;
  isOwner: boolean;
  accounts: Array<{ uid: string; email: string | null; isMe: boolean }>;
};

type Info = { clientName: string; scope?: string; redirectHost: string; keys: KeyView[] };

const NEW_KEY = '__new__';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-gray-50 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800 p-4">
      <div className="flex-1 flex items-center justify-center py-6">{children}</div>
      <LegalFooter className="pb-2" />
    </div>
  );
}

function Consent() {
  const search = useSearchParams();
  const { user, loading } = useAuth();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string>(NEW_KEY);
  const [newKeyName, setNewKeyName] = useState('');
  const [busy, setBusy] = useState(false);

  const params = useMemo(
    () => ({
      client_id: search.get('client_id') ?? '',
      redirect_uri: search.get('redirect_uri') ?? '',
      code_challenge: search.get('code_challenge') ?? '',
      code_challenge_method: search.get('code_challenge_method') ?? 'plain',
      state: search.get('state') ?? undefined,
      resource: search.get('resource') ?? undefined,
      scope: search.get('scope') ?? undefined,
    }),
    [search]
  );
  const responseType = search.get('response_type');

  useEffect(() => {
    if (!user) return;
    if (responseType !== 'code') {
      setError('Neplatný požadavek: response_type musí být „code“.');
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch('/api/oauth/authorize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
          body: JSON.stringify({ ...params, infoOnly: true }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Požadavek na připojení je neplatný.');
        if (cancelled) return;
        setInfo(data);
        setNewKeyName(data.clientName);
        // Výchozí volba: klíč s nejvíc účty (typicky ten, ke kterému jsou připojené další účty).
        const best = [...(data.keys as KeyView[])].sort((a, b) => b.accounts.length - a.accounts.length)[0];
        if (best) setSelected(best.id);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Požadavek na připojení je neplatný.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, params, responseType]);

  const decide = async (decision: 'allow' | 'deny') => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/oauth/authorize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
        body: JSON.stringify({
          ...params,
          decision,
          ...(decision === 'allow' && selected !== NEW_KEY ? { keyId: selected } : {}),
          ...(decision === 'allow' && selected === NEW_KEY ? { newKeyName: newKeyName.trim() || info?.clientName } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Připojení se nepodařilo.');
      window.location.assign(data.redirect);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Připojení se nepodařilo.');
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <Shell>
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-brand-600" />
      </Shell>
    );
  }

  if (!user) {
    return (
      <Shell>
        <div className="w-full max-w-md space-y-4">
          <p className="text-center text-sm text-gray-600 dark:text-gray-300">
            Přihlaste se do Účtárny, abyste mohli připojit AI aplikaci.
          </p>
          <LoginForm onSuccess={() => {}} />
        </div>
      </Shell>
    );
  }

  const selectedKey = info?.keys.find((k) => k.id === selected);

  return (
    <Shell>
      <div className="w-full max-w-md bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm p-5 space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-brand-50 dark:bg-brand-900/30 flex items-center justify-center">
            <Bot className="w-5 h-5 text-brand-600 dark:text-brand-400" />
          </div>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-gray-900 dark:text-white">Připojit AI aplikaci</h1>
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">Přihlášen: {user.email}</p>
          </div>
        </div>

        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

        {!info && !error && <p className="text-sm text-gray-500 dark:text-gray-400">Ověřuji požadavek…</p>}

        {info && (
          <>
            <div className="rounded-lg bg-gray-50 dark:bg-gray-700/40 border border-gray-200 dark:border-gray-700 p-3 text-sm text-gray-700 dark:text-gray-200 space-y-1">
              <p>
                <strong>{info.clientName}</strong> ({info.redirectHost}) žádá o přístup k Účtárně.
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {!info.scope || info.scope === 'mcp'
                  ? 'Bude moci číst všechny prodeje a statistiky, posílat uzávěrky e-mailem, upravovat produkty, měnit nastavení prodejen a spravovat věrnostní program včetně zákazníků v účtech vybraného klíče.'
                  : info.scope.includes('loyalty:write')
                    ? 'Bude moci jen spravovat věrnostní program (nastavení, vzhled, zákazníci, zprávy) v účtech vybraného klíče. K prodejům se nedostane.'
                    : 'Bude moci jen číst věrnostní program (nastavení, přehledy, zákazníci) v účtech vybraného klíče. Nic nezmění.'}
              </p>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Přístup přes MCP klíč</legend>
              {info.keys.map((k) => (
                <label
                  key={k.id}
                  className={`flex gap-3 rounded-lg border p-3 cursor-pointer ${
                    selected === k.id ? 'border-brand-500 bg-brand-50/50 dark:bg-brand-900/20' : 'border-gray-200 dark:border-gray-700'
                  }`}
                >
                  <input type="radio" name="key" className="mt-1" checked={selected === k.id} onChange={() => setSelected(k.id)} />
                  <div className="min-w-0 text-sm">
                    <div className="flex items-center gap-1.5 font-medium text-gray-900 dark:text-white">
                      <KeyRound className="w-3.5 h-3.5" />
                      <span className="truncate">{k.name}</span>
                    </div>
                    <div className="text-xs text-gray-500 dark:text-gray-400">
                      {k.accounts.length} {k.accounts.length === 1 ? 'účet' : k.accounts.length < 5 ? 'účty' : 'účtů'}:{' '}
                      {k.accounts.map((a) => a.email ?? a.uid).join(', ')}
                    </div>
                  </div>
                </label>
              ))}
              <label
                className={`flex gap-3 rounded-lg border p-3 cursor-pointer ${
                  selected === NEW_KEY ? 'border-brand-500 bg-brand-50/50 dark:bg-brand-900/20' : 'border-gray-200 dark:border-gray-700'
                }`}
              >
                <input type="radio" name="key" className="mt-1" checked={selected === NEW_KEY} onChange={() => setSelected(NEW_KEY)} />
                <div className="min-w-0 flex-1 text-sm space-y-2">
                  <div className="flex items-center gap-1.5 font-medium text-gray-900 dark:text-white">
                    <Plus className="w-3.5 h-3.5" />
                    Nový klíč jen pro tento účet
                  </div>
                  {selected === NEW_KEY && (
                    <input
                      type="text"
                      value={newKeyName}
                      onChange={(e) => setNewKeyName(e.target.value)}
                      maxLength={60}
                      placeholder="Název klíče"
                      className="w-full px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm"
                    />
                  )}
                </div>
              </label>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Další účty ke klíči připojíte v Nastavení uživatele → MCP přístup. Odpojit aplikaci můžete zrušením klíče.
              </p>
            </fieldset>

            {selectedKey && !selectedKey.accounts.some((a) => a.isMe) && (
              <p className="text-xs text-amber-700 dark:text-amber-300">Tento klíč nepatří k přihlášenému účtu.</p>
            )}

            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void decide('deny')}
                className="flex-1 py-2 px-3 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50"
              >
                Zamítnout
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void decide('allow')}
                className="flex-1 py-2 px-3 rounded-lg text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 disabled:opacity-50 flex items-center justify-center"
              >
                <ShieldCheck className="w-4 h-4 mr-1.5" />
                {busy ? 'Připojuji…' : 'Povolit přístup'}
              </button>
            </div>
          </>
        )}
      </div>
    </Shell>
  );
}

export default function OAuthAuthorizePage() {
  return (
    <Suspense fallback={null}>
      <Consent />
    </Suspense>
  );
}
