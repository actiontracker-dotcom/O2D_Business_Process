import AppShell from '@/components/layout/AppShell';
import { History } from 'lucide-react';

export default function PurchaseHistoryPage() {
  return (
    <AppShell title="Purchase History">
      <div className="card flex flex-col items-center justify-center gap-2 p-16 text-center">
        <History className="text-slate-400" size={28} />
        <h3 className="text-sm font-medium text-slate-700">No purchase history data in the Excel sheet</h3>
        <p className="max-w-md text-xs text-slate-500">
          The current inventory sheet only tracks the Last Purchase Date per part, not a full purchase
          transaction log. To power this page, add a dedicated &quot;Purchase History&quot; worksheet or an
          integration - we do not fabricate transaction data that doesn&apos;t exist in the source file.
        </p>
      </div>
    </AppShell>
  );
}
