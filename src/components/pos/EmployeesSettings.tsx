'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Users,
  UserPlus,
  Mail,
  Copy,
  Check,
  RefreshCw,
  Trash2,
  Sliders,
  ChevronDown,
  ChevronUp,
  Shield,
  Clock,
  UserX,
  AlertCircle,
} from 'lucide-react';
import {
  ASSIGNABLE_PRESETS,
  PERMISSION_GROUPS,
  PRESET_META,
  ROLE_LABELS,
  clonePresetPermissions,
  detectPreset,
  enabledPermissionLabels,
  hasAnyPermission,
  presetDescription,
  sanitizePermissionsForStoreType,
  togglePermission,
  visiblePermissionMeta,
  type AssignablePreset,
  type StorePermissions,
  type StoreType,
} from '@/lib/employees/permissions';
import type { StoreInviteRecord, StoreMemberRecord } from '@/lib/employees/types';
import {
  EmployeeApiError,
  cancelInviteRequest,
  fetchStoreStaff,
  resendInviteRequest,
  revokeMemberRequest,
  sendStoreInvite,
  updateMemberRequest,
} from '@/lib/employees/client';
import { useAuth } from '@/contexts/AuthContext';
import { VerifyEmail } from '@/components/auth/VerifyEmail';
import { Switch } from '@/components/eet/Switch';

interface EmployeesSettingsProps {
  storeId: string;
  storeName?: string;
  storeType?: StoreType;
}

const inputClass =
  'w-full px-3.5 py-2.5 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white text-sm transition-colors';

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('cs-CZ', {
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  }).format(d);
}

