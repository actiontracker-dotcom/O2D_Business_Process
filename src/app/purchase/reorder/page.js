import AppShell from '@/components/layout/AppShell';
import ReorderTable from '@/components/inventory/ReorderTable';

export default function ReorderPage() {
  return (
    <AppShell title="Reorder Required">
      <ReorderTable endpoint="/api/inventory/need-to-order" />
    </AppShell>
  );
}
