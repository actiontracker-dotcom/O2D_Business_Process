export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { loadInventory } from '@/lib/inventory/inventoryService';
import { calculateLocationStats } from '@/lib/calculations/inventoryCalculations';
import { handleApiError } from '@/lib/apiHelpers';

export async function GET() {
  try {
    const { records } = await loadInventory();
    return NextResponse.json({ data: calculateLocationStats(records) });
  } catch (err) {
    return handleApiError(err);
  }
}
