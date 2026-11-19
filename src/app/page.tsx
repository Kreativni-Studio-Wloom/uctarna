'use client';

import dynamic from 'next/dynamic';
import { useAuth } from '@/contexts/AuthContext';
import { LoginForm } from '@/components/auth/LoginForm';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { motion } from 'framer-motion';
import { Loader2 } from 'lucide-react';

const Dashboard = dynamic(
  () => import('@/components/dashboard/Dashboard').then((m) => ({ default: m.Dashboard })),
  {
    loading: () => (
      <div className="min-h-screen flex items-center justify-center">
        <Loader2 className="h-10 w-10 text-brand-600 animate-spin" />
      </div>
    ),
  }
);

export default function Home() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800">
        <motion.div
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          className="text-center"
        >
          <Loader2 className="h-12 w-12 text-brand-600 animate-spin mx-auto mb-4" />
          <h2 className="text-xl font-semibold text-gray-700 dark:text-gray-300">
            Načítání Účtárny...
          </h2>
        </motion.div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen flex flex-col bg-gray-50 dark:bg-gradient-to-br dark:from-gray-900 dark:to-gray-800 p-4">
        <div className="flex-1 flex items-center justify-center py-6">
          <LoginForm onSuccess={() => {}} />
        </div>
        <LegalFooter className="pb-2" />
      </div>
    );
  }

  return <Dashboard />;
}
