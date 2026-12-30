import { NextResponse } from 'next/server';
import { requireUserManagementAccess, jsonError, handleApiError } from '@/lib/apiHelpers';
import { listUsers, createUser } from '@/lib/users/usersService';
import { logActivity } from '@/lib/activityLog';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = requireUserManagementAccess();
  if (!session) return jsonError('User Management access required.', 403);

  try {
    const users = await listUsers();
    return NextResponse.json({ users });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(request) {
  const session = requireUserManagementAccess();
  if (!session) return jsonError('User Management access required.', 403);

  const body = await request.json().catch(() => ({}));
  const { 
    username, password, fullName, email, role, status, department,
    moduleAccess, emailNotification
  } = body;

  if (!username || !password || !fullName || !email || !role) {
    return jsonError('Username, password, full name, email, and role are required.', 400);
  }

  const validRoles = ['Admin', 'Accounts', 'Logistics', 'Invoice', 'Order'];
  if (!validRoles.includes(role)) {
    return jsonError(`Invalid role. Must be one of: ${validRoles.join(', ')}`, 400);
  }

  try {
    const user = await createUser({
      username,
      password,
      fullName,
      email,
      role,
      status: status || 'Active',
      department: department || '',
      moduleAccess,
      emailNotification: emailNotification !== undefined ? emailNotification : true,
    });

    logActivity({
      type: 'User Created',
      user: session.username,
      message: `Created user ${username} (${role})`,
    }).catch(() => {});

    return NextResponse.json({ user }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}