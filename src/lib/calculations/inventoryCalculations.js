import { LOCATIONS, STOCK_STATUS } from '../../constants/inventory.js';
import { parseNumber, parseNumberOrZero } from '../googleSheets/sheetHelpers.js';

/**
 * Computes every derived value for a single inventory record from raw,
 * per-location quantities + standard rate, rather than trusting whatever
 * duplicated totals already exist in the sheet (per spec section 4).
 *
 * `record` is the normalized row object produced by mapRowToRecord.
 * Returns a NEW object with calculated fields merged in; never mutates input.
 */
export function calculateInventoryFields(record) {
  const standardRate = parseNumberOrZero(record.standardRate);

  const locationQuantities = {};
  let totalQty = 0;
  LOCATIONS.forEach((loc) => {
    const qty = parseNumberOrZero(record[loc.stockColumn]);
    locationQuantities[loc.key] = qty;
    totalQty += qty;
  });

  const locationValues = {};
  let totalPrice = 0;
  LOCATIONS.forEach((loc) => {
    const value = locationQuantities[loc.key] * standardRate;
    locationValues[loc.key] = value;
    totalPrice += value;
  });

  const minimumQty = parseNumber(record.minimumQty); // null if not provided - never invented
  const hasMinimumQty = minimumQty !== null && minimumQty >= 0;

  let stockStatus;
  if (totalQty === 0) {
    stockStatus = STOCK_STATUS.OUT_OF_STOCK;
  } else if (hasMinimumQty) {
    stockStatus = totalQty < minimumQty ? STOCK_STATUS.LOW_STOCK : STOCK_STATUS.IN_STOCK;
  } else {
    // No minimum qty available: we can still say it's not out-of-stock,
    // but we cannot safely claim "Low Stock" without inventing a threshold.
    // Fall back to whatever the sheet says if usable, otherwise mark unknown-safe as In Stock.
    const rawStatus = parseText(record.stockStatusRaw);
    stockStatus = normalizeStatusString(rawStatus) || STOCK_STATUS.IN_STOCK;
  }

  const isLowStock = stockStatus === STOCK_STATUS.LOW_STOCK;
  const isOutOfStock = stockStatus === STOCK_STATUS.OUT_OF_STOCK;
  const isInStock = stockStatus === STOCK_STATUS.IN_STOCK;

  const pendingOrderInHO = parseNumber(record.pendingOrderInHO);

  let needToOrderQty = null;
  let needsOrder = false;
  if (hasMinimumQty) {
    needToOrderQty = Math.max(minimumQty - totalQty, 0);
    needsOrder = needToOrderQty > 0;
  } else {
    // Without a minimum quantity we cannot compute a required quantity;
    // fall back to an explicit sheet flag if present, otherwise leave unknown.
    const rawFlag = parseText(record.needToOrderRaw).toLowerCase();
    needsOrder = rawFlag === '1' || rawFlag === 'yes' || rawFlag === 'true';
  }

  return {
    standardRate,
    locationQuantities,
    locationValues,
    totalQty,
    totalPrice,
    minimumQty: hasMinimumQty ? minimumQty : null,
    hasMinimumQty,
    stockStatus,
    isLowStock,
    isOutOfStock,
    isInStock,
    pendingOrderInHO: pendingOrderInHO === null ? null : pendingOrderInHO,
    hasPendingHO: pendingOrderInHO !== null && pendingOrderInHO > 0,
    needToOrderQty,
    needsOrder,
  };
}

function normalizeStatusString(raw) {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.includes('out')) return STOCK_STATUS.OUT_OF_STOCK;
  if (lower.includes('low')) return STOCK_STATUS.LOW_STOCK;
  if (lower.includes('in stock')) return STOCK_STATUS.IN_STOCK;
  return null;
}

function parseText(value) {
  if (value === undefined || value === null) return '';
  return String(value).trim();
}

/** Aggregates a list of already-calculated inventory records into dashboard KPIs. */
export function calculateDashboardStats(records) {
  const stats = {
    totalParts: records.length,
    totalQuantity: 0,
    totalStockValue: 0,
    inStock: 0,
    lowStock: 0,
    outOfStock: 0,
    needToOrder: 0,
    pendingInHO: 0,
  };

  records.forEach((r) => {
    stats.totalQuantity += r.calc.totalQty;
    stats.totalStockValue += r.calc.totalPrice;
    if (r.calc.isInStock) stats.inStock += 1;
    if (r.calc.isLowStock) stats.lowStock += 1;
    if (r.calc.isOutOfStock) stats.outOfStock += 1;
    if (r.calc.needsOrder) stats.needToOrder += 1;
    if (r.calc.hasPendingHO) stats.pendingInHO += 1;
  });

  return stats;
}

/** Aggregates records per location for the location-wise dashboard chart. */
export function calculateLocationStats(records) {
  return LOCATIONS.map((loc) => {
    let totalQuantity = 0;
    let stockValue = 0;
    let lowStock = 0;
    let outOfStock = 0;
    let totalParts = 0;

    records.forEach((r) => {
      const qty = r.calc.locationQuantities[loc.key] || 0;
      totalQuantity += qty;
      stockValue += r.calc.locationValues[loc.key] || 0;
      if (qty > 0) totalParts += 1;
      if (qty === 0) outOfStock += 1;
      else if (r.calc.hasMinimumQty && qty < r.calc.minimumQty) lowStock += 1;
    });

    return {
      code: loc.code,
      key: loc.key,
      name: loc.name,
      label: loc.label,
      totalQuantity,
      stockValue,
      lowStock,
      outOfStock,
      totalParts,
    };
  });
}

/** Groups records by Group and sums stock value, for the "Top Groups" chart & Group Report. */
export function calculateGroupStats(records) {
  const map = new Map();
  records.forEach((r) => {
    const group = r.group || 'Ungrouped';
    if (!map.has(group)) {
      map.set(group, { group, totalParts: 0, totalQty: 0, stockValue: 0, lowStock: 0, outOfStock: 0 });
    }
    const entry = map.get(group);
    entry.totalParts += 1;
    entry.totalQty += r.calc.totalQty;
    entry.stockValue += r.calc.totalPrice;
    if (r.calc.isLowStock) entry.lowStock += 1;
    if (r.calc.isOutOfStock) entry.outOfStock += 1;
  });
  return Array.from(map.values()).sort((a, b) => b.stockValue - a.stockValue);
}
