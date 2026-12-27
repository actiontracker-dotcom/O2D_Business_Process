import AppShell from '@/components/layout/AppShell';
import Accounts from '@/components/accounts/Accounts';
export default function Page() {
  return (
    <AppShell title="Receivables">
      <Accounts receivables />
    </AppShell>
  );
}
