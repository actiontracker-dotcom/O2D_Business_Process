import AppShell from '@/components/layout/AppShell';
import ActivityLogsClient from '@/components/admin/ActivityLogsClient';

export default function ActivityLogsPage() {
  return (
    <AppShell title="Activity Logs">
      <ActivityLogsClient />
    </AppShell>
  );
}
