/**
 * Date Presets and Date Range Calculation Utility
 *
 * Supports Asia/Kolkata / IST and local calendar arithmetic.
 * Default preset: All (no date restrictions).
 */

import { normalizeExcelDate } from '../googleSheets/sheetHelpers.js';

export const DATE_PRESET_OPTIONS = [
  'All',
  'Today',
  'Yesterday',
  'This Week',
  'Last Week',
  'This Month',
  'Last Month',
  'This Quarter',
  'This Year',
  'Custom Date Range',
];

function pad2(n) {
  return String(n).padStart(2, '0');
}

export function toISODateString(d) {
  if (!d || Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = pad2(d.getMonth() + 1);
  const day = pad2(d.getDate());
  return `${y}-${m}-${day}`;
}

/**
 * Computes start (from) and end (to) ISO YYYY-MM-DD dates for a preset.
 */
export function computePresetDates(preset, refDate = new Date()) {
  if (!preset || preset === 'All' || preset === 'All Time') {
    return { from: '', to: '' };
  }

  const now = refDate instanceof Date && !Number.isNaN(refDate.getTime()) ? refDate : new Date();
  const y = now.getFullYear();
  const m = now.getMonth(); // 0-indexed
  const d = now.getDate();
  const w = now.getDay(); // 0 = Sunday .. 6 = Saturday

  switch (preset) {
    case 'Today': {
      const todayISO = toISODateString(now);
      return { from: todayISO, to: todayISO };
    }
    case 'Yesterday': {
      const yest = new Date(y, m, d - 1);
      const yestISO = toISODateString(yest);
      return { from: yestISO, to: yestISO };
    }
    case 'This Week': {
      const daysSinceMonday = (w + 6) % 7;
      const monday = new Date(y, m, d - daysSinceMonday);
      const sunday = new Date(y, m, d + (6 - daysSinceMonday));
      return { from: toISODateString(monday), to: toISODateString(sunday) };
    }
    case 'Last Week': {
      const daysSinceMonday = (w + 6) % 7;
      const monday = new Date(y, m, d - daysSinceMonday - 7);
      const sunday = new Date(y, m, d - daysSinceMonday - 1);
      return { from: toISODateString(monday), to: toISODateString(sunday) };
    }
    case 'This Month': {
      const firstDay = new Date(y, m, 1);
      const lastDay = new Date(y, m + 1, 0);
      return { from: toISODateString(firstDay), to: toISODateString(lastDay) };
    }
    case 'Last Month': {
      const prevMonth = m === 0 ? 11 : m - 1;
      const prevYear = m === 0 ? y - 1 : y;
      const firstDay = new Date(prevYear, prevMonth, 1);
      const lastDay = new Date(prevYear, prevMonth + 1, 0);
      return { from: toISODateString(firstDay), to: toISODateString(lastDay) };
    }
    case 'This Quarter': {
      const quarterStartMonth = Math.floor(m / 3) * 3;
      const firstDay = new Date(y, quarterStartMonth, 1);
      const lastDay = new Date(y, quarterStartMonth + 3, 0);
      return { from: toISODateString(firstDay), to: toISODateString(lastDay) };
    }
    case 'This Year': {
      const firstDay = new Date(y, 0, 1);
      const lastDay = new Date(y, 11, 31);
      return { from: toISODateString(firstDay), to: toISODateString(lastDay) };
    }
    case 'Last Year': {
      const ly = y - 1;
      const firstDay = new Date(ly, 0, 1);
      const lastDay = new Date(ly, 11, 31);
      return { from: toISODateString(firstDay), to: toISODateString(lastDay) };
    }
    case 'Custom Date Range':
    default:
      return { from: '', to: '' };
  }
}

/**
 * Resolves dateFrom and dateTo from explicit dates or a preset string.
 */
export function resolveDateRange(dateRange, dateFrom, dateTo) {
  if (!dateRange || dateRange === 'All' || dateRange === 'All Time') {
    if (dateFrom || dateTo) {
      return { dateFrom: dateFrom || null, dateTo: dateTo || null };
    }
    return { dateFrom: null, dateTo: null };
  }
  if (dateFrom || dateTo) {
    return { dateFrom: dateFrom || null, dateTo: dateTo || null };
  }
  const computed = computePresetDates(dateRange);
  return { dateFrom: computed.from || null, dateTo: computed.to || null };
}

/**
 * Evaluates whether a raw date cell value falls within dateFrom and dateTo inclusively.
 */
export function isDateInRange(rawDate, dateFrom, dateTo) {
  if (!dateFrom && !dateTo) return true;
  const targetISO = normalizeExcelDate(rawDate);
  if (!targetISO) return false;
  if (dateFrom && targetISO < dateFrom) return false;
  if (dateTo && targetISO > dateTo) return false;
  return true;
}
