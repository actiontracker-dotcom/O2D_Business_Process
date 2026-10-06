export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { loadInventory } from '@/lib/inventory/inventoryService';
import { calculateGroupStats } from '@/lib/calculations/inventoryCalculations';
import { handleApiError, requireModuleAccess, jsonError } from '@/lib/apiHelpers';

export async function GET() {
  const session = requireModuleAccess('inventory');
  if (!session) return jsonError('Inventory module access required.', 403);
  try {
    const { records } = await loadInventory();
    return NextResponse.json({ data: calculateGroupStats(records) });
  } catch (err) {
    return handleApiError(err);
  }
}
