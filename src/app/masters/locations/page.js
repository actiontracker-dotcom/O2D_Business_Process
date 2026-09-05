import AppShell from '@/components/layout/AppShell';
import LocationsMasterTable from '@/components/masters/LocationsMasterTable';

export default function LocationsMasterPage() {
  return (
    <AppShell title="Locations">
      <LocationsMasterTable />
    </AppShell>
  );
}
