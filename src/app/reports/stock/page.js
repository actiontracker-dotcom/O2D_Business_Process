import AppShell from '@/components/layout/AppShell';
import InventoryPageClient from '@/components/inventory/InventoryPageClient';

export default function StockReportPage() {
  return (
    <AppShell title="Stock Report">
      <InventoryPageClient endpoint="/api/inventory" />
    </AppShell>
  );
}
