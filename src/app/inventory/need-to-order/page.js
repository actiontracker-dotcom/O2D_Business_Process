import AppShell from '@/components/layout/AppShell';
import ReorderTable from '@/components/inventory/ReorderTable';

export default function NeedToOrderPage() {
  return (
    <AppShell title="Need to Order">
      <ReorderTable endpoint="/api/inventory/need-to-order" />
    </AppShell>
  );
}
