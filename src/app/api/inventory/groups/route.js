export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { loadInventory } from '@/lib/inventory/inventoryService';
import { calculateGroupStats } from '@/lib/calculations/inventoryCalculations';
import { handleApiError } from '@/lib/apiHelpers';

export async function GET() {
  try {
    const { records } = await loadInventory();
    return NextResponse.json({ data: calculateGroupStats(records) });
  } catch (err) {
    return handleApiError(err);
  }
}
