import AppShell from '@/components/layout/AppShell';
import LocationReportTable from '@/components/reports/LocationReportTable';

export default function LocationReportPage() {
  return (
    <AppShell title="Location Report">
      <LocationReportTable />
    </AppShell>
  );
}
