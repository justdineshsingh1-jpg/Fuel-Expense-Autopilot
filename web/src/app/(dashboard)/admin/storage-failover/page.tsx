'use client';

import React, { useState, useEffect } from 'react';
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  Database,
  HardDrive,
  RefreshCw,
  Save,
  Trash2,
  Users,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Loader2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/lib/store';
import { cn } from '@/lib/utils';
import { BackupRestoreSection } from '@/components/admin/BackupRestoreSection';

interface NodeStat {
  id: 'primary' | 'secondary' | 'tertiary';
  label: string;
  configured: boolean;
  enabled: boolean;
  healthy: boolean;
  usersCount: number;
  tripsCount: number;
  storageFilesCount: number;
  storageUsedMb: number;
  error?: string;
}

const SETUP_SQL_TEMPLATE = `-- Run this SQL once in Supabase SQL Editor on Database #2 or #3
-- Creates tables, indexes, and the public "fuel-receipts" storage bucket in one step

create extension if not exists "pgcrypto";

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  employee_code text,
  full_name text not null,
  email text unique not null,
  password_hash text not null,
  role text default 'field_agent',
  department text default 'Operations',
  reporting_to uuid,
  shift_start_time text,
  shift_end_time text,
  vehicle_details text default 'Own Bike',
  is_active boolean default true,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.trip_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id),
  log_date date not null default current_date,
  start_reading numeric,
  start_odometer_image_url text,
  start_reading_ocr text,
  start_capture_timestamp timestamptz,
  start_lat double precision,
  start_lng double precision,
  end_reading numeric,
  end_odometer_image_url text,
  end_reading_ocr text,
  end_capture_timestamp timestamptz,
  end_lat double precision,
  end_lng double precision,
  distance_km numeric,
  fuel_amount numeric default 0,
  fuel_liters numeric default 0,
  fuel_bill_url text,
  misc_amount numeric default 0,
  misc_particulars text,
  misc_bill_url text,
  ocr_data jsonb,
  osrm_distance_km numeric,
  osrm_calculated_km numeric,
  transit_km numeric,
  survey_cluster_km numeric,
  variance_percent numeric,
  fraud_flags jsonb,
  has_anomalies boolean default false,
  approval_status text default 'pending',
  submitted_at timestamptz,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index if not exists idx_trip_logs_log_date on public.trip_logs(log_date);
create index if not exists idx_trip_logs_user_id on public.trip_logs(user_id);

grant usage on schema public to anon, authenticated, service_role;
grant all on table public.users to service_role, postgres;
grant all on table public.trip_logs to service_role, postgres;
grant all on all sequences in schema public to service_role, postgres;

insert into storage.buckets (id, name, public)
values ('fuel-receipts', 'fuel-receipts', true)
on conflict (id) do update set public = true;`;

