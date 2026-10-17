import Link from 'next/link';
import { Boxes } from 'lucide-react';
import AppShell from '@/components/layout/AppShell';
import InventoryDashboard from '@/components/dashboard/InventoryDashboard';

export default function InventoryDashboardPage() {
  return (
    <AppShell
      title="Inventory Dashboard"
      actions={
        <Link
          href="/inventory"
          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
        >
          <Boxes size={14} />
          All Stock
        </Link>
      }
    >
      <InventoryDashboard />
    </AppShell>
  );
}
