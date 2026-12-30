'use client';
import { Billing } from '@/components/Billing';

import { hasLoginIntent } from '@/lib/site';
import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useAuth } from '@/contexts/AuthContext';
import { VerifyEmail } from '@/components/auth/VerifyEmail';
import { LoginForm } from '@/components/auth/LoginForm';
import { LegalFooter } from '@/components/legal/LegalFooter';
import { DashboardSkeleton } from '@/components/ui/Skeleton';

const Dashboard = dynamic(
  () => import('@/components/dashboard/Dashboard').then((m) => ({ default: m.Dashboard })),
  { loading: () => <DashboardSkeleton /> }
);

export default function Home() {
  const { user, loading, verificationRequired } = useAuth();

  useEffect(() => {
    if (loading || location.hostname !== 'app.uctarna.eu') return;
    const params = new URLSearchParams(location.search);
    if (user && (params.has('login') || params.has('registrace'))) {
      window.history.replaceState(window.history.state, '', '/');
    } else if (!user && !hasLoginIntent(params)) {
      location.replace('https://uctarna.eu/predstaveni');
    }
  }, [loading, user]);

  if (loading) {
    return <DashboardSkeleton />;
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

  if (verificationRequired) return <VerifyEmail key={user.uid} />;

  return <Billing key={user.uid}><Dashboard /></Billing>;
}
