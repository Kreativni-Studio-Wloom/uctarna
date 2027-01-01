'use client';

import React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import Link from 'next/link';
import { useAuth } from '@/contexts/AuthContext';
import { LEGAL_FOOTER_LINKS } from '@/lib/legal';
import { LogOut, User as UserIcon, Users, X, Settings, CreditCard } from 'lucide-react';

interface UserMenuProps {
  onClose: () => void;
  onSwitch: (email: string) => void;
  onOpenSettings: () => void;
  onOpenBilling?: () => void;
}

export const UserMenu: React.FC<UserMenuProps> = ({ onClose, onOpenSettings, onOpenBilling, onSwitch }) => {
  const { user, signOutUser, switchableAccounts, rememberAccountSession, forgetAccountSession } = useAuth();

  const current = user?.email?.toLowerCase();
  const saved = switchableAccounts.some(a => a.email === current);
  const others = switchableAccounts.filter(a => a.email !== current);

  const handleSignOut = async () => {
    await signOutUser();
    onClose();
  };

  // Bezpečné zobrazení displayName
  const displayName = user?.displayName || 'Uživatel';

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: -10 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: -10 }}
        transition={{ duration: 0.1 }}
        className="absolute right-0 top-12 w-80 max-w-[calc(100vw-2rem)] max-h-[75vh] overflow-y-auto break-words bg-white dark:bg-gray-800 rounded-2xl shadow-xl border border-gray-200 dark:border-gray-700 p-3 z-50"
      >
        {/* User Info */}
        <div className="px-4 py-3 border border-gray-200 dark:border-gray-700 rounded-xl bg-gray-50/70 dark:bg-gray-900/20">
          <div className="flex items-center">
            <div className="w-10 h-10 bg-gradient-to-br from-brand-500 to-brand-700 rounded-full flex items-center justify-center mr-3">
              <UserIcon className="h-5 w-5 text-white" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-gray-900 dark:text-white">
                {displayName}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                {user?.email}
              </p>
            </div>
          </div>
        </div>

        {/* Menu Items */}
        <div className="pt-3 space-y-2">
          <button
            onClick={() => {
              onOpenSettings();
              onClose();
            }}
            className="w-full px-4 py-2.5 text-sm text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-xl flex items-center justify-center transition-colors border border-gray-200 dark:border-gray-600"
          >
            <Settings className="h-4 w-4 mr-3" />
            Nastavení účtu
          </button>
          {onOpenBilling && (
            <button
              onClick={() => {
                onOpenBilling();
                onClose();
              }}
              className="w-full px-4 py-2.5 text-sm text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-xl flex items-center justify-center transition-colors border border-gray-200 dark:border-gray-600"
            >
              <CreditCard className="h-4 w-4 mr-3" />
              Předplatné a faktury
            </button>
          )}
          <section className="pt-3 border-t border-gray-200 dark:border-gray-700">
            <h2 className="flex items-center px-2 text-sm font-semibold text-gray-800 dark:text-gray-100">
              <Users className="h-4 w-4 mr-2" /> Přepnout účet
            </h2>
            {current && (
              <label className="flex items-center gap-2 p-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
                <input type="checkbox" checked={saved} onChange={e =>
                  e.target.checked ? rememberAccountSession(current) : forgetAccountSession(current)
                } />
                Zapamatovat můj e-mail na tomto zařízení
              </label>
            )}
            {others.map(account => (
              <div key={account.email} className="flex items-center rounded-xl hover:bg-gray-100 dark:hover:bg-gray-700">
                <button
                  onClick={() => { onSwitch(account.email); onClose(); }}
                  className="flex-1 min-w-0 text-left p-2 text-sm text-gray-900 dark:text-white"
                >
                  {account.displayName && <strong className="block">{account.displayName}</strong>}
                  {account.email}
                </button>
                <button
                  aria-label={`Zapomenout e-mail ${account.email} na tomto zařízení`}
                  title="Odebrat ze seznamu na tomto zařízení"
                  className="p-3 text-gray-500 dark:text-gray-300 hover:text-red-600"
                  onClick={() => forgetAccountSession(account.email)}
                >
                  <X size={18} />
                </button>
              </div>
            ))}
            <button className="w-full py-3 text-sm font-semibold text-brand-600 dark:text-brand-400" onClick={() => { onSwitch(''); onClose(); }}>Přihlásit jiný účet</button>
          </section>
          <button
            onClick={handleSignOut}
            className="w-full mt-2 px-4 py-2.5 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl flex items-center justify-center transition-colors"
          >
            <LogOut className="h-4 w-4 mr-3" />
            Odhlásit se
          </button>
        </div>

        <nav aria-label="Právní informace" className="mt-3 pt-3 border-t border-gray-200 dark:border-gray-700 flex flex-wrap justify-center gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
          {LEGAL_FOOTER_LINKS.map((l) => (
            <Link key={l.href} href={l.href} onClick={onClose} className="hover:text-brand-700 dark:hover:text-brand-300 hover:underline underline-offset-2">
              {l.label}
            </Link>
          ))}
        </nav>
      </motion.div>
    </AnimatePresence>
  );
};
