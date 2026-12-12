import ExcelJS from 'exceljs';
import {
  buildBillingFilename,
  formatDisplayDateDDMMYYYY,
  formatDownloadDateTag,
  type BillingFilenameParams,
} from './billingFilename';

export { buildBillingFilename, type BillingFilenameParams };

export interface RawTripRow {
  id: string;
  user_id: string;
  log_date: string;
  start_reading?: number | string | null;
  end_reading?: number | string | null;
  distance_km?: number | string | null;
  osrm_distance_km?: number | string | null;
  osrm_calculated_km?: number | string | null;
  fuel_amount?: number | string | null;
  fuel_liters?: number | string | null;
  fuel_bill_url?: string | null;
  misc_amount?: number | string | null;
  misc_particulars?: string | null;
  misc_bill_url?: string | null;
  ocr_data?: {
    vehicle_type?: string | null;
    fuel_type?: string | null;
    detected_amount?: number | string | null;
  } | null;
  vehicle_type?: string | null;
  fuel_type?: string | null;
  locationText?: string | null;
  approval_status?: string | null;
  users?: {
    full_name?: string | null;
    employee_code?: string | null;
    department?: string | null;
    vehicle_details?: string | null;
  } | null;
}

export interface AgentStatsSummary {
  userId: string;
  employeeCode: string;
  employeeName: string;
  department: string;
  vehicleDetails: string;
  shiftsCount: number;
  odoKm: number;
  appKm: number;
  fuelAmount: number;
  miscAmount: number;
  mobileRecharge: number;
  totalPayable: number;
  estLiters: number;
  odoMileage: number;
  appMileage: number;
  settledCount: number;
  pendingOrOtherCount: number;
  prevOdoKm: number;
  prevFuelAmount: number;
  prevMileage: number;
}

const THIN_BORDER: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: 'FF000000' } },
  left: { style: 'thin', color: { argb: 'FF000000' } },
  bottom: { style: 'thin', color: { argb: 'FF000000' } },
  right: { style: 'thin', color: { argb: 'FF000000' } },
};

const MED_BOTTOM_BORDER: Partial<ExcelJS.Borders> = {
  ...THIN_BORDER,
  bottom: { style: 'medium', color: { argb: 'FF000000' } },
};

function getLocationText(row: RawTripRow): string {
  const resolved = (row.locationText || '').trim();
  if (resolved) return resolved;
  const part = (row.misc_particulars || '').trim();
  if (part && !part.toLowerCase().includes('ended via app')) {
    return part;
  }
  return 'Field Operations';
}

function getParticularText(row: RawTripRow): string {
  const part = (row.misc_particulars || '').trim();
  if (part && !part.toLowerCase().includes('ended via app')) {
    return part;
  }
  return 'Misc / Servicing';
}

function getClaimedKm(row: RawTripRow): number {
  const startR = Number(row.start_reading || 0);
  const endR = Number(row.end_reading || startR);
  if (row.distance_km !== null && row.distance_km !== undefined && Number(row.distance_km) >= 0) {
    return Math.round(Number(row.distance_km));
  }
  return endR >= startR ? Math.round(endR - startR) : 0;
}

function getAppKm(row: RawTripRow, claimedFallback: number): number {
  const gps = Number(row.osrm_calculated_km || row.osrm_distance_km || 0);
  if (gps > 0) return Math.round(gps);
  return claimedFallback;
}

function resolveTripVehicleType(row: RawTripRow, fallback?: string | null): string {
  const raw = (row.vehicle_type || row.ocr_data?.vehicle_type || row.users?.vehicle_details || fallback || 'Own Bike').trim();
  const lower = raw.toLowerCase();
  if (lower.includes('4') || lower.includes('car') || lower.includes('four')) return '4 Wheeler';
  if (lower.includes('2') || lower.includes('two')) return '2 Wheeler';
  return raw || 'Own Bike';
}

function resolveTripFuelType(row: RawTripRow): string {
  const raw = (row.fuel_type || row.ocr_data?.fuel_type || 'Petrol').trim();
  const lower = raw.toLowerCase();
  if (lower.includes('diesel')) return 'Diesel';
  return 'Petrol';
}

function resolveConveyanceMode(vehicleType: string): string {
  const lower = vehicleType.toLowerCase();
  if (lower.includes('4') || lower.includes('car') || lower.includes('four')) return 'Cash/ 4W';
  if (lower.includes('2') || lower.includes('two')) return 'Cash/ 2W';
  return 'Cash/ Bike';
}

function styleRangeBorder(
  sheet: ExcelJS.Worksheet,
  startRow: number,
  endRow: number,
  startCol: number,
  endCol: number,
  border: Partial<ExcelJS.Borders> = THIN_BORDER
) {
  for (let r = startRow; r <= endRow; r++) {
    const row = sheet.getRow(r);
    for (let c = startCol; c <= endCol; c++) {
      row.getCell(c).border = border;
    }
  }
}

