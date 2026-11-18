import AppShell from '@/components/layout/AppShell';
import DeliveryDetailPageClient from '@/components/delivery/DeliveryDetailPageClient';

export default function DeliveryDetailPage({ params }) {
  const { deliveryId } = params;
  return (
    <AppShell title={`Delivery Details: ${deliveryId}`}>
      <DeliveryDetailPageClient deliveryId={deliveryId} titlePrefix="Delivery Details" />
    </AppShell>
  );
}

