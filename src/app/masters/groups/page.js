import AppShell from '@/components/layout/AppShell';
import MasterListTable from '@/components/masters/MasterListTable';

export default function GroupsMasterPage() {
  return (
    <AppShell title="Groups">
      <MasterListTable field="group" label="Group" emptyLabel="Ungrouped" />
    </AppShell>
  );
}
