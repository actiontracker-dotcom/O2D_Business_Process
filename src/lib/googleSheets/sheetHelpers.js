import { HEADER_MAP } from '../../constants/inventory.js';

/**
 * Normalizes a raw header cell into a lookup key: trims whitespace, collapses
 * internal whitespace, lowercases. This makes header matching tolerant of stray
 * spaces/casing in the sheet without ever relying on column position/index.
 */
export function normalizeHeader(header) {
  if (header === undefined || header === null) return '';
  return String(header).trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Builds a list of column descriptors from a header row. De-duplicates
 * repeated headers (e.g. "Status" appears twice, "Part No" appears twice) by
 * suffixing subsequent duplicates with an index so no column is ever lost.
 * Each descriptor: { colIndex, original, normalized, baseNormalized } where
 * `normalized` is unique per column and `baseNormalized` is the deduped group.
 */
export function buildHeaderIndex(headerRow) {
  const seen = new Map();
  const columns = [];
  headerRow.forEach((rawHeader, colIndex) => {
    const original = rawHeader === undefined || rawHeader === null ? `Column${colIndex + 1}` : String(rawHeader).trim();
    const normalized = normalizeHeader(original);
    const count = seen.get(normalized) || 0;
    seen.set(normalized, count + 1);
    const dedupedKey = count === 0 ? normalized : `${normalized}__${count}`;
    columns.push({ colIndex, original, normalized: dedupedKey, baseNormalized: normalized });
  });
  return columns;
}

/** Returns the A1-style column letter for a 0-based column index (A=0, Z=25, AA=26...). */
export function columnIndexToLetter(colIndex) {
  let letter = '';
  let n = colIndex + 1;
  while (n > 0) {
    const rem = (n - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    n = Math.floor((n - 1) / 26);
  }
  return letter;
}

/**
 * Number-safe parser. Handles already-numeric values, numeric strings with
 * commas/currency symbols, and empty/null -> null (never invents 0).
 */
export function parseNumber(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const cleaned = String(value)
    .replace(/[₹$,\s]/g, '')
    .replace(/^\((.*)\)$/, '-$1'); // accounting negatives like (120)
  if (cleaned === '' || cleaned === '-') return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/** Like parseNumber but defaults missing/invalid values to 0 for arithmetic. */
export function parseNumberOrZero(value) {
  const n = parseNumber(value);
  return n === null ? 0 : n;
}

/** Parses an integer safely with fallback. */
export function parseIntSafe(value, fallback = 0) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = parseInt(value, 10);
  return Number.isNaN(n) ? fallback : n;
}

/**
 * Resolves the effective selling unit price using precedence:
 *   1. Unit Price if it is a valid positive number (> 0)
 *   2. Other Rate if it is a valid positive number (> 0)
 *   3. Otherwise 0
 * Handles numbers, strings, comma/currency formatted amounts (e.g. "75,169", "₹75,169"),
 * null/undefined/blank/zero.
 */
export function resolveEffectivePrice(unitPrice, otherRate) {
  const u = parseNumberOrZero(unitPrice);
  if (u > 0) return u;
  const o = parseNumberOrZero(otherRate);
  if (o > 0) return o;
  return 0;
}

const MONTH_NAMES = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

/**
 * Normalizes a cell (which may be a JS Date, an Excel/Sheets serial number, or
 * a text string like "8-Nov-25" / "10-July-25" / "1-Jan-26") into an ISO date
 * string (YYYY-MM-DD). Returns null when the value is empty or unparseable —
 * we never invent a date.
 */
export function normalizeExcelDate(value) {
  if (value === undefined || value === null || value === '') return null;

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return toISODate(value);
  }

  if (typeof value === 'number') {
    // Spreadsheet serial date (days since 1899-12-30)
    return excelSerialToISO(value);
  }

  const str = String(value).trim();
  if (!str) return null;

  // Pure numeric string — Sheets FORMATTED_VALUE returns serial dates as text
  // (e.g. "46288"). Without this, new Date("46288") would parse it as the year
  // 46288 and display garbage like "31 Dec 46287". Range 20000–80000 covers
  // 1954–2119 (and skips plain years like "2026", which stay on the normal path).
  if (/^\d+(\.\d+)?$/.test(str)) {
    const serial = Number(str);
    if (serial >= 20000 && serial <= 80000) {
      const iso = excelSerialToISO(serial);
      if (iso) return iso;
    }
  }

  // Pattern: D-MMM-YY / D-MMMM-YY / D-MMM-YYYY, e.g. 8-Nov-25, 10-July-25, 1-Jan-26
  const textMatch = str.match(/^(\d{1,2})[\s\-\/]([A-Za-z]+)[\s\-\/](\d{2,4})$/);
  if (textMatch) {
    const [, dayStr, monthStr, yearStr] = textMatch;
    const monthIndex = MONTH_NAMES[monthStr.toLowerCase()];
    if (monthIndex !== undefined) {
      const year = normalizeTwoDigitYear(yearStr);
      const day = Number(dayStr);
      const date = new Date(Date.UTC(year, monthIndex, day));
      if (!Number.isNaN(date.getTime())) return toISODate(date);
    }
  }

  // Pattern: DD/MM/YYYY or DD-MM-YYYY (numeric)
  const numericMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})$/);
  if (numericMatch) {
    const [, dayStr, monthStr, yearStr] = numericMatch;
    const year = normalizeTwoDigitYear(yearStr);
    const date = new Date(Date.UTC(year, Number(monthStr) - 1, Number(dayStr)));
    if (!Number.isNaN(date.getTime())) return toISODate(date);
  }

  // Fallback: let JS try (covers ISO strings, "Nov 8 2025", etc.)
  const fallback = new Date(str);
  if (!Number.isNaN(fallback.getTime())) return toISODate(fallback);

  return null;
}

