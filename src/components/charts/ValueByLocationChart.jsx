'use client';

import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { formatCurrency, formatCompactCurrency } from '@/lib/utils/format';
import { useChartTheme } from '@/hooks/useChartTheme';

const tickName = (name) => (name && name.length > 14 ? `${name.slice(0, 13)}…` : name);

export default function ValueByLocationChart({ data }) {
  const { gridStroke, axisTextFill, tooltipBg, tooltipBorder, tooltipText } = useChartTheme();

  return (
    <ResponsiveContainer width="100%" height={300}>
      <BarChart data={data} layout="vertical" margin={{ top: 8, right: 16, left: 4, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke={gridStroke} />
        <XAxis
          type="number"
          tick={{ fontSize: 11, fill: axisTextFill }}
          axisLine={false}
          tickLine={false}
          tickFormatter={formatCompactCurrency}
        />
        <YAxis
          type="category"
          dataKey="name"
          tick={{ fontSize: 12, fill: axisTextFill }}
          axisLine={false}
          tickLine={false}
          tickFormatter={tickName}
          width={104}
        />
        <Tooltip
          formatter={(value) => formatCurrency(value)}
          labelFormatter={(label) => String(label)}
          contentStyle={{
            backgroundColor: tooltipBg,
            borderColor: tooltipBorder,
            color: tooltipText,
            borderRadius: 8,
            fontSize: 12,
          }}
        />
        <Bar dataKey="stockValue" name="Stock Value" fill="#7c3aed" radius={[0, 4, 4, 0]} maxBarSize={22} />
      </BarChart>
    </ResponsiveContainer>
  );
}
