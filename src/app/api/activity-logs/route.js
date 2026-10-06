export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { getActivityLog } from '@/lib/activityLog';
import { requireUserManagementAccess, jsonError, handleApiError } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireUserManagementAccess();
  if (!session) return jsonError('User Management access required.', 403);

  try {
    const { searchParams } = new URL(request.url);
    const limit = Math.min(Number(searchParams.get('limit')) || 100, 500);

    return NextResponse.json({ data: await getActivityLog({ limit }) });
  } catch (err) {
    return handleApiError(err);
  }
}