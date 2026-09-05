import AppShell from '@/components/layout/AppShell';
import SettingsClient from '@/components/admin/SettingsClient';

export default function SettingsPage() {
  return (
    <AppShell title="Settings">
      <SettingsClient />
    </AppShell>
  );
}
