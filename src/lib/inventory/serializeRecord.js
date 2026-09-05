import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { LOCATIONS } from '@/constants/inventory';

export function serializeRecord(r) {
  return {
    partNo: r.partNo,
    hasPartNo: r.hasPartNo,
    description: r.description,
    group: r.group,
    subGroup: r.subGroup,
    hsnCode: r.hsnCode,
    status: r.status,
    lastPurchaseDate: r.lastPurchaseDate,
    lastPurchaseDateDisplay: formatDisplayDate(r.lastPurchaseDate),
    applicableDate: r.applicableDate,
    applicableDateDisplay: formatDisplayDate(r.applicableDate),
    standardRate: r.calc.standardRate,
    minimumQty: r.calc.minimumQty,
    hasMinimumQty: r.calc.hasMinimumQty,
    pendingOrderInHO: r.calc.pendingOrderInHO,
    hasPendingHO: r.calc.hasPendingHO,
    totalQty: r.calc.totalQty,
    totalPrice: r.calc.totalPrice,
    stockStatus: r.calc.stockStatus,
    needsOrder: r.calc.needsOrder,
    needToOrderQty: r.calc.needToOrderQty,
    locations: LOCATIONS.map((loc) => ({
      code: loc.code,
      key: loc.key,
      name: loc.name,
      label: loc.label,
      quantity: r.calc.locationQuantities[loc.key],
      value: r.calc.locationValues[loc.key],
    })),
  };
}

export function serializeRecords(records) {
  return records.map(serializeRecord);
}
