import AppShell from '@/components/layout/AppShell';
import PurchaseOrdersPageClient from '@/components/purchaseOrders/PurchaseOrdersPageClient';

export default function PurchaseOrdersPage() {
  return (
    <AppShell title="Purchase Orders">
      <PurchaseOrdersPageClient />
    </AppShell>
  );
}
