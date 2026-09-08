import { getRows } from '@/lib/googleSheets/googleSheetsService';
import { SHEET_NAMES } from '@/lib/googleSheets/sheetConfig';
import { parseNumber, parseNumberOrZero, parseText, normalizeExcelDate } from '@/lib/googleSheets/sheetHelpers';

/**
 * Procurement Tracking Service
 *
 * Aggregates Purchase Order Items by Part Number to show procurement
 * progress. This service is READ-ONLY — it never modifies inventory
 * or stock quantities. The Logistics team maintains stock separately
 * in the Inventory sheet.
 *
 * Flow: PO Created → PO Items track Ordered/Received/Pending →
 *       Logistics manually updates Inventory sheet → OTD reads latest
 */

function normalizePartNo(partNo) {
  return String(partNo || '').trim().toLowerCase();
}

function serializePOItem(row) {
  return {
    poItemId: parseText(row['PO Item ID']),
    purchaseOrderId: parseText(row['Purchase Order ID']),
    materialRequestId: parseText(row['Material Request ID']),
    orderId: parseText(row['Order ID']),
    orderItemId: parseText(row['Order Item ID']),
    partNo: parseText(row['Part No']),
    description: parseText(row['Description']),
    orderedQty: parseNumberOrZero(row['Ordered Qty']),
    receivedQty: parseNumberOrZero(row['Received Qty']),
    pendingQty: parseNumberOrZero(row['Pending Qty']),
    purchaseRate: parseNumber(row['Purchase Rate']),
    gstRate: parseNumber(row['GST Rate']),
    basicAmount: parseNumber(row['Basic Amount']),
    gstAmount: parseNumber(row['GST Amount']),
    totalAmount: parseNumber(row['Total Amount']),
    expectedDate: normalizeExcelDate(row['Expected Date']) || parseText(row['Expected Date']) || '',
    itemStatus: parseText(row['Item Status']) || 'Pending',
    remark: parseText(row['Remark']),
  };
}

function serializePO(row) {
  return {
    purchaseOrderId: parseText(row['Purchase Order ID']),
    poNumber: parseText(row['PO Number']),
    materialRequestId: parseText(row['Material Request ID']),
    supplierName: parseText(row['Supplier Name']),
    poDate: normalizeExcelDate(row['PO Date']) || parseText(row['PO Date']) || '',
    expectedDeliveryDate: normalizeExcelDate(row['Expected Delivery Date']) || parseText(row['Expected Delivery Date']) || '',
    totalAmount: parseNumber(row['Total Amount']),
    poStatus: parseText(row['PO Status']) || 'Draft',
  };
}

/**
 * Returns all active (non-cancelled) PO items aggregated by Part Number.
 * Each entry shows total ordered, received, pending across all POs for that part.
 *
 * This is purely a read/aggregation — no inventory modification.
 */
export async function getProcurementByPart() {
  const poRows = await getRows(SHEET_NAMES.PURCHASE_ORDERS);
  const poItemRows = await getRows(SHEET_NAMES.PURCHASE_ORDER_ITEMS);

  const activePOIds = new Set();
  const poMap = new Map();
  poRows.forEach((row) => {
    const poId = parseText(row['Purchase Order ID']);
    const status = parseText(row['PO Status']).toLowerCase();
    if (poId && status !== 'cancelled') {
      activePOIds.add(poId);
      poMap.set(poId, serializePO(row));
    }
  });

  const partMap = new Map();

  poItemRows.forEach((row) => {
    const poId = parseText(row['Purchase Order ID']);
    if (!activePOIds.has(poId)) return;

    const item = serializePOItem(row);
    if (!item.partNo) return;

    const key = normalizePartNo(item.partNo);
    if (!partMap.has(key)) {
      partMap.set(key, {
        partNo: item.partNo,
        description: item.description,
        totalOrderedQty: 0,
        totalReceivedQty: 0,
        totalPendingQty: 0,
        poCount: 0,
        items: [],
        purchaseOrders: new Map(),
      });
    }

    const entry = partMap.get(key);
    entry.totalOrderedQty += item.orderedQty;
    entry.totalReceivedQty += item.receivedQty;
    entry.totalPendingQty += item.pendingQty;
    entry.poCount += 1;
    entry.items.push(item);

    if (!entry.purchaseOrders.has(poId)) {
      entry.purchaseOrders.set(poId, poMap.get(poId));
    }
  });

  return Array.from(partMap.values()).map((entry) => ({
    partNo: entry.partNo,
    description: entry.description,
    totalOrderedQty: entry.totalOrderedQty,
    totalReceivedQty: entry.totalReceivedQty,
    totalPendingQty: entry.totalPendingQty,
    poCount: entry.poCount,
    items: entry.items,
    purchaseOrders: Array.from(entry.purchaseOrders.values()),
  }));
}

/**
 * Returns procurement status for a specific part number.
 */
export async function getProcurementForPart(partNo) {
  const all = await getProcurementByPart();
  const key = normalizePartNo(partNo);
  return all.find((entry) => normalizePartNo(entry.partNo) === key) || null;
}
