import { supabaseAdmin } from './supabaseAdmin';

export type StaffType = 'office' | 'field';

export type AttendanceStatus =
  | 'present'
  | 'late'
  | 'in_office'
  | 'on_duty'
  | 'absent'
  | 'leave'
  | 'incomplete'
  | 'half_day'
  | 'weekly_off'
  | 'holiday';

export interface BiometricDevice {
  id: string;
  deviceCode: string;
  deviceName: string;
  officeLocation: string;
  serialNumber: string;
  protocol: 'adms_iclock' | 'webhook' | 'lan_bridge' | 'csv_import';
  apiKey: string;
  isActive: boolean;
  lastSyncAt: string | null;
  lastPunchCount: number;
  createdAt: string;
}

export interface OfficeEmployee {
  id: string;
  employeeCode: string;
  biometricId: string;
  fullName: string;
  department: string;
  designation: string;
  officeLocation: string;
  shiftStart: string; // HH:mm
  shiftEnd: string; // HH:mm
  isActive: boolean;
  createdAt: string;
}

export interface BiometricPunch {
  id: string;
  deviceCode: string;
  biometricId: string;
  employeeId?: string;
  employeeCode?: string;
  employeeName?: string;
  punchTime: string; // ISO
  punchDate: string; // YYYY-MM-DD IST
  punchType: 'in' | 'out' | 'auto';
  verifyMode: 'fingerprint' | 'face' | 'card' | 'csv' | 'manual';
  source: string;
}

export interface AttendancePolicy {
  policyName: string;
  shiftStart: string; // HH:mm
  shiftEnd: string; // HH:mm
  graceMinutes: number;
  minFullDayHours: number;
  minHalfDayHours: number;
  overtimeAfterHours: number;
  weeklyOffDays: number[]; // 0 = Sun ... 6 = Sat
  updatedAt: string;
  updatedBy: string;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  staffType: StaffType;
  department: string;
  leaveType: 'CL' | 'SL' | 'EL';
  fromDate: string;
  toDate: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
}

export interface CompanyHoliday {
  id: string;
  date: string; // YYYY-MM-DD
  name: string;
  optional: boolean;
}

export interface AttendanceCorrection {
  id: string;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  staffType: StaffType;
  date: string;
  oldCheckIn: string | null;
  oldCheckOut: string | null;
  newCheckIn: string | null;
  newCheckOut: string | null;
  newStatus: AttendanceStatus;
  reason: string;
  requestedBy: string;
  approvedBy: string;
  status: 'approved' | 'pending' | 'rejected';
  createdAt: string;
}

export interface AttendanceAuditLog {
  id: string;
  timestamp: string;
  actorName: string;
  actorRole: string;
  action: string;
  target: string;
  details: string;
}

export interface ShiftTemplate {
  id: string;
  code: string; // e.g. A, B, C, M, AF, EV, NT, OUT, OFF
  name: string;
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  isOff: boolean;
  isFlexible: boolean; // Out Duty / Execution work: no late penalty
  isOvernight: boolean; // Shift ends next morning (e.g. 21:00 - 06:00)
  color: string;
}

export interface RosterOverride {
  employeeId: string;
  date: string; // YYYY-MM-DD IST
  shiftCode: string;
  shiftName: string;
  shiftStart: string;
  shiftEnd: string;
  isOff: boolean;
  isFlexible: boolean;
  isOvernight: boolean;
  updatedAt?: string;
}

// Keyed by employeeId -> dayOfWeek ('0'..'6' where 0=Sun..6=Sat) -> RosterOverride-like template ref
export type WeeklyPatternMap = Record<
  string,
  Record<
    string,
    {
      shiftCode: string;
      shiftName: string;
      shiftStart: string;
      shiftEnd: string;
      isOff: boolean;
      isFlexible: boolean;
      isOvernight: boolean;
    }
  >
>;

export interface DailyAttendanceRow {
  employeeId: string;
  employeeCode: string;
  biometricId: string;
  employeeName: string;
  staffType: StaffType;
  role: string;
  department: string;
  officeLocation: string;
  deviceCode: string | null;
  date: string;
  shiftCode: string;
  shiftLabel: string;
  shiftStart: string;
  shiftEnd: string;
  isFlexibleShift: boolean;
  checkInIso: string | null;
  checkInDisplay: string;
  checkOutIso: string | null;
  checkOutDisplay: string;
  workMinutes: number;
  workHoursDisplay: string;
  overtimeMinutes: number;
  isLate: boolean;
  lateByMinutes: number;
  isCorrected: boolean;
  status: AttendanceStatus;
  source: 'biometric' | 'field_shift' | 'leave' | 'holiday' | 'weekly_off' | 'none' | 'manual';
  shiftCount: number;
  tripIds: string[];
  startOdoUrl?: string | null;
  endOdoUrl?: string | null;
  startLat?: number | null;
  startLng?: number | null;
}

export interface UnifiedStaffMember {
  id: string;
  employeeCode: string;
  biometricId: string;
  fullName: string;
  staffType: StaffType;
  role: string;
  department: string;
  officeLocation: string;
  shiftStart: string;
  shiftEnd: string;
  isActive: boolean;
}

const BUCKET = 'fuel-receipts';
const DEVICES_PATH = 'attendance/devices.json';
const OFFICE_STAFF_PATH = 'attendance/office_staff.json';
const POLICIES_PATH = 'attendance/policies.json';
const LEAVES_PATH = 'attendance/leaves.json';
const HOLIDAYS_PATH = 'attendance/holidays.json';
const CORRECTIONS_PATH = 'attendance/corrections.json';
const AUDIT_PATH = 'attendance/audit_logs.json';
const SHIFT_TEMPLATES_PATH = 'attendance/shift_templates.json';
const WEEKLY_PATTERNS_PATH = 'attendance/weekly_patterns.json';

function punchesPathForMonth(ym: string) {
  return `attendance/punches_${ym}.json`;
}

function rosterPathForMonth(ym: string) {
  return `attendance/roster_${ym}.json`;
}

export const DEFAULT_SHIFT_TEMPLATES: ShiftTemplate[] = [
  { id: 'tpl_a', code: 'A', name: 'Shift A (9am–6pm)', startTime: '09:00', endTime: '18:00', isOff: false, isFlexible: false, isOvernight: false, color: '#2563eb' },
  { id: 'tpl_b', code: 'B', name: 'Shift B (11am–8pm)', startTime: '11:00', endTime: '20:00', isOff: false, isFlexible: false, isOvernight: false, color: '#7c3aed' },
  { id: 'tpl_c', code: 'C', name: 'Shift C (10am–7pm)', startTime: '10:00', endTime: '19:00', isOff: false, isFlexible: false, isOvernight: false, color: '#0891b2' },
  { id: 'tpl_m', code: 'M', name: 'Morning (9:30am–5:30pm)', startTime: '09:30', endTime: '17:30', isOff: false, isFlexible: false, isOvernight: false, color: '#059669' },
  { id: 'tpl_af', code: 'AF', name: 'Afternoon (12pm–8pm)', startTime: '12:00', endTime: '20:00', isOff: false, isFlexible: false, isOvernight: false, color: '#d97706' },
  { id: 'tpl_ev', code: 'EV', name: 'Evening (2pm–10pm)', startTime: '14:00', endTime: '22:00', isOff: false, isFlexible: false, isOvernight: false, color: '#ea580c' },
  { id: 'tpl_nt', code: 'NT', name: 'Night (9pm–6am)', startTime: '21:00', endTime: '06:00', isOff: false, isFlexible: false, isOvernight: true, color: '#334155' },
  { id: 'tpl_out', code: 'OUT', name: 'Out Duty (Flexible)', startTime: '09:00', endTime: '18:00', isOff: false, isFlexible: true, isOvernight: false, color: '#0d9488' },
  { id: 'tpl_off', code: 'OFF', name: 'Week Off', startTime: '00:00', endTime: '00:00', isOff: true, isFlexible: false, isOvernight: false, color: '#dc2626' },
];

