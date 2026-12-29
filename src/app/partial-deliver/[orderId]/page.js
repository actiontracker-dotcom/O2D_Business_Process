import FulfillmentPanel from '@/components/partialDeliver/FulfillmentPanel';
import AppShell from '@/components/layout/AppShell';
import PartialDeliverDetailPageClient from '@/components/partialDeliver/PartialDeliverDetailPageClient';

export default function PartialDeliverDetailPage({ params }) {
  return (
    <AppShell title="Partial Deliver Details">
      <PartialDeliverDetailPageClient orderId={params.orderId} />
      <FulfillmentPanel orderId={params.orderId} module="partialDeliver" />
    </AppShell>
  );
}
