import AppShell from '@/components/layout/AppShell';
import PaymentDetailPageClient from '@/components/payments/PaymentDetailPageClient';

export default function PaymentDetailPage({ params }) {
  const { paymentId } = params;
  return (
    <AppShell title={`Payment Details: ${paymentId}`}>
      <PaymentDetailPageClient paymentId={paymentId} titlePrefix="Payment Details" />
    </AppShell>
  );
}

