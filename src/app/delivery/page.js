import AppShell from '@/components/layout/AppShell';
import DeliveryPageClient from '@/components/delivery/DeliveryPageClient';

export default function DeliveryPage() {
  return (
    <AppShell title="Deliveries">
      <DeliveryPageClient />
    </AppShell>
  );
}
