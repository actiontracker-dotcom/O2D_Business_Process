import AppShell from '@/components/layout/AppShell';
import InventoryPageClient from '@/components/inventory/InventoryPageClient';

export default function AllStockPage() {
  return (
    <AppShell title="All Stock">
      <InventoryPageClient endpoint="/api/inventory" />
    </AppShell>
  );
}
