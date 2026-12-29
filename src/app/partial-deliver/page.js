import FulfillmentPanel from '@/components/partialDeliver/FulfillmentPanel';
import AppShell from '@/components/layout/AppShell';
import PartialDeliverPageClient from '@/components/partialDeliver/PartialDeliverPageClient';

export default function PartialDeliverPage() {
  return (
    <AppShell title="Partial Deliver">
      <PartialDeliverPageClient />
      <FulfillmentPanel module="partialDeliver" />
    </AppShell>
  );
}
