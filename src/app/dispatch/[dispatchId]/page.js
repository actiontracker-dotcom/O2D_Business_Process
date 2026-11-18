import AppShell from '@/components/layout/AppShell';
import DispatchDetailPageClient from '@/components/dispatch/DispatchDetailPageClient';

export default function DispatchDetailPage({ params }) {
  const { dispatchId } = params;
  return (
    <AppShell title={`Dispatch Details: ${dispatchId}`}>
      <DispatchDetailPageClient dispatchId={dispatchId} titlePrefix="Dispatch Details" />
    </AppShell>
  );
}

