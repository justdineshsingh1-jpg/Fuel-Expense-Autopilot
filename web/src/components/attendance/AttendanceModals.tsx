'use client';

import React, { useState } from 'react';
import { X, Fingerprint, UserPlus, CalendarPlus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/lib/store';

export function RegisterDeviceModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { user } = useAuthStore();
  const [deviceCode, setDeviceCode] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [officeLocation, setOfficeLocation] = useState('Head Office - Guwahati');
  const [serialNumber, setSerialNumber] = useState('');
  const [protocol, setProtocol] = useState<'adms_iclock' | 'webhook' | 'lan_bridge' | 'csv_import'>('adms_iclock');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/attendance/devices', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          viewerRole: user?.role,
          actorName: user?.name,
          deviceCode,
          deviceName,
          officeLocation,
          serialNumber,
          protocol,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to register device');
      toast.success(`Registered ${data.device.deviceCode}`);
      setDeviceCode('');
      setDeviceName('');
      setSerialNumber('');
      onSaved();
      onClose();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="bg-slate-900 px-5 py-4 text-white flex items-center justify-between">
          <span className="font-bold text-base flex items-center gap-2">
            <Fingerprint className="h-5 w-5 text-blue-400" />
            Register Biometric Device
          </span>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={submit} className="p-5 space-y-3.5 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Device Code</label>
              <input
                type="text"
                placeholder="BIO-01"
                value={deviceCode}
                onChange={(e) => setDeviceCode(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Device Serial No.</label>
              <input
                type="text"
                placeholder="Optional (from sticker)"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Device Name</label>
            <input
              type="text"
              required
              placeholder="Head Office Reception Fingerprint"
              value={deviceName}
              onChange={(e) => setDeviceName(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Office Location</label>
            <input
              type="text"
              required
              value={officeLocation}
              onChange={(e) => setOfficeLocation(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Sync Mode</label>
            <select
              value={protocol}
              onChange={(e) => setProtocol(e.target.value as any)}
              className="w-full border rounded-lg px-3 py-2 text-xs bg-white"
            >
              <option value="adms_iclock">Direct Cloud Push (eSSL / ZKTeco ADMS)</option>
              <option value="lan_bridge">Office PC LAN Sync Script</option>
              <option value="webhook">REST Webhook / Custom Software</option>
              <option value="csv_import">Manual USB / CSV / Excel Export Upload</option>
            </select>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Registering...' : 'Register Device'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function AddOfficeEmployeeModal({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { user } = useAuthStore();
  const [fullName, setFullName] = useState('');
  const [employeeCode, setEmployeeCode] = useState('');
  const [biometricId, setBiometricId] = useState('');
  const [department, setDepartment] = useState('Operations');
  const [officeLocation, setOfficeLocation] = useState('Head Office');
  const [shiftStart, setShiftStart] = useState('09:00');
  const [shiftEnd, setShiftEnd] = useState('18:00');
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/attendance/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          viewerRole: user?.role,
          actorName: user?.name,
          fullName,
          employeeCode,
          biometricId: biometricId || employeeCode,
          department,
          officeLocation,
          shiftStart,
          shiftEnd,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add employee');
      toast.success(`Added ${fullName} to Office Attendance`);
      setFullName('');
      setEmployeeCode('');
      setBiometricId('');
      onSaved();
      onClose();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="bg-slate-900 px-5 py-4 text-white flex items-center justify-between">
          <span className="font-bold text-base flex items-center gap-2">
            <UserPlus className="h-5 w-5 text-emerald-400" />
            Add Office Employee (Biometric)
          </span>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={submit} className="p-5 space-y-3.5 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Full Name *</label>
            <input
              type="text"
              required
              placeholder="e.g. Rakesh Das"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Employee Code *</label>
              <input
                type="text"
                required
                placeholder="OC-001"
                value={employeeCode}
                onChange={(e) => setEmployeeCode(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Biometric Device ID</label>
              <input
                type="text"
                placeholder="Enroll / PIN ID (e.g. 101)"
                value={biometricId}
                onChange={(e) => setBiometricId(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Department</label>
              <select
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-xs bg-white"
              >
                <option value="Operations">Operations</option>
                <option value="Accounts">Accounts</option>
                <option value="HR">HR</option>
                <option value="Admin">Admin</option>
                <option value="IT">IT</option>
                <option value="Sales">Sales</option>
                <option value="Service">Service</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Office Location</label>
              <input
                type="text"
                value={officeLocation}
                onChange={(e) => setOfficeLocation(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Shift Start</label>
              <input
                type="time"
                value={shiftStart}
                onChange={(e) => setShiftStart(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Shift End</label>
              <input
                type="time"
                value={shiftEnd}
                onChange={(e) => setShiftEnd(e.target.value)}
                className="w-full border rounded-lg px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Save Employee'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function ApplyLeaveModal({
  open,
  onClose,
  onSaved,
  employees,
  defaultDate,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
  employees: Array<{ employeeId: string; employeeName: string; employeeCode: string; staffType: string }>;
  defaultDate: string;
}) {
  const { user } = useAuthStore();
  const [employeeId, setEmployeeId] = useState('');
  const [leaveType, setLeaveType] = useState<'CL' | 'SL' | 'EL'>('CL');
  const [fromDate, setFromDate] = useState(defaultDate);
  const [toDate, setToDate] = useState(defaultDate);
  const [reason, setReason] = useState('');
  const [autoApprove, setAutoApprove] = useState(true);
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  const targetEmp = employeeId || employees[0]?.employeeId || '';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetEmp) return;
    setSaving(true);
    try {
      const res = await fetch('/api/attendance/leaves', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          viewerRole: user?.role,
          actorName: user?.name,
          employeeId: targetEmp,
          leaveType,
          fromDate,
          toDate,
          reason,
          autoApprove,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save leave');
      toast.success('Leave recorded successfully');
      setReason('');
      onSaved();
      onClose();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[1200] flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
      <div className="bg-white rounded-2xl w-full max-w-md shadow-2xl overflow-hidden">
        <div className="bg-slate-900 px-5 py-4 text-white flex items-center justify-between">
          <span className="font-bold text-base flex items-center gap-2">
            <CalendarPlus className="h-5 w-5 text-amber-400" />
            Apply / Grant Employee Leave
          </span>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={submit} className="p-5 space-y-3.5 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Employee</label>
            <select
              value={targetEmp}
              onChange={(e) => setEmployeeId(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-xs bg-white"
            >
              {employees.map((emp) => (
                <option key={emp.employeeId} value={emp.employeeId}>
                  {emp.employeeName} ({emp.employeeCode || emp.staffType})
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Leave Type</label>
              <select
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value as any)}
                className="w-full border rounded-lg px-2 py-2 text-xs bg-white"
              >
                <option value="CL">Casual (CL)</option>
                <option value="SL">Sick (SL)</option>
                <option value="EL">Earned (EL)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">From</label>
              <input
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="w-full border rounded-lg px-2 py-2 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">To</label>
              <input
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
                className="w-full border rounded-lg px-2 py-2 text-xs"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Reason</label>
            <input
              type="text"
              required
              placeholder="e.g. Personal / Medical"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full border rounded-lg px-3 py-2 text-xs"
            />
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={autoApprove}
              onChange={(e) => setAutoApprove(e.target.checked)}
              className="rounded border-slate-300"
            />
            <span>Approve immediately and mark employee On Leave</span>
          </label>
          <div className="pt-2 flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? 'Saving...' : 'Submit Leave'}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}
