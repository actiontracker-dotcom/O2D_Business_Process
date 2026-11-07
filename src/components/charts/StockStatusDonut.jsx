'use client';

import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer } from 'recharts';
import { formatNumber } from '@/lib/utils/format';

const COLORS = { 'In Stock': '#10b981', 'Low Stock': '#f59e0b', 'Out of Stock': '#e11d48' };

function DonutTooltip({ active, payload, total }) {
  if (!active || !payload?.length) return null;
  const entry = payload[0];
  const pct = total > 0 ? Math.round((entry.value / total) * 100) : 0;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md">
      <div className="flex items-center gap-1.5">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: entry.payload?.fill || entry.color }} />
        <span className="font-medium text-slate-800">{entry.name}</span>
      </div>
      <div className="mt-1 tabular-nums text-slate-600">
        {formatNumber(entry.value)} parts · {pct}%
      </div>
    </div>
  );
} 

/**
 * Stock status distribution donut.
 *
 * The total-parts label is centered inside the donut hole with absolute
 * positioning over a fixed-height chart box (no magic pixel offsets), and the
 * legend is plain HTML below the chart so long labels wrap instead of being
 * clipped by Recharts' legend container.
 */
export default function StockStatusDonut({ data }) {
  const total = data.reduce((sum, d) => sum + d.value, 0);

  return (
    <div>
      <div className="relative h-[220px]">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie
              data={data}
              dataKey="value"
              nameKey="name"
              innerRadius={62}
              outerRadius={92}
              paddingAngle={2}
            >
              {data.map((entry) => (
                <Cell key={entry.name} fill={COLORS[entry.name] || '#94a3b8'} />
              ))}
            </Pie>
            <Tooltip content={<DonutTooltip total={total} />} />
          </PieChart>
        </ResponsiveContainer>
        {/* Centered in the chart box -> always aligned with the donut hole. */}
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <div className="text-2xl font-semibold tabular-nums text-slate-800">{formatNumber(total)}</div>
          <div className="text-[11px] text-slate-500">Total Parts</div>
        </div>
      </div>

      {/* HTML legend: counts + share, wraps freely, never clipped. */}
      <div className="mt-3 space-y-1.5">
        {data.map((entry) => {
          const pct = total > 0 ? Math.round((entry.value / total) * 100) : 0;
          return (
            <div key={entry.name} className="flex items-center gap-2 text-xs">
              <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: COLORS[entry.name] || '#94a3b8' }} />
              <span className="text-slate-600">{entry.name}</span>
              <span className="ml-auto font-medium tabular-nums text-slate-800">{formatNumber(entry.value)}</span>
              <span className="w-10 text-right tabular-nums text-slate-400">{pct}%</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
