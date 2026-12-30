import { NextResponse } from 'next/server';
import { requireUserManagementAccess, jsonError, handleApiError } from '@/lib/apiHelpers';
import { findUserById, updateUser } from '@/lib/users/usersService';
import { logActivity } from '@/lib/activityLog';

export const dynamic = 'force-dynamic';

export async function GET(request, { params }) {
  const session = requireUserManagementAccess();
  if (!session) return jsonError('User Management access required.', 403);

  const { userId } = params;
  try {
    const user = await findUserById(userId);
    if (!user) return jsonError('User not found.', 404);
    const { passwordHash, __rowIndex, ...safeUser } = user;
    return NextResponse.json({ user: safeUser });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(request, { params }) {
  const session = requireUserManagementAccess();
  if (!session) return jsonError('User Management access required.', 403);

  const { userId } = params;
  const body = await request.json().catch(() => ({}));
  const { 
    username, password, fullName, email, role, status, department,
    moduleAccess, emailNotification
  } = body;

  const validRoles = ['Admin', 'Accounts', 'Logistics', 'Invoice', 'Order'];
  if (role && !validRoles.includes(role)) {
    return jsonError(`Invalid role. Must be one of: ${validRoles.join(', ')}`, 400);
  }

  try {
    const updates = {
      username,
      password,
      fullName,
      email,
      role,
      status,
      department,
    };

    if (moduleAccess !== undefined) updates.moduleAccess = moduleAccess;
    if (emailNotification !== undefined) updates.emailNotification = emailNotification;

    const updated = await updateUser(userId, updates);

    logActivity({
      type: 'User Updated',
      user: session.username,
      message: `Updated user ${userId}`,
    }).catch(() => {});

    return NextResponse.json({ user: updated });
  } catch (err) {
    return handleApiError(err);
  }
}