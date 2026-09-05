import AppShell from '@/components/layout/AppShell';
import InventoryPageClient from '@/components/inventory/InventoryPageClient';

export default function PendingOrdersPage() {
  return (
    <AppShell title="Pending Orders (HO)">
      <InventoryPageClient endpoint="/api/inventory/pending-orders" />
    </AppShell>
  );
}
