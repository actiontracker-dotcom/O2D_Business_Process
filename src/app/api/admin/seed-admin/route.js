export const dynamic = 'force-dynamic';

import { NextResponse } from 'next/server';
import { findUserByUsername, createUser } from '@/lib/users/usersService';
import { jsonError } from '@/lib/apiHelpers';

/**
 * One-time seed: Creates the first admin user in the Users sheet.
 * Call GET /api/admin/seed-admin, then delete this file.
 */
export async function GET() {
  try {
    const existing = await findUserByUsername('admin');
    if (existing) {
      return NextResponse.json({ message: 'Admin user already exists. No action needed.' });
    }

    const user = await createUser({
      username: 'admin',
      password: 'admin123',
      fullName: 'System Admin',
      email: 'admin@example.com',
      role: 'Admin',
      status: 'Active',
      department: 'Administration',
    });

    return NextResponse.json({
      message: 'Admin user created successfully.',
      user,
      note: 'Delete this file after use: src/app/api/admin/seed-admin/route.js',
    });
  } catch (err) {
    return jsonError(err.message, 500);
  }
}
