import Link from 'next/link';
import { cn } from '@/lib/utils/cn';

const COLOR_MAP = {
  slate: 'bg-slate-50 text-slate-700 ring-slate-200',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
};

export default function KpiCard({ label, value, icon: Icon, color = 'slate', href, loading }) {
  const content = (
    <div className="card flex items-center gap-3 p-4 transition-shadow hover:shadow-md">
      <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset', COLOR_MAP[color])}>
        {Icon && <Icon size={18} />}
      </div>
      <div className="min-w-0">
        <div className="truncate text-xs font-medium text-slate-500">{label}</div>
        {loading ? (
          <div className="skeleton mt-1 h-6 w-16" />
        ) : (
          <div className="truncate text-lg font-semibold text-slate-900">{value}</div>
        )}
      </div>
    </div>
  );

  if (href) {
    return <Link href={href}>{content}</Link>;
  }
  return content;
}