function normalizeTwoDigitYear(yearStr) {
  const year = Number(yearStr);
  if (yearStr.length >= 4) return year;
  // 2-digit years: 00-69 -> 2000-2069, 70-99 -> 1970-1999 (standard convention)
  return year <= 69 ? 2000 + year : 1900 + year;
}

/** Converts an Excel/Sheets serial day count (days since 1899-12-30) to ISO. */
function excelSerialToISO(serial) {
  if (!Number.isFinite(serial)) return null;
  const epoch = new Date(Date.UTC(1899, 11, 30));
  const ms = serial * 24 * 60 * 60 * 1000;
  const date = new Date(epoch.getTime() + ms);
  if (Number.isNaN(date.getTime())) return null;
  return toISODate(date);
}

function toISODate(date) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Formats an ISO date string (YYYY-MM-DD) as "08 Nov 2025" for display. */
export function formatDisplayDate(isoDate) {
  if (!isoDate) return '—';
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) return '—';
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(d).padStart(2, '0')} ${names[m - 1]} ${y}`;
}

/** Safely trims a text cell, returning '' for null/undefined instead of throwing. */
export function parseText(value) {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

/**
 * Maps a raw worksheet row (array of cell values aligned to headerIndex) into
 * an object keyed by our internal field names (via HEADER_MAP), preserving any
 * columns we don't explicitly recognize under `extra` — no data is ever lost.
 */
export function mapRowToRecord(rowArray, headerIndex) {
  const record = { extra: {} };
  headerIndex.forEach(({ colIndex, original, baseNormalized }) => {
    const cellValue = rowArray[colIndex];
    const fieldName = HEADER_MAP[baseNormalized];
    if (fieldName) {
      // If this logical field was already set by an earlier duplicate column,
      // keep the first non-empty value and stash the rest under extra.
      if (record[fieldName] === undefined || record[fieldName] === '' || record[fieldName] === null) {
        record[fieldName] = cellValue;
      } else if (cellValue !== undefined && cellValue !== null && cellValue !== '') {
        record.extra[original] = cellValue;
      }
    } else {
      record.extra[original] = cellValue;
    }
  });
  return record;
}

/**
 * Converts a grid (header row + data rows) into an array of data-row objects.
 * Headers become keys (normalized, de-duplicated), values are the cells, and
 * __rowIndex is the 0-based index within the data rows (used to target
 * updates back to the exact same row).
 */
export function rowsToObjects(rows) {
  if (!rows || rows.length === 0) return [];
  const headerIndex = buildHeaderIndex(rows[0]);
  return rows.slice(1).map((rowArray, idx) => {
    const obj = { __rowIndex: idx };
    headerIndex.forEach(({ colIndex, normalized }) => {
      obj[normalized] = rowArray[colIndex] === undefined ? '' : rowArray[colIndex];
    });
    return obj;
  });
}

/**
 * Serializes an object (keyed by normalized header) back into a row array
 * aligned to the given original header row. Unknown keys are ignored; missing
 * normalized keys become ''. This is only used for appends to tables whose
 * header order is already known from the sheet itself.
 */
export function objectToRow(obj, headerRow, headerIndex) {
  const row = new Array(headerRow.length).fill('');
  headerIndex.forEach(({ colIndex, original, baseNormalized, normalized }) => {
    const val = obj[original] !== undefined ? obj[original]
      : obj[baseNormalized] !== undefined ? obj[baseNormalized]
      : obj[normalized];
    if (val !== undefined && val !== null) row[colIndex] = val;
  });
  return row;
}