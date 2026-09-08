import AppShell from '@/components/layout/AppShell';
import PaymentsPageClient from '@/components/payments/PaymentsPageClient';

export default function PaymentsPage() {
  return (
    <AppShell title="Payments">
      <PaymentsPageClient />
    </AppShell>
  );
}
