export interface BillingFilenameParams {
  scope: 'agent' | 'all';
  mode: 'month' | 'range';
  agentName?: string;
  month?: string; // YYYY-MM
  fromDate?: string; // YYYY-MM-DD
  toDate?: string; // YYYY-MM-DD
  downloadDate?: Date;
}

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

export function sanitizeFilePart(text: string): string {
  const cleaned = text
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'Unknown';
}

export function formatDisplayDateDDMMYYYY(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

export function formatNamedDateDDMonYYYY(isoDate: string): string {
  const parts = isoDate.split('-');
  if (parts.length !== 3) return isoDate;
  const monthIdx = Math.max(0, Math.min(11, parseInt(parts[1], 10) - 1));
  return `${parts[2]}-${SHORT_MONTHS[monthIdx]}-${parts[0]}`;
}

export function formatMonthMonYYYY(yearMonth: string): string {
  const parts = yearMonth.split('-');
  if (parts.length !== 2) return yearMonth;
  const monthIdx = Math.max(0, Math.min(11, parseInt(parts[1], 10) - 1));
  return `${SHORT_MONTHS[monthIdx]}_${parts[0]}`;
}

export function formatDownloadDateTag(d: Date = new Date()): string {
  const istMs = d.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const dd = String(ist.getUTCDate()).padStart(2, '0');
  const mon = SHORT_MONTHS[ist.getUTCMonth()];
  const yyyy = ist.getUTCFullYear();
  return `${dd}-${mon}-${yyyy}`;
}

export function buildBillingFilename(params: BillingFilenameParams): string {
  const dlDate = formatDownloadDateTag(params.downloadDate || new Date());
  const prefix =
    params.scope === 'agent'
      ? `Agent_${sanitizeFilePart(params.agentName || 'FieldAgent')}`
      : 'All_Agents';

  if (params.mode === 'month' && params.month) {
    const monthPart = formatMonthMonYYYY(params.month);
    return `${prefix}_${monthPart}_Downloaded_${dlDate}.xlsx`;
  }

  const fromPart = params.fromDate ? formatNamedDateDDMonYYYY(params.fromDate) : 'Start';
  const toPart = params.toDate ? formatNamedDateDDMonYYYY(params.toDate) : 'End';
  return `${prefix}_${fromPart}_To_${toPart}_Downloaded_${dlDate}.xlsx`;
}
