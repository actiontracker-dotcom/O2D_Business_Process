import { readSheet, updateRow, invalidateSheetCache } from '../googleSheets/googleSheetsService.js';
import { INVENTORY_SHEET_NAME } from '../googleSheets/sheetConfig.js';
import { mapRowToRecord, parseText, normalizeExcelDate } from '../googleSheets/sheetHelpers.js';
import { calculateInventoryFields } from '../calculations/inventoryCalculations.js';
import { REQUIRED_COLUMNS } from '../../constants/inventory.js';

const CACHE_TTL_MS = 30 * 1000; // avoid re-reading the sheet on every request (performance)
let cache = { data: null, headerIndex: null, headerRow: null, loadedAt: 0 };

function isCacheFresh() {
  return cache.data && Date.now() - cache.loadedAt < CACHE_TTL_MS;
}

export function invalidateCache() {
  cache = { data: null, headerIndex: null, headerRow: null, loadedAt: 0 };
  invalidateSheetCache(INVENTORY_SHEET_NAME);
}

/**
 * Loads and normalizes every inventory row exactly once per cache window,
 * straight from the Google Spreadsheet's "Inventory" tab (the authoritative
 * source). Returns { records, headerRow, headerIndex } where each record is
 * { ...rawMappedFields, calc: {...calculatedFields}, rowIndex }.
 * `rowIndex` is the position within dataRows, used to write updates back to
 * the exact same row.
 */
export async function loadInventory({ forceRefresh = false } = {}) {
  if (forceRefresh) {
    invalidateCache();
  } else if (isCacheFresh()) {
    return { records: cache.data, headerRow: cache.headerRow, headerIndex: cache.headerIndex };
  }

  const { headerRow, headerIndex, dataRows } = await readSheet(INVENTORY_SHEET_NAME, { forceRefresh });

  const records = [];
  const seenPartNos = new Set();
  const errors = [];

  dataRows.forEach((rowArray, rowIndex) => {
    const raw = mapRowToRecord(rowArray, headerIndex);
    const partNo = parseText(raw.partNo) || parseText(raw.partNoAlt);
    const description = parseText(raw.description);

    if (!partNo && !description) {
      // Fully blank row - skip silently rather than treating as a broken record.
      return;
    }

    const record = {
      rowIndex,
      partNo: partNo || `(missing-${rowIndex})`,
      hasPartNo: Boolean(partNo),
      description,
      group: parseText(raw.group),
      subGroup: parseText(raw.subGroup),
      hsnCode: parseText(raw.hsnCode),
      status: parseText(raw.status) || parseText(raw.status1),
      lastPurchaseDate: normalizeExcelDate(raw.lastPurchaseDate),
      applicableDate: normalizeExcelDate(raw.applicableDate),
      minimumQty: raw.minimumQty,
      pendingOrderInHO: raw.pendingOrderInHO,
      standardRate: raw.standardRate,
      aRaipur: raw.aRaipur,
      bRaigarh: raw.bRaigarh,
      cAmbikapur: raw.cAmbikapur,
      dSatna: raw.dSatna,
      needToOrderRaw: raw.needToOrderRaw,
      stockStatusRaw: raw.stockStatusRaw,
      extra: raw.extra,
    };

    record.calc = calculateInventoryFields(raw);

    if (partNo) {
      if (seenPartNos.has(partNo)) {
        errors.push({ rowIndex, type: 'duplicate', partNo, message: `Duplicate Part No. "${partNo}"` });
      }
      seenPartNos.add(partNo);
    } else {
      errors.push({ rowIndex, type: 'missing_part_no', message: 'Missing Part No.' });
    }

    records.push(record);
  });

  cache = { data: records, headerRow, headerIndex, loadedAt: Date.now() };
  return { records, headerRow, headerIndex, errors };
}

function matchesSearch(record, query) {
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    record.partNo.toLowerCase().includes(q) ||
    record.description.toLowerCase().includes(q) ||
    record.group.toLowerCase().includes(q) ||
    record.subGroup.toLowerCase().includes(q) ||
    record.hsnCode.toLowerCase().includes(q)
  );
}

function matchesFilters(record, filters) {
  if (!filters) return true;

  if (filters.group && record.group !== filters.group) return false;
  if (filters.subGroup && record.subGroup !== filters.subGroup) return false;
  if (filters.hsnCode && record.hsnCode !== filters.hsnCode) return false;
  if (filters.partNo && !record.partNo.toLowerCase().includes(filters.partNo.toLowerCase())) return false;
  if (filters.description && !record.description.toLowerCase().includes(filters.description.toLowerCase())) return false;

  if (filters.stockStatus) {
    const wanted = Array.isArray(filters.stockStatus) ? filters.stockStatus : [filters.stockStatus];
    if (!wanted.includes(record.calc.stockStatus)) return false;
  }

  if (filters.location) {
    const key = filters.location.toLowerCase();
    const qty = record.calc.locationQuantities[key];
    if (qty === undefined || qty <= 0) return false;
  }

  if (filters.needToOrder === true && !record.calc.needsOrder) return false;
  if (filters.pendingHO === true && !record.calc.hasPendingHO) return false;

  if (filters.minQty !== undefined && filters.minQty !== null && filters.minQty !== '') {
    if (record.calc.totalQty < Number(filters.minQty)) return false;
  }
  if (filters.maxQty !== undefined && filters.maxQty !== null && filters.maxQty !== '') {
    if (record.calc.totalQty > Number(filters.maxQty)) return false;
  }
  if (filters.minValue !== undefined && filters.minValue !== null && filters.minValue !== '') {
    if (record.calc.totalPrice < Number(filters.minValue)) return false;
  }
  if (filters.maxValue !== undefined && filters.maxValue !== null && filters.maxValue !== '') {
    if (record.calc.totalPrice > Number(filters.maxValue)) return false;
  }
  if (filters.minimumQtyRequired !== undefined && filters.minimumQtyRequired !== null && filters.minimumQtyRequired !== '') {
    if (!record.calc.hasMinimumQty || record.calc.minimumQty < Number(filters.minimumQtyRequired)) return false;
  }
  if (filters.lastPurchaseFrom && (!record.lastPurchaseDate || record.lastPurchaseDate < filters.lastPurchaseFrom)) return false;
  if (filters.lastPurchaseTo && (!record.lastPurchaseDate || record.lastPurchaseDate > filters.lastPurchaseTo)) return false;
  if (filters.applicableFrom && (!record.applicableDate || record.applicableDate < filters.applicableFrom)) return false;
  if (filters.applicableTo && (!record.applicableDate || record.applicableDate > filters.applicableTo)) return false;

  return true;
}

