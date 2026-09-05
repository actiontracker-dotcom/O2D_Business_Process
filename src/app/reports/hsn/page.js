import AppShell from '@/components/layout/AppShell';
import HsnReportTable from '@/components/reports/HsnReportTable';

export default function HsnReportPage() {
  return (
    <AppShell title="HSN Report">
      <HsnReportTable />
    </AppShell>
  );
}
