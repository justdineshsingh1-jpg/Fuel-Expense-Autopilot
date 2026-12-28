'use client';

import React, { useEffect, useState } from 'react';
import { Sidebar } from '@/components/layout/Sidebar';
import { TopBar } from '@/components/layout/TopBar';
import { AutoBackupBanner } from '@/components/admin/AutoBackupBanner';
import { useAuthStore } from '@/lib/store';
import { useRouter, usePathname } from 'next/navigation';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

const TEAM_LEADER_ALLOWED_PATHS = [
  '/approvals',
  '/tracking',
  '/executive-summary',
  '/dashboard',
  '/flags',
  '/help',
];

function isTeamLeaderAllowed(pathname: string): boolean {
  return TEAM_LEADER_ALLOWED_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`)
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { isAuthenticated, user } = useAuthStore();
  const router = useRouter();
  const pathname = usePathname();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (mounted && !isAuthenticated) {
      router.replace('/login');
      return;
    }
    if (mounted && isAuthenticated && user?.role === 'team_leader' && pathname && !isTeamLeaderAllowed(pathname)) {
      router.replace('/approvals');
    }
  }, [mounted, isAuthenticated, user?.role, pathname, router]);

  if (!mounted || !isAuthenticated || !user) {
    return <LoadingSpinner className="h-screen" />;
  }

  if (user.role === 'team_leader' && pathname && !isTeamLeaderAllowed(pathname)) {
    return <LoadingSpinner className="h-screen" />;
  }

  return (
    <div className="flex h-screen overflow-hidden bg-gray-50">
      <Sidebar />
      <div className="flex flex-1 flex-col overflow-hidden">
        <TopBar />
        <AutoBackupBanner />
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}