import AppShell from '@/components/layout/AppShell';
import OemOrdersPageClient from '@/components/oemOrders/OemOrdersPageClient';

export default function OemOrdersPage() {
  return (
    <AppShell title="OEM Orders">
      <OemOrdersPageClient />
    </AppShell>
  );
}
