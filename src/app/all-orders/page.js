import AppShell from '@/components/layout/AppShell';
import OrdersPageClient from '@/components/orders/OrdersPageClient';

export default function AllOrdersRoute() {
  return (
    <AppShell title="All Orders">
      <OrdersPageClient />
    </AppShell>
  );
}
