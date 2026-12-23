import { NextRequest, NextResponse } from 'next/server';
import {
  appendAuditLog,
  DEFAULT_SHIFT_TEMPLATES,
  getEffectiveWeekRoster,
  getMondayOfWeekIso,
  isOvernightWindow,
  loadShiftTemplates,
  loadWeeklyPatterns,
  RosterOverride,
  saveShiftTemplates,
  saveWeeklyPatterns,
  shiftDateIso,
  ShiftTemplate,
  upsertRosterOverrides,
} from '@/lib/attendanceStore';
import { checkAttendanceRole } from '@/lib/attendanceAuth';

export async function GET(request: NextRequest) {
  try {
    const denied = checkAttendanceRole(request);
    if (denied) return denied;

    const { searchParams } = new URL(request.url);
    const weekStart = searchParams.get('weekStart') || undefined;
    const data = await getEffectiveWeekRoster(weekStart);
    return NextResponse.json(data);
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to load weekly roster' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const denied = checkAttendanceRole(request, body.role);
    if (denied) return denied;

    const actorName = String(body.updatedBy || 'Admin');
    const actorRole = String(body.role || 'admin');
    const action = String(body.action || '');

    if (action === 'save_templates') {
      const incoming = Array.isArray(body.templates) ? (body.templates as ShiftTemplate[]) : [];
      if (incoming.length === 0) {
        return NextResponse.json({ error: 'templates array required' }, { status: 400 });
      }
      const normalized = incoming.map((t) => ({
        id: t.id || `tpl_${t.code.toLowerCase()}`,
        code: String(t.code || 'SHIFT').toUpperCase().slice(0, 8),
        name: String(t.name || t.code || 'Custom Shift'),
        startTime: String(t.startTime || '09:00').slice(0, 5),
        endTime: String(t.endTime || '18:00').slice(0, 5),
        isOff: Boolean(t.isOff),
        isFlexible: Boolean(t.isFlexible),
        isOvernight: Boolean(t.isOff ? false : t.isOvernight ?? isOvernightWindow(t.startTime || '09:00', t.endTime || '18:00')),
        color: t.color || '#2563eb',
      }));
      await saveShiftTemplates(normalized);
      await appendAuditLog({
        actorName,
        actorRole,
        action: 'SHIFT_TEMPLATES_UPDATED',
        target: `${normalized.length} shift template(s)`,
        details: normalized.map((t) => `${t.code} (${t.isOff ? 'OFF' : t.isFlexible ? 'Flex' : `${t.startTime}-${t.endTime}`})`).join(', '),
      });
      return NextResponse.json({ ok: true, templates: await loadShiftTemplates() });
    }

    if (action === 'reset_default_templates') {
      await saveShiftTemplates(DEFAULT_SHIFT_TEMPLATES);
      return NextResponse.json({ ok: true, templates: DEFAULT_SHIFT_TEMPLATES });
    }

    if (action === 'set_cells') {
      const cells = Array.isArray(body.cells) ? (body.cells as RosterOverride[]) : [];
      if (cells.length === 0) {
        return NextResponse.json({ error: 'cells array required' }, { status: 400 });
      }
      const res = await upsertRosterOverrides(cells);

      if (body.saveAsPattern) {
        const existingPatterns = await loadWeeklyPatterns();
        for (const c of cells) {
          if (!c.employeeId || !/^\d{4}-\d{2}-\d{2}$/.test(c.date)) continue;
          const dow = String(new Date(`${c.date}T00:00:00.000Z`).getUTCDay());
          if (!existingPatterns[c.employeeId]) existingPatterns[c.employeeId] = {};
          existingPatterns[c.employeeId][dow] = {
            shiftCode: c.shiftCode,
            shiftName: c.shiftName,
            shiftStart: c.shiftStart,
            shiftEnd: c.shiftEnd,
            isOff: Boolean(c.isOff),
            isFlexible: Boolean(c.isFlexible),
            isOvernight: Boolean(c.isOvernight ?? isOvernightWindow(c.shiftStart, c.shiftEnd)),
          };
        }
        await saveWeeklyPatterns(existingPatterns);
      }

      await appendAuditLog({
        actorName,
        actorRole,
        action: 'ROSTER_CELLS_UPDATED',
        target: `${res.savedCount} shift assignment(s)`,
        details: body.saveAsPattern ? 'Saved date overrides + recurring weekly pattern' : 'Saved date overrides',
      });
      return NextResponse.json({ ok: true, ...res });
    }

    if (action === 'set_weekly_pattern') {
      const employeeId = String(body.employeeId || '');
      const patternsByDow = body.patternsByDow || {};
      if (!employeeId) {
        return NextResponse.json({ error: 'employeeId required' }, { status: 400 });
      }
      const allPatterns = await loadWeeklyPatterns();
      allPatterns[employeeId] = patternsByDow;
      await saveWeeklyPatterns(allPatterns);
      await appendAuditLog({
        actorName,
        actorRole,
        action: 'WEEKLY_PATTERN_SAVED',
        target: employeeId,
        details: 'Updated recurring Mon–Sun pattern',
      });
      return NextResponse.json({ ok: true });
    }

    if (action === 'copy_previous_week') {
      const targetWeekStart = getMondayOfWeekIso(String(body.weekStart || ''));
      const prevWeekStart = shiftDateIso(targetWeekStart, -7);
      const prevRoster = await getEffectiveWeekRoster(prevWeekStart);
      const filterIds = Array.isArray(body.employeeIds) && body.employeeIds.length > 0
        ? new Set<string>(body.employeeIds)
        : null;

      const overrides: RosterOverride[] = [];
      for (const row of prevRoster.rows) {
        if (filterIds && !filterIds.has(row.employeeId)) continue;
        row.days.forEach((d, idx) => {
          overrides.push({
            employeeId: row.employeeId,
            date: shiftDateIso(targetWeekStart, idx),
            shiftCode: d.shiftCode,
            shiftName: d.shiftName,
            shiftStart: d.shiftStart,
            shiftEnd: d.shiftEnd,
            isOff: d.isOff,
            isFlexible: d.isFlexible,
            isOvernight: d.isOvernight,
          });
        });
      }

      const res = await upsertRosterOverrides(overrides);
      await appendAuditLog({
        actorName,
        actorRole,
        action: 'ROSTER_COPIED_WEEK',
        target: `${prevWeekStart} → ${targetWeekStart}`,
        details: `Copied ${res.savedCount} cell assignments`,
      });
      return NextResponse.json({ ok: true, ...res });
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err.message || 'Failed to save roster update' }, { status: 500 });
  }
}
