import AppShell from '@/components/layout/AppShell';
import InvoicesPageClient from '@/components/invoices/InvoicesPageClient';

export default function InvoicesPage() {
  return (
    <AppShell title="Invoices">
      <InvoicesPageClient />
    </AppShell>
  );
}
