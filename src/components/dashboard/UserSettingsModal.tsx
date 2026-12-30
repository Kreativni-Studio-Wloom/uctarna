'use client';
import { Billing } from '@/components/Billing';

import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { useAuth } from '@/contexts/AuthContext';
import { auth, db } from '@/lib/firebase';
import { doc, setDoc } from 'firebase/firestore';
import { updatePassword, updateProfile } from 'firebase/auth';
import { X, Save, Lock, User as UserIcon, Download, Trash2, Play } from 'lucide-react';
import { authHeaders } from '@/lib/authHeaders';
import '../auth/account.css';
import { AccountDevices } from './AccountDevices';
import { AccountSecurity } from './AccountSecurity';
import { useSecondFactor } from '../auth/security';
import { McpAccessSection } from './McpAccessSection';

interface UserSettingsModalProps {
  onClose: () => void;
  /** Výchozí záložka (0 = Profil, …, 4 = Předplatné). */
  initialTab?: number;
  /** Přehraje průvodce pokladnou v první prodejně. Bez prodejny chybí. */
  onReplayTour?: () => void;
}

export const UserSettingsModal: React.FC<UserSettingsModalProps> = ({ onClose, initialTab = 0, onReplayTour }) => {
  const mfa = useSecondFactor();
  const tabs = ['Profil', 'Zabezpečení', 'Zařízení', 'Data', 'Předplatné'];
  const [page, setPage] = useState(initialTab);
  const { user, signOutUser, forgetAccountSession } = useAuth();
  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const [nameMessage, setNameMessage] = useState<string | null>(null);
  const [passwordMessage, setPasswordMessage] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [deleteStep, setDeleteStep] = useState<0 | 1>(0);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const downloadData = async () => {
    setExporting(true);
    setExportError(null);
    try {
      const res = await fetch('/api/account/export', { headers: await authHeaders() });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Export se nepodařil.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `uctarna-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (error) {
      setExportError(error instanceof Error ? error.message : 'Export se nepodařil.');
    } finally {
      setExporting(false);
    }
  };

  const deleteAccount = async () => {
    const current = auth.currentUser;
    if (!current?.email) return;
    setDeleteError(null);
    if (deleteConfirmText.trim().toUpperCase() !== 'SMAZAT') {
      setDeleteError('Pro potvrzení napište SMAZAT.');
      return;
    }
    if (!deletePassword) {
      setDeleteError('Zadejte své heslo.');
      return;
    }
    setDeleting(true);
    try {
      await mfa.recheck(current, deletePassword);
      const token = await current.getIdToken();
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ confirm: 'SMAZAT' }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Účet se nepodařilo smazat.');
      }
      forgetAccountSession(current.email);
      await signOutUser();
      onClose();
    } catch (error: any) {
      if (error?.code === 'auth/invalid-credential' || error?.code === 'auth/wrong-password') {
        setDeleteError('Heslo není správně.');
      } else {
        setDeleteError(error instanceof Error ? error.message : 'Účet se nepodařilo smazat.');
      }
    } finally {
      setDeleting(false);
    }
  };

  const saveDisplayName = async () => {
    if (!user || !auth.currentUser) return;
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setNameError('Jméno nesmí být prázdné.');
      setNameMessage(null);
      return;
    }

    setSavingName(true);
    setNameError(null);
    setNameMessage(null);
    try {
      await updateProfile(auth.currentUser, { displayName: trimmedName });
      await setDoc(
        doc(db, 'users', user.uid),
        {
          displayName: trimmedName,
        },
        { merge: true },
      );
      setNameMessage('Jméno bylo úspěšně změněno.');
    } catch (error: any) {
      console.error('Chyba při změně jména:', error);
      setNameError('Nepodařilo se změnit jméno. Zkuste to prosím znovu.');
    } finally {
      setSavingName(false);
    }
  };

  const savePassword = async () => {
    if (!user || !auth.currentUser || !auth.currentUser.email) return;
    setPasswordError(null);
    setPasswordMessage(null);

    if (!currentPassword || !newPassword || !confirmPassword) {
      setPasswordError('Vyplňte všechna pole pro změnu hesla.');
      return;
    }
    if (newPassword.length < 12) {
      setPasswordError('Nové heslo musí mít alespoň 12 znaků.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Nové heslo a potvrzení hesla se neshodují.');
      return;
    }

    setSavingPassword(true);
    try {
      const current = auth.currentUser;
      await mfa.recheck(current, currentPassword);
      await updatePassword(current, newPassword);
      setPasswordMessage('Heslo bylo úspěšně změněno.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (error: any) {

      if (error?.code === 'auth/invalid-credential' || error?.code === 'auth/wrong-password') {
        setPasswordError('Aktuální heslo není správně.');
      } else {
        setPasswordError('Nepodařilo se změnit heslo. Zkuste to prosím znovu.');
      }
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.95, y: 12 }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-settings-title"
        className="uc-settings w-full max-w-xl max-h-[90dvh] flex flex-col bg-white dark:bg-gray-800 rounded-3xl shadow-xl"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (!e.currentTarget.contains(e.target as Node)) return;
          if (e.key === 'Escape' && !deleting) onClose();
          if (e.key !== 'Tab') return;
          const items = Array.from(
            e.currentTarget.querySelectorAll<HTMLElement>(
              'button:enabled,input:enabled,a[href],select:enabled,textarea:enabled',
            ),
          ).filter((el) => el.getClientRects().length);
          const first = items[0],
            last = items[items.length - 1];
          if (first && last && e.target === (e.shiftKey ? first : last)) {
            e.preventDefault();
            (e.shiftKey ? last : first).focus();
          }
        }}
      >
        {mfa.dialog}
        <header className="uc-heading">
          <div className="min-w-0">
            <h3 id="account-settings-title">Nastavení účtu</h3>
            <p className="truncate">{user?.email}</p>
          </div>
          <button autoFocus aria-label="Zavřít nastavení" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <nav className="uc-pages" aria-label="Nastavení účtu">
          {tabs.map((tab, index) => (
            <button
              type="button"
              key={tab}
              aria-pressed={page === index}
              disabled={deleting || savingPassword || savingName}
              onClick={() => {
                if (index === page) return;
                setCurrentPassword('');
                setNewPassword('');
                setConfirmPassword('');
                setPasswordMessage(null);
                setPasswordError(null);
                setDeleteStep(0);
                setDeletePassword('');
                setDeleteConfirmText('');
                setDeleteError(null);
                setPage(index);
              }}
            >
              {tab}
            </button>
          ))}
        </nav>
        <div key={page} className="uc-contents p-5 space-y-6 overflow-y-auto">
          {page === 4 && <Billing />}
          {page === 0 && (
            <>
              <div className="space-y-3">
                <div className="flex items-center text-sm font-medium text-gray-700 dark:text-gray-300">
                  <UserIcon className="w-4 h-4 mr-2 text-brand-600 dark:text-brand-400" />
                  Zobrazované jméno
                </div>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  autoComplete="name"
                  maxLength={100}
                  aria-label="Zobrazované jméno"
                  placeholder="Vaše jméno"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-brand-500 focus:border-transparent"
                />
                {nameError && (
                  <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                    {nameError}
                  </p>
                )}
                {nameMessage && (
                  <p role="status" className="text-sm text-green-600 dark:text-green-400">
                    {nameMessage}
                  </p>
                )}
                <button onClick={saveDisplayName} disabled={savingName} className="uc-save">
                  {savingName ? (
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-brand-600 dark:border-brand-400"></div>
                  ) : (
                    <>
                      <Save className="h-4 w-4 mr-2" />
                      Uložit jméno
                    </>
                  )}
                </button>
              </div>

              {onReplayTour && (
                <div className="space-y-3 pt-2 border-t border-gray-200 dark:border-gray-700">
                  <div className="flex items-center text-sm font-medium text-gray-700 dark:text-gray-300">
                    <Play className="w-4 h-4 mr-2 text-brand-600 dark:text-brand-400" />
                    Průvodce pokladnou
                  </div>
                  <button
                    onClick={onReplayTour}
                    className="w-full bg-gray-50 dark:bg-gray-700/50 text-gray-700 dark:text-gray-200 py-2 px-3 rounded-lg font-medium border border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center justify-center"
                  >
                    Přehrát znovu
                  </button>
                </div>
              )}
            </>
          )}
          {page === 1 && (
            <>
              <AccountSecurity />

              <div className="space-y-3 pt-2 border-t border-gray-200 dark:border-gray-700">
                <div className="flex items-center text-sm font-medium text-gray-700 dark:text-gray-300">
                  <Lock className="w-4 h-4 mr-2 text-brand-600 dark:text-brand-400" />
                  Změna hesla
                </div>
                <input
                  type="password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  autoComplete="current-password"
                  aria-label="Aktuální heslo"
                  placeholder="Aktuální heslo"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-brand-500 focus:border-transparent"
                />
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  aria-label="Nové heslo (alespoň 12 znaků)"
                  placeholder="Nové heslo (alespoň 12 znaků)"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-brand-500 focus:border-transparent"
                />
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  autoComplete="new-password"
                  aria-label="Potvrzení nového hesla"
                  placeholder="Potvrzení nového hesla"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-brand-500 focus:border-transparent"
                />
                {passwordError && (
                  <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                    {passwordError}
                  </p>
                )}
                {passwordMessage && (
                  <p role="status" className="text-sm text-green-600 dark:text-green-400">
                    {passwordMessage}
                  </p>
                )}
                <button onClick={savePassword} disabled={savingPassword} className="uc-save">
                  {savingPassword ? (
                    <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-red-600 dark:border-red-400"></div>
                  ) : (
                    <>
                      <Lock className="h-4 w-4 mr-2" />
                      Změnit heslo
                    </>
                  )}
                </button>
              </div>
            </>
          )}
          {page === 2 && (
            <>
              <AccountDevices />
              <McpAccessSection />
            </>
          )}
          {page === 3 && (
            <>
              <div className="space-y-3 pt-2 border-t border-gray-200 dark:border-gray-700">
                <div className="flex items-center text-sm font-medium text-gray-700 dark:text-gray-300">
                  <Download className="w-4 h-4 mr-2 text-brand-600 dark:text-brand-400" />
                  Moje data
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Stáhne prodejny, produkty, doklady, uzávěrky, nastavení a historii AI chatů ve formátu JSON.
                  Certifikát EET se z bezpečnostních důvodů neexportuje.
                </p>
                {exportError && (
                  <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                    {exportError}
                  </p>
                )}
                <button
                  onClick={() => void downloadData()}
                  disabled={exporting}
                  className="w-full bg-gray-50 dark:bg-gray-700/50 text-gray-700 dark:text-gray-200 py-2 px-3 rounded-lg font-medium border border-gray-200 dark:border-gray-600 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors flex items-center justify-center disabled:opacity-50"
                >
                  <Download className="h-4 w-4 mr-2" />
                  {exporting ? 'Připravuji export…' : 'Stáhnout moje data'}
                </button>
              </div>

              <div className="space-y-3 pt-2 border-t border-gray-200 dark:border-gray-700">
                <div className="flex items-center text-sm font-medium text-gray-700 dark:text-gray-300">
                  <Trash2 className="w-4 h-4 mr-2 text-red-600 dark:text-red-400" />
                  Smazání účtu
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Pokud chcete jen zrušit předplatné a zachovat přístup do konce období, udělejte to v záložce{' '}
                  <button
                    type="button"
                    onClick={() => setPage(4)}
                    className="font-medium text-brand-700 dark:text-brand-300 underline underline-offset-2"
                  >
                    Předplatné
                  </button>
                  .
                </p>
                {deleteStep === 0 ? (
                  <button
                    onClick={() => setDeleteStep(1)}
                    className="w-full text-red-600 dark:text-red-400 py-2 px-3 rounded-lg font-medium border border-red-200 dark:border-red-800 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors flex items-center justify-center"
                  >
                    <Trash2 className="h-4 w-4 mr-2" />
                    Smazat účet
                  </button>
                ) : (
                  <div className="space-y-3 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-3">
                    <p className="text-sm text-red-800 dark:text-red-200">
                      Okamžitě ukončíme předplatné. Trvale smažeme účet, všechny prodejny, produkty, doklady, uzávěrky, nastavení EET a historii AI
                      chatů. <strong>Smazání nelze vrátit.</strong>
                    </p>
                    <p className="text-xs text-red-700 dark:text-red-300">
                      Doklady musíte jako podnikatel archivovat po dobu stanovenou zákonem – nejdřív si stáhněte data
                      nebo PDF dokladů. Záznam o vašem souhlasu s podmínkami uchováme 5 let.
                    </p>
                    <input
                      type="password"
                      value={deletePassword}
                      onChange={(e) => setDeletePassword(e.target.value)}
                      aria-label="Vaše heslo"
                      placeholder="Vaše heslo"
                      autoComplete="current-password"
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-red-500 focus:border-transparent"
                    />
                    <input
                      type="text"
                      value={deleteConfirmText}
                      onChange={(e) => setDeleteConfirmText(e.target.value)}
                      aria-label="Pro potvrzení napište SMAZAT"
                      placeholder="Pro potvrzení napište SMAZAT"
                      autoComplete="off"
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-red-500 focus:border-transparent"
                    />
                    {deleteError && (
                      <p role="alert" className="text-sm text-red-700 dark:text-red-300">
                        {deleteError}
                      </p>
                    )}
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          setDeleteStep(0);
                          setDeletePassword('');
                          setDeleteConfirmText('');
                          setDeleteError(null);
                        }}
                        disabled={deleting}
                        className="flex-1 py-2 px-3 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-600 disabled:opacity-50"
                      >
                        Zrušit
                      </button>
                      <button
                        onClick={() => void deleteAccount()}
                        disabled={deleting}
                        className="flex-1 py-2 px-3 rounded-lg text-sm font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"
                      >
                        {deleting ? 'Mažu…' : 'Trvale smazat účet'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
};
