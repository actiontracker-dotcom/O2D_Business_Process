import AppShell from '@/components/layout/AppShell';
import AgingReportTable from '@/components/reports/AgingReportTable';

export default function AgingReportPage() {
  return (
    <AppShell title="Aging Report">
      <AgingReportTable />
    </AppShell>
  );
}
