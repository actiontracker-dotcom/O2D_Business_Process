import AppShell from '@/components/layout/AppShell';
import ImportClient from '@/components/admin/ImportClient';

export default function ImportPage() {
  return (
    <AppShell title="Import Data">
      <ImportClient />
    </AppShell>
  );
}
