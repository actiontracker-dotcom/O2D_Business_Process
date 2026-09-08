import AppShell from '@/components/layout/AppShell';
import OrdersPageClient from '@/components/orders/OrdersPageClient';

export default function OrdersPage() {
  return (
    <AppShell title="Orders">
      <OrdersPageClient />
    </AppShell>
  );
}