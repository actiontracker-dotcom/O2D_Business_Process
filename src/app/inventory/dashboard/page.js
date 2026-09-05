import AppShell from '@/components/layout/AppShell';
import InventoryDashboard from '@/components/dashboard/InventoryDashboard';

export default function InventoryDashboardPage() {
  return (
    <AppShell title="Inventory Dashboard">
      <InventoryDashboard />
    </AppShell>
  );
}