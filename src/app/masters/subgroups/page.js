import AppShell from '@/components/layout/AppShell';
import MasterListTable from '@/components/masters/MasterListTable';

export default function SubGroupsMasterPage() {
  return (
    <AppShell title="Sub Groups">
      <MasterListTable field="subGroup" label="Sub Group" emptyLabel="No Sub Group" />
    </AppShell>
  );
}