export default function StorageFailoverPage() {
  const { user } = useAuthStore();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [cleaning, setCleaning] = useState(false);
  const [syncingNode, setSyncingNode] = useState<string | null>(null);
  const [nodes, setNodes] = useState<NodeStat[]>([]);

  const [storageMode, setStorageMode] = useState('auto');
  const [dbMode, setDbMode] = useState('auto');
  const [storageThresholdMb, setStorageThresholdMb] = useState('850');
  const [dbRowThreshold, setDbRowThreshold] = useState('40000');
  const [readMergeAllNodes, setReadMergeAllNodes] = useState(true);

  const [secLabel, setSecLabel] = useState('Database & Storage #2 (Secondary)');
  const [secUrl, setSecUrl] = useState('');
  const [secKey, setSecKey] = useState('');
  const [secBucket, setSecBucket] = useState('fuel-receipts');
  const [secEnabled, setSecEnabled] = useState(false);
  const [secDbWrite, setSecDbWrite] = useState(false);

  const [terLabel, setTerLabel] = useState('Database & Storage #3 (Tertiary)');
  const [terUrl, setTerUrl] = useState('');
  const [terKey, setTerKey] = useState('');
  const [terBucket, setTerBucket] = useState('fuel-receipts');
  const [terEnabled, setTerEnabled] = useState(false);
  const [terDbWrite, setTerDbWrite] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin/failover', { cache: 'no-store' });
      if (!res.ok) throw new Error('Failed to load failover status');
      const data = await res.json();
      setNodes(Array.isArray(data.nodes) ? data.nodes : []);

      const s = data.settings;
      if (s) {
        setStorageMode(s.storageMode || 'auto');
        setDbMode(s.dbMode || 'auto');
        setStorageThresholdMb(String(s.storageThresholdMb || 850));
        setDbRowThreshold(String(s.dbRowThreshold || 40000));
        setReadMergeAllNodes(s.readMergeAllNodes !== false);

        setSecLabel(s.secondary?.label || 'Database & Storage #2 (Secondary)');
        setSecUrl(s.secondary?.url || '');
        setSecKey(s.secondary?.serviceKey || '');
        setSecBucket(s.secondary?.storageBucket || 'fuel-receipts');
        setSecEnabled(Boolean(s.secondary?.enabled));
        setSecDbWrite(Boolean(s.secondary?.dbWriteEnabled));

        setTerLabel(s.tertiary?.label || 'Database & Storage #3 (Tertiary)');
        setTerUrl(s.tertiary?.url || '');
        setTerKey(s.tertiary?.serviceKey || '');
        setTerBucket(s.tertiary?.storageBucket || 'fuel-receipts');
        setTerEnabled(Boolean(s.tertiary?.enabled));
        setTerDbWrite(Boolean(s.tertiary?.dbWriteEnabled));
      }
    } catch (e: any) {
      toast.error(e.message || 'Could not load database capacity status');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/admin/failover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storageMode,
          dbMode,
          storageThresholdMb: Number(storageThresholdMb) || 850,
          dbRowThreshold: Number(dbRowThreshold) || 40000,
          readMergeAllNodes,
          updatedBy: user?.name || 'Admin',
          secondary: {
            label: secLabel,
            url: secUrl,
            serviceKey: secKey,
            storageBucket: secBucket || 'fuel-receipts',
            enabled: secEnabled,
            dbWriteEnabled: secDbWrite,
          },
          tertiary: {
            label: terLabel,
            url: terUrl,
            serviceKey: terKey,
            storageBucket: terBucket || 'fuel-receipts',
            enabled: terEnabled,
            dbWriteEnabled: terDbWrite,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save failover config');
      toast.success(json.message || 'Settings saved!');
      loadData();
    } catch (e: any) {
      toast.error(e.message || 'Save error');
    } finally {
      setSaving(false);
    }
  };

  const handleCleanupApks = async () => {
    setCleaning(true);
    try {
      const res = await fetch('/api/admin/failover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cleanup_apks' }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Cleanup failed');
      toast.success(json.message);
      loadData();
    } catch (e: any) {
      toast.error(e.message || 'Cleanup failed');
    } finally {
      setCleaning(false);
    }
  };

  const handleSyncUsers = async (targetNode: 'secondary' | 'tertiary') => {
    setSyncingNode(targetNode);
    try {
      const res = await fetch('/api/admin/failover', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_users', targetNode }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Sync failed');
      toast.success(json.message);
      loadData();
    } catch (e: any) {
      toast.error(e.message || 'Sync error');
    } finally {
      setSyncingNode(null);
    }
  };

  const handleCopySql = () => {
    navigator.clipboard.writeText(SETUP_SQL_TEMPLATE);
    toast.success('Copied setup SQL for Node #2 / #3!');
  };

  return (
    <div className="space-y-6 pb-16 max-w-6xl mx-auto">
      {/* Header */}
      <div className="bg-white p-6 rounded-xl border border-gray-200 shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <Database className="h-6 w-6 text-blue-600" />
            <h2 className="text-2xl font-bold tracking-tight text-gray-900">
              Multi-Database &amp; Storage Failover
            </h2>
          </div>
          <p className="text-gray-500 text-sm mt-1">
            Configure up to 3 databases &amp; storage nodes. Automatically switch uploads and new shifts when a node nears capacity while merging all records seamlessly.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={handleCleanupApks}
            disabled={cleaning}
            className="text-xs border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
          >
            {cleaning ? <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5 mr-1.5" />}
            Clean Obsolete APKs
          </Button>
          <Button variant="ghost" size="sm" onClick={loadData} disabled={loading}>
            <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} />
          </Button>
        </div>
      </div>

      {/* Live Node Health Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {nodes.map((node) => (
          <Card key={node.id} className={cn('border-l-4', node.healthy ? 'border-l-emerald-500' : node.configured ? 'border-l-rose-500' : 'border-l-slate-300')}>
            <CardBody className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-bold text-gray-900 text-sm truncate">{node.label}</h3>
                {node.healthy ? (
                  <Badge variant="approved">ONLINE</Badge>
                ) : node.configured ? (
                  <Badge variant="rejected">ERROR</Badge>
                ) : (
                  <Badge variant="default">NOT SET</Badge>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="bg-slate-50 p-2 rounded">
                  <span className="text-gray-500 block">Storage Used</span>
                  <span className="font-bold text-gray-900 text-sm">{node.storageUsedMb} MB</span>
                  <span className="text-gray-400 block">{node.storageFilesCount} files</span>
                </div>
                <div className="bg-slate-50 p-2 rounded">
                  <span className="text-gray-500 block">Database Rows</span>
                  <span className="font-bold text-gray-900 text-sm">{node.tripsCount} trips</span>
                  <span className="text-gray-400 block">{node.usersCount} users</span>
                </div>
              </div>

              {node.error && (
                <p className="text-[11px] text-rose-600 flex items-center gap-1">
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                  <span className="truncate">{node.error}</span>
                </p>
              )}
            </CardBody>
          </Card>
        ))}
      </div>

      {/* Portable Archive Backup, Offline Viewer & Safe Purge */}
      <BackupRestoreSection viewerRole={user?.role || ''} onMutated={loadData} />

      {/* Routing Rules & Node #2 / #3 Config Form */}
      <form onSubmit={handleSave} className="space-y-6">
        <Card>
          <CardHeader className="border-b border-gray-100">
            <CardTitle className="text-base font-bold flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-blue-600" />
              Failover Routing &amp; Capacity Thresholds
            </CardTitle>
          </CardHeader>
          <CardBody className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 pt-4">
            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase mb-1.5">
                Active Storage Routing
              </label>
              <select
                value={storageMode}
                onChange={(e) => setStorageMode(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-gray-300 text-sm bg-white"
              >
                <option value="auto">Auto-Switch on Limit (#1 -&gt; #2 -&gt; #3)</option>
                <option value="primary">Primary (#1) Only</option>
                <option value="secondary">Secondary (#2)</option>
                <option value="tertiary">Tertiary (#3)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase mb-1.5">
                Active DB Write Routing
              </label>
              <select
                value={dbMode}
                onChange={(e) => setDbMode(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-gray-300 text-sm bg-white"
              >
                <option value="auto">Auto-Switch on Row Limit (#1 -&gt; #2 -&gt; #3)</option>
                <option value="primary">Primary (#1) Only</option>
                <option value="secondary">Secondary (#2)</option>
                <option value="tertiary">Tertiary (#3)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase mb-1.5">
                Storage Failover Threshold (MB)
              </label>
              <input
                type="number"
                min={100}
                max={50000}
                value={storageThresholdMb}
                onChange={(e) => setStorageThresholdMb(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-gray-300 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 uppercase mb-1.5">
                DB Failover Row Threshold
              </label>
              <input
                type="number"
                min={500}
                max={1000000}
                value={dbRowThreshold}
                onChange={(e) => setDbRowThreshold(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-gray-300 text-sm"
              />
            </div>

            <div className="md:col-span-2 lg:col-span-4 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={readMergeAllNodes}
                  onChange={(e) => setReadMergeAllNodes(e.target.checked)}
                  className="rounded border-gray-300 text-blue-600"
                />
                <span>Merge trips across all active database nodes when viewing History, Approvals, or exporting Excel</span>
              </label>
            </div>
          </CardBody>
        </Card>

        {/* Secondary & Tertiary Nodes */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Secondary (#2) */}
          <Card>
            <CardHeader className="border-b border-gray-100 flex flex-row items-center justify-between">
              <CardTitle className="text-base font-bold">Database &amp; Storage #2 (Secondary)</CardTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!secEnabled || syncingNode !== null}
                onClick={() => handleSyncUsers('secondary')}
                className="text-xs"
              >
                {syncingNode === 'secondary' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Users className="h-3.5 w-3.5 mr-1" />}
                Sync Users
              </Button>
            </CardHeader>
            <CardBody className="space-y-3 pt-4">
              <input
                type="text"
                placeholder="Node Label"
                value={secLabel}
                onChange={(e) => setSecLabel(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-gray-300 text-sm"
              />
              <input
                type="url"
                placeholder="https://your-project-2.supabase.co"
                value={secUrl}
                onChange={(e) => setSecUrl(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-gray-300 text-sm"
              />
              <input
                type="password"
                placeholder="Service Role Key (eyJ...)"
                value={secKey}
                onChange={(e) => setSecKey(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-gray-300 text-sm"
              />
              <input
                type="text"
                placeholder="Storage Bucket Name (e.g. fuel-receipts)"
                value={secBucket}
                onChange={(e) => setSecBucket(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-gray-300 text-sm"
              />
              <div className="flex flex-wrap gap-4 pt-1 text-xs text-gray-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={secEnabled} onChange={(e) => setSecEnabled(e.target.checked)} />
                  <span>Enable Storage #2</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={secDbWrite} onChange={(e) => setSecDbWrite(e.target.checked)} />
                  <span>Enable Database #2 Writes</span>
                </label>
              </div>
            </CardBody>
          </Card>

          {/* Tertiary (#3) */}
          <Card>
            <CardHeader className="border-b border-gray-100 flex flex-row items-center justify-between">
              <CardTitle className="text-base font-bold">Database &amp; Storage #3 (Tertiary)</CardTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={!terEnabled || syncingNode !== null}
                onClick={() => handleSyncUsers('tertiary')}
                className="text-xs"
              >
                {syncingNode === 'tertiary' ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Users className="h-3.5 w-3.5 mr-1" />}
                Sync Users
              </Button>
            </CardHeader>
            <CardBody className="space-y-3 pt-4">
              <input
                type="text"
                placeholder="Node Label"
                value={terLabel}
                onChange={(e) => setTerLabel(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-gray-300 text-sm"
              />
              <input
                type="url"
                placeholder="https://your-project-3.supabase.co"
                value={terUrl}
                onChange={(e) => setTerUrl(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-gray-300 text-sm"
              />
              <input
                type="password"
                placeholder="Service Role Key (eyJ...)"
                value={terKey}
                onChange={(e) => setTerKey(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-gray-300 text-sm"
              />
              <input
                type="text"
                placeholder="Storage Bucket Name (e.g. fuel-receipts)"
                value={terBucket}
                onChange={(e) => setTerBucket(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-gray-300 text-sm"
              />
              <div className="flex flex-wrap gap-4 pt-1 text-xs text-gray-700">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={terEnabled} onChange={(e) => setTerEnabled(e.target.checked)} />
                  <span>Enable Storage #3</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={terDbWrite} onChange={(e) => setTerDbWrite(e.target.checked)} />
                  <span>Enable Database #3 Writes</span>
                </label>
              </div>
            </CardBody>
          </Card>
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={saving} className="bg-blue-600 hover:bg-blue-700 text-white font-semibold">
            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
            Save Failover Configuration
          </Button>
        </div>
      </form>

      {/* One-Click Schema Setup Guide */}
      <Card>
        <CardHeader className="border-b border-gray-100 flex flex-row items-center justify-between">
          <CardTitle className="text-sm font-bold flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600" />
            Setup SQL for Database #2 / #3 (Run in New Supabase Project -&gt; SQL Editor)
          </CardTitle>
          <Button variant="outline" size="sm" onClick={handleCopySql} className="text-xs">
            <Copy className="h-3.5 w-3.5 mr-1.5" /> Copy SQL
          </Button>
        </CardHeader>
        <CardBody>
          <pre className="bg-slate-900 text-slate-100 p-4 rounded-lg text-[11px] overflow-x-auto max-h-60">
            {SETUP_SQL_TEMPLATE}
          </pre>
        </CardBody>
      </Card>
    </div>
  );
}