export interface BuildBillingWorkbookOptions {
  trips: RawTripRow[];
  scope: 'agent' | 'all';
  mode: 'month' | 'range';
  fromDate: string;
  toDate: string;
  month?: string;
  fuelPrice: number;
  includeMobileRecharge: boolean;
  mobileRechargeAmount?: number;
  prevTotalsByUser?: Map<string, { odoKm: number; fuelAmount: number; liters: number }>;
  prevMonthShortLabel?: string;
  curMonthShortLabel?: string;
  periodDisplayLabel: string;
  singleAgentMeta?: {
    userId: string;
    fullName: string;
    employeeCode: string;
    department: string;
    vehicleDetails: string;
  };
}

function populateAgentSheets(
  wb: ExcelJS.Workbook,
  expenseSheetName: string,
  logSheetName: string,
  agentMeta: {
    userId: string;
    fullName: string;
    employeeCode: string;
    vehicleDetails: string;
  },
  agentTrips: RawTripRow[],
  opts: BuildBillingWorkbookOptions
) {
  const fixedMobile = opts.includeMobileRecharge ? (opts.mobileRechargeAmount ?? 300) : 0;
  let totalOdoKm = 0;
  let totalAppKm = 0;
  let totalFuel = 0;
  let recordedLiters = 0;
  let totalMisc = 0;

  interface ExpenseRowData {
    date: string;
    particulars: string;
    mode: string;
    purpose: string;
    amount: number | '';
    remarks: string;
  }

  interface LogRowData {
    date: string;
    vehicleType: string;
    startR: number;
    endR: number;
    distKm: number;
    location: string;
    fuelRemark: string;
  }

  const expenseRows: ExpenseRowData[] = [];
  const logRows: LogRowData[] = [];

  for (const t of agentTrips) {
    const startR = Math.round(Number(t.start_reading || 0));
    const endR = Math.round(Number(t.end_reading ?? startR));
    const distKm = getClaimedKm(t);
    const appKm = getAppKm(t, distKm);
    const fuelAmt = Math.round(Number(t.fuel_amount || 0));
    const miscAmt = Math.round(Number(t.misc_amount || 0));
    const liters = Number(t.fuel_liters || 0);
    const dStr = formatDisplayDateDDMMYYYY(t.log_date || '');
    const vType = resolveTripVehicleType(t, agentMeta.vehicleDetails);
    const fType = resolveTripFuelType(t);
    const convMode = resolveConveyanceMode(vType);

    totalOdoKm += distKm;
    totalAppKm += appKm;
    totalFuel += fuelAmt;
    totalMisc += miscAmt;
    recordedLiters += liters;

    logRows.push({
      date: dStr,
      vehicleType: vType,
      startR,
      endR,
      distKm,
      location: getLocationText(t),
      fuelRemark: fuelAmt > 0 ? `Fuel (${fType}): Rs.${fuelAmt}` : '-',
    });

    if (fuelAmt > 0) {
      expenseRows.push({
        date: dStr,
        particulars: `Fuel (${fType})`,
        mode: convMode,
        purpose: 'Official',
        amount: fuelAmt,
        remarks: t.fuel_bill_url ? 'Bill Attached' : 'Claimed',
      });
    }

    if (miscAmt > 0) {
      expenseRows.push({
        date: dStr,
        particulars: getParticularText(t),
        mode: convMode,
        purpose: 'Official',
        amount: miscAmt,
        remarks: t.misc_bill_url ? 'Bill Attached' : 'Claimed',
      });
    }
  }

  if (fixedMobile > 0) {
    expenseRows.push({
      date: '',
      particulars: 'Mobile Recharge',
      mode: '',
      purpose: '',
      amount: fixedMobile,
      remarks: '',
    });
  }

  const grandTotalAmount = totalFuel + totalMisc + fixedMobile;
  const estLiters = totalFuel > 0 ? totalFuel / opts.fuelPrice : recordedLiters;
  const odoMileage = totalOdoKm > 0 && estLiters > 0 ? (totalOdoKm / estLiters).toFixed(1) : 'N/A';
  const appMileage = totalAppKm > 0 && estLiters > 0 ? (totalAppKm / estLiters).toFixed(2) : 'N/A';

  const prev = opts.prevTotalsByUser?.get(agentMeta.userId);
  const prevLiters = prev
    ? prev.fuelAmount > 0
      ? prev.fuelAmount / opts.fuelPrice
      : prev.liters
    : 0;
  const prevMileage = prev && prev.odoKm > 0 && prevLiters > 0 ? (prev.odoKm / prevLiters).toFixed(2) : null;

  // =========================================================================
  // SHEET A: LOCAL CONVEYANCE EXPENSES SHEET (Matches company template)
  // =========================================================================
  const expSheet = wb.addWorksheet(expenseSheetName, {
    views: [{ showGridLines: true }],
    pageSetup: { paperSize: 9, orientation: 'portrait', fitToPage: true, fitToWidth: 1 },
  });

  expSheet.columns = [
    { key: 'date', width: 14 },
    { key: 'particulars', width: 26 },
    { key: 'mode', width: 15 },
    { key: 'purpose', width: 14 },
    { key: 'amount', width: 22 },
    { key: 'remarks', width: 22 },
  ];

  // Row 1-3: Company Banner
  expSheet.mergeCells('A1:F1');
  expSheet.getCell('A1').value = 'INDUSTRIAL SYSTEMS LLP';
  expSheet.getCell('A1').font = { name: 'Arial', size: 14, bold: true };
  expSheet.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  expSheet.getRow(1).height = 24;

  expSheet.mergeCells('A2:F2');
  expSheet.getCell('A2').value = 'KAY M PLAZA, 3RD FLOOR, G.S. ROAD, GANESHGURI, NEAR KAR BHAWAN, GHY -06';
  expSheet.getCell('A2').font = { name: 'Arial', size: 9.5, bold: false };
  expSheet.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' };
  expSheet.getRow(2).height = 18;

  expSheet.mergeCells('A3:F3');
  expSheet.getCell('A3').value = 'LOCAL CONVEYANCE EXPENSES SHEET';
  expSheet.getCell('A3').font = { name: 'Arial', size: 11, bold: true };
  expSheet.getCell('A3').alignment = { horizontal: 'center', vertical: 'middle' };
  expSheet.getRow(3).height = 20;

  // Row 4: Name & Period
  expSheet.mergeCells('A4:C4');
  expSheet.getCell('A4').value = `Name: ${agentMeta.fullName.toUpperCase()} (${agentMeta.employeeCode})`;
  expSheet.getCell('A4').font = { name: 'Arial', size: 10.5, bold: true };
  expSheet.getCell('A4').alignment = { horizontal: 'left', vertical: 'middle' };

  expSheet.mergeCells('D4:F4');
  expSheet.getCell('D4').value =
    opts.mode === 'month'
      ? `For the month of: ${opts.periodDisplayLabel.toUpperCase()}`
      : `Period: ${opts.periodDisplayLabel}`;
  expSheet.getCell('D4').font = { name: 'Arial', size: 10.5, bold: true };
  expSheet.getCell('D4').alignment = { horizontal: 'left', vertical: 'middle' };
  expSheet.getRow(4).height = 20;

  // Row 5: Table Headers
  const headerRow = expSheet.getRow(5);
  headerRow.values = ['Date', 'Particulars', 'Mode', 'Purpose', 'Amount', 'Remarks'];
  headerRow.font = { name: 'Arial', size: 10.5, bold: true };
  headerRow.alignment = { horizontal: 'center', vertical: 'middle' };
  headerRow.height = 20;
  for (let c = 1; c <= 6; c++) {
    headerRow.getCell(c).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF1F5F9' },
    };
  }

  let curRowIdx = 6;
  for (const er of expenseRows) {
    const r = expSheet.getRow(curRowIdx);
    r.values = [er.date, er.particulars, er.mode, er.purpose, er.amount, er.remarks];
    r.font = { name: 'Arial', size: 10 };
    r.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    r.getCell(2).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    r.getCell(3).alignment = { horizontal: 'center', vertical: 'middle' };
    r.getCell(4).alignment = { horizontal: 'center', vertical: 'middle' };
    r.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
    if (typeof er.amount === 'number') {
      r.getCell(5).numFmt = '#,##0';
    }
    r.getCell(6).alignment = { horizontal: 'left', vertical: 'middle' };
    r.height = 18;
    curRowIdx++;
  }

  // Pad minimum neat blank lines like company register (at least up to row 18)
  while (curRowIdx < 18) {
    expSheet.getRow(curRowIdx).height = 17;
    curRowIdx++;
  }

  // Bottom Note & Mileage rows
  const curMonLabel = opts.curMonthShortLabel || 'Cur';
  const noteRow1 = expSheet.getRow(curRowIdx);
  noteRow1.getCell(1).value = 'Note:';
  noteRow1.getCell(1).font = { name: 'Arial', size: 10, bold: true };
  noteRow1.getCell(3).value = agentMeta.vehicleDetails || 'Own Bike';
  noteRow1.getCell(3).alignment = { horizontal: 'center', vertical: 'middle' };
  noteRow1.getCell(5).value = `${curMonLabel}- Km-${totalOdoKm}, Avg/Mileage-${odoMileage}`;
  noteRow1.getCell(5).font = { name: 'Arial', size: 9.5, bold: true };
  noteRow1.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
  expSheet.mergeCells(curRowIdx, 5, curRowIdx, 6);
  noteRow1.height = 18;
  curRowIdx++;

  const noteRow2 = expSheet.getRow(curRowIdx);
  noteRow2.getCell(5).value = `${totalAppKm}-${appMileage}(app)`;
  noteRow2.getCell(5).font = { name: 'Arial', size: 9.5, bold: true };
  noteRow2.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
  expSheet.mergeCells(curRowIdx, 5, curRowIdx, 6);
  noteRow2.height = 18;
  curRowIdx++;

  if (prev && prevMileage) {
    const noteRow3 = expSheet.getRow(curRowIdx);
    noteRow3.getCell(5).value = `${opts.prevMonthShortLabel || 'Prev'}- Km-${Math.round(prev.odoKm)}, Avg/Mileage-${prevMileage}`;
    noteRow3.getCell(5).font = { name: 'Arial', size: 9.5, bold: true };
    noteRow3.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
    expSheet.mergeCells(curRowIdx, 5, curRowIdx, 6);
    noteRow3.height = 18;
    curRowIdx++;
  }

  // Total Row
  const totalRow = expSheet.getRow(curRowIdx);
  totalRow.getCell(4).value = 'Total';
  totalRow.getCell(4).font = { name: 'Arial', size: 11, bold: true };
  totalRow.getCell(4).alignment = { horizontal: 'center', vertical: 'middle' };
  totalRow.getCell(5).value = grandTotalAmount;
  totalRow.getCell(5).font = { name: 'Arial', size: 11, bold: true };
  totalRow.getCell(5).numFmt = '#,##0';
  totalRow.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
  totalRow.height = 22;

  styleRangeBorder(expSheet, 1, curRowIdx, 1, 6, THIN_BORDER);
  styleRangeBorder(expSheet, curRowIdx, curRowIdx, 1, 6, MED_BOTTOM_BORDER);

  // =========================================================================
  // SHEET B: LOG BOOK (Matches Screenshot 2)
  // =========================================================================
  const logSheet = wb.addWorksheet(logSheetName, {
    views: [{ showGridLines: true }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1 },
  });

  logSheet.columns = [
    { key: 'date', width: 15 },
    { key: 'vehicle', width: 14 },
    { key: 'start', width: 14 },
    { key: 'end', width: 14 },
    { key: 'dist', width: 15 },
    { key: 'location', width: 52 },
    { key: 'fuel', width: 28 },
  ];

  // Row 1: Employee Name & Period
  logSheet.getCell('A1').value = 'Employee Name:';
  logSheet.getCell('A1').font = { name: 'Arial', size: 10.5, bold: true };
  logSheet.getCell('A1').alignment = { horizontal: 'left', vertical: 'middle' };
  logSheet.mergeCells('B1:E1');
  logSheet.getCell('B1').value = `${agentMeta.fullName.toUpperCase()} (${agentMeta.employeeCode})`;
  logSheet.getCell('B1').font = { name: 'Arial', size: 10, bold: true };
  logSheet.getCell('B1').alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
  logSheet.getCell('F1').value = 'Period:';
  logSheet.getCell('F1').font = { name: 'Arial', size: 10.5, bold: true };
  logSheet.getCell('F1').alignment = { horizontal: 'right', vertical: 'middle' };
  logSheet.getCell('G1').value = `${formatDisplayDateDDMMYYYY(opts.fromDate)} to ${formatDisplayDateDDMMYYYY(opts.toDate)}`;
  logSheet.getCell('G1').font = { name: 'Arial', size: 10.5, bold: true };
  logSheet.getCell('G1').alignment = { horizontal: 'center', vertical: 'middle' };
  logSheet.getRow(1).height = 24;

  // Row 2: Column Headers
  const logHeader = logSheet.getRow(2);
  logHeader.values = ['Date', 'Vehicle Type', 'Start Reading', 'End Reading', 'Distance in KM', 'Location', 'Fuel/Remarks'];
  logHeader.font = { name: 'Arial', size: 10.5, bold: true };
  logHeader.alignment = { horizontal: 'center', vertical: 'middle' };
  logHeader.height = 20;
  for (let c = 1; c <= 7; c++) {
    logHeader.getCell(c).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFF1F5F9' },
    };
  }

  let logRowIdx = 3;
  for (const lr of logRows) {
    const r = logSheet.getRow(logRowIdx);
    r.values = [lr.date, lr.vehicleType, lr.startR, lr.endR, lr.distKm, lr.location, lr.fuelRemark];
    r.font = { name: 'Arial', size: 10 };
    r.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    r.getCell(2).alignment = { horizontal: 'center', vertical: 'middle' };
    r.getCell(3).alignment = { horizontal: 'center', vertical: 'middle' };
    r.getCell(4).alignment = { horizontal: 'center', vertical: 'middle' };
    r.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
    r.getCell(5).font = { name: 'Arial', size: 10, bold: true };
    r.getCell(6).alignment = { horizontal: 'left', vertical: 'middle', wrapText: true };
    r.getCell(7).alignment = { horizontal: 'left', vertical: 'middle' };
    if (lr.fuelRemark !== '-') {
      r.getCell(7).font = { name: 'Arial', size: 10, bold: true };
    }
    r.height = lr.location.length > 52 ? 28 : 19;
    logRowIdx++;
  }

  while (logRowIdx < 20) {
    logSheet.getRow(logRowIdx).height = 17;
    logRowIdx++;
  }

  // Log Book Total Row
  logSheet.mergeCells(logRowIdx, 1, logRowIdx, 4);
  const logTotalRow = logSheet.getRow(logRowIdx);
  logTotalRow.getCell(1).value = 'Total';
  logTotalRow.getCell(1).font = { name: 'Arial', size: 11, bold: true };
  logTotalRow.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
  logTotalRow.getCell(5).value = totalOdoKm;
  logTotalRow.getCell(5).font = { name: 'Arial', size: 11, bold: true };
  logTotalRow.getCell(5).numFmt = '#,##0';
  logTotalRow.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
  logTotalRow.getCell(7).value = `Total Fuel: Rs.${totalFuel}`;
  logTotalRow.getCell(7).font = { name: 'Arial', size: 10.5, bold: true };
  logTotalRow.getCell(7).alignment = { horizontal: 'left', vertical: 'middle' };
  logTotalRow.height = 22;

  styleRangeBorder(logSheet, 1, logRowIdx, 1, 7, THIN_BORDER);
  styleRangeBorder(logSheet, logRowIdx, logRowIdx, 1, 7, MED_BOTTOM_BORDER);
}