export const DEFAULT_POLICY: AttendancePolicy = {
  policyName: 'Standard Office & Field Policy',
  shiftStart: '09:00',
  shiftEnd: '18:00',
  graceMinutes: 15,
  minFullDayHours: 8,
  minHalfDayHours: 4,
  overtimeAfterHours: 9,
  weeklyOffDays: [0],
  updatedAt: new Date().toISOString(),
  updatedBy: 'System',
};

export function getTodayIstIso(): string {
  return new Date(Date.now() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * Parses timestamps from biometric devices / CSVs / HTML inputs.
 * Naive timestamps like "2026-12-22 09:05:12" are treated as IST (+05:30).
 */
export function parseIstTimestampToIso(raw?: string | null): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s) return null;
  if (/[Zz]$|[+-]\d{2}:?\d{2}$/.test(s)) {
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  const normalized = s.replace(' ', 'T').replace(/\//g, '-');
  const withSec = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(normalized) ? `${normalized}:00` : normalized;
  const d = new Date(`${withSec}+05:30`);
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  const fallback = new Date(s);
  return Number.isNaN(fallback.getTime()) ? null : fallback.toISOString();
}

/**
 * Normalizes an incoming timestamp string from mobile/clients.
 * Naive strings without a timezone suffix (e.g. Flutter DateTime.now().toIso8601String())
 * are interpreted as IST (+05:30) rather than UTC.
 */
export function normalizeCaptureTimestampToUtc(raw?: string | null): string {
  if (!raw) return new Date().toISOString();
  return parseIstTimestampToIso(raw) || new Date().toISOString();
}

/**
 * Repairs legacy rows where Flutter sent naive IST DateTime.now().toIso8601String()
 * and Postgres stored it as +00:00 (~330 mins ahead of created_at / submitted_at).
 */
export function resolveShiftTimestamp(captureIso?: string | null, serverIso?: string | null): string | null {
  if (!captureIso) return serverIso || null;
  if (!serverIso) return captureIso;
  const capMs = new Date(captureIso).getTime();
  const srvMs = new Date(serverIso).getTime();
  if (Number.isNaN(capMs)) return serverIso;
  if (Number.isNaN(srvMs)) return captureIso;
  const diffMins = (capMs - srvMs) / 60000;
  if (diffMins >= 270 && diffMins <= 345) {
    return new Date(capMs - 330 * 60000).toISOString();
  }
  return captureIso;
}

export function toIstDateIso(iso?: string | null): string {
  if (!iso) return '';
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return '';
  return new Date(ms + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function toIstMinutesFromMidnight(iso?: string | null): number | null {
  if (!iso) return null;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  const ist = new Date(ms + 5.5 * 60 * 60 * 1000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

export function formatIstClock(iso?: string | null): string {
  if (!iso) return '--';
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return '--';
  return new Date(ms).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

export function formatMinutesLabel(mins: number): string {
  if (mins <= 0) return '0h 00m';
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

function parseShiftHhMm(raw?: string | null, fallback = '09:00'): number {
  const s = (raw || fallback).trim().slice(0, 5);
  const [hStr, mStr] = s.split(':');
  const h = parseInt(hStr || '9', 10);
  const m = parseInt(mStr || '0', 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return 9 * 60;
  return h * 60 + m;
}

export function shiftDateIso(dateIso: string, deltaDays: number): string {
  const ms = new Date(`${dateIso}T00:00:00.000Z`).getTime() + deltaDays * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function getMondayOfWeekIso(dateIso: string): string {
  const dow = istDateDayOfWeek(dateIso); // 0=Sun..6=Sat
  const delta = dow === 0 ? -6 : 1 - dow;
  return shiftDateIso(dateIso, delta);
}

function istDateDayOfWeek(dateIso: string): number {
  return new Date(`${dateIso}T00:00:00.000Z`).getUTCDay();
}

async function readJson<T>(path: string, fallback: T): Promise<T> {
  try {
    const { data: signed } = await supabaseAdmin.storage.from(BUCKET).createSignedUrl(path, 30);
    if (signed?.signedUrl) {
      const res = await fetch(`${signed.signedUrl}&_t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        return JSON.parse(await res.text()) as T;
      }
    }
    const { data, error } = await supabaseAdmin.storage.from(BUCKET).download(path);
    if (!error && data) {
      return JSON.parse(await data.text()) as T;
    }
  } catch (_) {}
  return fallback;
}

async function writeJson(path: string, value: unknown): Promise<void> {
  const buf = Buffer.from(JSON.stringify(value, null, 2));
  const { error } = await supabaseAdmin.storage.from(BUCKET).upload(path, buf, {
    contentType: 'application/json',
    upsert: true,
  });
  if (error) throw error;
}

export async function loadDevices(): Promise<BiometricDevice[]> {
  const list = await readJson<BiometricDevice[]>(DEVICES_PATH, []);
  return Array.isArray(list) ? list : [];
}

export async function saveDevices(devices: BiometricDevice[]): Promise<void> {
  await writeJson(DEVICES_PATH, devices);
}

export async function loadOfficeStaff(): Promise<OfficeEmployee[]> {
  const list = await readJson<OfficeEmployee[]>(OFFICE_STAFF_PATH, []);
  return Array.isArray(list) ? list : [];
}

export async function saveOfficeStaff(staff: OfficeEmployee[]): Promise<void> {
  await writeJson(OFFICE_STAFF_PATH, staff);
}

export interface ResolvedShiftSchedule {
  shiftCode: string;
  shiftName: string;
  shiftLabel: string;
  shiftStart: string;
  shiftEnd: string;
  isOff: boolean;
  isFlexible: boolean;
  isOvernight: boolean;
  source: 'override' | 'pattern' | 'member_default' | 'policy';
}

export async function loadPolicy(): Promise<AttendancePolicy> {
  const p = await readJson<Partial<AttendancePolicy>>(POLICIES_PATH, DEFAULT_POLICY);
  return { ...DEFAULT_POLICY, ...p };
}

export async function savePolicy(policy: AttendancePolicy): Promise<void> {
  await writeJson(POLICIES_PATH, policy);
}

export async function loadLeaves(): Promise<LeaveRequest[]> {
  const list = await readJson<LeaveRequest[]>(LEAVES_PATH, []);
  return Array.isArray(list) ? list : [];
}

export async function saveLeaves(leaves: LeaveRequest[]): Promise<void> {
  await writeJson(LEAVES_PATH, leaves);
}

export async function loadHolidays(): Promise<CompanyHoliday[]> {
  const list = await readJson<CompanyHoliday[]>(HOLIDAYS_PATH, []);
  return Array.isArray(list) ? list : [];
}

export async function saveHolidays(holidays: CompanyHoliday[]): Promise<void> {
  await writeJson(HOLIDAYS_PATH, holidays);
}

export async function loadCorrections(): Promise<AttendanceCorrection[]> {
  const list = await readJson<AttendanceCorrection[]>(CORRECTIONS_PATH, []);
  return Array.isArray(list) ? list : [];
}

export async function saveCorrections(corrections: AttendanceCorrection[]): Promise<void> {
  await writeJson(CORRECTIONS_PATH, corrections);
}

export async function loadAuditLogs(): Promise<AttendanceAuditLog[]> {
  const list = await readJson<AttendanceAuditLog[]>(AUDIT_PATH, []);
  return Array.isArray(list) ? list : [];
}

export async function appendAuditLog(entry: Omit<AttendanceAuditLog, 'id' | 'timestamp'>): Promise<void> {
  const existing = await loadAuditLogs();
  const next: AttendanceAuditLog = {
    id: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  await writeJson(AUDIT_PATH, [next, ...existing].slice(0, 500));
}

export async function loadShiftTemplates(): Promise<ShiftTemplate[]> {
  const list = await readJson<ShiftTemplate[]>(SHIFT_TEMPLATES_PATH, []);
  if (!Array.isArray(list) || list.length === 0) return [...DEFAULT_SHIFT_TEMPLATES];
  const byCode = new Map<string, ShiftTemplate>();
  for (const tpl of list) {
    if (tpl && tpl.code) byCode.set(tpl.code.toUpperCase(), tpl);
  }
  for (const def of DEFAULT_SHIFT_TEMPLATES) {
    if (!byCode.has(def.code.toUpperCase())) byCode.set(def.code.toUpperCase(), def);
  }
  return Array.from(byCode.values());
}

export async function saveShiftTemplates(templates: ShiftTemplate[]): Promise<void> {
  await writeJson(SHIFT_TEMPLATES_PATH, templates);
}

export async function loadWeeklyPatterns(): Promise<WeeklyPatternMap> {
  const raw = await readJson<WeeklyPatternMap>(WEEKLY_PATTERNS_PATH, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}

export async function saveWeeklyPatterns(patterns: WeeklyPatternMap): Promise<void> {
  await writeJson(WEEKLY_PATTERNS_PATH, patterns);
}

export async function loadRosterForMonth(monthYm: string): Promise<RosterOverride[]> {
  if (!/^\d{4}-\d{2}$/.test(monthYm)) return [];
  const list = await readJson<RosterOverride[]>(rosterPathForMonth(monthYm), []);
  return Array.isArray(list) ? list : [];
}

export async function saveRosterForMonth(monthYm: string, overrides: RosterOverride[]): Promise<void> {
  if (!/^\d{4}-\d{2}$/.test(monthYm)) return;
  await writeJson(rosterPathForMonth(monthYm), overrides);
}

export function isOvernightWindow(startHhMm: string, endHhMm: string): boolean {
  const s = parseShiftHhMm(startHhMm, '09:00');
  const e = parseShiftHhMm(endHhMm, '18:00');
  return e < s;
}

export function buildScheduleLabel(
  code: string,
  start: string,
  end: string,
  isOff: boolean,
  isFlexible: boolean
): string {
  if (isOff) return 'Week Off';
  if (isFlexible) return `${code || 'OUT'} • Out Duty (Flex)`;
  return `${code ? `${code} • ` : ''}${start}–${end}`;
}

export function resolveEmployeeSchedule(params: {
  member: UnifiedStaffMember;
  date: string;
  policy: AttendancePolicy;
  overridesMap: Map<string, RosterOverride>;
  weeklyPatterns: WeeklyPatternMap;
}): ResolvedShiftSchedule {
  const { member, date, policy, overridesMap, weeklyPatterns } = params;
  const ov = overridesMap.get(`${member.id}|${date}`);
  if (ov) {
    return {
      shiftCode: ov.shiftCode,
      shiftName: ov.shiftName,
      shiftLabel: buildScheduleLabel(ov.shiftCode, ov.shiftStart, ov.shiftEnd, ov.isOff, ov.isFlexible),
      shiftStart: ov.shiftStart,
      shiftEnd: ov.shiftEnd,
      isOff: Boolean(ov.isOff),
      isFlexible: Boolean(ov.isFlexible),
      isOvernight: Boolean(ov.isOvernight ?? isOvernightWindow(ov.shiftStart, ov.shiftEnd)),
      source: 'override',
    };
  }

  const dowKey = String(istDateDayOfWeek(date));
  const pat = weeklyPatterns[member.id]?.[dowKey];
  if (pat) {
    return {
      shiftCode: pat.shiftCode,
      shiftName: pat.shiftName,
      shiftLabel: buildScheduleLabel(pat.shiftCode, pat.shiftStart, pat.shiftEnd, pat.isOff, pat.isFlexible),
      shiftStart: pat.shiftStart,
      shiftEnd: pat.shiftEnd,
      isOff: Boolean(pat.isOff),
      isFlexible: Boolean(pat.isFlexible),
      isOvernight: Boolean(pat.isOvernight ?? isOvernightWindow(pat.shiftStart, pat.shiftEnd)),
      source: 'pattern',
    };
  }

  if (policy.weeklyOffDays.includes(istDateDayOfWeek(date))) {
    return {
      shiftCode: 'OFF',
      shiftName: 'Week Off',
      shiftLabel: 'Week Off',
      shiftStart: '00:00',
      shiftEnd: '00:00',
      isOff: true,
      isFlexible: false,
      isOvernight: false,
      source: 'policy',
    };
  }

  const hasCustomMemberShift = Boolean(member.shiftStart && member.shiftStart !== policy.shiftStart);
  const start = member.shiftStart || policy.shiftStart;
  const end = member.shiftEnd || policy.shiftEnd;
  const overnight = isOvernightWindow(start, end);
  return {
    shiftCode: overnight ? 'NT' : 'STD',
    shiftName: overnight ? 'Night Shift' : 'Standard Shift',
    shiftLabel: buildScheduleLabel(overnight ? 'NT' : 'STD', start, end, false, false),
    shiftStart: start,
    shiftEnd: end,
    isOff: false,
    isFlexible: false,
    isOvernight: overnight,
    source: hasCustomMemberShift ? 'member_default' : 'policy',
  };
}

export async function upsertRosterOverrides(entries: RosterOverride[]): Promise<{ savedCount: number; months: string[] }> {
  if (entries.length === 0) return { savedCount: 0, months: [] };
  const byMonth = new Map<string, RosterOverride[]>();
  const nowIso = new Date().toISOString();
  for (const e of entries) {
    if (!e.employeeId || !/^\d{4}-\d{2}-\d{2}$/.test(e.date)) continue;
    const ym = e.date.slice(0, 7);
    const list = byMonth.get(ym) || [];
    list.push({
      ...e,
      isOvernight: Boolean(e.isOvernight ?? isOvernightWindow(e.shiftStart, e.shiftEnd)),
      updatedAt: e.updatedAt || nowIso,
    });
    byMonth.set(ym, list);
  }

  const months = Array.from(byMonth.keys());
  await Promise.all(
    months.map(async (ym) => {
      const existing = await loadRosterForMonth(ym);
      const merged = new Map<string, RosterOverride>();
      for (const item of existing) merged.set(`${item.employeeId}|${item.date}`, item);
      for (const item of byMonth.get(ym) || []) merged.set(`${item.employeeId}|${item.date}`, item);
      await saveRosterForMonth(ym, Array.from(merged.values()));
    })
  );
  return { savedCount: entries.length, months };
}

export async function getEffectiveWeekRoster(weekStartInput?: string) {
  const todayIst = getTodayIstIso();
  const weekStart = getMondayOfWeekIso(
    weekStartInput && /^\d{4}-\d{2}-\d{2}$/.test(weekStartInput) ? weekStartInput : todayIst
  );
  const weekDates = Array.from({ length: 7 }, (_, i) => shiftDateIso(weekStart, i));
  const monthsNeeded = Array.from(new Set(weekDates.map((d) => d.slice(0, 7))));

  const [staff, policy, shiftTemplates, weeklyPatterns, ...overrideArrays] = await Promise.all([
    loadUnifiedStaffRoster(),
    loadPolicy(),
    loadShiftTemplates(),
    loadWeeklyPatterns(),
    ...monthsNeeded.map((ym) => loadRosterForMonth(ym)),
  ]);

  const overridesMap = new Map<string, RosterOverride>();
  for (const ov of overrideArrays.flat()) {
    overridesMap.set(`${ov.employeeId}|${ov.date}`, ov);
  }

  const rows = staff.map((member) => ({
    employeeId: member.id,
    employeeCode: member.employeeCode,
    employeeName: member.fullName,
    staffType: member.staffType,
    role: member.role,
    department: member.department,
    officeLocation: member.officeLocation,
    days: weekDates.map((d) => ({
      date: d,
      ...resolveEmployeeSchedule({ member, date: d, policy, overridesMap, weeklyPatterns }),
    })),
  }));

  return { weekStart, weekDates, todayIst, policy, shiftTemplates, weeklyPatterns, rows, staff };
}

export async function loadPunchesForMonth(ym: string): Promise<BiometricPunch[]> {
  const list = await readJson<BiometricPunch[]>(punchesPathForMonth(ym), []);
  return Array.isArray(list) ? list : [];
}

export async function recordBiometricPunches(
  incoming: Array<{
    deviceCode: string;
    biometricId: string;
    punchTime: string;
    punchType?: 'in' | 'out' | 'auto';
    verifyMode?: 'fingerprint' | 'face' | 'card' | 'csv' | 'manual';
    source?: string;
  }>
): Promise<{ inserted: number; duplicates: number; matchedUsers: number }> {
  if (incoming.length === 0) return { inserted: 0, duplicates: 0, matchedUsers: 0 };

  const [officeStaff, usersRes, devices] = await Promise.all([
    loadOfficeStaff(),
    supabaseAdmin.from('users').select('id, employee_code, full_name, is_active'),
    loadDevices(),
  ]);
  const portalUsers = usersRes.data || [];

  // Build quick lookup by normalized biometricId / employeeCode
  const empLookup = new Map<string, { id: string; code: string; name: string }>();
  for (const u of portalUsers) {
    if (u.employee_code) {
      empLookup.set(String(u.employee_code).trim().toLowerCase(), {
        id: u.id,
        code: u.employee_code,
        name: u.full_name,
      });
    }
  }
  for (const o of officeStaff) {
    if (o.biometricId) {
      empLookup.set(o.biometricId.trim().toLowerCase(), {
        id: o.id,
        code: o.employeeCode,
        name: o.fullName,
      });
    }
    if (o.employeeCode) {
      empLookup.set(o.employeeCode.trim().toLowerCase(), {
        id: o.id,
        code: o.employeeCode,
        name: o.fullName,
      });
    }
  }

  // Group punches by IST month YYYY-MM
  const byMonth = new Map<string, BiometricPunch[]>();
  let matchedUsers = 0;
  const deviceCounts = new Map<string, number>();

  for (const item of incoming) {
    const ms = new Date(item.punchTime).getTime();
    if (Number.isNaN(ms)) continue;
    const iso = new Date(ms).toISOString();
    const punchDate = toIstDateIso(iso);
    const ym = punchDate.slice(0, 7);
    const bioKey = String(item.biometricId || '').trim();
    if (!bioKey) continue;
    const matched = empLookup.get(bioKey.toLowerCase());
    if (matched) matchedUsers++;

    const punch: BiometricPunch = {
      id: `p_${ms}_${bioKey}_${Math.random().toString(36).slice(2, 6)}`,
      deviceCode: item.deviceCode || 'BIO-01',
      biometricId: bioKey,
      employeeId: matched?.id,
      employeeCode: matched?.code || bioKey,
      employeeName: matched?.name,
      punchTime: iso,
      punchDate,
      punchType: item.punchType || 'auto',
      verifyMode: item.verifyMode || 'fingerprint',
      source: item.source || 'device',
    };

    const list = byMonth.get(ym) || [];
    list.push(punch);
    byMonth.set(ym, list);
    deviceCounts.set(punch.deviceCode, (deviceCounts.get(punch.deviceCode) || 0) + 1);
  }

  let inserted = 0;
  let duplicates = 0;

  for (const [ym, items] of Array.from(byMonth.entries())) {
    const existing = await loadPunchesForMonth(ym);
    const seen = new Set(
      existing.map((p) => `${p.biometricId.toLowerCase()}|${p.punchTime.slice(0, 19)}`)
    );
    const merged = [...existing];
    for (const p of items) {
      const key = `${p.biometricId.toLowerCase()}|${p.punchTime.slice(0, 19)}`;
      if (seen.has(key)) {
        duplicates++;
        continue;
      }
      seen.add(key);
      merged.push(p);
      inserted++;
    }
    merged.sort((a, b) => b.punchTime.localeCompare(a.punchTime));
    await writeJson(punchesPathForMonth(ym), merged);
  }

  // Update matching device sync telemetry
  if (deviceCounts.size > 0 && devices.length > 0) {
    const nowIso = new Date().toISOString();
    let changed = false;
    const updatedDevices = devices.map((d) => {
      const count = deviceCounts.get(d.deviceCode) || deviceCounts.get(d.serialNumber);
      if (count) {
        changed = true;
        return {
          ...d,
          lastSyncAt: nowIso,
          lastPunchCount: (d.lastPunchCount || 0) + count,
        };
      }
      return d;
    });
    if (changed) await saveDevices(updatedDevices);
  }

  return { inserted, duplicates, matchedUsers };
}

export async function loadUnifiedStaffRoster(): Promise<UnifiedStaffMember[]> {
  const [usersData, officeStaff] = await Promise.all([
    (async () => {
      const rows: any[] = [];
      let offset = 0;
      const PAGE = 1000;
      while (offset < 10000) {
        const { data, error } = await supabaseAdmin
          .from('users')
          .select('id, employee_code, full_name, role, department, is_active, shift_start_time, shift_end_time')
          .order('full_name', { ascending: true })
          .range(offset, offset + PAGE - 1);
        if (error || !data || data.length === 0) break;
        rows.push(...data);
        if (data.length < PAGE) break;
        offset += PAGE;
      }
      return rows;
    })(),
    loadOfficeStaff(),
  ]);

  const roster: UnifiedStaffMember[] = [];
  const seenCodes = new Set<string>();

  for (const o of officeStaff) {
    if (!o.isActive) continue;
    const codeKey = (o.employeeCode || '').trim().toLowerCase();
    if (codeKey) seenCodes.add(codeKey);
    roster.push({
      id: o.id,
      employeeCode: o.employeeCode,
      biometricId: o.biometricId || o.employeeCode,
      fullName: o.fullName,
      staffType: 'office',
      role: 'office_staff',
      department: o.department || 'Operations',
      officeLocation: o.officeLocation || 'Head Office',
      shiftStart: (o.shiftStart || '09:00').slice(0, 5),
      shiftEnd: (o.shiftEnd || '18:00').slice(0, 5),
      isActive: o.isActive,
    });
  }

  for (const u of usersData) {
    if (u.is_active === false) continue;
    // Field Executives come from field_agent role; also include non-field portal staff ONLY if not duplicated in office_staff
    if (u.role !== 'field_agent') continue;
    const codeKey = (u.employee_code || '').trim().toLowerCase();
    if (codeKey && seenCodes.has(codeKey)) continue;
    roster.push({
      id: u.id,
      employeeCode: u.employee_code || '',
      biometricId: u.employee_code || '',
      fullName: u.full_name || 'Field Executive',
      staffType: 'field',
      role: u.role,
      department: u.department || 'Operations',
      officeLocation: 'Field Operations',
      shiftStart: String(u.shift_start_time || '09:00').slice(0, 5),
      shiftEnd: String(u.shift_end_time || '18:00').slice(0, 5),
      isActive: true,
    });
  }

  return roster;
}

function indexTripsAndPunches(trips: any[], allPunches: BiometricPunch[]) {
  const tripsByUserDate = new Map<string, any[]>();
  for (const t of trips) {
    const key = `${t.user_id}|${t.log_date}`;
    const list = tripsByUserDate.get(key) || [];
    list.push(t);
    tripsByUserDate.set(key, list);
  }

  const punchesByMemberDate = new Map<string, BiometricPunch[]>();
  for (const p of allPunches) {
    const keys = new Set<string>();
    if (p.employeeId) keys.add(`${p.employeeId}|${p.punchDate}`);
    if (p.employeeCode) keys.add(`${p.employeeCode.toLowerCase()}|${p.punchDate}`);
    if (p.biometricId) keys.add(`${p.biometricId.toLowerCase()}|${p.punchDate}`);
    for (const k of Array.from(keys)) {
      const list = punchesByMemberDate.get(k) || [];
      list.push(p);
      punchesByMemberDate.set(k, list);
    }
  }
  return { tripsByUserDate, punchesByMemberDate };
}

function getMemberDayPunches(
  punchesByMemberDate: Map<string, BiometricPunch[]>,
  member: UnifiedStaffMember,
  date: string
): BiometricPunch[] {
  const raw =
    punchesByMemberDate.get(`${member.id}|${date}`) ||
    punchesByMemberDate.get(`${member.biometricId.toLowerCase()}|${date}`) ||
    punchesByMemberDate.get(`${member.employeeCode.toLowerCase()}|${date}`) ||
    [];
  return [...raw].sort((a, b) => a.punchTime.localeCompare(b.punchTime));
}

function resolveDayPunchesForSchedule(params: {
  member: UnifiedStaffMember;
  date: string;
  schedule: ResolvedShiftSchedule;
  prevSchedule: ResolvedShiftSchedule;
  punchesByMemberDate: Map<string, BiometricPunch[]>;
}): BiometricPunch[] {
  const { member, date, schedule, prevSchedule, punchesByMemberDate } = params;
  let todayPunches = getMemberDayPunches(punchesByMemberDate, member, date);

  // If previous day was an overnight shift and actually had an afternoon/evening punch,
  // punches before noon (12:00 IST) today belong to yesterday's overnight checkout.
  if (prevSchedule.isOvernight) {
    const prevDate = shiftDateIso(date, -1);
    const prevPunches = getMemberDayPunches(punchesByMemberDate, member, prevDate);
    const hadEveningStart = prevPunches.some((p) => {
      const mins = toIstMinutesFromMidnight(p.punchTime);
      return mins !== null && mins >= 12 * 60;
    });
    if (hadEveningStart) {
      const prevEndCutoff = Math.min(12 * 60, parseShiftHhMm(prevSchedule.shiftEnd, '06:00') + 240);
      todayPunches = todayPunches.filter((p) => {
        const mins = toIstMinutesFromMidnight(p.punchTime);
        return mins === null || mins > prevEndCutoff;
      });
    }
  }

  if (!schedule.isOvernight) {
    return todayPunches;
  }

  // Overnight shift starting on `date`: check-ins start afternoon/evening on `date`,
  // and checkout punch arrives on `date + 1` morning up to shiftEnd + 4h (max 12:00 PM).
  const shiftStartMins = parseShiftHhMm(schedule.shiftStart, '21:00');
  const eveningStartFloor = Math.max(12 * 60, shiftStartMins - 180);
  const eveningPunches = todayPunches.filter((p) => {
    const mins = toIstMinutesFromMidnight(p.punchTime);
    return mins !== null && mins >= eveningStartFloor;
  });

  if (eveningPunches.length === 0) {
    return todayPunches;
  }

  const nextDate = shiftDateIso(date, 1);
  const nextDayCutoff = Math.min(12 * 60, parseShiftHhMm(schedule.shiftEnd, '06:00') + 240);
  const nextMorningPunches = getMemberDayPunches(punchesByMemberDate, member, nextDate).filter((p) => {
    const mins = toIstMinutesFromMidnight(p.punchTime);
    return mins !== null && mins <= nextDayCutoff;
  });

  return [...eveningPunches, ...nextMorningPunches].sort((a, b) => a.punchTime.localeCompare(b.punchTime));
}

function buildDayRow(params: {
  member: UnifiedStaffMember;
  date: string;
  todayIst: string;
  policy: AttendancePolicy;
  schedule: ResolvedShiftSchedule;
  dayTrips: any[];
  dayPunches: BiometricPunch[];
  approvedLeave: LeaveRequest | undefined;
  holiday: CompanyHoliday | undefined;
  correction: AttendanceCorrection | undefined;
}): DailyAttendanceRow {
  const { member, date, todayIst, policy, schedule, dayTrips, dayPunches, approvedLeave, holiday, correction } = params;
  const shiftStartStr = schedule.shiftStart || member.shiftStart || policy.shiftStart;
  const shiftEndStr = schedule.shiftEnd || member.shiftEnd || policy.shiftEnd;
  const shiftStartMins = parseShiftHhMm(shiftStartStr, policy.shiftStart);
  const graceCutoffMins = shiftStartMins + policy.graceMinutes;

  let checkInIso: string | null = null;
  let checkOutIso: string | null = null;
  let checkInDisplay = '--';
  let checkOutDisplay = '--';
  let workMinutes = 0;
  let workHoursDisplay = '--';
  let status: AttendanceStatus = 'absent';
  let source: DailyAttendanceRow['source'] = 'none';
  let isLate = false;
  let lateByMinutes = 0;
  let deviceCode: string | null = null;

  const sortedTrips = [...dayTrips].sort((a, b) =>
    String(resolveShiftTimestamp(a.start_capture_timestamp, a.created_at) || '').localeCompare(
      String(resolveShiftTimestamp(b.start_capture_timestamp, b.created_at) || '')
    )
  );
  const sortedPunches = [...dayPunches].sort((a, b) => a.punchTime.localeCompare(b.punchTime));

  if (member.staffType === 'field' && sortedTrips.length > 0) {
    source = 'field_shift';
    const first = sortedTrips[0];
    checkInIso = resolveShiftTimestamp(first.start_capture_timestamp, first.created_at);
    checkInDisplay = formatIstClock(checkInIso);

    const activeShift = sortedTrips.find((t) => t.approval_status === 'active');
    const nowMs = Date.now();
    let totalMs = 0;

    for (const t of sortedTrips) {
      const sStr = resolveShiftTimestamp(t.start_capture_timestamp, t.created_at);
      const sMs = sStr ? new Date(sStr).getTime() : 0;
      if (!sMs) continue;
      if (t.approval_status === 'active') {
        if (date === todayIst) {
          totalMs += Math.max(0, nowMs - sMs);
        }
      } else {
        const eStr = resolveShiftTimestamp(t.end_capture_timestamp, t.submitted_at || t.updated_at);
        const eMs = eStr ? new Date(eStr).getTime() : 0;
        if (eMs > sMs) {
          totalMs += eMs - sMs;
        }
      }
    }

    workMinutes = Math.round(totalMs / 60000);
    if (!schedule.isFlexible && !schedule.isOff) {
      const inMins = toIstMinutesFromMidnight(checkInIso);
      if (inMins !== null && inMins > graceCutoffMins) {
        isLate = true;
        lateByMinutes = inMins - shiftStartMins;
      }
    }

    if (activeShift) {
      if (date === todayIst) {
        checkOutIso = null;
        checkOutDisplay = 'Active';
        workHoursDisplay = workMinutes > 0 ? `${formatMinutesLabel(workMinutes)} (Live)` : 'Running';
        status = 'on_duty';
      } else {
        checkOutIso = null;
        checkOutDisplay = 'Missing End';
        workHoursDisplay = '--';
        status = 'incomplete';
      }
    } else {
      const last = sortedTrips[sortedTrips.length - 1];
      checkOutIso = resolveShiftTimestamp(last.end_capture_timestamp, last.submitted_at || last.updated_at);
      checkOutDisplay = formatIstClock(checkOutIso);
      workHoursDisplay = formatMinutesLabel(workMinutes);
      if (schedule.isFlexible) {
        status = 'present';
      } else if (workMinutes > 0 && workMinutes < policy.minFullDayHours * 60) {
        status = 'half_day';
      } else {
        status = isLate ? 'late' : 'present';
      }
    }
  } else if (sortedPunches.length > 0) {
    source = 'biometric';
    const firstPunch = sortedPunches[0];
    const lastPunch = sortedPunches[sortedPunches.length - 1];
    deviceCode = firstPunch.deviceCode;
    checkInIso = firstPunch.punchTime;
    checkInDisplay = formatIstClock(checkInIso);

    if (!schedule.isFlexible && !schedule.isOff) {
      const inMins = toIstMinutesFromMidnight(checkInIso);
      if (inMins !== null && inMins > graceCutoffMins) {
        isLate = true;
        lateByMinutes = inMins - shiftStartMins;
      }
    }

    const diffMs = new Date(lastPunch.punchTime).getTime() - new Date(firstPunch.punchTime).getTime();
    const hasDistinctCheckout = sortedPunches.length >= 2 && diffMs >= 60_000;

    if (hasDistinctCheckout) {
      checkOutIso = lastPunch.punchTime;
      checkOutDisplay = formatIstClock(checkOutIso);
      workMinutes = Math.round(diffMs / 60000);
      workHoursDisplay = formatMinutesLabel(workMinutes);
      if (schedule.isFlexible) {
        status = 'present';
      } else if (workMinutes < policy.minFullDayHours * 60 && workMinutes >= policy.minHalfDayHours * 60) {
        status = 'half_day';
      } else {
        status = isLate ? 'late' : 'present';
      }
    } else if (
      date === todayIst ||
      (schedule.isOvernight &&
        shiftDateIso(date, 1) === todayIst &&
        (toIstMinutesFromMidnight(new Date().toISOString()) ?? 1440) <= parseShiftHhMm(shiftEndStr, '06:00') + 240)
    ) {
      checkOutIso = null;
      checkOutDisplay = '--';
      const elapsed = Math.max(0, Math.round((Date.now() - new Date(firstPunch.punchTime).getTime()) / 60000));
      workMinutes = elapsed;
      workHoursDisplay = elapsed > 0 ? `${formatMinutesLabel(elapsed)} (In)` : 'Running';
      status = 'in_office';
    } else {
      checkOutIso = null;
      checkOutDisplay = 'Missing Out';
      workMinutes = 0;
      workHoursDisplay = '--';
      status = 'incomplete';
    }
  } else if (approvedLeave) {
    status = 'leave';
    source = 'leave';
  } else if (holiday) {
    status = 'holiday';
    source = 'holiday';
  } else if (schedule.isOff) {
    status = 'weekly_off';
    source = 'weekly_off';
  } else {
    status = 'absent';
    source = 'none';
  }

  // Apply approved manual correction non-destructively
  let isCorrected = false;
  if (correction && correction.status === 'approved') {
    isCorrected = true;
    source = 'manual';
    if (correction.newCheckIn) {
      checkInIso = correction.newCheckIn;
      checkInDisplay = formatIstClock(checkInIso);
    }
    if (correction.newCheckOut) {
      checkOutIso = correction.newCheckOut;
      checkOutDisplay = formatIstClock(checkOutIso);
    }
    if (checkInIso && checkOutIso) {
      const m = Math.max(
        0,
        Math.round((new Date(checkOutIso).getTime() - new Date(checkInIso).getTime()) / 60000)
      );
      workMinutes = m;
      workHoursDisplay = formatMinutesLabel(m);
    }
    status = correction.newStatus;
  }

  const overtimeMinutes = Math.max(0, workMinutes - policy.overtimeAfterHours * 60);

  return {
    employeeId: member.id,
    employeeCode: member.employeeCode,
    biometricId: member.biometricId,
    employeeName: member.fullName,
    staffType: member.staffType,
    role: member.role,
    department: member.department,
    officeLocation: member.officeLocation,
    deviceCode,
    date,
    shiftCode: schedule.shiftCode,
    shiftLabel: schedule.shiftLabel,
    shiftStart: shiftStartStr,
    shiftEnd: shiftEndStr,
    isFlexibleShift: schedule.isFlexible,
    checkInIso,
    checkInDisplay,
    checkOutIso,
    checkOutDisplay,
    workMinutes,
    workHoursDisplay,
    overtimeMinutes,
    isLate,
    lateByMinutes,
    isCorrected,
    status,
    source,
    shiftCount: sortedTrips.length,
    tripIds: sortedTrips.map((t) => t.id),
    startOdoUrl: sortedTrips[0]?.start_odometer_image_url || null,
    endOdoUrl: sortedTrips[sortedTrips.length - 1]?.end_odometer_image_url || null,
    startLat: sortedTrips[0]?.start_lat ?? null,
    startLng: sortedTrips[0]?.start_lng ?? null,
  };
}

async function fetchTripLogsWindow(params: {
  fromDate: string;
  toDate: string;
  selectCols: string;
}): Promise<any[]> {
  const rows: any[] = [];
  const PAGE = 1000;
  let offset = 0;
  while (offset < 25000) {
    const { data, error } = await supabaseAdmin
      .from('trip_logs')
      .select(params.selectCols)
      .gte('log_date', params.fromDate)
      .lte('log_date', params.toDate)
      .neq('approval_status', 'abandoned')
      .order('log_date', { ascending: true })
      .range(offset, offset + PAGE - 1);
    if (error || !data || data.length === 0) break;
    rows.push(...data);
    if (data.length < PAGE) break;
    offset += PAGE;
  }
  return rows;
}

function summarizeAttendanceRows(rows: DailyAttendanceRow[]) {
  const presentStatuses = new Set<AttendanceStatus>(['present', 'late', 'in_office', 'on_duty', 'half_day']);
  return {
    totalEmployees: rows.length,
    officeCount: rows.filter((r) => r.staffType === 'office').length,
    fieldCount: rows.filter((r) => r.staffType === 'field').length,
    presentToday: rows.filter((r) => presentStatuses.has(r.status)).length,
    absent: rows.filter((r) => r.status === 'absent').length,
    onLeave: rows.filter((r) => r.status === 'leave').length,
    weeklyOff: rows.filter((r) => r.status === 'weekly_off').length,
    holiday: rows.filter((r) => r.status === 'holiday').length,
    onDuty: rows.filter((r) => r.status === 'on_duty').length,
    inOffice: rows.filter((r) => r.status === 'in_office').length,
    lateArrivals: rows.filter((r) => r.isLate || r.status === 'late').length,
    incompleteShifts: rows.filter((r) => r.status === 'incomplete').length,
    attendanceRatePercent:
      rows.length > 0 ? Math.round((rows.filter((r) => presentStatuses.has(r.status)).length / rows.length) * 100) : 0,
  };
}

export async function getAttendanceRangeData(fromDateInput: string, toDateInput: string) {
  const todayIst = getTodayIstIso();
  const rawFrom = /^\d{4}-\d{2}-\d{2}$/.test(fromDateInput) ? fromDateInput : todayIst;
  const rawTo = /^\d{4}-\d{2}-\d{2}$/.test(toDateInput) ? toDateInput : rawFrom;
  const fromDate = rawFrom <= rawTo ? rawFrom : rawTo;
  const toDate = rawFrom <= rawTo ? rawTo : rawFrom;

  // Build inclusive list of dates (max 62 days to keep response fast)
  const dates: string[] = [];
  let cursor = fromDate;
  while (cursor <= toDate && dates.length < 62) {
    dates.push(cursor);
    cursor = shiftDateIso(cursor, 1);
  }
  const effectiveTo = dates[dates.length - 1] || toDate;
  const prevMinDate = shiftDateIso(fromDate, -1);
  const nextMaxDate = shiftDateIso(effectiveTo, 1);
  const monthsNeeded = Array.from(
    new Set([...dates.map((d) => d.slice(0, 7)), prevMinDate.slice(0, 7), nextMaxDate.slice(0, 7)])
  );

  const [
    roster,
    policy,
    leaves,
    holidays,
    corrections,
    weeklyPatterns,
    shiftTemplates,
    trips,
    ...punchAndRosterArrays
  ] = await Promise.all([
    loadUnifiedStaffRoster(),
    loadPolicy(),
    loadLeaves(),
    loadHolidays(),
    loadCorrections(),
    loadWeeklyPatterns(),
    loadShiftTemplates(),
    fetchTripLogsWindow({
      fromDate,
      toDate: effectiveTo,
      selectCols:
        'id, user_id, log_date, approval_status, start_capture_timestamp, end_capture_timestamp, submitted_at, created_at, updated_at, start_odometer_image_url, end_odometer_image_url, start_lat, start_lng',
    }),
    ...monthsNeeded.map((m) => loadPunchesForMonth(m)),
    ...monthsNeeded.map((m) => loadRosterForMonth(m)),
  ]);

  const allPunches = (punchAndRosterArrays.slice(0, monthsNeeded.length) as BiometricPunch[][]).flat();
  const allOverrides = (punchAndRosterArrays.slice(monthsNeeded.length) as RosterOverride[][]).flat();
  const overridesMap = new Map<string, RosterOverride>();
  for (const ov of allOverrides) {
    overridesMap.set(`${ov.employeeId}|${ov.date}`, ov);
  }

  const { tripsByUserDate, punchesByMemberDate } = indexTripsAndPunches(trips, allPunches);

  const holidayMap = new Map<string, CompanyHoliday>();
  for (const h of holidays) holidayMap.set(h.date, h);

  const correctionMap = new Map<string, AttendanceCorrection>();
  for (const c of corrections) {
    if (c.status === 'approved') {
      correctionMap.set(`${c.employeeId}|${c.date}`, c);
    }
  }

  const findLeave = (empId: string, d: string) =>
    leaves.find((l) => l.status === 'approved' && l.employeeId === empId && l.fromDate <= d && l.toDate >= d);

  const rows: DailyAttendanceRow[] = [];
  for (const d of dates) {
    if (d > todayIst) continue;
    for (const member of roster) {
      const schedule = resolveEmployeeSchedule({ member, date: d, policy, overridesMap, weeklyPatterns });
      const prevSchedule = resolveEmployeeSchedule({
        member,
        date: shiftDateIso(d, -1),
        policy,
        overridesMap,
        weeklyPatterns,
      });
      rows.push(
        buildDayRow({
          member,
          date: d,
          todayIst,
          policy,
          schedule,
          dayTrips: tripsByUserDate.get(`${member.id}|${d}`) || [],
          dayPunches: resolveDayPunchesForSchedule({
            member,
            date: d,
            schedule,
            prevSchedule,
            punchesByMemberDate,
          }),
          approvedLeave: findLeave(member.id, d),
          holiday: holidayMap.get(d),
          correction: correctionMap.get(`${member.id}|${d}`),
        })
      );
    }
  }

  return {
    fromDate,
    toDate: effectiveTo,
    dates,
    todayIst,
    policy,
    shiftTemplates,
    summary: summarizeAttendanceRows(rows),
    rows,
  };
}

export async function getAttendanceDashboardData(targetDate?: string) {
  const todayIst = getTodayIstIso();
  const date = targetDate || todayIst;
  const dates7 = Array.from({ length: 7 }, (_, i) => shiftDateIso(date, i - 6));
  const minDate = dates7[0];
  const prevMinDate = shiftDateIso(minDate, -1);
  const nextDate = shiftDateIso(date, 1);
  const monthsNeeded = Array.from(
    new Set([...dates7.map((d) => d.slice(0, 7)), prevMinDate.slice(0, 7), nextDate.slice(0, 7)])
  );

  const [
    roster,
    policy,
    leaves,
    holidays,
    corrections,
    devices,
    weeklyPatterns,
    shiftTemplates,
    trips,
    ...punchAndRosterArrays
  ] = await Promise.all([
    loadUnifiedStaffRoster(),
    loadPolicy(),
    loadLeaves(),
    loadHolidays(),
    loadCorrections(),
    loadDevices(),
    loadWeeklyPatterns(),
    loadShiftTemplates(),
    fetchTripLogsWindow({
      fromDate: minDate,
      toDate: date,
      selectCols:
        'id, user_id, log_date, approval_status, start_capture_timestamp, end_capture_timestamp, submitted_at, created_at, updated_at, start_odometer_image_url, end_odometer_image_url, start_lat, start_lng',
    }),
    ...monthsNeeded.map((m) => loadPunchesForMonth(m)),
    ...monthsNeeded.map((m) => loadRosterForMonth(m)),
  ]);
  const allPunches = (punchAndRosterArrays.slice(0, monthsNeeded.length) as BiometricPunch[][]).flat();
  const allOverrides = (punchAndRosterArrays.slice(monthsNeeded.length) as RosterOverride[][]).flat();
  const overridesMap = new Map<string, RosterOverride>();
  for (const ov of allOverrides) {
    overridesMap.set(`${ov.employeeId}|${ov.date}`, ov);
  }

  const { tripsByUserDate, punchesByMemberDate } = indexTripsAndPunches(trips, allPunches);

  const holidayMap = new Map<string, CompanyHoliday>();
  for (const h of holidays) holidayMap.set(h.date, h);

  const correctionMap = new Map<string, AttendanceCorrection>();
  for (const c of corrections) {
    if (c.status === 'approved') {
      correctionMap.set(`${c.employeeId}|${c.date}`, c);
    }
  }

  const findLeave = (empId: string, d: string) =>
    leaves.find((l) => l.status === 'approved' && l.employeeId === empId && l.fromDate <= d && l.toDate >= d);

  const computeRowsForDate = (d: string): DailyAttendanceRow[] =>
    roster.map((member) => {
      const dayTrips = tripsByUserDate.get(`${member.id}|${d}`) || [];
      const schedule = resolveEmployeeSchedule({ member, date: d, policy, overridesMap, weeklyPatterns });
      const prevSchedule = resolveEmployeeSchedule({
        member,
        date: shiftDateIso(d, -1),
        policy,
        overridesMap,
        weeklyPatterns,
      });
      const bioPunches = resolveDayPunchesForSchedule({
        member,
        date: d,
        schedule,
        prevSchedule,
        punchesByMemberDate,
      });
      return buildDayRow({
        member,
        date: d,
        todayIst,
        policy,
        schedule,
        dayTrips,
        dayPunches: bioPunches,
        approvedLeave: findLeave(member.id, d),
        holiday: holidayMap.get(d),
        correction: correctionMap.get(`${member.id}|${d}`),
      });
    });

  const rows = computeRowsForDate(date);
  const presentStatuses = new Set<AttendanceStatus>(['present', 'late', 'in_office', 'on_duty', 'half_day']);
  const summary = summarizeAttendanceRows(rows);

  const trend7Days = dates7.map((d) => {
    const dayRows = d === date ? rows : computeRowsForDate(d);
    const officeRows = dayRows.filter((r) => r.staffType === 'office');
    const fieldRows = dayRows.filter((r) => r.staffType === 'field');
    const totalPresent = dayRows.filter((r) => presentStatuses.has(r.status)).length;
    const officePresent = officeRows.filter((r) => presentStatuses.has(r.status)).length;
    const fieldPresent = fieldRows.filter((r) => presentStatuses.has(r.status)).length;
    const label = new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    });
    return {
      date: d,
      label,
      overallPct: dayRows.length > 0 ? Math.round((totalPresent / dayRows.length) * 100) : 0,
      officePct: officeRows.length > 0 ? Math.round((officePresent / officeRows.length) * 100) : 0,
      fieldPct: fieldRows.length > 0 ? Math.round((fieldPresent / fieldRows.length) * 100) : 0,
      present: totalPresent,
      total: dayRows.length,
    };
  });

  const nowMs = Date.now();
  const deviceStatuses = devices.map((d) => {
    const syncMs = d.lastSyncAt ? new Date(d.lastSyncAt).getTime() : 0;
    const minsAgo = syncMs > 0 ? Math.floor((nowMs - syncMs) / 60000) : null;
    const isOnline = d.isActive && minsAgo !== null && minsAgo <= 180;
    return {
      ...d,
      onlineStatus: isOnline ? 'online' : d.lastSyncAt ? 'idle' : 'awaiting_sync',
      minutesSinceSync: minsAgo,
    };
  });

  return {
    date,
    todayIst,
    policy,
    shiftTemplates,
    summary,
    rows,
    trend7Days,
    devices: deviceStatuses,
    recentPunches: allPunches.filter((p) => p.punchDate === date).slice(0, 100),
  };
}

export async function getMonthlyAttendanceData(monthYm: string, staffTypeFilter: 'all' | StaffType = 'all') {
  const [yStr, mStr] = monthYm.split('-');
  const year = parseInt(yStr, 10);
  const month = parseInt(mStr, 10);
  const daysInMonth = new Date(year, month, 0).getDate();
  const fromDate = `${monthYm}-01`;
  const toDate = `${monthYm}-${String(daysInMonth).padStart(2, '0')}`;
  const todayIst = getTodayIstIso();
  const prevMonthYm = shiftDateIso(fromDate, -1).slice(0, 7);
  const nextMonthYm = shiftDateIso(toDate, 1).slice(0, 7);
  const monthsNeeded = Array.from(new Set([prevMonthYm, monthYm, nextMonthYm]));

  const [rosterAll, policy, leaves, holidays, corrections, weeklyPatterns, trips, ...punchAndRoster] =
    await Promise.all([
      loadUnifiedStaffRoster(),
      loadPolicy(),
      loadLeaves(),
      loadHolidays(),
      loadCorrections(),
      loadWeeklyPatterns(),
      fetchTripLogsWindow({
        fromDate,
        toDate,
        selectCols:
          'id, user_id, log_date, approval_status, start_capture_timestamp, end_capture_timestamp, submitted_at, created_at, updated_at',
      }),
      ...monthsNeeded.map((m) => loadPunchesForMonth(m)),
      ...monthsNeeded.map((m) => loadRosterForMonth(m)),
    ]);

  const roster =
    staffTypeFilter === 'all' ? rosterAll : rosterAll.filter((m) => m.staffType === staffTypeFilter);
  const allPunches = (punchAndRoster.slice(0, monthsNeeded.length) as BiometricPunch[][]).flat();
  const allOverrides = (punchAndRoster.slice(monthsNeeded.length) as RosterOverride[][]).flat();
  const overridesMap = new Map<string, RosterOverride>();
  for (const ov of allOverrides) {
    overridesMap.set(`${ov.employeeId}|${ov.date}`, ov);
  }

  const { tripsByUserDate, punchesByMemberDate } = indexTripsAndPunches(trips, allPunches);

  const holidayMap = new Map<string, CompanyHoliday>();
  for (const h of holidays) holidayMap.set(h.date, h);

  const correctionMap = new Map<string, AttendanceCorrection>();
  for (const c of corrections) {
    if (c.status === 'approved') correctionMap.set(`${c.employeeId}|${c.date}`, c);
  }

  const allDates = Array.from(
    { length: daysInMonth },
    (_, i) => `${monthYm}-${String(i + 1).padStart(2, '0')}`
  );

  const employees = roster.map((member) => {
    let presentDays = 0;
    let lateDays = 0;
    let absentDays = 0;
    let leaveDays = 0;
    let incompleteDays = 0;
    let halfDays = 0;
    let totalWorkMinutes = 0;
    let totalOvertimeMinutes = 0;

    const days = allDates.map((d) => {
      const schedule = resolveEmployeeSchedule({ member, date: d, policy, overridesMap, weeklyPatterns });
      if (d > todayIst) {
        const hol = holidayMap.get(d);
        return {
          date: d,
          status: (hol ? 'holiday' : schedule.isOff ? 'weekly_off' : 'upcoming') as AttendanceStatus | 'upcoming',
          workMinutes: 0,
          checkInDisplay: '--',
          checkOutDisplay: '--',
          isLate: false,
        };
      }
      const prevSchedule = resolveEmployeeSchedule({
        member,
        date: shiftDateIso(d, -1),
        policy,
        overridesMap,
        weeklyPatterns,
      });
      const row = buildDayRow({
        member,
        date: d,
        todayIst,
        policy,
        schedule,
        dayTrips: tripsByUserDate.get(`${member.id}|${d}`) || [],
        dayPunches: resolveDayPunchesForSchedule({
          member,
          date: d,
          schedule,
          prevSchedule,
          punchesByMemberDate,
        }),
        approvedLeave: leaves.find(
          (l) => l.status === 'approved' && l.employeeId === member.id && l.fromDate <= d && l.toDate >= d
        ),
        holiday: holidayMap.get(d),
        correction: correctionMap.get(`${member.id}|${d}`),
      });

      if (['present', 'late', 'in_office', 'on_duty'].includes(row.status)) presentDays++;
      if (row.status === 'half_day') {
        halfDays++;
        presentDays += 0.5;
      }
      if (row.isLate || row.status === 'late') lateDays++;
      if (row.status === 'absent') absentDays++;
      if (row.status === 'leave') leaveDays++;
      if (row.status === 'incomplete') incompleteDays++;
      totalWorkMinutes += row.workMinutes;
      totalOvertimeMinutes += row.overtimeMinutes;

      return {
        date: d,
        status: row.status,
        workMinutes: row.workMinutes,
        checkInDisplay: row.checkInDisplay,
        checkOutDisplay: row.checkOutDisplay,
        isLate: row.isLate,
      };
    });

    return {
      employeeId: member.id,
      employeeCode: member.employeeCode,
      employeeName: member.fullName,
      staffType: member.staffType,
      department: member.department,
      presentDays,
      lateDays,
      absentDays,
      leaveDays,
      halfDays,
      incompleteDays,
      totalWorkMinutes,
      totalWorkHoursDisplay: formatMinutesLabel(totalWorkMinutes),
      totalOvertimeMinutes,
      totalOvertimeDisplay: formatMinutesLabel(totalOvertimeMinutes),
      days,
    };
  });

  return {
    month: monthYm,
    daysInMonth,
    dates: allDates,
    todayIst,
    policy,
    employees,
  };
}
