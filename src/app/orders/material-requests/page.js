import AppShell from '@/components/layout/AppShell';
import MaterialRequestsPageClient from '@/components/materialRequests/MaterialRequestsPageClient';

export default function MaterialRequestsPage() {
  return (
    <AppShell title="Material Requests">
      <MaterialRequestsPageClient />
    </AppShell>
  );
}
