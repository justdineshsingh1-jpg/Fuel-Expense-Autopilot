import ExcelJS from 'exceljs';
import {
  isOvernightWindow,
  RosterOverride,
  shiftDateIso,
  ShiftTemplate,
  UnifiedStaffMember,
} from '@/lib/attendanceStore';

export interface ParsedShiftCell {
  raw: string;
  shiftCode: string;
  shiftName: string;
  shiftStart: string;
  shiftEnd: string;
  isOff: boolean;
  isFlexible: boolean;
  isOvernight: boolean;
}

export interface ImportedRosterEntry {
  rawName: string;
  date?: string; // present for explicit dated sheets (e.g. Maintenance Roster)
  dayOfWeek?: number; // 0=Sun..6=Sat for weekday matrix sheets
  shift: ParsedShiftCell;
}

export interface ImportedWeekBlock {
  blockId: string;
  label: string; // e.g. "WEEK 01", "Full Sheet", "Dated Entries"
  hasExplicitDates: boolean;
  entries: ImportedRosterEntry[];
  uniqueNames: string[];
}

export interface SheetImportPreview {
  sheetName: string;
  layout: 'weekday_matrix' | 'shift_columns' | 'dated_log';
  detectedLegend: Array<{ code: string; name: string; start: string; end: string }>;
  blocks: ImportedWeekBlock[];
  totalAssignments: number;
}

export interface SkippedSheetInfo {
  sheetName: string;
  reason: string;
}

export interface EmployeeMatchSuggestion {
  rawName: string;
  matchedEmployeeId: string | null;
  matchedEmployeeName: string | null;
  matchedEmployeeCode: string | null;
  confidence: 'exact' | 'partial' | 'unmatched';
}

export interface WorkbookImportPreview {
  fileName: string;
  usefulSheets: SheetImportPreview[];
  skippedSheets: SkippedSheetInfo[];
  employeeMatches: EmployeeMatchSuggestion[];
}

const UNUSEFUL_SHEET_RE = /(vehicle\s*detail|room\s*detail|vehicle\s*material|\brough\b|fuel\s*log|odometer|expense)/i;

const WEEKDAY_MAP: Array<{ re: RegExp; dow: number }> = [
  { re: /^mon(day)?$/i, dow: 1 },
  { re: /^tue(s(day)?)?$/i, dow: 2 },
  { re: /^wed(nesday)?$/i, dow: 3 },
  { re: /^thu(rs?(day)?)?$/i, dow: 4 },
  { re: /^fri(day)?$/i, dow: 5 },
  { re: /^sat(urday)?$/i, dow: 6 },
  { re: /^sun(day)?$/i, dow: 0 },
];

function parseWeekdayName(val: string): number | null {
  const clean = val.trim().replace(/[^a-z]/gi, '');
  if (!clean) return null;
  for (const item of WEEKDAY_MAP) {
    if (item.re.test(clean)) return item.dow;
  }
  return null;
}

function getCellText(cell: ExcelJS.Cell | undefined | null): string {
  if (!cell) return '';
  const target = cell.isMerged && cell.master ? cell.master : cell;
  const val = target.value;
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if ('richText' in val && Array.isArray(val.richText)) {
      return val.richText.map((r) => r.text || '').join('').trim();
    }
    if ('result' in val && val.result !== undefined && val.result !== null) {
      return val.result instanceof Date ? val.result.toISOString().slice(0, 10) : String(val.result).trim();
    }
    if ('text' in val && typeof val.text === 'string') {
      return val.text.trim();
    }
  }
  return String(val).trim();
}

