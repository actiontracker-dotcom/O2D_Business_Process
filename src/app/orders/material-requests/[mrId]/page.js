import AppShell from '@/components/layout/AppShell';
import MaterialRequestDetailPageClient from '@/components/materialRequests/MaterialRequestDetailPageClient';

export default function MaterialRequestDetailPage({ params }) {
  const { mrId } = params;
  return (
    <AppShell title={`Material Request Details: ${mrId}`}>
      <MaterialRequestDetailPageClient mrId={mrId} titlePrefix="Material Request Details" />
    </AppShell>
  );
}

