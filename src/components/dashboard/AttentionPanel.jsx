import Link from 'next/link';
import { AlertTriangle, XCircle, ShoppingCart, Clock, ChevronRight } from 'lucide-react';

const ICONS = { outOfStock: XCircle, lowStock: AlertTriangle, needToOrder: ShoppingCart, pendingHO: Clock };
const COLORS = {
  outOfStock: 'bg-rose-50 text-rose-600 ring-rose-200',
  lowStock: 'bg-amber-50 text-amber-600 ring-amber-200',
  needToOrder: 'bg-blue-50 text-blue-600 ring-blue-200',
  pendingHO: 'bg-violet-50 text-violet-600 ring-violet-200',
};

export default function AttentionPanel({ kpis }) {
  const items = [
    { key: 'outOfStock', label: 'Out of Stock Items', value: kpis.outOfStock, href: '/inventory/out-of-stock' },
    { key: 'lowStock', label: 'Low Stock Items', value: kpis.lowStock, href: '/inventory/low-stock' },
    { key: 'needToOrder', label: 'Items Need to be Ordered', value: kpis.needToOrder, href: '/inventory/need-to-order' },
    { key: 'pendingHO', label: 'Pending HO Orders', value: kpis.pendingInHO, href: '/purchase/pending-orders' },
  ];

  return (
    <div className="card p-4">
      <h3 className="mb-3 text-sm font-semibold text-slate-800">Attention Required</h3>
      <div className="space-y-2">
        {items.map((item) => {
          const Icon = ICONS[item.key];
          return (
            <Link
              key={item.key}
              href={item.href}
              className="flex items-center justify-between rounded-lg px-2.5 py-2.5 transition-colors hover:bg-slate-50"
            >
              <div className="flex items-center gap-2.5">
                <span className={`flex h-8 w-8 items-center justify-center rounded-lg ring-1 ring-inset ${COLORS[item.key]}`}>
                  <Icon size={15} />
                </span>
                <span className="text-sm text-slate-700">{item.label}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-semibold text-slate-800">{item.value}</span>
                <ChevronRight size={14} className="text-slate-400" />
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
