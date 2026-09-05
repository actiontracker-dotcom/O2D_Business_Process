import AppShell from '@/components/layout/AppShell';
import InventoryPageClient from '@/components/inventory/InventoryPageClient';

export default function OutOfStockPage() {
  return (
    <AppShell title="Out of Stock">
      <InventoryPageClient endpoint="/api/inventory/out-of-stock" />
    </AppShell>
  );
}
