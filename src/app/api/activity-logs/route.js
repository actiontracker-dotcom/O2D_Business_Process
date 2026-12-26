export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { clearActivityLog, getActivityLog } from '@/lib/activityLog';
import { requireUserManagementAccess, jsonError, handleApiError } from '@/lib/apiHelpers';

export async function GET(request) {
  const session = requireUserManagementAccess();
  if (!session) return jsonError('User Management access required.', 403);

  try {
    const { searchParams } = new URL(request.url);
    const limit = Math.min(Number(searchParams.get('limit')) || 100, 500);

    return NextResponse.json({
      data: await getActivityLog({ limit }),
      loggingEnabled: process.env.ENABLE_ACTIVITY_LOG === 'true',
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE() {
  const session = requireUserManagementAccess();
  if (!session) return jsonError('User Management access required.', 403);

  try {
    const result = await clearActivityLog();
    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (err) {
    return handleApiError(err);
  }
}