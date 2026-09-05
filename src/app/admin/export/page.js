import AppShell from '@/components/layout/AppShell';
import ExportClient from '@/components/admin/ExportClient';

export default function ExportPage() {
  return (
    <AppShell title="Export Data">
      <ExportClient />
    </AppShell>
  );
}
