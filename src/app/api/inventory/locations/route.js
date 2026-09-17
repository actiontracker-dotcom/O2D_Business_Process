export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { loadInventory } from '@/lib/inventory/inventoryService';
import { calculateLocationStats } from '@/lib/calculations/inventoryCalculations';
import { handleApiError, requireAuth, jsonError } from '@/lib/apiHelpers';

export async function GET() {
  const session = requireAuth([]);
  if (!session) return jsonError('Authentication required.', 401);
  try {
    const { records } = await loadInventory();
    return NextResponse.json({ data: calculateLocationStats(records) });
  } catch (err) {
    return handleApiError(err);
  }
}