export function computeBillingSummary(opts: BuildBillingWorkbookOptions): {
  summary: AgentStatsSummary[];
  byAgent: Map<
    string,
    {
      meta: {
        userId: string;
        fullName: string;
        employeeCode: string;
        department: string;
        vehicleDetails: string;
      };
      trips: RawTripRow[];
    }
  >;
} {
  const fixedMobile = opts.includeMobileRecharge ? (opts.mobileRechargeAmount ?? 300) : 0;

  // Group trips by agent efficiently in a single O(N) pass
  const byAgent = new Map<
    string,
    {
      meta: {
        userId: string;
        fullName: string;
        employeeCode: string;
        department: string;
        vehicleDetails: string;
      };
      trips: RawTripRow[];
    }
  >();

  for (const t of opts.trips) {
    const uid = t.user_id || 'unknown';
    let entry = byAgent.get(uid);
    if (!entry) {
      const u = t.users;
      entry = {
        meta: {
          userId: uid,
          fullName: u?.full_name || 'Field Agent',
          employeeCode: u?.employee_code || uid.substring(0, 6).toUpperCase(),
          department: u?.department || 'Field Ops',
          vehicleDetails: u?.vehicle_details || 'Own Bike',
        },
        trips: [],
      };
      byAgent.set(uid, entry);
    }
    entry.trips.push(t);
  }

  // If Single Agent scope requested even with 0 trips, build empty formatted sheets cleanly
  if (opts.scope === 'agent' && byAgent.size === 0 && opts.singleAgentMeta) {
    byAgent.set(opts.singleAgentMeta.userId, {
      meta: opts.singleAgentMeta,
      trips: [],
    });
  }

  const summaries: AgentStatsSummary[] = [];
  for (const { meta, trips } of Array.from(byAgent.values())) {
    let odoKm = 0;
    let appKm = 0;
    let fuelAmt = 0;
    let miscAmt = 0;
    let liters = 0;
    let settledCount = 0;
    let pendingOrOtherCount = 0;
    const seenVehicles = new Set<string>();

    for (const t of trips) {
      const cKm = getClaimedKm(t);
      const aKm = getAppKm(t, cKm);
      odoKm += cKm;
      appKm += aKm;
      fuelAmt += Math.round(Number(t.fuel_amount || 0));
      miscAmt += Math.round(Number(t.misc_amount || 0));
      liters += Number(t.fuel_liters || 0);
      const vType = resolveTripVehicleType(t, meta.vehicleDetails);
      if (vType && vType !== 'Own Bike') seenVehicles.add(vType);
      if (t.approval_status === 'finance_settled' || t.approval_status === 'approved' || t.approval_status === 'md_approved') {
        settledCount++;
      } else {
        pendingOrOtherCount++;
      }
    }

    const effectiveVehicle =
      seenVehicles.size > 1
        ? Array.from(seenVehicles).join(' / ')
        : seenVehicles.size === 1
          ? Array.from(seenVehicles)[0]
          : meta.vehicleDetails;
    meta.vehicleDetails = effectiveVehicle;

    const estLiters = fuelAmt > 0 ? fuelAmt / opts.fuelPrice : liters;
    const odoMileage = odoKm > 0 && estLiters > 0 ? Number((odoKm / estLiters).toFixed(2)) : 0;
    const appMileage = appKm > 0 && estLiters > 0 ? Number((appKm / estLiters).toFixed(2)) : 0;

    const prev = opts.prevTotalsByUser?.get(meta.userId);
    const prevL = prev ? (prev.fuelAmount > 0 ? prev.fuelAmount / opts.fuelPrice : prev.liters) : 0;
    const prevM = prev && prev.odoKm > 0 && prevL > 0 ? Number((prev.odoKm / prevL).toFixed(2)) : 0;

    const mobile = trips.length > 0 ? fixedMobile : 0;
    summaries.push({
      userId: meta.userId,
      employeeCode: meta.employeeCode,
      employeeName: meta.fullName,
      department: meta.department,
      vehicleDetails: meta.vehicleDetails,
      shiftsCount: trips.length,
      odoKm,
      appKm,
      fuelAmount: fuelAmt,
      miscAmount: miscAmt,
      mobileRecharge: mobile,
      totalPayable: fuelAmt + miscAmt + mobile,
      estLiters: Number(estLiters.toFixed(2)),
      odoMileage,
      appMileage,
      settledCount,
      pendingOrOtherCount,
      prevOdoKm: prev?.odoKm || 0,
      prevFuelAmount: prev?.fuelAmount || 0,
      prevMileage: prevM,
    });
  }

  summaries.sort((a, b) => a.employeeName.localeCompare(b.employeeName));
  return { summary: summaries, byAgent };
}

