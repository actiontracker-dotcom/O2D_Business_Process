import AppShell from '@/components/layout/AppShell';
import OrderDetailPageClient from '@/components/orders/OrderDetailPageClient';

export default function AllOrdersArchiveDetailPage({ params }) {
  const { orderId } = params;
  return (
    <AppShell title={`Archived Order Details: ${orderId}`}>
      <OrderDetailPageClient orderId={orderId} titlePrefix="Archived Order Details" />
    </AppShell>
  );
}