const SORT_ACCESSORS = {
  partNo: (r) => r.partNo,
  description: (r) => r.description,
  group: (r) => r.group,
  subGroup: (r) => r.subGroup,
  standardRate: (r) => r.calc.standardRate,
  totalQty: (r) => r.calc.totalQty,
  totalPrice: (r) => r.calc.totalPrice,
  stockStatus: (r) => r.calc.stockStatus,
  minimumQty: (r) => (r.calc.hasMinimumQty ? r.calc.minimumQty : -1),
  lastPurchaseDate: (r) => r.lastPurchaseDate || '',
  applicableDate: (r) => r.applicableDate || '',
  hsnCode: (r) => r.hsnCode,
};

function sortRecords(records, sortBy, sortDir) {
  const accessor = SORT_ACCESSORS[sortBy] || SORT_ACCESSORS.partNo;
  const dir = sortDir === 'desc' ? -1 : 1;
  return [...records].sort((a, b) => {
    const av = accessor(a);
    const bv = accessor(b);
    if (av < bv) return -1 * dir;
    if (av > bv) return 1 * dir;
    return 0;
  });
}

/**
 * Main query function used by the inventory API: search + filter + sort + paginate.
 * Filtering/sorting happens server-side so we never send the full dataset to
 * the client on every keystroke.
 */
export async function queryInventory({ search = '', filters = {}, sortBy = 'partNo', sortDir = 'asc', page = 1, pageSize = 25 } = {}) {
  const { records } = await loadInventory();

  let filtered = records.filter((r) => matchesSearch(r, search) && matchesFilters(r, filters));
  filtered = sortRecords(filtered, sortBy, sortDir);

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * pageSize;
  const pageRecords = filtered.slice(start, start + pageSize);

  return {
    records: pageRecords,
    pagination: { page: safePage, pageSize, total, totalPages },
  };
}

export async function findByPartNo(partNo) {
  const { records } = await loadInventory();
  return records.find((r) => r.partNo === partNo) || null;
}

export async function getDistinctValues(field) {
  const { records } = await loadInventory();
  const set = new Set();
  records.forEach((r) => {
    const v = r[field];
    if (v) set.add(v);
  });
  return Array.from(set).sort();
}

function serializeDateForSheet(isoDate) {
  if (!isoDate) return '';
  const [y, m, d] = isoDate.split('-');
  const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${Number(d)}-${names[Number(m) - 1]}-${String(y).slice(2)}`;
}

/**
 * Applies a partial update to one record (by Part No.) and writes it back to
 * the exact same cells of the same row in the "Inventory" tab, leaving every
 * other row/column untouched. Updates only the intended columns — no
 * full-sheet rewrite, and unrecognized columns are preserved.
 */
export async function updateInventoryRecord(partNo, updates) {
  const { headerRow, headerIndex, dataRows } = await readSheet(INVENTORY_SHEET_NAME, { forceRefresh: true });
  const target = headerIndex.find((h) => h.baseNormalized === 'part no.' || h.baseNormalized === 'part no' || h.baseNormalized === 'parts no');
  if (!target) {
    throw new Error('Could not locate a "Part No." column in the worksheet.');
  }

  const rowIdx = dataRows.findIndex((row) => parseText(row[target.colIndex]) === partNo);
  if (rowIdx === -1) {
    throw new Error(`Part No. "${partNo}" was not found.`);
  }

  const fieldToHeaderBase = {
    description: 'description',
    group: 'group',
    subGroup: 'sub group',
    standardRate: 'standard rate',
    minimumQty: 'minimum qty',
    pendingOrderInHO: 'pending order in ho',
    hsnCode: 'hsn code',
    status: 'status',
    aRaipur: 'a raipur',
    bRaigarh: 'b raigarh',
    cAmbikapur: 'c ambikapur',
    dSatna: 'd satna',
    lastPurchaseDate: 'last purchase date',
    applicableDate: 'applicable date',
  };

  const values = {};
  Object.entries(updates).forEach(([field, value]) => {
    const headerBase = fieldToHeaderBase[field];
    if (!headerBase) return; // ignore unknown/calculated fields - never invent columns
    const col = headerIndex.find((h) => h.baseNormalized === headerBase);
    if (!col) return;
    if (field === 'lastPurchaseDate' || field === 'applicableDate') {
      values[col.original] = serializeDateForSheet(value);
    } else {
      values[col.original] = value;
    }
  });

  await updateRow(INVENTORY_SHEET_NAME, rowIdx, values, { expectedIdColumn: target.original, expectedId: partNo });
  invalidateCache();
  return { partNo, updates };
}

export { REQUIRED_COLUMNS };