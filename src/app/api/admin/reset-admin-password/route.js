export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { findUserByUsername, updateUser } from '@/lib/users/usersService';
import { jsonError } from '@/lib/apiHelpers';

/**
 * One-time fix: Resets the admin password to "admin123".
 * Call GET /api/admin/reset-admin-password, then delete this file.
 */
export async function GET() {
  try {
    const user = await findUserByUsername('admin');
    if (!user) {
      return jsonError('Admin user not found in Users sheet.', 404);
    }

    await updateUser(user.userId, { password: 'admin123' });

    return NextResponse.json({
      message: 'Admin password reset to "admin123".',
      note: 'Delete this file after use: src/app/api/admin/reset-admin-password/route.js',
    });
  } catch (err) {
    return jsonError(err.message, 500);
  }
}
