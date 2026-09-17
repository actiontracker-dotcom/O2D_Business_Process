import AppShell from '@/components/layout/AppShell';
import UsersClient from '@/components/admin/UsersClient';

export const metadata = { title: 'User Management' };

export default function UsersPage() {
  return (
    <AppShell title="User Management">
      <UsersClient />
    </AppShell>
  );
}
