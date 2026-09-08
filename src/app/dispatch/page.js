import AppShell from '@/components/layout/AppShell';
import DispatchPageClient from '@/components/dispatch/DispatchPageClient';

export default function DispatchPage() {
  return (
    <AppShell title="Dispatch">
      <DispatchPageClient />
    </AppShell>
  );
}
