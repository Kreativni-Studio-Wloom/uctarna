'use client';

import React, { useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { signInWithEmailAndPassword, createUserWithEmailAndPassword } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { motion } from 'framer-motion';
import { Eye, EyeOff, Mail, Lock, UserPlus, LogIn, Building2 } from 'lucide-react';
import Link from 'next/link';
import { isValidIco, LEGAL_LINKS } from '@/lib/legal';
import { submitConsent } from '@/lib/consentClient';

interface LoginFormProps {
  onSuccess: () => void;
}

export const LoginForm: React.FC<LoginFormProps> = ({ onSuccess }) => {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { rememberAccountSession } = useAuth();
  const [isLogin, setIsLogin] = useState(!searchParams.has('registrace'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [ico, setIco] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [rememberDevice, setRememberDevice] = useState(true);

  // Předvyplnit email z URL parametru, pokud je k dispozici
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const preset = params.get('email');
    if (preset) setEmail(preset);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const normalizedIco = ico.replace(/\s/g, '');
    if (!isLogin) {
      if (!isValidIco(normalizedIco)) {
        setError('Zadejte platné IČO (8 číslic). Účtárna je určena jen podnikatelům.');
        return;
      }
      if (!acceptedTerms) {
        setError('Pro vytvoření účtu potvrďte, že jste podnikatel a souhlasíte s Podmínkami užívání.');
        return;
      }
    }

    setLoading(true);
    try {
      if (isLogin) {
        await signInWithEmailAndPassword(auth, email, password);
      } else {
        await createUserWithEmailAndPassword(auth, email, password);
        // Záznam souhlasu; když selže (např. ARES), TermsGate v Dashboardu si ho vyžádá znovu.
        await submitConsent(normalizedIco, 'registration').catch((e) => console.error('Souhlas s podmínkami:', e));
      }
      if (rememberDevice) rememberAccountSession(email, password);

      const redirect = searchParams.get('redirect');
      if (redirect?.startsWith('/store/')) {
        router.replace(redirect);
      } else {
        onSuccess();
      }
    } catch (error: any) {
      setError(error.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5 }}
      className="w-full max-w-md mx-auto"
    >
      <div className="bg-white dark:bg-gray-800 rounded-2xl shadow-xl p-8 border border-gray-200 dark:border-gray-700">
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">
            Účtárna
          </h1>
          <p className="text-gray-600 dark:text-gray-400">
            {isLogin ? 'Přihlaste se do vašeho účtu' : 'Vytvořte nový účet'}
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-6">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Email
            </label>
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-5 w-5" />
              <input
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                className="w-full pl-10 pr-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white transition-all duration-200"
                placeholder="vas@email.cz"
              />
            </div>
          </div>

          <div>
            <label htmlFor="password" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Heslo
            </label>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-5 w-5" />
              <input
                id="password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full pl-10 pr-12 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white transition-all duration-200"
                placeholder="••••••••"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition-colors"
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
          </div>

          {!isLogin && (
            <div>
              <label htmlFor="ico" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                IČO
              </label>
              <div className="relative">
                <Building2 className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 h-5 w-5" />
                <input
                  id="ico"
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={10}
                  value={ico}
                  onChange={(e) => setIco(e.target.value.replace(/[^\d\s]/g, ''))}
                  required
                  aria-describedby="ico-help"
                  className="w-full pl-10 pr-4 py-3 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-brand-500 focus:border-transparent bg-white dark:bg-gray-700 text-gray-900 dark:text-white transition-all duration-200"
                  placeholder="12345678"
                />
              </div>
              <p id="ico-help" className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                Účtárna je určena jen podnikatelům. IČO ověříme v registru ARES.
              </p>
            </div>
          )}

          <div className="space-y-3">
            {!isLogin && (
              <label className="flex items-start gap-3 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  required
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 dark:border-gray-600 text-brand-600 focus:ring-brand-500"
                />
                <span>
                  Jsem podnikatel a souhlasím s{' '}
                  <Link href={LEGAL_LINKS.terms} target="_blank" className="text-brand-600 dark:text-brand-400 underline underline-offset-2">
                    Podmínkami užívání
                  </Link>{' '}
                  včetně{' '}
                  <Link href={LEGAL_LINKS.dpa} target="_blank" className="text-brand-600 dark:text-brand-400 underline underline-offset-2">
                    Zpracovatelské smlouvy
                  </Link>
                  .
                </span>
              </label>
            )}
            <label className="flex items-start gap-3 text-sm text-gray-700 dark:text-gray-300 cursor-pointer">
              <input
                type="checkbox"
                checked={rememberDevice}
                onChange={(e) => setRememberDevice(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-gray-300 dark:border-gray-600 text-brand-600 focus:ring-brand-500"
              />
              <span>
                Zapamatovat pro rychlé přepínání účtů na tomto zařízení
                <span className="block text-xs text-gray-500 dark:text-gray-400">
                  Přihlašovací údaje se uloží jen v tomto prohlížeči. Nepoužívejte na cizím zařízení.
                </span>
              </span>
            </label>
            {!isLogin && (
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Jak zpracováváme osobní údaje, popisují{' '}
                <Link href={LEGAL_LINKS.privacy} target="_blank" className="text-brand-600 dark:text-brand-400 underline underline-offset-2">
                  Zásady ochrany osobních údajů
                </Link>
                .
              </p>
            )}
          </div>

          {error && (
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-3 text-red-700 dark:text-red-400 text-sm"
            >
              {error}
            </motion.div>
          )}

          <motion.button
            whileHover={{ scale: 1.02 }}
            whileTap={{ scale: 0.98 }}
            type="submit"
            disabled={loading}
            className="w-full bg-gradient-to-r from-brand-500 to-brand-700 text-white py-3 px-6 rounded-lg font-medium hover:from-brand-600 hover:to-brand-800 focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2 disabled:opacity-50 disabled:cursor-not-allowed transition-all duration-200 shadow-brand-lg"
          >
            {loading ? (
              <div className="flex items-center justify-center">
                <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white mr-2"></div>
                {isLogin ? 'Přihlašuji…' : 'Vytvářím…'}
              </div>
            ) : (
              <div className="flex items-center justify-center">
                {isLogin ? <LogIn className="h-5 w-5 mr-2" /> : <UserPlus className="h-5 w-5 mr-2" />}
                {isLogin ? 'Přihlásit se' : 'Vytvořit účet'}
              </div>
            )}
          </motion.button>
        </form>

        <div className="mt-6 text-center">
          <button
            onClick={() => {
              setIsLogin(!isLogin);
              setError('');
            }}
            className="text-brand-600 dark:text-brand-400 hover:text-brand-700 dark:hover:text-brand-300 font-medium transition-colors"
          >
            {isLogin ? 'Nemáte účet? Vytvořte si ho' : 'Máte účet? Přihlaste se'}
          </button>
        </div>
      </div>
      {/* Zákazníci obchodů sem občas zabloudí; věrnostní karta má vlastní přihlášení. */}
      <p className="mt-5 text-center text-sm text-gray-600 dark:text-gray-400">
        Tady se přihlašují obchodníci. Hledáte svou věrnostní kartu?{' '}
        <a href={process.env.NODE_ENV === 'production' ? 'https://vernostni.uctarna.eu/prihlaseni' : '/vernostni/prihlaseni'} className="font-medium text-brand-600 dark:text-brand-400 underline underline-offset-2">
          Přihlášení zákazníků
        </a>
      </p>
    </motion.div>
  );
};
