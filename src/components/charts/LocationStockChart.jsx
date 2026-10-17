'use client';

import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid, Legend, ReferenceLine,
} from 'recharts';
import { formatCompactNumber, formatNumber } from '@/lib/utils/format';

/**
 * Location-wise stock quantities.
 *
 * NOTE: location quantities come straight from the source sheet, where
 * accounting-style negative entries (returns / adjustments, e.g. "(120)")
 * are valid data — see parseNumber() in sheetHelpers.js. The chart therefore
 * renders negatives faithfully below a clearly marked zero baseline and never
 * clamps or mirrors them.
 *
 * Left axis: signed Total Quantity (units). Right axis: part counts for the
 * Low Stock / Out of Stock series, which are orders of magnitude smaller than
 * quantities — without a second axis they would be invisible next to them.
 */
function LocationTooltip({ active, payload, label }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-md">
      <div className="mb-1 font-semibold text-slate-800">{label}</div>
      {payload.map((entry) => (
        <div key={entry.dataKey} className="flex items-center gap-1.5 py-0.5">
          <span className="h-2 w-2 shrink-0 rounded-sm" style={{ backgroundColor: entry.color }} />
          <span className="text-slate-600">{entry.name}:</span>
          <span className="ml-auto font-medium tabular-nums text-slate-800">{formatNumber(entry.value)}</span>
        </div>
      ))}
    </div>
  );
}

export default function LocationStockChart({ data }) {
  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={data} margin={{ top: 8, right: 8, left: 4, bottom: 4 }} barGap={2}>
        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
        <XAxis
          dataKey="name"
          tick={{ fontSize: 12, fill: '#64748b' }}
          axisLine={{ stroke: '#e2e8f0' }}
          tickLine={false}
          interval={0}
        />
        <YAxis
          yAxisId="qty"
          tick={{ fontSize: 11, fill: '#64748b' }}
          axisLine={false}
          tickLine={false}
          tickFormatter={formatCompactNumber}
          width={54}
        />
        <YAxis
          yAxisId="count"
          orientation="right"
          allowDecimals={false}
          domain={[0, 'auto']}
          tick={{ fontSize: 11, fill: '#94a3b8' }}
          axisLine={false}
          tickLine={false}
          width={40}
        />
        <Tooltip content={<LocationTooltip />} cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }} />
        <Legend wrapperStyle={{ fontSize: 12, paddingTop: 8 }} iconType="circle" iconSize={8} />
        {/* Explicit zero baseline so negative bars are unambiguous. */}
        <ReferenceLine yAxisId="qty" y={0} stroke="#94a3b8" strokeWidth={1} />
        <Bar yAxisId="qty" dataKey="totalQuantity" name="Total Quantity" fill="#2563eb" radius={[4, 4, 0, 0]} maxBarSize={48} />
        <Bar yAxisId="count" dataKey="lowStock" name="Low Stock" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={48} />
        <Bar yAxisId="count" dataKey="outOfStock" name="Out of Stock" fill="#e11d48" radius={[4, 4, 0, 0]} maxBarSize={48} />
      </BarChart>
    </ResponsiveContainer>
  );
}
