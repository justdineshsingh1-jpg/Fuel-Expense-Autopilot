'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AttendanceShell } from '@/components/attendance/AttendanceWidgets';
import {
  AddOfficeEmployeeModal,
  RegisterDeviceModal,
} from '@/components/attendance/AttendanceModals';
import { Button } from '@/components/ui/Button';
import { useAuthStore } from '@/lib/store';
import { getTodayIstIso } from '@/lib/attendanceStore';
import {
  Fingerprint,
  Upload,
  Plus,
  Copy,
  Trash2,
  UserPlus,
  Download,
  Terminal,
  RefreshCw,
} from 'lucide-react';
import toast from 'react-hot-toast';

export default function BiometricLogsPage() {
  const { user } = useAuthStore();
  const [date, setDate] = useState(getTodayIstIso());
  const [devices, setDevices] = useState<any[]>([]);
  const [officeStaff, setOfficeStaff] = useState<any[]>([]);
  const [punches, setPunches] = useState<any[]>([]);
  const [selectedDeviceCode, setSelectedDeviceCode] = useState('BIO-01');
  const [uploading, setUploading] = useState(false);

  const [testBioId, setTestBioId] = useState('');
  const [testTime, setTestTime] = useState('');

  const [showDeviceModal, setShowDeviceModal] = useState(false);
  const [showEmpModal, setShowEmpModal] = useState(false);

  const loadAll = useCallback(async () => {
    if (!user?.role) return;
    const qs = new URLSearchParams({ date, viewerRole: user.role });
    const [sumRes, empRes] = await Promise.all([
      fetch(`/api/attendance/summary?${qs.toString()}`, { cache: 'no-store' }),
      fetch(`/api/attendance/employees?viewerRole=${user.role}`, { cache: 'no-store' }),
    ]);
    if (sumRes.ok) {
      const s = await sumRes.json();
      setDevices(s.devices || []);
      setPunches(s.recentPunches || []);
      if (s.devices?.[0]?.deviceCode) {
        setSelectedDeviceCode(s.devices[0].deviceCode);
      }
    }
    if (empRes.ok) {
      const e = await empRes.json();
      setOfficeStaff(e.officeStaff || []);
    }
  }, [date, user?.role]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !user?.role) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('deviceCode', selectedDeviceCode);
      fd.append('viewerRole', user.role);
      fd.append('actorName', user.name);
      const res = await fetch('/api/attendance/biometric/import', {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Upload failed');
      toast.success(`Imported ${json.inserted} punches (${json.duplicates} skipped)`);
      loadAll();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleManualPunch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!testBioId.trim()) return;
    try {
      const res = await fetch('/api/attendance/biometric/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          viewerRole: user?.role,
          device_id: selectedDeviceCode,
          biometric_id: testBioId.trim(),
          punch_time: testTime ? `${date} ${testTime}` : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to record punch');
      toast.success(`Recorded biometric punch for ID ${testBioId}`);
      setTestBioId('');
      setTestTime('');
      loadAll();
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const deleteDevice = async (id: string) => {
    if (!confirm('Remove this biometric device?')) return;
    await fetch(`/api/attendance/devices?id=${id}&viewerRole=${user?.role}&actorName=${encodeURIComponent(user?.name || '')}`, {
      method: 'DELETE',
    });
    loadAll();
  };

  const deleteOfficeEmp = async (id: string) => {
    if (!confirm('Remove this office staff member?')) return;
    await fetch(`/api/attendance/employees?id=${id}&viewerRole=${user?.role}`, { method: 'DELETE' });
    loadAll();
  };

  const downloadLanBridgeScript = () => {
    const dev = devices[0];
    const script = `# Fuel Autopilot — Office Biometric LAN Sync Bridge (Python)
# Works with ZKTeco / eSSL / Matrix TCP biometric devices on local office Wi-Fi (port 4370).
# Install once: pip install pyzk requests

import time, requests
from zk import ZK

DEVICE_IP = "192.168.1.201"  # <-- Set your office biometric device LAN IP
DEVICE_CODE = "${dev?.deviceCode || 'BIO-01'}"
API_KEY = "${dev?.apiKey || 'PASTE_DEVICE_API_KEY_FROM_PORTAL'}"
SERVER_URL = "https://fuel-expense-autopilot.vercel.app/api/attendance/biometric/push"

zk = ZK(DEVICE_IP, port=4370, timeout=10)
while True:
    try:
        conn = zk.connect()
        logs = conn.get_attendance() or []
        payload = [
            {
                "biometric_id": str(l.user_id),
                "punch_time": l.timestamp.strftime("%Y-%m-%d %H:%M:%S"),
                "punch_type": "out" if l.punch == 1 else "in",
            }
            for l in logs[-500:]
        ]
        if payload:
            r = requests.post(SERVER_URL, json={"device_id": DEVICE_CODE, "api_key": API_KEY, "punches": payload}, timeout=15)
            print("Synced:", r.status_code, r.text)
        conn.disconnect()
    except Exception as e:
        print("Sync retry in 60s:", e)
    time.sleep(60)
`;
    const blob = new Blob([script], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'biometric_lan_sync.py';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <AttendanceShell
      title="Office Biometric Devices & Punch Logs"
      subtitle="Connect any office fingerprint/face machine via Cloud ADMS Push, LAN Bridge script, or CSV/.dat/Excel upload."
      selectedDate={date}
      onDateChange={setDate}
      rightControls={
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setShowEmpModal(true)}>
            <UserPlus className="h-3.5 w-3.5 mr-1.5" /> Add Office Staff
          </Button>
          <Button size="sm" onClick={() => setShowDeviceModal(true)}>
            <Plus className="h-3.5 w-3.5 mr-1.5" /> Register Device
          </Button>
        </div>
      }
    >
      {/* 3 Ways to Connect Your Device */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-2.5">
          <div className="text-xs font-bold uppercase text-blue-700">Method 1: Direct Cloud / ADMS Push</div>
          <p className="text-xs text-slate-600">
            For eSSL / ZKTeco cloud-ready machines, set the device&apos;s ADMS / Cloud Server to:
          </p>
          <div className="bg-slate-900 text-slate-100 rounded-lg p-2.5 text-[11px] font-mono flex items-center justify-between gap-2">
            <span className="truncate">https://fuel-expense-autopilot.vercel.app</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText('https://fuel-expense-autopilot.vercel.app');
                toast.success('Copied Cloud Server URL');
              }}
              className="text-blue-400 hover:text-blue-300 shrink-0"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-slate-500">
            Standard iClock endpoint <code className="bg-slate-100 px-1 rounded">/api/iclock/cdata</code> is active.
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-2.5">
          <div className="text-xs font-bold uppercase text-indigo-700">Method 2: Office PC LAN Bridge</div>
          <p className="text-xs text-slate-600">
            For LAN/Wi-Fi devices without cloud menu, run this lightweight script on any office Windows PC:
          </p>
          <Button size="sm" variant="outline" onClick={downloadLanBridgeScript} className="w-full">
            <Terminal className="h-3.5 w-3.5 mr-1.5" /> Download biometric_lan_sync.py
          </Button>
          <p className="text-[11px] text-slate-500">
            Syncs punches every 60s via <code className="bg-slate-100 px-1 rounded">/api/attendance/biometric/push</code>.
          </p>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-2.5">
          <div className="text-xs font-bold uppercase text-emerald-700">Method 3: Upload .CSV / .DAT / .XLSX</div>
          <p className="text-xs text-slate-600">
            Works with <strong>every</strong> biometric machine (USB pendrive `.dat` export or software Excel/CSV report):
          </p>
          <label className="flex items-center justify-center gap-2 border-2 border-dashed border-emerald-300 bg-emerald-50/60 hover:bg-emerald-50 rounded-lg py-2 px-3 cursor-pointer text-xs font-bold text-emerald-800">
            <Upload className="h-4 w-4" />
            <span>{uploading ? 'Uploading...' : 'Choose .csv / .dat / .xlsx File'}</span>
            <input type="file" accept=".csv,.dat,.txt,.xlsx,.xls" onChange={handleFileUpload} className="hidden" />
          </label>
        </div>
      </div>

      {/* Devices & Quick Punch Simulator */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
              <Fingerprint className="h-4 w-4 text-blue-600" /> Registered Biometric Devices ({devices.length})
            </h3>
            <button onClick={loadAll} className="text-xs text-blue-600 font-semibold flex items-center gap-1">
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>
          {devices.length === 0 ? (
            <div className="text-xs text-slate-500 p-6 text-center bg-slate-50 rounded-lg border border-dashed">
              No devices registered yet. Click <strong>Register Device</strong> above to add `BIO-01`.
            </div>
          ) : (
            <div className="space-y-2">
              {devices.map((d) => (
                <div key={d.id} className="border rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs bg-slate-50/70">
                  <div>
                    <div className="font-bold text-slate-900">
                      {d.deviceCode} — {d.deviceName}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Location: {d.officeLocation} • Protocol: {d.protocol} • Serial: {d.serialNumber || 'Any'}
                    </div>
                    <div className="text-[10px] font-mono text-slate-500 mt-1">
                      API Key: <span className="bg-white border px-1.5 py-0.5 rounded">{d.apiKey}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-800">
                      {d.lastPunchCount || 0} Punches
                    </span>
                    <button onClick={() => deleteDevice(d.id)} className="p-1.5 text-rose-500 hover:bg-rose-50 rounded">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={handleManualPunch} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm space-y-3">
          <h3 className="text-sm font-bold text-slate-900">Record / Test Biometric Punch</h3>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Biometric ID / Emp Code *</label>
            <input
              type="text"
              required
              placeholder="e.g. 101 or OC-001"
              value={testBioId}
              onChange={(e) => setTestBioId(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Time on {date} (optional, defaults to Now)</label>
            <input
              type="time"
              value={testTime}
              onChange={(e) => setTestTime(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <Button type="submit" size="sm" className="w-full">
            Submit Punch
          </Button>
        </form>
      </div>

      {/* Office Staff Directory + Today's Raw Punches */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b bg-slate-50 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Enrolled Office Staff ({officeStaff.length})</h3>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y text-xs">
            {officeStaff.length === 0 ? (
              <div className="p-6 text-center text-slate-500">
                No office staff added yet. Click <strong>Add Office Staff</strong> above to enroll employees with their Biometric ID.
              </div>
            ) : (
              officeStaff.map((e) => (
                <div key={e.id} className="px-4 py-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-bold text-slate-900">{e.fullName}</div>
                    <div className="text-[11px] text-slate-500">
                      Code: {e.employeeCode} • Bio ID: {e.biometricId} • {e.department} • Shift {e.shiftStart}-{e.shiftEnd}
                    </div>
                  </div>
                  <button onClick={() => deleteOfficeEmp(e.id)} className="p-1 text-rose-500 hover:bg-rose-50 rounded">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b bg-slate-50 flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Raw Biometric Punches ({date})</h3>
            <span className="text-xs font-semibold text-slate-500">{punches.length} logs</span>
          </div>
          <div className="max-h-80 overflow-y-auto divide-y text-xs">
            {punches.length === 0 ? (
              <div className="p-6 text-center text-slate-500">No raw biometric punches logged on {date}.</div>
            ) : (
              punches.map((p) => (
                <div key={p.id} className="px-4 py-2.5 flex items-center justify-between">
                  <div>
                    <div className="font-bold text-slate-900">
                      {p.employeeName || `Biometric ID #${p.biometricId}`}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Device: {p.deviceCode} • Mode: {p.verifyMode} • Source: {p.source}
                    </div>
                  </div>
                  <div className="font-bold text-slate-800">
                    {new Date(p.punchTime).toLocaleTimeString('en-IN', {
                      timeZone: 'Asia/Kolkata',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      <RegisterDeviceModal open={showDeviceModal} onClose={() => setShowDeviceModal(false)} onSaved={loadAll} />
      <AddOfficeEmployeeModal open={showEmpModal} onClose={() => setShowEmpModal(false)} onSaved={loadAll} />
    </AttendanceShell>
  );
}
