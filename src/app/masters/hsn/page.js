import AppShell from '@/components/layout/AppShell';
import MasterListTable from '@/components/masters/MasterListTable';

export default function HsnMasterPage() {
  return (
    <AppShell title="HSN Codes">
      <MasterListTable field="hsnCode" label="HSN Code" emptyLabel="No HSN Code" />
    </AppShell>
  );
}
