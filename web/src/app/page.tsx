'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/store';

export default function Home() {
  const router = useRouter();
  const { isAuthenticated, user } = useAuthStore();

  useEffect(() => {
    if (!isAuthenticated) {
      router.replace('/login');
    } else {
      if (user?.role === 'managing_director' || user?.role === 'developer') {
        router.replace('/executive-summary');
      } else if (user?.role === 'team_leader' || user?.role === 'manager') {
        router.replace('/approvals');
      } else if (user?.role === 'accounts') {
        router.replace('/accounts');
      } else {
        router.replace('/dashboard');
      }
    }
  }, [isAuthenticated, user, router]);

  return (
    <div className="flex h-screen items-center justify-center">
      <div className="animate-spin h-8 w-8 border-4 border-primary border-t-transparent rounded-full"></div>
    </div>
  );
}
