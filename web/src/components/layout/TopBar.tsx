'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Menu, Bell, LogOut, WifiOff, PowerOff, Wifi, CheckCheck, FileSpreadsheet, MapPin, HelpCircle } from 'lucide-react';
import { useAuthStore, useUIStore } from '@/lib/store';
import { useRouter } from 'next/navigation';
import toast from 'react-hot-toast';

interface AgentAlert {
  id: string;
  user_id: string;
  employee_name: string;
  employee_code: string;
  event_type: 'app_closed' | 'agent_offline' | 'agent_online';
  message: string;
  timestamp: string;
  read: boolean;
  isLive?: boolean;
}

export function TopBar() {
  const { toggleSidebar } = useUIStore();
  const { logout, user } = useAuthStore();
  const router = useRouter();

  const [alerts, setAlerts] = useState<AgentAlert[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const seenAlertIdsRef = useRef<Set<string>>(new Set());
  const dismissedLiveIdsRef = useRef<Set<string>>(new Set());
  const isInitialLoadRef = useRef(true);

  const handleLogout = () => {
    logout();
    router.push('/login');
  };

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    if (!user || user.role === 'field_agent') return;

    const fetchAlerts = async () => {
      try {
        const qs = new URLSearchParams();
        if (user?.id) qs.set('viewerId', user.id);
        if (user?.role) qs.set('viewerRole', user.role);
        const res = await fetch(`/api/agent-alerts?${qs.toString()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const rawList: AgentAlert[] = Array.isArray(data.alerts) ? data.alerts : [];
        const list = rawList.map((a) =>
          a.isLive && dismissedLiveIdsRef.current.has(a.id) ? { ...a, read: true } : a
        );

        // Show live popup toast for newly arrived unread app_closed / agent_offline events
        if (!isInitialLoadRef.current) {
          for (const item of list) {
            if (!item.read && !seenAlertIdsRef.current.has(item.id)) {
              if (item.event_type === 'app_closed' || item.event_type === 'agent_offline') {
                toast.error(item.message, { duration: 6000 });
              }
            }
          }
        }
        isInitialLoadRef.current = false;
        list.forEach((a) => seenAlertIdsRef.current.add(a.id));

        setAlerts(list);
        setUnreadCount(list.filter((a) => !a.read).length);
      } catch (_) {}
    };

    fetchAlerts();
    const interval = setInterval(fetchAlerts, 25000);
    return () => clearInterval(interval);
  }, [user]);

  const markAllRead = async () => {
    alerts.forEach((a) => {
      if (a.isLive) dismissedLiveIdsRef.current.add(a.id);
    });
    setAlerts((prev) => prev.map((a) => ({ ...a, read: true })));
    setUnreadCount(0);
    try {
      await fetch('/api/agent-alerts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          markAllRead: true,
          viewerId: user?.id,
          viewerRole: user?.role,
        }),
      });
    } catch (_) {}
  };

  const formatTime = (iso: string) => {
    try {
      const d = new Date(iso);
      return d.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  return (
    <header className="sticky top-0 z-[1100] flex h-16 shrink-0 items-center gap-x-4 border-b border-gray-200 bg-white px-4 shadow-sm sm:gap-x-6 sm:px-6 lg:px-8">
      <button
        type="button"
        className="-m-2.5 p-2.5 text-gray-700 hover:bg-gray-100 rounded-md transition-colors"
        onClick={toggleSidebar}
      >
        <span className="sr-only">Open sidebar</span>
        <Menu className="h-6 w-6" aria-hidden="true" />
      </button>

      <div className="flex flex-1 gap-x-4 self-stretch lg:gap-x-6">
        <div className="flex flex-1 items-center">
          <h1 className="text-lg font-semibold text-gray-900 hidden sm:block">
            {user ? `${user.department} Portal` : 'Portal'}
          </h1>
        </div>
        <div className="flex items-center gap-x-3 lg:gap-x-4">
          {user && user.role !== 'field_agent' && (
            <>
              <Link
                href="/tracking"
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-50 border border-blue-200 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition-colors"
              >
                <MapPin className="h-4 w-4 text-blue-600" />
                <span className="hidden md:inline">Live Location</span>
                <span className="md:hidden">Live</span>
              </Link>
              {user.role !== 'team_leader' && (
                <Link
                  href="/accounts/export"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 transition-colors"
                >
                  <FileSpreadsheet className="h-4 w-4 text-emerald-600" />
                  <span className="hidden md:inline">Billing Excel (.xlsx)</span>
                  <span className="md:hidden">Excel</span>
                </Link>
              )}
              <Link
                href="/help"
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 transition-colors"
              >
                <HelpCircle className="h-4 w-4 text-indigo-600" />
                <span className="hidden md:inline">Help</span>
              </Link>
            </>
          )}
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setDropdownOpen((o) => !o)}
              className="-m-2.5 p-2.5 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-full relative transition-colors"
              aria-label="View agent notifications"
            >
              <Bell className="h-6 w-6" aria-hidden="true" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center ring-2 ring-white">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>

            {dropdownOpen && (
              <div className="absolute right-0 mt-2 w-80 sm:w-96 rounded-xl bg-white shadow-xl ring-1 ring-black/10 z-[1150] overflow-hidden">
                <div className="flex items-center justify-between px-4 py-3 border-b border-gray-100 bg-gray-50">
                  <div>
                    <h3 className="text-sm font-bold text-gray-900">Agent Status Alerts</h3>
                    <p className="text-xs text-gray-500">Offline & app-closure notifications</p>
                  </div>
                  {unreadCount > 0 && (
                    <button
                      onClick={markAllRead}
                      className="text-xs font-semibold text-blue-600 hover:text-blue-800 flex items-center gap-1"
                    >
                      <CheckCheck className="h-3.5 w-3.5" /> Mark read
                    </button>
                  )}
                </div>

                <div className="max-h-96 overflow-y-auto divide-y divide-gray-100">
                  {alerts.length === 0 ? (
                    <div className="p-6 text-center text-sm text-gray-500">
                      All active agents are online and tracking normally.
                    </div>
                  ) : (
                    alerts.map((alert) => {
                      const isClosed = alert.event_type === 'app_closed';
                      const isOnline = alert.event_type === 'agent_online';
                      return (
                        <div
                          key={alert.id}
                          className={`px-4 py-3 flex items-start gap-3 ${!alert.read ? 'bg-red-50/40' : 'bg-white'}`}
                        >
                          <div
                            className={`mt-0.5 p-1.5 rounded-lg shrink-0 ${
                              isClosed
                                ? 'bg-amber-100 text-amber-700'
                                : isOnline
                                  ? 'bg-green-100 text-green-700'
                                  : 'bg-red-100 text-red-700'
                            }`}
                          >
                            {isClosed ? (
                              <PowerOff className="h-4 w-4" />
                            ) : isOnline ? (
                              <Wifi className="h-4 w-4" />
                            ) : (
                              <WifiOff className="h-4 w-4" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-bold text-gray-900 truncate">
                                {alert.employee_name} {alert.employee_code ? `(${alert.employee_code})` : ''}
                              </p>
                              {alert.isLive && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-700 shrink-0">
                                  LIVE
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-gray-700 mt-0.5 leading-snug">{alert.message}</p>
                            <p className="text-[11px] text-gray-400 mt-1">{formatTime(alert.timestamp)}</p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="hidden lg:block lg:h-6 lg:w-px lg:bg-gray-200" aria-hidden="true" />

          <button
            onClick={handleLogout}
            className="flex items-center gap-2 text-sm font-medium text-gray-700 hover:text-red-600 transition-colors"
          >
            <LogOut className="h-5 w-5" />
            <span className="hidden sm:inline">Logout</span>
          </button>
        </div>
      </div>
    </header>
  );
}
