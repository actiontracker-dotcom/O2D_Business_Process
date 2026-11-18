import AppShell from '@/components/layout/AppShell';
import InvoiceDetailPageClient from '@/components/invoices/InvoiceDetailPageClient';

export default function InvoiceDetailPage({ params }) {
  const { invoiceId } = params;
  return (
    <AppShell title={`Invoice Details: ${invoiceId}`}>
      <InvoiceDetailPageClient invoiceId={invoiceId} titlePrefix="Invoice Details" />
    </AppShell>
  );
}

