import AppShell from '@/components/layout/AppShell';
import InventoryPageClient from '@/components/inventory/InventoryPageClient';

export default function StockValueReportPage() {
  return (
    <AppShell title="Stock Value Report">
      <InventoryPageClient endpoint="/api/inventory" />
    </AppShell>
  );
}
