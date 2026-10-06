export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { loadInventory } from '@/lib/inventory/inventoryService';
import { calculateDashboardStats, calculateLocationStats, calculateGroupStats } from '@/lib/calculations/inventoryCalculations';
import { handleApiError, requireModuleAccess, jsonError } from '@/lib/apiHelpers';
import { STOCK_STATUS } from '@/constants/inventory';

export async function GET() {
  const session = requireModuleAccess('inventory');
  if (!session) return jsonError('Inventory module access required.', 403);
  try {
    const { records } = await loadInventory();

    const kpis = calculateDashboardStats(records);
    const locationStats = calculateLocationStats(records);
    const groupStats = calculateGroupStats(records);

    const statusDistribution = [
      { name: STOCK_STATUS.IN_STOCK, value: kpis.inStock },
      { name: STOCK_STATUS.LOW_STOCK, value: kpis.lowStock },
      { name: STOCK_STATUS.OUT_OF_STOCK, value: kpis.outOfStock },
    ];

    // Top 10 most valuable parts, useful for "most valuable inventory items" question
    const topValueParts = [...records]
      .sort((a, b) => b.calc.totalPrice - a.calc.totalPrice)
      .slice(0, 10)
      .map((r) => ({ partNo: r.partNo, description: r.description, totalPrice: r.calc.totalPrice, totalQty: r.calc.totalQty }));

    return NextResponse.json({
      kpis,
      locationStats,
      groupStats: groupStats.slice(0, 10),
      statusDistribution,
      topValueParts,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
