import AppShell from '@/components/layout/AppShell';
import InventoryPageClient from '@/components/inventory/InventoryPageClient';

export default function LowStockPage() {
  return (
    <AppShell title="Low Stock">
      <InventoryPageClient endpoint="/api/inventory/low-stock" />
    </AppShell>
  );
}