function getCellDateIso(cell: ExcelJS.Cell | undefined | null): string | null {
  if (!cell) return null;
  const target = cell.isMerged && cell.master ? cell.master : cell;
  const val = target.value;
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    // Convert Excel date (stored at UTC midnight or near UTC midnight) cleanly
    const adjusted = new Date(val.getTime() + 5.5 * 60 * 60 * 1000);
    return adjusted.toISOString().slice(0, 10);
  }
  const s = getCellText(cell);
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/);
  if (dmy) {
    const day = Number(dmy[1]);
    const mon = Number(dmy[2]);
    let yr = Number(dmy[3]);
    if (yr < 100) yr += 2000;
    if (day >= 1 && day <= 31 && mon >= 1 && mon <= 12) {
      return `${yr}-${String(mon).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    }
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

function to24h(hourRaw: number, minRaw: number, meridiem?: string): string {
  let h = hourRaw;
  const m = Number.isNaN(minRaw) ? 0 : minRaw;
  if (meridiem) {
    const ap = meridiem.toLowerCase();
    if (ap === 'pm' && h < 12) h += 12;
    if (ap === 'am' && h === 12) h = 0;
  }
  h = ((h % 24) + 24) % 24;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseTimeRange(raw: string): { start: string; end: string } | null {
  const m = raw.match(
    /(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|–|—|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i
  );
  if (!m) return null;
  const h1 = Number(m[1]);
  const m1 = m[2] ? Number(m[2]) : 0;
  const ap1 = m[3];
  const h2 = Number(m[4]);
  const m2 = m[5] ? Number(m[5]) : 0;
  const ap2 = m[6];
  if (h1 > 24 || h2 > 24 || m1 > 59 || m2 > 59) return null;
  return {
    start: to24h(h1, m1, ap1),
    end: to24h(h2, m2, ap2),
  };
}

function matchTemplateByWindow(
  start: string,
  end: string,
  templates: ShiftTemplate[]
): ShiftTemplate | undefined {
  return templates.find((t) => !t.isOff && !t.isFlexible && t.startTime === start && t.endTime === end);
}

export function parseShiftCell(
  rawInput: string,
  legendMap: Map<string, ParsedShiftCell>,
  templates: ShiftTemplate[]
): ParsedShiftCell | null {
  const raw = rawInput.trim();
  if (!raw || raw === '-' || raw === '--') return null;
  const upper = raw.toUpperCase().replace(/\s+/g, ' ');

  if (/^(W\s*\/?\s*O|WEEK[\s\-_]*OFF|WOFF|OFF|WO|HOLIDAY)$/i.test(upper)) {
    return {
      raw,
      shiftCode: 'OFF',
      shiftName: 'Week Off',
      shiftStart: '00:00',
      shiftEnd: '00:00',
      isOff: true,
      isFlexible: false,
      isOvernight: false,
    };
  }

  if (/^(OUT(\s*DUTY)?|EXECUTION(\s*WORK)?|FLEX|FIELD\s*EXECUTION)$/i.test(upper)) {
    return {
      raw,
      shiftCode: 'OUT',
      shiftName: 'Out Duty (Flexible)',
      shiftStart: '09:00',
      shiftEnd: '18:00',
      isOff: false,
      isFlexible: true,
      isOvernight: false,
    };
  }

  // Exact legend match (e.g. "A", "B", "C", "SHIFT A")
  const normCode = upper.replace(/^SHIFT\s+/i, '').trim();
  if (legendMap.has(normCode)) {
    const leg = legendMap.get(normCode)!;
    return { ...leg, raw };
  }

  // Inline time range (e.g. "09am-06pm", "04pm-01am", "09pm-06am", "Morning (9:30am - 5:30pm)")
  const range = parseTimeRange(raw);
  if (range) {
    const overnight = isOvernightWindow(range.start, range.end);
    const tpl = matchTemplateByWindow(range.start, range.end, templates);
    const cleanCode =
      tpl?.code ||
      (overnight ? `N${range.start.slice(0, 2)}` : `S${range.start.slice(0, 2)}`);
    return {
      raw,
      shiftCode: cleanCode,
      shiftName: tpl?.name || `${range.start}–${range.end}${overnight ? ' (Night)' : ''}`,
      shiftStart: range.start,
      shiftEnd: range.end,
      isOff: false,
      isFlexible: false,
      isOvernight: overnight,
    };
  }

  // Known shift template code (e.g. "A", "B", "C", "M", "AF", "EV", "NT")
  const tplMatch = templates.find((t) => t.code.toUpperCase() === normCode);
  if (tplMatch) {
    return {
      raw,
      shiftCode: tplMatch.code,
      shiftName: tplMatch.name,
      shiftStart: tplMatch.startTime,
      shiftEnd: tplMatch.endTime,
      isOff: tplMatch.isOff,
      isFlexible: tplMatch.isFlexible,
      isOvernight: tplMatch.isOvernight,
    };
  }

  return null;
}

function extractSheetLegend(rows: string[][], templates: ShiftTemplate[]) {
  const legendMap = new Map<string, ParsedShiftCell>();
  const detectedLegend: Array<{ code: string; name: string; start: string; end: string }> = [];

  for (const row of rows) {
    for (let c = 0; c < row.length; c++) {
      const cell = (row[c] || '').trim();
      const shiftMatch = cell.match(/^SHIFT\s*([A-Z0-9]{1,3})(?:\s*[:\-]\s*(.+))?$/i);
      if (shiftMatch) {
        const code = shiftMatch[1].toUpperCase();
        const rightText = shiftMatch[2] || row[c + 1] || '';
        const range = parseTimeRange(rightText);
        if (range) {
          const overnight = isOvernightWindow(range.start, range.end);
          const item: ParsedShiftCell = {
            raw: cell,
            shiftCode: code,
            shiftName: `Shift ${code} (${rightText.trim()})`,
            shiftStart: range.start,
            shiftEnd: range.end,
            isOff: false,
            isFlexible: false,
            isOvernight: overnight,
          };
          legendMap.set(code, item);
          if (!detectedLegend.some((d) => d.code === code)) {
            detectedLegend.push({ code, name: item.shiftName, start: range.start, end: range.end });
          }
        }
      }
    }
  }

  // Fallback to templates for single letters not overridden by legend
  for (const t of templates) {
    if (!legendMap.has(t.code.toUpperCase())) {
      legendMap.set(t.code.toUpperCase(), {
        raw: t.code,
        shiftCode: t.code,
        shiftName: t.name,
        shiftStart: t.startTime,
        shiftEnd: t.endTime,
        isOff: t.isOff,
        isFlexible: t.isFlexible,
        isOvernight: t.isOvernight,
      });
    }
  }

  return { legendMap, detectedLegend };
}

function splitMemberNames(raw: string): string[] {
  let cleaned = raw.trim();
  if (!cleaned) return [];
  // Remove leading "Team A:" or "Team 1 -"
  cleaned = cleaned.replace(/^team\s*[a-z0-9]+\s*[:\-]\s*/i, '');
  return cleaned
    .split(/[,/\n;&+]+/)
    .map((s) => s.replace(/^\d+[.)]\s*/, '').trim())
    .filter((s) => s.length >= 2 && !/^(nil|na|n\/a|none|-+)$/i.test(s));
}

function tryParseWeekdayMatrix(
  ws: ExcelJS.Worksheet,
  rowsText: string[][],
  legendMap: Map<string, ParsedShiftCell>,
  detectedLegend: Array<{ code: string; name: string; start: string; end: string }>,
  templates: ShiftTemplate[]
): SheetImportPreview | null {
  let weekdayCols: Array<{ col: number; dow: number }> = [];
  let nameCol = -1;
  let headerRowIdx = -1;

  for (let r = 0; r < Math.min(rowsText.length, 25); r++) {
    const row = rowsText[r];
    const found: Array<{ col: number; dow: number }> = [];
    for (let c = 0; c < row.length; c++) {
      const dow = parseWeekdayName(row[c]);
      if (dow !== null) found.push({ col: c, dow });
    }
    if (found.length >= 5) {
      weekdayCols = found;
      headerRowIdx = r;
      const explicitNameCol = row.findIndex((cell) =>
        /(name|surveyor|employee|staff|member|executive|supervisor)/i.test(cell)
      );
      nameCol = explicitNameCol >= 0 ? explicitNameCol : Math.max(0, found[0].col - 1);
      break;
    }
  }

  if (headerRowIdx < 0 || weekdayCols.length < 5) return null;

  const blocksMap = new Map<string, ImportedRosterEntry[]>();
  let currentBlock = 'WEEK 01';
  let sawWeekBanner = false;

  for (let r = headerRowIdx + 1; r < rowsText.length; r++) {
    const row = rowsText[r];
    const joined = row.filter(Boolean).join(' ').trim();
    if (!joined) continue;

    // Stop if we reached legend / note footer
    if (/^note\s*:/i.test(joined) || /^shift\s+[a-z0-9]/i.test(row[0] || row[1] || '')) {
      continue;
    }

    // Check for repeated weekday header row
    const weekdayHits = row.filter((c) => parseWeekdayName(c) !== null).length;
    if (weekdayHits >= 5) continue;

    // Check for WEEK 01..WEEK 04 banner (handles merged cells repeating text across columns)
    const uniqueNonEmpty = Array.from(new Set(row.map((c) => c.trim()).filter(Boolean)));
    const weekBannerMatch = joined.match(/\b(WEEK\s*0?\d+)\b/i);
    if (weekBannerMatch && uniqueNonEmpty.length <= 3) {
      currentBlock = weekBannerMatch[1].toUpperCase().replace(/\s+/, ' ');
      sawWeekBanner = true;
      continue;
    }

    const rawName = (row[nameCol] || '').trim();
    if (
      !rawName ||
      /^\d+$/.test(rawName) ||
      /(name|surveyor|sl\s*no|total|legend|shift\s+[a-z])/i.test(rawName)
    ) {
      continue;
    }

    const rowEntries: ImportedRosterEntry[] = [];
    for (const wc of weekdayCols) {
      const cellStr = row[wc.col] || '';
      const parsed = parseShiftCell(cellStr, legendMap, templates);
      if (parsed) {
        rowEntries.push({
          rawName,
          dayOfWeek: wc.dow,
          shift: parsed,
        });
      }
    }

    if (rowEntries.length > 0) {
      const list = blocksMap.get(currentBlock) || [];
      list.push(...rowEntries);
      blocksMap.set(currentBlock, list);
    }
  }

  // Re-label single unnamed block to "Full Sheet"
  const blocks: ImportedWeekBlock[] = Array.from(blocksMap.entries()).map(([label, entries], idx) => ({
    blockId: `blk_${idx}`,
    label: sawWeekBanner ? label : 'Full Sheet',
    hasExplicitDates: false,
    entries,
    uniqueNames: Array.from(new Set(entries.map((e) => e.rawName))),
  }));

  const totalAssignments = blocks.reduce((acc, b) => acc + b.entries.length, 0);
  if (totalAssignments === 0) return null;

  return {
    sheetName: ws.name,
    layout: 'weekday_matrix',
    detectedLegend,
    blocks,
    totalAssignments,
  };
}

function tryParseShiftColumnsSheet(
  ws: ExcelJS.Worksheet,
  rowsText: string[][],
  legendMap: Map<string, ParsedShiftCell>,
  detectedLegend: Array<{ code: string; name: string; start: string; end: string }>,
  templates: ShiftTemplate[]
): SheetImportPreview | null {
  for (let r = 0; r < Math.min(rowsText.length, 15); r++) {
    const row = rowsText[r];
    const dayCol = row.findIndex((c) => /^days?$/i.test(c.trim()));
    if (dayCol < 0) continue;

    const shiftCols: Array<{ col: number; shift: ParsedShiftCell }> = [];
    for (let c = 0; c < row.length; c++) {
      if (c === dayCol) continue;
      const header = row[c].trim();
      if (!header) continue;
      const parsed = parseShiftCell(header, legendMap, templates);
      if (parsed) {
        // Give nicer name if header had title + time, e.g. "Morning (9:30am - 5:30pm)"
        const labelPrefix = header.split('(')[0].trim();
        if (labelPrefix && !parsed.isOff) {
          parsed.shiftName = header;
          if (/morning/i.test(labelPrefix)) parsed.shiftCode = 'M';
          else if (/afternoon/i.test(labelPrefix)) parsed.shiftCode = 'AF';
          else if (/evening/i.test(labelPrefix)) parsed.shiftCode = 'EV';
          else if (/night/i.test(labelPrefix)) parsed.shiftCode = 'NT';
        }
        shiftCols.push({ col: c, shift: parsed });
      }
    }

    if (shiftCols.length < 2) continue;

    const entries: ImportedRosterEntry[] = [];
    for (let rr = r + 1; rr < rowsText.length; rr++) {
      const dataRow = rowsText[rr];
      const dow = parseWeekdayName(dataRow[dayCol] || '');
      if (dow === null) continue;
      for (const sc of shiftCols) {
        const names = splitMemberNames(dataRow[sc.col] || '');
        for (const name of names) {
          entries.push({
            rawName: name,
            dayOfWeek: dow,
            shift: { ...sc.shift },
          });
        }
      }
    }

    if (entries.length === 0) return null;
    return {
      sheetName: ws.name,
      layout: 'shift_columns',
      detectedLegend,
      blocks: [
        {
          blockId: 'blk_0',
          label: 'Weekly Shift Table',
          hasExplicitDates: false,
          entries,
          uniqueNames: Array.from(new Set(entries.map((e) => e.rawName))),
        },
      ],
      totalAssignments: entries.length,
    };
  }
  return null;
}

function tryParseDatedLogSheet(
  ws: ExcelJS.Worksheet,
  rowsText: string[][],
  legendMap: Map<string, ParsedShiftCell>,
  detectedLegend: Array<{ code: string; name: string; start: string; end: string }>,
  templates: ShiftTemplate[]
): SheetImportPreview | null {
  for (let r = 0; r < Math.min(rowsText.length, 15); r++) {
    const row = rowsText[r];
    const dateCol = row.findIndex((c) => /^date$/i.test(c.trim()));
    if (dateCol < 0) continue;

    const timeCol = row.findIndex((c) => /^(time|timing|shift\s*time)$/i.test(c.trim()));
    const shiftCol = row.findIndex((c) => /^shift$/i.test(c.trim()));
    const memberCol = row.findIndex((c) => /(team|member|name|employee|staff|person)/i.test(c.trim()));
    if (memberCol < 0 || (timeCol < 0 && shiftCol < 0)) continue;

    const entries: ImportedRosterEntry[] = [];
    for (let rr = r + 1; rr <= ws.rowCount; rr++) {
      const wsRow = ws.getRow(rr);
      const dateIso = getCellDateIso(wsRow.getCell(dateCol + 1));
      if (!dateIso) continue;

      const timeStr = timeCol >= 0 ? getCellText(wsRow.getCell(timeCol + 1)) : '';
      const shiftStr = shiftCol >= 0 ? getCellText(wsRow.getCell(shiftCol + 1)) : '';
      const parsed =
        parseShiftCell(timeStr, legendMap, templates) ||
        parseShiftCell(shiftStr, legendMap, templates);
      if (!parsed) continue;

      if (shiftStr && !parsed.isOff && !parsed.isFlexible) {
        parsed.shiftName = `${shiftStr} (${parsed.shiftStart}–${parsed.shiftEnd})`;
        if (/morning/i.test(shiftStr)) parsed.shiftCode = 'M';
        else if (/afternoon/i.test(shiftStr)) parsed.shiftCode = 'AF';
        else if (/evening/i.test(shiftStr)) parsed.shiftCode = 'EV';
        else if (/night/i.test(shiftStr)) parsed.shiftCode = 'NT';
      }

      const rawMembers = getCellText(wsRow.getCell(memberCol + 1));
      const names = splitMemberNames(rawMembers);
      for (const name of names) {
        entries.push({
          rawName: name,
          date: dateIso,
          shift: { ...parsed },
        });
      }
    }

    if (entries.length === 0) return null;
    return {
      sheetName: ws.name,
      layout: 'dated_log',
      detectedLegend,
      blocks: [
        {
          blockId: 'blk_0',
          label: 'Dated Shift Entries',
          hasExplicitDates: true,
          entries,
          uniqueNames: Array.from(new Set(entries.map((e) => e.rawName))),
        },
      ],
      totalAssignments: entries.length,
    };
  }
  return null;
}

function normalizeNameForMatch(s: string): string {
  return s
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function suggestEmployeeMatches(
  rawNames: string[],
  staff: UnifiedStaffMember[]
): EmployeeMatchSuggestion[] {
  const uniqueNames = Array.from(new Set(rawNames.map((n) => n.trim()).filter(Boolean)));
  const indexed = staff.map((m) => ({
    member: m,
    normName: normalizeNameForMatch(m.fullName),
    tokens: normalizeNameForMatch(m.fullName).split(' ').filter(Boolean),
    code: m.employeeCode.toLowerCase(),
  }));

  return uniqueNames.map((rawName) => {
    const norm = normalizeNameForMatch(rawName);
    const exact = indexed.find((x) => x.normName === norm || x.code === norm);
    if (exact) {
      return {
        rawName,
        matchedEmployeeId: exact.member.id,
        matchedEmployeeName: exact.member.fullName,
        matchedEmployeeCode: exact.member.employeeCode,
        confidence: 'exact',
      };
    }

    const rawTokens = norm.split(' ').filter((t) => t.length >= 2);
    let best: { member: UnifiedStaffMember; score: number } | null = null;
    for (const x of indexed) {
      if (rawTokens.length === 0) continue;
      const overlap = rawTokens.filter((t) => x.tokens.includes(t) || x.normName.includes(t)).length;
      const score = overlap / Math.max(rawTokens.length, x.tokens.length);
      if (overlap >= 1 && (score >= 0.5 || x.normName.includes(norm) || norm.includes(x.normName))) {
        if (!best || score > best.score) {
          best = { member: x.member, score };
        }
      }
    }

    if (best) {
      return {
        rawName,
        matchedEmployeeId: best.member.id,
        matchedEmployeeName: best.member.fullName,
        matchedEmployeeCode: best.member.employeeCode,
        confidence: 'partial',
      };
    }

    return {
      rawName,
      matchedEmployeeId: null,
      matchedEmployeeName: null,
      matchedEmployeeCode: null,
      confidence: 'unmatched',
    };
  });
}

async function parseCsvToWorkbook(buffer: Buffer): Promise<ExcelJS.Workbook> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('CSV Import');
  const lines = buffer
    .toString('utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  for (const line of lines) {
    const cols = line.split(',').map((c) => c.replace(/^"|"$/g, '').trim());
    ws.addRow(cols);
  }
  return wb;
}

export async function parseRosterWorkbookBuffer(params: {
  buffer: Buffer;
  fileName: string;
  staff: UnifiedStaffMember[];
  templates: ShiftTemplate[];
}): Promise<WorkbookImportPreview> {
  const { buffer, fileName, staff, templates } = params;
  const isCsv = fileName.toLowerCase().endsWith('.csv');
  const wb = isCsv ? await parseCsvToWorkbook(buffer) : new ExcelJS.Workbook();
  if (!isCsv) {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  }

  const usefulSheets: SheetImportPreview[] = [];
  const skippedSheets: SkippedSheetInfo[] = [];
  const allRawNames: string[] = [];

  for (const ws of wb.worksheets) {
    if (ws.state !== 'visible') {
      skippedSheets.push({ sheetName: ws.name, reason: `Hidden sheet (${ws.state})` });
      continue;
    }
    if (UNUSEFUL_SHEET_RE.test(ws.name)) {
      skippedSheets.push({ sheetName: ws.name, reason: 'Non-roster reference sheet' });
      continue;
    }

    const maxCols = Math.min(ws.columnCount || 20, 30);
    const maxRows = Math.min(ws.rowCount || 0, 500);
    const rowsText: string[][] = [];
    for (let r = 1; r <= maxRows; r++) {
      const wsRow = ws.getRow(r);
      const arr: string[] = [];
      for (let c = 1; c <= maxCols; c++) {
        arr.push(getCellText(wsRow.getCell(c)));
      }
      rowsText.push(arr);
    }

    const { legendMap, detectedLegend } = extractSheetLegend(rowsText, templates);
    const parsed =
      tryParseWeekdayMatrix(ws, rowsText, legendMap, detectedLegend, templates) ||
      tryParseShiftColumnsSheet(ws, rowsText, legendMap, detectedLegend, templates) ||
      tryParseDatedLogSheet(ws, rowsText, legendMap, detectedLegend, templates);

    if (!parsed) {
      skippedSheets.push({ sheetName: ws.name, reason: 'No shift/roster matrix detected' });
      continue;
    }

    usefulSheets.push(parsed);
    for (const blk of parsed.blocks) {
      allRawNames.push(...blk.uniqueNames);
    }
  }

  return {
    fileName,
    usefulSheets,
    skippedSheets,
    employeeMatches: suggestEmployeeMatches(allRawNames, staff),
  };
}

/**
 * Expands a selected SheetImportPreview + Block into concrete RosterOverride rows
 * mapped to a target Monday `weekStartIso` (for weekday_matrix / shift_columns)
 * or preserving exact dates (for dated_log).
 */
export function buildOverridesFromImportedBlock(params: {
  sheet: SheetImportPreview;
  blockId: string;
  targetWeekStartIso: string; // Monday YYYY-MM-DD
  nameToEmployeeId: Record<string, string>;
}): RosterOverride[] {
  const { sheet, blockId, targetWeekStartIso, nameToEmployeeId } = params;
  const block = sheet.blocks.find((b) => b.blockId === blockId) || sheet.blocks[0];
  if (!block) return [];

  const result: RosterOverride[] = [];
  const nowIso = new Date().toISOString();

  for (const entry of block.entries) {
    const employeeId = nameToEmployeeId[entry.rawName];
    if (!employeeId) continue;

    let targetDate = entry.date;
    if (!targetDate && entry.dayOfWeek !== undefined) {
      // targetWeekStartIso is Monday (dow=1). Offset: Mon=0..Sat=5, Sun=6
      const offset = entry.dayOfWeek === 0 ? 6 : entry.dayOfWeek - 1;
      targetDate = shiftDateIso(targetWeekStartIso, offset);
    }
    if (!targetDate) continue;

    result.push({
      employeeId,
      date: targetDate,
      shiftCode: entry.shift.shiftCode,
      shiftName: entry.shift.shiftName,
      shiftStart: entry.shift.shiftStart,
      shiftEnd: entry.shift.shiftEnd,
      isOff: entry.shift.isOff,
      isFlexible: entry.shift.isFlexible,
      isOvernight: entry.shift.isOvernight,
      updatedAt: nowIso,
    });
  }

  return result;
}
