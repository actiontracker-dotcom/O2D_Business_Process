import AppShell from '@/components/layout/AppShell';
import OTDDashboardClient from '@/components/otdDashboard/OTDDashboardClient';

export default function OTDDashboardPage() {
  return (
    <AppShell title="OTD Dashboard">
      <OTDDashboardClient />
    </AppShell>
  );
}
