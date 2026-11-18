import Link from 'next/link';
import { cn } from '@/lib/utils/cn';

const COLOR_MAP = {
  slate: 'bg-slate-50 text-slate-700 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
  blue: 'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-400 dark:ring-blue-800/60',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:ring-emerald-800/60',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:ring-amber-800/60',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-400 dark:ring-rose-800/60',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200 dark:bg-violet-950/60 dark:text-violet-400 dark:ring-violet-800/60',
};

export default function KpiCard({ label, value, icon: Icon, color = 'slate', href, loading }) {
  const content = (
    <div className="card flex h-full min-h-[84px] items-center gap-3 p-4 transition-shadow hover:shadow-md">
      <div className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset', COLOR_MAP[color])}>
        {Icon && <Icon size={18} />}
      </div>
      <div className="min-w-0 flex-1">
        <div
          className="text-xs font-medium leading-snug text-slate-500 dark:text-slate-400"
          title={typeof label === 'string' ? label : undefined}
        >
          {label}
        </div>
        {loading ? (
          <div className="skeleton mt-1 h-6 w-16" />
        ) : (
          <div
            className="truncate text-lg font-semibold tabular-nums text-slate-900 dark:text-slate-100"
            title={typeof value === 'string' ? value : undefined}
          >
            {value}
          </div>
        )}
      </div>
    </div>
  );

  if (href) {
    return (
      <Link href={href} className="block h-full">
        {content}
      </Link>
    );
  }
  return content;
}
