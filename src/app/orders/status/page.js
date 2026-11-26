import AppShell from '@/components/layout/AppShell';
import StatusPageClient from '@/components/orders/StatusPageClient';

export default function StatusRoute() {
  return (
    <AppShell title="Status">
      <StatusPageClient />
    </AppShell>
  );
}
