import { NextResponse } from 'next/server';
import ExcelJS from 'exceljs';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import { appendAuditLog, parseIstTimestampToIso, recordBiometricPunches } from '@/lib/attendanceStore';

export const dynamic = 'force-dynamic';

function parseLineToPunch(line: string, defaultDevice: string) {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const parts = trimmed.includes('\t') ? trimmed.split('\t') : trimmed.split(',');
  if (parts.length < 2) return null;

  const first = parts[0].trim();
  const second = parts[1].trim();
  // Skip header line
  if (/employee|biometric|user|pin|id/i.test(first) && /time|date/i.test(second)) return null;

  // Support either "bioId, 2026-12-22 09:05:12" or "bioId, 2026-12-22, 09:05:12"
  let tsRaw = second;
  let typeIdx = 2;
  if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(second) && parts[2] && /^\d{1,2}:\d{2}/.test(parts[2].trim())) {
    tsRaw = `${second} ${parts[2].trim()}`;
    typeIdx = 3;
  }

  const iso = parseIstTimestampToIso(tsRaw);
  if (!first || !iso) return null;

  const stateStr = (parts[typeIdx] || '').trim().toLowerCase();
  const punchType: 'in' | 'out' | 'auto' =
    stateStr === '0' || stateStr === 'in' || stateStr === 'check-in'
      ? 'in'
      : stateStr === '1' || stateStr === 'out' || stateStr === 'check-out'
        ? 'out'
        : 'auto';

  return {
    deviceCode: defaultDevice,
    biometricId: first,
    punchTime: iso,
    punchType,
    verifyMode: 'csv' as const,
    source: 'file_import',
  };
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get('content-type') || '';
    const deviceCodeDefault = 'BIO-01';

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const role = formData.get('viewerRole')?.toString();
      const denied = checkAttendanceRole(request, role);
      if (denied) return denied;

      const file = formData.get('file') as File | null;
      const deviceCode = formData.get('deviceCode')?.toString().trim() || deviceCodeDefault;
      if (!file) {
        return NextResponse.json({ error: 'Please upload a .csv, .dat, .txt, or .xlsx punch file.' }, { status: 400 });
      }

      const fileName = (file.name || '').toLowerCase();
      const punches: Array<{
        deviceCode: string;
        biometricId: string;
        punchTime: string;
        punchType: 'in' | 'out' | 'auto';
        verifyMode: 'csv';
        source: string;
      }> = [];

      if (fileName.endsWith('.xlsx') || fileName.endsWith('.xls')) {
        const buf = await file.arrayBuffer();
        const wb = new ExcelJS.Workbook();
        await wb.xlsx.load(buf);
        const ws = wb.worksheets[0];
        if (ws) {
          ws.eachRow((row, rowNumber) => {
            if (rowNumber === 1) {
              const firstCell = String(row.getCell(1).value || '');
              if (/employee|biometric|user|pin|id/i.test(firstCell)) return;
            }
            const c1 = String(row.getCell(1).value || '').trim();
            const c2Raw = row.getCell(2).value;
            let iso: string | null = null;
            if (c2Raw instanceof Date) {
              iso = c2Raw.toISOString();
            } else {
              const c2 = String(c2Raw || '').trim();
              const c3 = String(row.getCell(3).value || '').trim();
              const combined = /^\d{4}[-/]\d{2}[-/]\d{2}$/.test(c2) && /^\d{1,2}:\d{2}/.test(c3) ? `${c2} ${c3}` : c2;
              iso = parseIstTimestampToIso(combined);
            }
            if (c1 && iso) {
              punches.push({
                deviceCode,
                biometricId: c1,
                punchTime: iso,
                punchType: 'auto',
                verifyMode: 'csv',
                source: 'xlsx_import',
              });
            }
          });
        }
      } else {
        const text = await file.text();
        for (const line of text.split(/\r?\n/)) {
          const p = parseLineToPunch(line, deviceCode);
          if (p) punches.push(p);
        }
      }

      if (punches.length === 0) {
        return NextResponse.json(
          { error: 'No valid biometric punch rows found. Expected columns: BiometricID, DateTime (YYYY-MM-DD HH:MM:SS).' },
          { status: 400 }
        );
      }

      const res = await recordBiometricPunches(punches);
      await appendAuditLog({
        actorName: formData.get('actorName')?.toString() || 'Admin',
        actorRole: role || 'developer',
        action: 'IMPORT_BIOMETRIC_FILE',
        target: deviceCode,
        details: `Imported ${res.inserted} punches (${res.duplicates} duplicates skipped) from ${file.name}`,
      });
      return NextResponse.json({ ok: true, parsed: punches.length, ...res });
    }

    const body = await request.json();
    const denied = checkAttendanceRole(request, body.viewerRole);
    if (denied) return denied;

    const rawText = body.rawText?.toString() || '';
    const deviceCode = body.deviceCode?.toString().trim() || deviceCodeDefault;
    const punches = rawText
      .split(/\r?\n/)
      .map((line: string) => parseLineToPunch(line, deviceCode))
      .filter((x: ReturnType<typeof parseLineToPunch>): x is NonNullable<typeof x> => Boolean(x));

    if (punches.length === 0) {
      return NextResponse.json({ error: 'No valid punch rows parsed.' }, { status: 400 });
    }
    const res = await recordBiometricPunches(punches);
    return NextResponse.json({ ok: true, parsed: punches.length, ...res });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Biometric file import failed' }, { status: 500 });
  }
}
