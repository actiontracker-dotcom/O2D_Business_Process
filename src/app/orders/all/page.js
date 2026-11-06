import AppShell from '@/components/layout/AppShell';
import AllOrdersPageClient from '@/components/orders/AllOrdersPageClient';

export default function AllOrdersPage() {
  return (
    <AppShell title="All Orders (Archive & History)">
      <AllOrdersPageClient />
    </AppShell>
  );
}