function PermissionMatrix({
  permissions,
  onChange,
  storeType,
  disabled,
}: {
  permissions: StorePermissions;
  onChange: (next: StorePermissions) => void;
  storeType?: StoreType;
  disabled?: boolean;
}) {
  const visibleItems = visiblePermissionMeta(storeType);

  return (
    <div className="space-y-4">
      {PERMISSION_GROUPS.map((group) => {
        const items = visibleItems.filter((m) => m.group === group.id);
        if (items.length === 0) return null;
        return (
          <div key={group.id} className="space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
              {group.label}
            </h4>
            <div className="space-y-2">
              {items.map((item) => (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-4 p-3 rounded-lg bg-gray-50 dark:bg-gray-700/50"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-gray-900 dark:text-white">
                      {item.label}
                    </div>
                    <div className="text-xs text-gray-600 dark:text-gray-400 mt-0.5">
                      {item.description}
                    </div>
                  </div>
                  <Switch
                    checked={permissions[item.key]}
                    onChange={(v) => onChange(togglePermission(permissions, item.key, v))}
                    disabled={disabled}
                    label={item.label}
                  />
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function PresetPicker({
  permissions,
  onSelectPreset,
  storeType,
  disabled,
}: {
  permissions: StorePermissions;
  onSelectPreset: (preset: AssignablePreset) => void;
  storeType?: StoreType;
  disabled?: boolean;
}) {
  const detected = detectPreset(permissions, { storeType });
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-gray-700 dark:text-gray-300">Předvolba role</span>
        {detected === 'custom' && (
          <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300">
            Vlastní oprávnění
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        {ASSIGNABLE_PRESETS.map((presetId) => {
          const meta = PRESET_META[presetId];
          const active = detected === presetId;
          return (
            <button
              key={presetId}
              type="button"
              disabled={disabled}
              onClick={() => onSelectPreset(presetId)}
              aria-pressed={active}
              className={`text-left p-3.5 rounded-xl border-2 transition-all disabled:opacity-50 ${
                active
                  ? 'border-brand-600 bg-brand-50/70 dark:bg-brand-900/20 dark:border-brand-500'
                  : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 bg-white dark:bg-gray-800'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-gray-900 dark:text-white">
                  {meta.label}
                </span>
                {active && (
                  <span className="w-5 h-5 rounded-full bg-brand-600 text-white flex items-center justify-center shrink-0">
                    <Check className="h-3 w-3" strokeWidth={3} />
                  </span>
                )}
              </div>
              <p className="text-xs text-gray-600 dark:text-gray-400 mt-1 leading-relaxed">
                {presetDescription(presetId, storeType)}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export const EmployeesSettings: React.FC<EmployeesSettingsProps> = ({
  storeId,
  storeName,
  storeType,
}) => {
  const { emailVerified } = useAuth();
  const [members, setMembers] = useState<StoreMemberRecord[]>([]);
  const [revokedMembers, setRevokedMembers] = useState<StoreMemberRecord[]>([]);
  const [invites, setInvites] = useState<StoreInviteRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Formulář nové pozvánky
  const [email, setEmail] = useState('');
  const [note, setNote] = useState('');
  const [permissions, setPermissions] = useState<StorePermissions>(() => clonePresetPermissions('employee', storeType));
  const [showGranular, setShowGranular] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState('');
  const [showVerifyModal, setShowVerifyModal] = useState(false);
  const [lastCreatedLink, setLastCreatedLink] = useState<{
    email: string;
    url: string;
    emailSent: boolean;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const linkCardRef = useRef<HTMLDivElement | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);

  // Editace existujícího zaměstnance
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editPermissions, setEditPermissions] = useState<StorePermissions | null>(null);
  const [editNote, setEditNote] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState('');
  const [saveSuccess, setSaveSuccess] = useState('');

  // Potvrzení odebrání a akce u pozvánek
  const [confirmRevokeUid, setConfirmRevokeUid] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');
  const [showRevoked, setShowRevoked] = useState(false);

  const visibleCount = visiblePermissionMeta(storeType).length;

  useEffect(() => {
    setLastCreatedLink(null);
    setEditingUid(null);
    setEditPermissions(null);
    setConfirmRevokeUid(null);
    setFormError('');
    setActionError('');
    setSaveSuccess('');
    setPermissions(clonePresetPermissions('employee', storeType));
  }, [storeId, storeType]);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const data = await fetchStoreStaff(storeId);
      setMembers(data.members);
      setRevokedMembers(data.revokedMembers);
      setInvites(data.invites);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Nepodařilo se načíst zaměstnance.');
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setActionError('');
    const trimmed = email.trim().toLowerCase();
    if (!trimmed) {
      setFormError('Zadejte e-mail zaměstnance.');
      return;
    }
    if (!hasAnyPermission(permissions, { storeType })) {
      setFormError('Vyberte alespoň jedno oprávnění.');
      return;
    }

    setSubmitting(true);
    try {
      const sanitized = sanitizePermissionsForStoreType(permissions, storeType);
      const detected = detectPreset(sanitized, { storeType });
      const res = await sendStoreInvite({
        storeId,
        email: trimmed,
        preset: detected === 'custom' ? undefined : detected,
        permissions: sanitized,
        note: note.trim() || undefined,
      });
      setLastCreatedLink({ email: res.invite.email, url: res.inviteUrl, emailSent: res.emailSent });
      setCopiedLink(false);
      setEmail('');
      setNote('');
      await load();
    } catch (err) {
      if (err instanceof EmployeeApiError && err.code === 'email_unverified') {
        setShowVerifyModal(true);
      }
      setFormError(err instanceof Error ? err.message : 'Pozvánku se nepodařilo odeslat.');
    } finally {
      setSubmitting(false);
    }
  };

  const copyInviteUrl = async () => {
    if (!lastCreatedLink) return;
    let copied = false;
    try {
      await navigator.clipboard.writeText(lastCreatedLink.url);
      copied = true;
    } catch {
      const input = linkInputRef.current;
      if (input) {
        input.focus();
        input.select();
        copied = document.execCommand('copy');
      }
    }
    if (copied) {
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  const startEditMember = (member: StoreMemberRecord) => {
    setEditingUid(member.uid);
    setEditPermissions(sanitizePermissionsForStoreType(member.permissions, storeType));
    setEditNote(member.note ?? '');
    setEditError('');
    setSaveSuccess('');
    setConfirmRevokeUid(null);
  };

  const saveEditMember = async () => {
    if (!editingUid || !editPermissions) return;
    const sanitized = sanitizePermissionsForStoreType(editPermissions, storeType);
    if (!hasAnyPermission(sanitized, { storeType })) {
      setEditError('Zaměstnanec musí mít alespoň jedno oprávnění. Pokud chcete přístup odebrat, použijte tlačítko Odebrat přístup.');
      return;
    }
    setSavingEdit(true);
    setEditError('');
    try {
      const targetMember = members.find((m) => m.uid === editingUid);
      const detected = detectPreset(sanitized, { storeType });
      await updateMemberRequest(editingUid, {
        storeId,
        preset: detected === 'custom' ? undefined : detected,
        permissions: sanitized,
        note: editNote.trim() || null,
      });
      setEditingUid(null);
      setEditPermissions(null);
      setSaveSuccess(`Oprávnění pro ${targetMember?.displayName || targetMember?.email || 'zaměstnance'} byla uložena.`);
      await load();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Změny se nepodařilo uložit.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRevokeMember = async (memberUid: string) => {
    setBusyId(memberUid);
    setActionError('');
    try {
      await revokeMemberRequest(memberUid, storeId);
      setConfirmRevokeUid(null);
      if (editingUid === memberUid) setEditingUid(null);
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Nepodařilo se odebrat přístup.');
    } finally {
      setBusyId(null);
    }
  };

  const handleResendInvite = async (invite: StoreInviteRecord) => {
    setBusyId(invite.inviteId);
    setActionError('');
    try {
      const res = await resendInviteRequest(invite.inviteId, storeId);
      setLastCreatedLink({ email: res.invite.email, url: res.inviteUrl, emailSent: res.emailSent });
      setCopiedLink(false);
      await load();
      requestAnimationFrame(() => {
        linkCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Pozvánku se nepodařilo znovu odeslat.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancelInvite = async (inviteId: string) => {
    setBusyId(inviteId);
    setActionError('');
    try {
      await cancelInviteRequest(inviteId, storeId);
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Pozvánku se nepodařilo zrušit.');
    } finally {
      setBusyId(null);
    }
  };

  const reinviteFromRevoked = (member: StoreMemberRecord) => {
    const sanitized = sanitizePermissionsForStoreType(member.permissions, storeType);
    setEmail(member.email);
    setNote(member.note ?? '');
    setPermissions(sanitized);
    setShowGranular(detectPreset(sanitized, { storeType }) === 'custom');
    setFormError('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-6">
      {/* Pozvat zaměstnance */}
      <section className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-5 sm:p-6">
        <div className="flex items-start mb-5">
          <div className="w-10 h-10 shrink-0 bg-brand-50 dark:bg-brand-900/20 rounded-lg flex items-center justify-center mr-4">
            <UserPlus className="h-5 w-5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-gray-900 dark:text-white">
              {storeName ? `Pozvat zaměstnance do prodejny „${storeName}“` : 'Pozvat zaměstnance do této prodejny'}
            </h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-0.5">
              Pozvánka platí jen pro tuto prodejnu a vybraná oprávnění. Zaměstnanec nepotřebuje vlastní předplatné.
            </p>
          </div>
        </div>

        {!emailVerified && (
          <div className="mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-sm text-amber-900 dark:text-amber-200">
            <span>Pro odeslání pozvánky zaměstnancům nejprve ověřte svůj e-mail.</span>
            <button
              type="button"
              onClick={() => setShowVerifyModal(true)}
              className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-medium shrink-0 self-start sm:self-auto"
            >
              Ověřit e-mail
            </button>
          </div>
        )}

        <form onSubmit={handleInviteSubmit} className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="emp-invite-email" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                E-mail zaměstnance
              </label>
              <input
                id="emp-invite-email"
                type="email"
                required
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setFormError('');
                }}
                placeholder="jana.novakova@email.cz"
                disabled={submitting}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="emp-invite-note" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Poznámka / směna <span className="text-gray-400 font-normal">(nepovinné)</span>
              </label>
              <input
                id="emp-invite-note"
                type="text"
                maxLength={80}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Např. Ranní směna, Externí účetní"
                disabled={submitting}
                className={inputClass}
              />
            </div>
          </div>

          <PresetPicker
            permissions={permissions}
            onSelectPreset={(p) => setPermissions(clonePresetPermissions(p, storeType))}
            storeType={storeType}
            disabled={submitting}
          />

          <div className="border border-gray-200 dark:border-gray-700 rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setShowGranular((v) => !v)}
              aria-expanded={showGranular}
              className="w-full flex items-center justify-between px-4 py-3 bg-gray-50 dark:bg-gray-700/40 text-sm font-medium text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700/70 transition-colors"
            >
              <span className="inline-flex items-center gap-2">
                <Sliders className="h-4 w-4 text-brand-600 dark:text-brand-400" />
                Podrobná oprávnění ({enabledPermissionLabels(permissions, { storeType }).length} z {visibleCount})
              </span>
              {showGranular ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
            </button>
            {showGranular && (
              <div className="p-4 border-t border-gray-200 dark:border-gray-700">
                <PermissionMatrix
                  permissions={permissions}
                  onChange={setPermissions}
                  storeType={storeType}
                  disabled={submitting}
                />
              </div>
            )}
          </div>

          {formError && (
            <div role="alert" className="flex items-start gap-2 p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-700 dark:text-red-300">
              <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{formError}</span>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium disabled:opacity-50 transition-colors"
            >
              <Mail className="h-4 w-4" />
              {submitting ? 'Odesílám pozvánku…' : 'Odeslat pozvánku'}
            </button>
          </div>
        </form>

        {lastCreatedLink && (
          <div
            ref={linkCardRef}
            className="mt-5 p-4 rounded-xl bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 space-y-2.5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="text-sm text-green-900 dark:text-green-100">
                <strong>
                  {lastCreatedLink.emailSent
                    ? `Pozvánka byla odeslána na ${lastCreatedLink.email}.`
                    : `Pozvánka pro ${lastCreatedLink.email} byla vytvořena (e-mail se nepodařilo odeslat).`}
                </strong>
                <p className="text-xs text-green-800 dark:text-green-200 mt-0.5">
                  Odkaz níže je jednorázový a z bezpečnostních důvodů se zobrazuje jen teď. Můžete ho zaměstnanci také poslat přímo.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLastCreatedLink(null)}
                className="text-xs text-green-700 dark:text-green-300 hover:underline shrink-0"
              >
                Skrýt
              </button>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                ref={linkInputRef}
                type="text"
                readOnly
                value={lastCreatedLink.url}
                aria-label="Odkaz pozvánky"
                onFocus={(e) => e.currentTarget.select()}
                className="flex-1 px-3 py-2 rounded-lg text-xs font-mono bg-white dark:bg-gray-800 border border-green-300 dark:border-green-700 text-gray-800 dark:text-gray-200"
              />
              <button
                type="button"
                onClick={copyInviteUrl}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-green-700 hover:bg-green-800 text-white text-xs font-medium shrink-0 transition-colors"
              >
                {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedLink ? 'Zkopírováno' : 'Zkopírovat odkaz'}
              </button>
            </div>
          </div>
        )}
      </section>

      {actionError && (
        <div role="alert" className="flex items-start gap-2 p-3.5 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-sm text-red-700 dark:text-red-300">
          <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{actionError}</span>
        </div>
      )}

      {saveSuccess && (
        <div role="status" className="flex items-center justify-between gap-2 p-3.5 rounded-xl bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 text-sm text-green-800 dark:text-green-200">
          <span className="inline-flex items-center gap-2">
            <Check className="h-4 w-4 shrink-0" />
            {saveSuccess}
          </span>
          <button
            type="button"
            onClick={() => setSaveSuccess('')}
            className="text-xs text-green-700 dark:text-green-300 hover:underline shrink-0"
          >
            Skrýt
          </button>
        </div>
      )}

      {/* Aktivní zaměstnanci */}
      <section className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-5 sm:p-6">
        <div className="flex items-start justify-between gap-3 mb-4">
          <div className="flex items-start">
            <div className="w-10 h-10 shrink-0 bg-brand-50 dark:bg-brand-900/20 rounded-lg flex items-center justify-center mr-4">
              <Users className="h-5 w-5 text-brand-600 dark:text-brand-400" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                Aktivní zaměstnanci ({members.length})
              </h3>
              <p className="text-sm text-gray-600 dark:text-gray-400 mt-0.5">
                Změny oprávnění i odebrání přístupu platí okamžitě v aplikaci i v databázi.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            aria-label="Obnovit seznam zaměstnanců"
            className="p-2 rounded-lg text-gray-500 hover:text-gray-800 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {loading ? (
          <div className="space-y-3 animate-pulse">
            <div className="h-16 rounded-lg bg-gray-100 dark:bg-gray-700/60" />
            <div className="h-16 rounded-lg bg-gray-100 dark:bg-gray-700/60" />
          </div>
        ) : loadError ? (
          <div role="alert" className="text-sm text-red-600 dark:text-red-400 space-y-2">
            <p>{loadError}</p>
            <button type="button" onClick={() => void load()} className="text-brand-600 underline text-sm">
              Zkusit znovu
            </button>
          </div>
        ) : members.length === 0 ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">
            Tato prodejna zatím nemá žádné aktivní zaměstnance.
          </p>
        ) : (
          <div className="space-y-3">
            {members.map((member) => {
              const isEditing = editingUid === member.uid && editPermissions !== null;
              const isConfirmingRevoke = confirmRevokeUid === member.uid;
              const permLabels = enabledPermissionLabels(member.permissions, { storeType });

              return (
                <div
                  key={member.uid}
                  className="rounded-xl border border-gray-200 dark:border-gray-700 p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-gray-900 dark:text-white truncate">
                          {member.displayName || member.email}
                        </span>
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300">
                          <Shield className="h-3 w-3" />
                          {ROLE_LABELS[member.preset]}
                        </span>
                        {member.note && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300">
                            {member.note}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                        {member.displayName ? `${member.email} · ` : ''}
                        Připojeno {formatDate(member.acceptedAt)}
                      </p>
                      <p className="text-xs text-gray-600 dark:text-gray-300 mt-1.5 line-clamp-2">
                        {permLabels.join(' · ')}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => (isEditing ? setEditingUid(null) : startEditMember(member))}
                        disabled={busyId === member.uid}
                        className="px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
                      >
                        {isEditing ? 'Zavřít úpravy' : 'Upravit oprávnění'}
                      </button>
                      {!isConfirmingRevoke ? (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmRevokeUid(member.uid);
                            setEditingUid(null);
                          }}
                          disabled={busyId === member.uid}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                        >
                          Odebrat přístup
                        </button>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleRevokeMember(member.uid)}
                            disabled={busyId === member.uid}
                            className="px-3 py-1.5 rounded-lg text-xs font-medium bg-red-600 hover:bg-red-700 text-white disabled:opacity-50"
                          >
                            {busyId === member.uid ? 'Odebírám…' : 'Potvrdit odebrání'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeUid(null)}
                            disabled={busyId === member.uid}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700"
                          >
                            Zrušit
                          </button>
                        </div>
                      )}
                    </div>
                  </div>

                  {isEditing && editPermissions && (
                    <div className="pt-4 border-t border-gray-200 dark:border-gray-700 space-y-4">
                      <div>
                        <label htmlFor={`note-${member.uid}`} className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                          Poznámka / směna
                        </label>
                        <input
                          id={`note-${member.uid}`}
                          type="text"
                          maxLength={80}
                          value={editNote}
                          onChange={(e) => setEditNote(e.target.value)}
                          disabled={savingEdit}
                          placeholder="Např. Ranní směna"
                          className={inputClass}
                        />
                      </div>
                      <PresetPicker
                        permissions={editPermissions}
                        onSelectPreset={(p) => setEditPermissions(clonePresetPermissions(p, storeType))}
                        storeType={storeType}
                        disabled={savingEdit}
                      />
                      <PermissionMatrix
                        permissions={editPermissions}
                        onChange={setEditPermissions}
                        storeType={storeType}
                        disabled={savingEdit}
                      />
                      {editError && (
                        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                          {editError}
                        </p>
                      )}
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingUid(null)}
                          disabled={savingEdit}
                          className="px-3.5 py-2 rounded-lg text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600"
                        >
                          Zrušit
                        </button>
                        <button
                          type="button"
                          onClick={() => void saveEditMember()}
                          disabled={savingEdit}
                          className="px-4 py-2 rounded-lg text-sm font-medium bg-brand-600 hover:bg-brand-700 text-white disabled:opacity-50"
                        >
                          {savingEdit ? 'Ukládám…' : 'Uložit oprávnění'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Čekající pozvánky */}
      {invites.length > 0 && (
        <section className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 p-5 sm:p-6">
          <div className="flex items-start mb-4">
            <div className="w-10 h-10 shrink-0 bg-amber-50 dark:bg-amber-900/20 rounded-lg flex items-center justify-center mr-4">
              <Clock className="h-5 w-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                Čekající pozvánky ({invites.length})
              </h3>
              <p className="text-sm text-gray-600 dark:text-gray-400 mt-0.5">
                Pozvánky čekající na přijetí zaměstnancem. Znovuodeslání vygeneruje nový odkaz a starý zneplatní.
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            {invites.map((inv) => (
              <div
                key={inv.inviteId}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3.5 rounded-xl bg-gray-50 dark:bg-gray-700/40 border border-gray-200 dark:border-gray-700"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-gray-900 dark:text-white truncate">
                      {inv.email}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                      {ROLE_LABELS[inv.preset]}
                    </span>
                    {inv.note && (
                      <span className="text-xs text-gray-500 dark:text-gray-400">· {inv.note}</span>
                    )}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    Platí do {formatDate(inv.expiresAt)}
                  </p>
                  <p className="text-xs text-gray-600 dark:text-gray-300 mt-1 line-clamp-2">
                    {enabledPermissionLabels(inv.permissions, { storeType }).join(' · ')}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleResendInvite(inv)}
                    disabled={busyId === inv.inviteId}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 hover:bg-white dark:hover:bg-gray-700 disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${busyId === inv.inviteId ? 'animate-spin' : ''}`} />
                    Poslat znovu
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCancelInvite(inv.inviteId)}
                    disabled={busyId === inv.inviteId}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Zrušit
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Odebraní zaměstnanci */}
      {revokedMembers.length > 0 && (
        <section className="bg-white dark:bg-gray-800 rounded-xl shadow-sm border border-gray-200 dark:border-gray-700 overflow-hidden">
          <button
            type="button"
            onClick={() => setShowRevoked((v) => !v)}
            aria-expanded={showRevoked}
            className="w-full flex items-center justify-between p-5 text-left hover:bg-gray-50 dark:hover:bg-gray-700/30 transition-colors"
          >
            <div className="flex items-center gap-3">
              <UserX className="h-5 w-5 text-gray-400" />
              <span className="text-sm font-medium text-gray-700 dark:text-gray-300">
                Odebraní zaměstnanci ({revokedMembers.length})
              </span>
            </div>
            {showRevoked ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
          </button>
          {showRevoked && (
            <div className="px-5 pb-5 space-y-2 border-t border-gray-200 dark:border-gray-700 pt-4">
              {revokedMembers.map((m) => (
                <div
                  key={m.uid}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-lg bg-gray-50 dark:bg-gray-700/40"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-gray-700 dark:text-gray-300 truncate">
                      {m.displayName || m.email}
                      {m.displayName && <span className="text-gray-400 font-normal"> ({m.email})</span>}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Odebráno {formatDate(m.revokedAt)} · původní role: {ROLE_LABELS[m.preset]}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => reinviteFromRevoked(m)}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium text-brand-600 dark:text-brand-400 hover:bg-brand-50 dark:hover:bg-brand-900/20 shrink-0"
                  >
                    Znovu pozvat
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
      {showVerifyModal && (
        <VerifyEmail
          onClose={() => setShowVerifyModal(false)}
          onVerified={() => {
            setShowVerifyModal(false);
            setFormError('');
          }}
        />
      )}
    </div>
  );
};
