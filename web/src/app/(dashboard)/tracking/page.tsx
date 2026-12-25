'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  MapPin,
  RefreshCw,
  Navigation,
  ExternalLink,
  Clock,
  WifiOff,
  PowerOff,
  CheckCircle2,
  Loader2,
  Gauge,
  Calendar,
  UserCheck,
  Route as RouteIcon,
  IndianRupee,
  Bike,
  Maximize2,
  Minimize2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { cn, formatCurrency } from '@/lib/utils';
import { useAuthStore } from '@/lib/store';
import type { LiveMapAgent } from '@/components/ui/LiveTrackingMap';

const LiveTrackingMap = dynamic(() => import('@/components/ui/LiveTrackingMap'), {
  ssr: false,
  loading: () => (
    <div className="h-full w-full flex items-center justify-center bg-slate-50 text-slate-500 text-sm">
      <Loader2 className="h-5 w-5 animate-spin mr-2" /> Loading live GPS map...
    </div>
  ),
});

interface AgentDropdownOption {
  id: string;
  full_name: string;
  employee_code: string;
  role: string;
  reporting_to?: string | null;
  assigned_team_leader_ids?: string[];
  is_active?: boolean;
}

function getTodayIstIso(): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().substring(0, 10);
}

export default function AgentLocationDashboardPage() {
  const { user } = useAuthStore();
  const todayIso = getTodayIstIso();

  const [agentOptions, setAgentOptions] = useState<AgentDropdownOption[]>([]);
  const [teamLeaders, setTeamLeaders] = useState<AgentDropdownOption[]>([]);
  const [selectedTeamLeaderFilter, setSelectedTeamLeaderFilter] = useState<string>('ALL');
  const [selectedUserFilter, setSelectedUserFilter] = useState<string>('ALL');
  const [selectedDate, setSelectedDate] = useState<string>(todayIso);
  const [autoRefresh, setAutoRefresh] = useState<boolean>(true);

  const [agents, setAgents] = useState<LiveMapAgent[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [focusedUserId, setFocusedUserId] = useState<string | null>(null);
  const [focusTrigger, setFocusTrigger] = useState<number>(0);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<string>('');
  const [isFullScreen, setIsFullScreen] = useState<boolean>(false);
  const [fleetSearch, setFleetSearch] = useState<string>('');
  const focusedUserIdRef = useRef<string | null>(null);
  focusedUserIdRef.current = focusedUserId;

  useEffect(() => {
    if (!isFullScreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsFullScreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isFullScreen]);

  const isTodaySelected = selectedDate === todayIso;
  const isTeamLeaderViewer = user?.role === 'team_leader';
  const abortRef = useRef<AbortController | null>(null);

  const visibleAgentOptions = useMemo(() => {
    if (isTeamLeaderViewer || selectedTeamLeaderFilter === 'ALL') return agentOptions;
    return agentOptions.filter(
      (u) =>
        u.id === selectedTeamLeaderFilter ||
        u.reporting_to === selectedTeamLeaderFilter ||
        (Array.isArray(u.assigned_team_leader_ids) &&
          u.assigned_team_leader_ids.includes(selectedTeamLeaderFilter))
    );
  }, [agentOptions, isTeamLeaderViewer, selectedTeamLeaderFilter]);

  useEffect(() => {
    if (!user?.id) return;
    const qs = new URLSearchParams({
      viewerId: user.id,
      viewerRole: user.role,
    });
    fetch(`/api/users?${qs.toString()}`)
      .then((r) => r.json())
      .then((list) => {
        if (Array.isArray(list)) {
          const activeUsers = list
            .filter((u) => u.is_active !== false)
            .sort((a, b) => {
              const aRank = a.role === 'field_agent' ? 0 : 1;
              const bRank = b.role === 'field_agent' ? 0 : 1;
              if (aRank !== bRank) return aRank - bRank;
              return (a.full_name || '').localeCompare(b.full_name || '');
            });
          setAgentOptions(activeUsers);
          setTeamLeaders(activeUsers.filter((u) => u.role === 'team_leader' || u.role === 'manager'));
        }
      })
      .catch(() => {});
  }, [user?.id, user?.role]);

  const fetchTrackingData = useCallback(
    async (silent = false, overrideFocusId?: string | null) => {
      if (!user?.id) return;
      if (!silent) setLoading(true);
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        const focusId =
          selectedUserFilter !== 'ALL'
            ? selectedUserFilter
            : overrideFocusId ?? focusedUserIdRef.current ?? '';

        const qs = new URLSearchParams({
          date: selectedDate,
          userId: selectedUserFilter,
          viewerId: user.id,
          viewerRole: user.role,
        });
        if (focusId) qs.set('focusUserId', focusId);
        if (!isTeamLeaderViewer && selectedTeamLeaderFilter !== 'ALL') {
          qs.set('teamLeaderId', selectedTeamLeaderFilter);
        }
        const res = await fetch(`/api/live-tracking?${qs.toString()}`, {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (!res.ok) throw new Error('Failed to load agent location data');
        const data = await res.json();
        const list: LiveMapAgent[] = Array.isArray(data.agents) ? data.agents : [];
        setAgents(list);
        setLastRefreshedAt(
          new Date().toLocaleTimeString('en-IN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );

        if (selectedUserFilter !== 'ALL') {
          setFocusedUserId(list[0]?.userId || selectedUserFilter);
          setFocusTrigger((v) => v + 1);
        } else {
          setFocusedUserId((prev) => {
            if (prev && list.some((a) => a.userId === prev)) return prev;
            const firstLive = list.find((a) => a.isShiftActive && a.lat && a.lng);
            const firstCoord = list.find((a) => a.lat && a.lng);
            return firstLive?.userId || firstCoord?.userId || null;
          });
        }
      } catch (e: any) {
        if (e?.name === 'AbortError') return;
        if (!silent) toast.error(e.message || 'Location fetch failed');
      } finally {
        if (!silent && abortRef.current === controller) setLoading(false);
      }
    },
    [selectedDate, selectedUserFilter, selectedTeamLeaderFilter, isTeamLeaderViewer, user?.id, user?.role]
  );

  useEffect(() => {
    fetchTrackingData(false);
  }, [fetchTrackingData]);

  useEffect(() => {
    if (!autoRefresh || !isTodaySelected) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      fetchTrackingData(true);
    }, 15_000);
    return () => clearInterval(timer);
  }, [autoRefresh, isTodaySelected, fetchTrackingData]);

  const focusedAgent = useMemo(
    () => agents.find((a) => a.userId === focusedUserId) || agents[0] || null,
    [agents, focusedUserId]
  );

  const visibleFleetList = useMemo(() => {
    const q = fleetSearch.trim().toLowerCase();
    if (!q) return agents;
    return agents.filter(
      (a) =>
        a.employeeName.toLowerCase().includes(q) ||
        a.employeeCode.toLowerCase().includes(q) ||
        (a.address || '').toLowerCase().includes(q)
    );
  }, [agents, fleetSearch]);

  const handleSelectAgent = (userId: string) => {
    setFocusedUserId(userId);
    setFocusTrigger((v) => v + 1);
    const existing = agents.find((a) => a.userId === userId);
    if (!existing || existing.waypoints.length <= 2) {
      fetchTrackingData(true, userId);
    }
  };

  const formatClock = (iso: string | null) => {
    if (!iso) return '—';
    try {
      return new Date(iso).toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return '—';
    }
  };

  const formatAgo = (mins: number | null) => {
    if (mins === null) return 'No signal';
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const h = Math.floor(mins / 60);
    return `${h}h ${mins % 60}m ago`;
  };

  const renderStatusPill = (agent: LiveMapAgent, compact = false) => {
    if (agent.status === 'live') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 shrink-0">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-600 animate-pulse" />
          {compact ? 'LIVE' : 'LIVE GPS'}
        </span>
      );
    }
    if (agent.status === 'app_closed') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 shrink-0">
          <PowerOff className="h-2.5 w-2.5" />
          BG
        </span>
      );
    }
    if (agent.status === 'offline') {
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-rose-100 text-rose-800 shrink-0">
          <WifiOff className="h-2.5 w-2.5" />
          OFFLINE
        </span>
      );
    }
    if (agent.status === 'ended') {
      return (
        <span className="inline-flex items-center text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-800 shrink-0">
          ENDED
        </span>
      );
    }
    if (agent.lat && agent.lng) {
      return (
        <span className="inline-flex items-center text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-sky-100 text-sky-800 shrink-0">
          LOGGED IN
        </span>
      );
    }
    return (
      <span className="inline-flex items-center text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 shrink-0">
        NO SHIFT
      </span>
    );
  };

  const liveCount = agents.filter((a) => a.status === 'live').length;
  const closedCount = agents.filter((a) => a.status === 'app_closed').length;
  const offlineCount = agents.filter((a) => a.status === 'offline').length;

  return (
    <div className="flex flex-col gap-3 min-h-[calc(100vh-8.5rem)] lg:h-[calc(100vh-8.25rem)]">
      {/* Top Filter Dashboard Bar */}
      <div className="bg-white px-4 py-3 rounded-xl border border-gray-200 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-xl bg-blue-600 text-white flex items-center justify-center shrink-0">
            <MapPin className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-gray-900 leading-tight flex items-center gap-2">
              Agent Live Location &amp; Route Map
              {isTeamLeaderViewer && (
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                  Team Scope
                </span>
              )}
            </h1>
            <p className="text-xs text-gray-500">
              {isTeamLeaderViewer
                ? 'Viewing only executives assigned to your team.'
                : 'Select an Agent Name & Date to inspect live GPS movement or replay route.'}
            </p>
          </div>
        </div>

        {/* Team Leader Filter (Admins only) + User Name + Date + Live Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          {!isTeamLeaderViewer && teamLeaders.length > 0 && (
            <div className="flex items-center gap-1.5 bg-amber-50/70 border border-amber-200 rounded-lg px-2.5 h-10">
              <select
                value={selectedTeamLeaderFilter}
                onChange={(e) => {
                  setSelectedTeamLeaderFilter(e.target.value);
                  setSelectedUserFilter('ALL');
                }}
                className="bg-transparent text-xs font-semibold text-amber-900 focus:outline-none pr-1 max-w-[180px]"
              >
                <option value="ALL">All Teams</option>
                {teamLeaders.map((tl) => (
                  <option key={tl.id} value={tl.id}>
                    Team: {tl.full_name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-lg px-2.5 h-10">
            <UserCheck className="h-4 w-4 text-blue-600 shrink-0" />
            <select
              value={selectedUserFilter}
              onChange={(e) => setSelectedUserFilter(e.target.value)}
              className="bg-transparent text-sm font-semibold text-gray-800 focus:outline-none pr-2 max-w-[230px]"
            >
              <option value="ALL">
                {isTeamLeaderViewer ? 'All My Team Executives' : 'All Logged-In Agents (Live Overview)'}
              </option>
              {visibleAgentOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name} {u.employee_code ? `(${u.employee_code})` : ''}{u.role && u.role !== 'field_agent' ? ` — ${u.role.replace('_', ' ')}` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-lg px-2.5 h-10">
            <Calendar className="h-4 w-4 text-blue-600 shrink-0" />
            <input
              type="date"
              value={selectedDate}
              max={todayIso}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="bg-transparent text-sm font-semibold text-gray-800 focus:outline-none"
            />
          </div>

          {!isTodaySelected && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setSelectedDate(todayIso)}
              className="h-10 text-xs font-semibold text-emerald-700 border-emerald-200 bg-emerald-50 hover:bg-emerald-100"
            >
              Jump to Live Today
            </Button>
          )}

          {isTodaySelected && (
            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={cn(
                'h-10 px-3 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors',
                autoRefresh
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : 'bg-gray-50 border-gray-200 text-gray-600'
              )}
            >
              <span
                className={cn(
                  'h-2 w-2 rounded-full',
                  autoRefresh ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'
                )}
              />
              {autoRefresh ? 'LIVE 15s' : 'Paused'}
            </button>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={() => fetchTrackingData(false)}
            disabled={loading}
            className="h-10 text-xs"
          >
            <RefreshCw className={cn('h-3.5 w-3.5 mr-1.5', loading && 'animate-spin')} />
            Refresh
          </Button>

          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsFullScreen((v) => !v)}
            className="h-10 text-xs font-semibold border-blue-200 bg-blue-50/70 text-blue-700 hover:bg-blue-100"
          >
            {isFullScreen ? (
              <>
                <Minimize2 className="h-3.5 w-3.5 mr-1.5" />
                Exit Full Screen
              </>
            ) : (
              <>
                <Maximize2 className="h-3.5 w-3.5 mr-1.5" />
                Full Screen
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Main Hero Area: Full-Height Map + Slim Right Details Pane */}
      <div className="flex flex-col lg:flex-row gap-3 flex-1 min-h-0">
        {/* HERO MAP CARD */}
        <Card
          className={cn(
            'relative overflow-hidden border border-gray-200 shadow-sm',
            isFullScreen
              ? 'fixed inset-0 z-[1000] h-screen w-screen rounded-none border-0'
              : 'flex-1 min-h-[540px] h-full'
          )}
        >
          <LiveTrackingMap
            agents={agents}
            selectedUserId={focusedAgent?.userId || null}
            onSelectAgent={handleSelectAgent}
            focusTrigger={focusTrigger}
            isFullScreen={isFullScreen}
            onToggleFullScreen={() => setIsFullScreen((v) => !v)}
          />

          {/* Floating Location Hero Pill over Top-Right of Map */}
          {focusedAgent && (
            <div className="absolute top-3 right-3 z-[400] max-w-xs sm:max-w-sm bg-white/95 backdrop-blur-md rounded-xl border border-slate-200 shadow-lg p-3 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-sm text-slate-900 truncate">
                      {focusedAgent.employeeName}
                    </span>
                    {renderStatusPill(focusedAgent)}
                  </div>
                  <p className="text-[11px] text-slate-500 font-mono">
                    ID: {focusedAgent.employeeCode} • Updated {lastRefreshedAt || '—'}
                  </p>
                </div>
              </div>

              <div className="bg-blue-50/80 border border-blue-100 rounded-lg p-2 flex items-start gap-2">
                <Navigation className="h-4 w-4 text-blue-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-[10px] font-semibold uppercase text-blue-700">
                    {isTodaySelected && focusedAgent.isShiftActive
                      ? 'Current Location'
                      : 'Latest Location'}
                  </div>
                  <div className="text-xs font-bold text-slate-900 leading-snug">
                    {focusedAgent.address}
                  </div>
                  {focusedAgent.lat && focusedAgent.lng && (
                    <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                      {focusedAgent.lat.toFixed(5)}, {focusedAgent.lng.toFixed(5)}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                {focusedAgent.lat && focusedAgent.lng && (
                  <a
                    href={`https://www.google.com/maps?q=${focusedAgent.lat},${focusedAgent.lng}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" /> Open in Google Maps
                  </a>
                )}
                {focusedAgent.tripId && (
                  <Link
                    href={`/approvals/${focusedAgent.tripId}`}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:underline ml-auto"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Shift Claim
                  </Link>
                )}
              </div>
            </div>
          )}
        </Card>

        {/* SLIM RIGHT DETAILS DASHBOARD PANEL */}
        <div className="w-full lg:w-[295px] xl:w-[315px] shrink-0 flex flex-col gap-2.5 h-full min-h-0">
          {/* Selected Agent Live Telemetry Dashboard */}
          {focusedAgent ? (
            <Card className="p-3 space-y-2.5 border-t-4 border-t-blue-600 shrink-0">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <h2 className="font-bold text-gray-900 text-sm truncate">{focusedAgent.employeeName}</h2>
                    {renderStatusPill(focusedAgent, true)}
                  </div>
                  <p className="text-[11px] text-gray-500 flex items-center gap-1 truncate mt-0.5">
                    <Bike className="h-3 w-3 shrink-0" />
                    {focusedAgent.vehicleDetails} • {focusedAgent.department}
                  </p>
                </div>
                <span className="text-[11px] font-semibold text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded shrink-0">
                  {selectedDate.split('-').reverse().join('-')}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="bg-slate-50 p-2 rounded-lg border border-slate-100">
                  <span className="text-[11px] text-gray-500 block">Distance Covered (GPS)</span>
                  <span className="text-base font-extrabold text-gray-900">
                    {(focusedAgent.gpsDistanceKm > 0 ? focusedAgent.gpsDistanceKm : focusedAgent.distanceKm).toFixed(1)} KM
                  </span>
                  <span className="text-[10px] text-blue-600 block">
                    Odometer Claimed: {focusedAgent.distanceKm.toFixed(1)} KM
                  </span>
                </div>

                <div className="bg-slate-50 p-2 rounded-lg border border-slate-100">
                  <span className="text-[11px] text-gray-500 block flex items-center gap-1">
                    <Gauge className="h-3 w-3" /> Speed &amp; Signal
                  </span>
                  <span className="text-base font-extrabold text-gray-900">
                    {Math.round(focusedAgent.speedMps * 3.6)} km/h
                  </span>
                  <span className="text-[10px] text-gray-500 block">
                    Ping: {formatAgo(focusedAgent.minutesSinceSignal)}
                  </span>
                </div>

                <div className="bg-slate-50 p-2 rounded-lg border border-slate-100">
                  <span className="text-[11px] text-gray-500 block">Odometer Reading</span>
                  <span className="font-bold text-gray-900 text-xs">
                    {focusedAgent.isShiftActive ? (
                      <>
                        {focusedAgent.startReading !== null ? focusedAgent.startReading : '—'} →{' '}
                        {focusedAgent.endReading !== null ? focusedAgent.endReading : 'Active'}
                      </>
                    ) : focusedAgent.startReading !== null || focusedAgent.endReading !== null ? (
                      <>
                        {focusedAgent.startReading !== null ? focusedAgent.startReading : '—'} →{' '}
                        {focusedAgent.endReading !== null ? focusedAgent.endReading : '—'}
                      </>
                    ) : (
                      'No active shift'
                    )}
                  </span>
                  <span className="text-[10px] text-gray-500 block">
                    Start: {formatClock(focusedAgent.startTime)}
                  </span>
                </div>

                <div className="bg-slate-50 p-2 rounded-lg border border-slate-100">
                  <span className="text-[11px] text-gray-500 block flex items-center gap-1">
                    <IndianRupee className="h-3 w-3" /> Expenses
                  </span>
                  <span className="font-bold text-emerald-700 text-xs">
                    {formatCurrency(focusedAgent.fuelAmount + focusedAgent.miscAmount)}
                  </span>
                  <span className="text-[10px] text-gray-500 block">
                    Fuel: ₹{focusedAgent.fuelAmount} • Misc: ₹{focusedAgent.miscAmount}
                  </span>
                </div>
              </div>

              <div className="bg-slate-50 p-2 rounded-lg border border-slate-100 text-xs">
                <div className="text-[10px] font-semibold uppercase text-gray-500 flex items-center gap-1 mb-0.5">
                  <RouteIcon className="h-3 w-3 text-blue-600" />
                  Route Locations ({focusedAgent.waypoints.length} GPS pts)
                </div>
                <p className="text-[11px] text-gray-800 font-medium leading-snug line-clamp-2">
                  {focusedAgent.visitedLocations || focusedAgent.address}
                </p>
              </div>
            </Card>
          ) : (
            <Card className="p-6 text-center text-sm text-gray-500">
              {loading ? 'Loading agent details...' : 'No location record for selected date.'}
            </Card>
          )}

          {/* Quick Agent Switcher (supports 200+ fleet with instant search) */}
          <Card className="flex-1 flex flex-col overflow-hidden">
            <div className="px-3 py-2 border-b border-gray-100 space-y-2 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase text-gray-600">
                  Fleet Status ({agents.length})
                </span>
                {isTodaySelected && (
                  <div className="flex items-center gap-2 text-[11px] font-semibold">
                    <span className="text-emerald-700">{liveCount} Live</span>
                    <span className="text-amber-700">{closedCount} BG</span>
                    <span className="text-rose-700">{offlineCount} Off</span>
                  </div>
                )}
              </div>
              <input
                type="text"
                value={fleetSearch}
                onChange={(e) => setFleetSearch(e.target.value)}
                placeholder="Search agent name / ID / area..."
                className="w-full px-2.5 py-1.5 text-xs bg-white border border-gray-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
              {visibleFleetList.map((a) => {
                const selected = focusedAgent?.userId === a.userId;
                return (
                  <button
                    key={a.userId}
                    type="button"
                    onClick={() => handleSelectAgent(a.userId)}
                    className={cn(
                      'w-full text-left px-3.5 py-2.5 transition-colors hover:bg-slate-50 flex items-center justify-between gap-2',
                      selected && 'bg-blue-50/70 border-l-4 border-l-blue-600'
                    )}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-xs text-gray-900 truncate">
                          {a.employeeName}
                        </span>
                        {renderStatusPill(a, true)}
                      </div>
                      <div className="text-[11px] text-gray-500 truncate mt-0.5">{a.address}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-xs font-bold text-gray-800">
                        {(a.gpsDistanceKm > 0 ? a.gpsDistanceKm : a.distanceKm).toFixed(1)} KM
                      </div>
                      <div className="text-[10px] text-gray-400 flex items-center justify-end gap-1">
                        <Clock className="h-2.5 w-2.5" />
                        {formatAgo(a.minutesSinceSignal)}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
