import AppShell from '@/components/layout/AppShell';
import InventoryPageClient from '@/components/inventory/InventoryPageClient';
import { STOCK_STATUS } from '@/constants/inventory';

export default function InStockPage() {
  return (
    <AppShell title="In Stock">
      <InventoryPageClient endpoint="/api/inventory" extraParams={{ stockStatus: [STOCK_STATUS.IN_STOCK] }} />
    </AppShell>
  );
}