export async function generateBillingExcelBuffer(opts: BuildBillingWorkbookOptions): Promise<{
  buffer: Uint8Array;
  summary: AgentStatsSummary[];
}> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Fuel Expense Autopilot';
  wb.created = new Date();

  const fixedMobile = opts.includeMobileRecharge ? (opts.mobileRechargeAmount ?? 300) : 0;
  const { summary: summaries, byAgent } = computeBillingSummary(opts);

  // SINGLE AGENT WORKBOOK -> Exact Conveyance Sheet + Log Book pair
  if (opts.scope === 'agent') {
    const first = Array.from(byAgent.values())[0];
    populateAgentSheets(wb, 'Conveyance Sheet', 'Log Book', first.meta, first.trips, opts);
    const raw = await wb.xlsx.writeBuffer();
    return { buffer: new Uint8Array(raw), summary: summaries };
  }

  // ALL AGENTS WORKBOOK -> High-performance Consolidated Summary + All Expenses + All Log Books
  const dlDate = formatDownloadDateTag();
  const sumSheet = wb.addWorksheet('Billing Summary', {
    views: [{ state: 'frozen', ySplit: 4 }],
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1 },
  });

  sumSheet.columns = [
    { key: 'code', width: 12 },
    { key: 'name', width: 26 },
    { key: 'dept', width: 16 },
    { key: 'vehicle', width: 13 },
    { key: 'shifts', width: 11 },
    { key: 'odoKm', width: 14 },
    { key: 'appKm', width: 14 },
    { key: 'fuel', width: 15 },
    { key: 'misc', width: 14 },
    { key: 'mobile', width: 15 },
    { key: 'total', width: 16 },
    { key: 'liters', width: 13 },
    { key: 'mileage', width: 16 },
  ];

  sumSheet.mergeCells('A1:M1');
  sumSheet.getCell('A1').value = 'INDUSTRIAL SYSTEMS LLP — CONSOLIDATED BILLING & CONVEYANCE SUMMARY';
  sumSheet.getCell('A1').font = { name: 'Arial', size: 13, bold: true };
  sumSheet.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  sumSheet.getRow(1).height = 24;

  sumSheet.mergeCells('A2:M2');
  sumSheet.getCell('A2').value = `Period: ${opts.periodDisplayLabel} (${formatDisplayDateDDMMYYYY(opts.fromDate)} to ${formatDisplayDateDDMMYYYY(opts.toDate)})   |   Benchmark Fuel Rate: Rs.${opts.fuelPrice}/L   |   Downloaded: ${dlDate}`;
  sumSheet.getCell('A2').font = { name: 'Arial', size: 10, bold: true };
  sumSheet.getCell('A2').alignment = { horizontal: 'center', vertical: 'middle' };
  sumSheet.getRow(2).height = 18;

  const sumHead = sumSheet.getRow(4);
  sumHead.values = [
    'Emp Code',
    'Agent Name',
    'Department',
    'Vehicle',
    'Shifts',
    'Odometer KM',
    'App GPS KM',
    'Fuel (Rs.)',
    'Misc (Rs.)',
    'Mobile (Rs.)',
    'Total Payable (Rs.)',
    'Est. Liters',
    'Avg Mileage (KM/L)',
  ];
  sumHead.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  sumHead.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  sumHead.height = 26;
  for (let c = 1; c <= 13; c++) {
    sumHead.getCell(c).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E293B' },
    };
  }

  let sRowIdx = 5;
  let totShifts = 0;
  let totOdo = 0;
  let totApp = 0;
  let totFuel = 0;
  let totMisc = 0;
  let totMob = 0;
  let totPay = 0;

  for (const s of summaries) {
    totShifts += s.shiftsCount;
    totOdo += s.odoKm;
    totApp += s.appKm;
    totFuel += s.fuelAmount;
    totMisc += s.miscAmount;
    totMob += s.mobileRecharge;
    totPay += s.totalPayable;

    const r = sumSheet.getRow(sRowIdx);
    r.values = [
      s.employeeCode,
      s.employeeName,
      s.department,
      s.vehicleDetails,
      s.shiftsCount,
      s.odoKm,
      s.appKm,
      s.fuelAmount,
      s.miscAmount,
      s.mobileRecharge,
      s.totalPayable,
      s.estLiters,
      s.odoMileage > 0 ? s.odoMileage : 'N/A',
    ];
    r.font = { name: 'Arial', size: 10 };
    r.height = 19;
    r.getCell(1).alignment = { horizontal: 'center', vertical: 'middle' };
    r.getCell(2).font = { name: 'Arial', size: 10, bold: true };
    r.getCell(5).alignment = { horizontal: 'center', vertical: 'middle' };
    for (const numCol of [6, 7, 8, 9, 10, 11]) {
      r.getCell(numCol).alignment = { horizontal: 'right', vertical: 'middle' };
      r.getCell(numCol).numFmt = '#,##0';
    }
    r.getCell(11).font = { name: 'Arial', size: 10, bold: true };
    r.getCell(12).alignment = { horizontal: 'right', vertical: 'middle' };
    r.getCell(13).alignment = { horizontal: 'center', vertical: 'middle' };
    sRowIdx++;
  }

  const grandRow = sumSheet.getRow(sRowIdx);
  grandRow.values = [
    'GRAND TOTAL',
    `${summaries.length} Agents`,
    '',
    '',
    totShifts,
    totOdo,
    totApp,
    totFuel,
    totMisc,
    totMob,
    totPay,
    '',
    '',
  ];
  grandRow.font = { name: 'Arial', size: 10.5, bold: true };
  grandRow.height = 22;
  for (let c = 1; c <= 13; c++) {
    grandRow.getCell(c).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FFE2E8F0' },
    };
  }
  for (const numCol of [5, 6, 7, 8, 9, 10, 11]) {
    grandRow.getCell(numCol).numFmt = '#,##0';
    grandRow.getCell(numCol).alignment = { horizontal: 'right', vertical: 'middle' };
  }
  styleRangeBorder(sumSheet, 4, sRowIdx, 1, 13, THIN_BORDER);

  // Sheet 2: All Expenses (Flat billing ledger sorted by Agent & Date)
  const expAllSheet = wb.addWorksheet('All Agents Expenses', {
    views: [{ state: 'frozen', ySplit: 2 }],
  });
  expAllSheet.columns = [
    { key: 'code', width: 12 },
    { key: 'name', width: 25 },
    { key: 'vehicle', width: 13 },
    { key: 'date', width: 13 },
    { key: 'particulars', width: 28 },
    { key: 'mode', width: 13 },
    { key: 'purpose', width: 12 },
    { key: 'amount', width: 14 },
    { key: 'remarks', width: 16 },
    { key: 'status', width: 16 },
  ];
  expAllSheet.mergeCells('A1:J1');
  expAllSheet.getCell('A1').value = `LOCAL CONVEYANCE EXPENSE LEDGER — ALL AGENTS (${opts.periodDisplayLabel})`;
  expAllSheet.getCell('A1').font = { name: 'Arial', size: 12, bold: true };
  expAllSheet.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  expAllSheet.getRow(1).height = 22;

  const eaHeader = expAllSheet.getRow(2);
  eaHeader.values = ['Emp Code', 'Agent Name', 'Vehicle Type', 'Date', 'Particulars', 'Mode', 'Purpose', 'Amount (Rs.)', 'Remarks', 'Status'];
  eaHeader.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  eaHeader.alignment = { horizontal: 'center', vertical: 'middle' };
  eaHeader.height = 22;
  for (let c = 1; c <= 10; c++) {
    eaHeader.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  }

  let eaRowIdx = 3;
  let eaTotal = 0;

  // Sheet 3: All Agents Log Book
  const logAllSheet = wb.addWorksheet('All Agents Log Book', {
    views: [{ state: 'frozen', ySplit: 2 }],
  });
  logAllSheet.columns = [
    { key: 'code', width: 12 },
    { key: 'name', width: 25 },
    { key: 'vehicle', width: 13 },
    { key: 'date', width: 13 },
    { key: 'startR', width: 14 },
    { key: 'endR', width: 14 },
    { key: 'odoKm', width: 14 },
    { key: 'gpsKm', width: 14 },
    { key: 'location', width: 46 },
    { key: 'fuelRemark', width: 24 },
    { key: 'status', width: 16 },
  ];
  logAllSheet.mergeCells('A1:K1');
  logAllSheet.getCell('A1').value = `CONSOLIDATED VEHICLE LOG BOOK — ALL AGENTS (${opts.periodDisplayLabel})`;
  logAllSheet.getCell('A1').font = { name: 'Arial', size: 12, bold: true };
  logAllSheet.getCell('A1').alignment = { horizontal: 'center', vertical: 'middle' };
  logAllSheet.getRow(1).height = 22;

  const laHeader = logAllSheet.getRow(2);
  laHeader.values = [
    'Emp Code',
    'Agent Name',
    'Vehicle Type',
    'Date',
    'Start Reading',
    'End Reading',
    'Distance (KM)',
    'App GPS (KM)',
    'Location',
    'Fuel/Remarks',
    'Status',
  ];
  laHeader.font = { name: 'Arial', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
  laHeader.alignment = { horizontal: 'center', vertical: 'middle' };
  laHeader.height = 22;
  for (let c = 1; c <= 11; c++) {
    laHeader.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
  }

  let laRowIdx = 3;
  let laTotalKm = 0;
  let laTotalFuel = 0;

  // Stream flat rows ordered cleanly by Agent Name -> Date
  const sortedEntries = Array.from(byAgent.values()).sort((a, b) =>
    a.meta.fullName.localeCompare(b.meta.fullName)
  );

  for (const { meta, trips } of sortedEntries) {
    for (const t of trips) {
      const startR = Math.round(Number(t.start_reading || 0));
      const endR = Math.round(Number(t.end_reading ?? startR));
      const distKm = getClaimedKm(t);
      const appKm = getAppKm(t, distKm);
      const fuelAmt = Math.round(Number(t.fuel_amount || 0));
      const miscAmt = Math.round(Number(t.misc_amount || 0));
      const dStr = formatDisplayDateDDMMYYYY(t.log_date || '');
      const statusLabel = (t.approval_status || 'pending').toUpperCase();
      const vType = resolveTripVehicleType(t, meta.vehicleDetails);
      const fType = resolveTripFuelType(t);
      const convMode = resolveConveyanceMode(vType);

      laTotalKm += distKm;
      laTotalFuel += fuelAmt;

      const lr = logAllSheet.getRow(laRowIdx);
      lr.values = [
        meta.employeeCode,
        meta.fullName,
        vType,
        dStr,
        startR,
        endR,
        distKm,
        appKm,
        getLocationText(t),
        fuelAmt > 0 ? `Fuel (${fType}): Rs.${fuelAmt}` : '-',
        statusLabel,
      ];
      lr.font = { name: 'Arial', size: 10 };
      lr.getCell(3).alignment = { horizontal: 'center' };
      lr.getCell(4).alignment = { horizontal: 'center' };
      lr.getCell(5).alignment = { horizontal: 'center' };
      lr.getCell(6).alignment = { horizontal: 'center' };
      lr.getCell(7).alignment = { horizontal: 'center' };
      lr.getCell(8).alignment = { horizontal: 'center' };
      laRowIdx++;

      if (fuelAmt > 0) {
        eaTotal += fuelAmt;
        const er = expAllSheet.getRow(eaRowIdx);
        er.values = [
          meta.employeeCode,
          meta.fullName,
          vType,
          dStr,
          `Fuel (${fType})`,
          convMode,
          'Official',
          fuelAmt,
          t.fuel_bill_url ? 'Bill Attached' : 'Claimed',
          statusLabel,
        ];
        er.font = { name: 'Arial', size: 10 };
        er.getCell(8).numFmt = '#,##0';
        eaRowIdx++;
      }

      if (miscAmt > 0) {
        eaTotal += miscAmt;
        const er = expAllSheet.getRow(eaRowIdx);
        er.values = [
          meta.employeeCode,
          meta.fullName,
          vType,
          dStr,
          getParticularText(t),
          convMode,
          'Official',
          miscAmt,
          t.misc_bill_url ? 'Bill Attached' : 'Claimed',
          statusLabel,
        ];
        er.font = { name: 'Arial', size: 10 };
        er.getCell(8).numFmt = '#,##0';
        eaRowIdx++;
      }
    }

    if (fixedMobile > 0 && trips.length > 0) {
      eaTotal += fixedMobile;
      const mr = expAllSheet.getRow(eaRowIdx);
      mr.values = [meta.employeeCode, meta.fullName, meta.vehicleDetails || '', '', 'Mobile Recharge', '', '', fixedMobile, '', 'MONTHLY'];
      mr.font = { name: 'Arial', size: 10 };
      mr.getCell(8).numFmt = '#,##0';
      eaRowIdx++;
    }
  }

  // Totals for flat ledgers
  const eaTotalRow = expAllSheet.getRow(eaRowIdx);
  eaTotalRow.values = ['TOTAL', '', '', '', '', '', '', eaTotal, '', ''];
  eaTotalRow.font = { name: 'Arial', size: 10.5, bold: true };
  eaTotalRow.getCell(8).numFmt = '#,##0';
  styleRangeBorder(expAllSheet, 2, eaRowIdx, 1, 10, THIN_BORDER);

  const laTotalRow = logAllSheet.getRow(laRowIdx);
  laTotalRow.values = ['TOTAL', '', '', '', '', '', laTotalKm, '', '', `Total Fuel: Rs.${laTotalFuel}`, ''];
  laTotalRow.font = { name: 'Arial', size: 10.5, bold: true };
  laTotalRow.getCell(7).numFmt = '#,##0';
  styleRangeBorder(logAllSheet, 2, laRowIdx, 1, 11, THIN_BORDER);

  const raw = await wb.xlsx.writeBuffer();
  return { buffer: new Uint8Array(raw), summary: summaries };
}
