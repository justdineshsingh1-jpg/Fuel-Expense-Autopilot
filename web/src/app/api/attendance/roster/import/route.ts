import { NextRequest, NextResponse } from 'next/server';
import {
  appendAuditLog,
  getMondayOfWeekIso,
  isOvernightWindow,
  loadShiftTemplates,
  loadUnifiedStaffRoster,
  loadWeeklyPatterns,
  RosterOverride,
  saveShiftTemplates,
  saveWeeklyPatterns,
  upsertRosterOverrides,
} from '@/lib/attendanceStore';
import { checkAttendanceRole } from '@/lib/attendanceAuth';
import {
  buildOverridesFromImportedBlock,
  parseRosterWorkbookBuffer,
  SheetImportPreview,
} from '@/lib/rosterImporter';

export async function POST(request: NextRequest) {
  try {
    const contentType = request.headers.get('content-type') || '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await request.formData();
      const roleHeader = request.headers.get('x-viewer-role') || String(formData.get('role') || '');
      const denied = checkAttendanceRole(request, roleHeader);
      if (denied) return denied;

      const file = formData.get('file') as File | null;
      if (!file) {
        return NextResponse.json({ error: 'Excel or CSV file is required' }, { status: 400 });
      }
      const buffer = Buffer.from(await file.arrayBuffer());
      const [staff, templates] = await Promise.all([loadUnifiedStaffRoster(), loadShiftTemplates()]);

      const preview = await parseRosterWorkbookBuffer({
        buffer,
        fileName: file.name || 'roster.xlsx',
        staff,
        templates,
      });

      return NextResponse.json({
        ok: true,
        preview,
        staff: staff.map((s) => ({
          id: s.id,
          employeeCode: s.employeeCode,
          fullName: s.fullName,
          staffType: s.staffType,
          department: s.department,
        })),
      });
    }

    const body = await request.json();
    const denied = checkAttendanceRole(request, body.role);
    if (denied) return denied;

    const actorName = String(body.updatedBy || 'Admin');
    const actorRole = String(body.role || 'admin');
    const sheet = body.sheet as SheetImportPreview | undefined;
    const blockIds: string[] = Array.isArray(body.blockIds)
      ? body.blockIds
      : body.blockId
      ? [String(body.blockId)]
      : [];
    const weekStartByBlock: Record<string, string> = body.weekStartByBlock || {};
    const defaultWeekStart = getMondayOfWeekIso(
      String(body.targetWeekStart || new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10))
    );
    const nameToEmployeeId: Record<string, string> = body.nameToEmployeeId || {};
    const saveAsRecurringPattern = Boolean(body.saveAsRecurringPattern);

    let allOverrides: RosterOverride[] = Array.isArray(body.overrides) ? body.overrides : [];

    if (sheet && blockIds.length > 0) {
      for (const blkId of blockIds) {
        const weekStart = getMondayOfWeekIso(weekStartByBlock[blkId] || defaultWeekStart);
        const built = buildOverridesFromImportedBlock({
          sheet,
          blockId: blkId,
          targetWeekStartIso: weekStart,
          nameToEmployeeId,
        });
        allOverrides = allOverrides.concat(built);
      }

      // Optionally persist any legend shift templates discovered in this sheet
      if (sheet.detectedLegend && sheet.detectedLegend.length > 0) {
        const existingTemplates = await loadShiftTemplates();
        const byCode = new Map(existingTemplates.map((t) => [t.code.toUpperCase(), t]));
        let changed = false;
        for (const leg of sheet.detectedLegend) {
          const code = leg.code.toUpperCase();
          if (!byCode.has(code)) {
            byCode.set(code, {
              id: `tpl_${code.toLowerCase()}`,
              code,
              name: leg.name,
              startTime: leg.start,
              endTime: leg.end,
              isOff: false,
              isFlexible: false,
              isOvernight: isOvernightWindow(leg.start, leg.end),
              color: '#0284c7',
            });
            changed = true;
          }
        }
        if (changed) {
          await saveShiftTemplates(Array.from(byCode.values()));
        }
      }
    }

    if (allOverrides.length === 0) {
      return NextResponse.json(
        { error: 'No mapped employee shift assignments to apply. Map at least one employee.' },
        { status: 400 }
      );
    }

    const res = await upsertRosterOverrides(allOverrides);

    if (saveAsRecurringPattern) {
      const patterns = await loadWeeklyPatterns();
      for (const ov of allOverrides) {
        const dow = String(new Date(`${ov.date}T00:00:00.000Z`).getUTCDay());
        if (!patterns[ov.employeeId]) patterns[ov.employeeId] = {};
        patterns[ov.employeeId][dow] = {
          shiftCode: ov.shiftCode,
          shiftName: ov.shiftName,
          shiftStart: ov.shiftStart,
          shiftEnd: ov.shiftEnd,
          isOff: Boolean(ov.isOff),
          isFlexible: Boolean(ov.isFlexible),
          isOvernight: Boolean(ov.isOvernight),
        };
      }
      await saveWeeklyPatterns(patterns);
    }

    await appendAuditLog({
      actorName,
      actorRole,
      action: 'ROSTER_EXCEL_IMPORTED',
      target: `${body.fileName || 'Workbook'} (${sheet?.sheetName || 'Selected Sheet'})`,
      details: `Applied ${res.savedCount} shift assignments across ${res.months.join(', ')}${saveAsRecurringPattern ? ' + recurring weekly patterns' : ''}`,
    });

    return NextResponse.json({ ok: true, ...res });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to process roster import' }, { status: 500 });
  }
}
