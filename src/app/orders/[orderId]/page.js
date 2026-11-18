import AppShell from '@/components/layout/AppShell';
import OrderDetailPageClient from '@/components/orders/OrderDetailPageClient';

export default function OrderDetailPage({ params }) {
  const { orderId } = params;
  return (
    <AppShell title={`Order Details: ${orderId}`}>
      <OrderDetailPageClient orderId={orderId} titlePrefix="Order Details" />
    </AppShell>
  );
}

