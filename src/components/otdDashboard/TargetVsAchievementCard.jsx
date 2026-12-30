'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
  LabelList,
  CartesianGrid,
} from 'recharts';
import {
  Target,
  CheckCircle2,
  Clock,
  AlertCircle,
  TrendingUp,
  Eye,
  X,
  ChevronRight,
  Calendar,
} from 'lucide-react';
import { formatCurrency } from '@/lib/utils/format';
import { formatDisplayDate } from '@/lib/googleSheets/sheetHelpers';
import { cn } from '@/lib/utils/cn';
import {
  todayIST,
  resolveTargetPeriodRange,
  computeTargetVsAchievement,
} from '@/lib/otdDashboard/analytics.mjs';

const DIVISION_OPTIONS = ['All Divisions', 'PTS', 'MRS', 'CHS', 'RDT'];

const DATE_MODES = [
  { key: 'day', label: 'Day' },
  { key: 'month', label: 'Month' },
  { key: 'year', label: 'Year' },
  { key: 'custom', label: 'Custom Date' },
];

const MONTHS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

function formatCompactINR(value) {
  const n = Number(value) || 0;
  if (n >= 10000000) return `₹${(n / 10000000).toFixed(1)}Cr`;
  if (n >= 100000) return `₹${(n / 100000).toFixed(1)}L`;
  if (n >= 1000) return `₹${(n / 1000).toFixed(0)}k`;
  return `₹${n}`;
}

export default function TargetVsAchievementCard({ orders = [], chartTheme }) {
  const initialToday = useMemo(() => todayIST(), []);
  const initialYear = Number(initialToday.slice(0, 4));
  const initialMonth = Number(initialToday.slice(5, 7));

  const [division, setDivision] = useState('All Divisions');
  const [dateMode, setDateMode] = useState('month');
  const [selectedDay, setSelectedDay] = useState(initialToday);
  const [selectedMonth, setSelectedMonth] = useState(initialMonth);
  const [selectedYear, setSelectedYear] = useState(initialYear);
  const [customFrom, setCustomFrom] = useState(initialToday);
  const [customTo, setCustomTo] = useState(initialToday);
  const [targetInput, setTargetInput] = useState('1000000');
  const [showOrdersModal, setShowOrdersModal] = useState(false);

  // Dynamically build selectable year list (current year ± history from orders)
  const yearOptions = useMemo(() => {
    const years = new Set([initialYear, initialYear - 1, initialYear + 1]);
    for (const o of orders || []) {
      const yr = Number(String(o.orderDate || '').slice(0, 4));
      if (Number.isInteger(yr) && yr >= 2000 && yr <= 2100) years.add(yr);
    }
    return [...years].sort((a, b) => b - a);
  }, [orders, initialYear]);

  // Dynamically include all 4 required divisions + any unexpected division in data
  const divisionOptions = useMemo(() => {
    const seen = new Set(DIVISION_OPTIONS.map((d) => d.toLowerCase()));
    const extras = [];
    for (const o of orders || []) {
      const d = String(o.division || '').trim();
      if (d && !seen.has(d.toLowerCase())) {
        seen.add(d.toLowerCase());
        extras.push(d);
      }
    }
    return [...DIVISION_OPTIONS, ...extras.sort()];
  }, [orders]);

  const period = useMemo(
    () =>
      resolveTargetPeriodRange({
        mode: dateMode,
        date: selectedDay,
        month: selectedMonth,
        year: selectedYear,
        from: customFrom,
        to: customTo,
      }),
    [dateMode, selectedDay, selectedMonth, selectedYear, customFrom, customTo]
  );

  const result = useMemo(
    () =>
      computeTargetVsAchievement({
        orders: period.valid ? orders : [],
        division,
        dateFrom: period.valid ? period.dateFrom : null,
        dateTo: period.valid ? period.dateTo : null,
        targetAmount: targetInput,
      }),
    [orders, period.valid, period.dateFrom, period.dateTo, division, targetInput]
  );

  const chartData = useMemo(
    () => [
      {
        label: 'Target Amount',
        amount: result.targetAmount,
        fill: '#2563EB', // Blue
      },
      {
        label: 'Achieved Amount',
        amount: result.achievedAmount,
        fill: '#16A34A', // Green
      },
    ],
    [result.targetAmount, result.achievedAmount]
  );

  const progressWidth = result.hasValidTarget
    ? Math.min(100, Math.max(0, result.achievementPct))
    : 0;

  const isAchieved = result.status === 'Target Achieved';
  const isPending = result.status === 'Target Pending';

  const statusBadgeClass = isAchieved
    ? 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:ring-emerald-800'
    : isPending
      ? 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-800'
      : 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700';

  const handleTargetChange = (e) => {
    const val = e.target.value;
    // Allow clearing or typing digits / single decimal point (no negative sign)
    if (val === '' || /^\d*(\.\d{0,2})?$/.test(val)) {
      setTargetInput(val);
    }
  };

  return (
    <div className="card p-5 shadow-sm min-w-0 space-y-5 border border-slate-200/80 dark:border-slate-800">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
        <div className="min-w-0">
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400 shrink-0">
              <Target size={17} />
            </span>
            Target vs Achievement
          </h3>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            GST-Inclusive order value of unique non-cancelled orders by original Order Date · Interactive read-only analysis (target is not saved to Google Sheets).
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span
            className={cn(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ring-1 ring-inset',
              statusBadgeClass
            )}
          >
            {isAchieved ? <CheckCircle2 size={13} /> : isPending ? <Clock size={13} /> : <AlertCircle size={13} />}
            {result.status}
          </span>
          {period.valid && result.uniqueOrderCount > 0 && (
            <button
              type="button"
              onClick={() => setShowOrdersModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <Eye size={13} /> View Orders ({result.uniqueOrderCount})
            </button>
          )}
        </div>
      </div>

      {/* Controls: Division + Date Mode + Date Picker + Manual Target Amount */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-start">
        {/* Division Filter */}
        <div className="lg:col-span-3 space-y-1">
          <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
            Division
          </label>
          <select
            value={division}
            onChange={(e) => setDivision(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 cursor-pointer"
          >
            {divisionOptions.map((opt) => (
              <option key={opt} value={opt}>{opt}</option>
            ))}
          </select>
        </div>

        {/* Date Filter Mode + Pickers */}
        <div className="lg:col-span-6 space-y-1">
          <label className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400 flex items-center gap-1">
            <Calendar size={12} /> Date Filter
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800">
              {DATE_MODES.map((m) => (
                <button
                  key={m.key}
                  type="button"
                  onClick={() => setDateMode(m.key)}
                  className={cn(
                    'rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap',
                    dateMode === m.key
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  )}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {dateMode === 'day' && (
              <input
                type="date"
                value={selectedDay}
                onChange={(e) => setSelectedDay(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              />
            )}

            {dateMode === 'month' && (
              <div className="flex items-center gap-1.5">
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  {MONTHS.map((m) => (
                    <option key={m.value} value={m.value}>{m.label}</option>
                  ))}
                </select>
                <select
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 cursor-pointer"
                >
                  {yearOptions.map((yr) => (
                    <option key={yr} value={yr}>{yr}</option>
                  ))}
                </select>
              </div>
            )}

            {dateMode === 'year' && (
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 cursor-pointer"
              >
                {yearOptions.map((yr) => (
                  <option key={yr} value={yr}>{yr}</option>
                ))}
              </select>
            )}

            {dateMode === 'custom' && (
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
                <span className="text-[11px] text-slate-400">to</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                />
              </div>
            )}
          </div>
          {!period.valid && period.error && (
            <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{period.error}</p>
          )}
        </div>

        {/* Manual Target Amount (₹) Input */}
        <div className="lg:col-span-3 space-y-1">
          <label
            htmlFor="tva-target-input"
            className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400"
          >
            Target Amount (₹)
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">
              ₹
            </span>
            <input
              id="tva-target-input"
              type="text"
              inputMode="decimal"
              value={targetInput}
              onChange={handleTargetChange}
              placeholder="e.g. 1000000"
              className={cn(
                'w-full rounded-lg border bg-white pl-7 pr-3 py-2 text-xs font-bold font-mono text-slate-900 focus:outline-none focus:ring-2 dark:bg-slate-800 dark:text-slate-100',
                result.targetError
                  ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20'
                  : 'border-slate-200 focus:border-blue-500 focus:ring-blue-500/20 dark:border-slate-700'
              )}
            />
          </div>
          {result.targetError ? (
            <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{result.targetError}</p>
          ) : result.hasValidTarget ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
              Formatted: <strong className="text-blue-700 dark:text-blue-400">{formatCurrency(result.targetAmount)}</strong>
            </p>
          ) : (
            <p className="text-[11px] text-slate-400">Enter a positive target amount</p>
          )}
        </div>
      </div>

      {/* Period Info Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/70 px-3.5 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-300">
        <span>
          Division: <strong className="text-slate-900 dark:text-slate-100">{result.division}</strong>
          {' · '}
          Period:{' '}
          <strong className="text-slate-900 dark:text-slate-100">
            {period.valid
              ? `${formatDisplayDate(period.dateFrom) || period.dateFrom}${period.dateFrom !== period.dateTo ? ` → ${formatDisplayDate(period.dateTo) || period.dateTo}` : ''}`
              : 'Invalid Range'}
          </strong>
        </span>
        <span>
          Eligible Unique Orders: <strong className="text-slate-900 dark:text-slate-100">{result.uniqueOrderCount}</strong>
        </span>
      </div>

      {/* Summary KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2.5">
        <div className="rounded-xl border border-blue-200/80 bg-blue-50/60 p-3 dark:border-blue-900/60 dark:bg-blue-950/30">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-400">Target Amount</p>
          <p className="mt-1 text-sm font-bold font-mono text-blue-900 dark:text-blue-100">
            {result.hasValidTarget ? formatCurrency(result.targetAmount) : '—'}
          </p>
        </div>

        <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3 dark:border-emerald-900/60 dark:bg-emerald-950/30">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">Achieved Amount</p>
          <p className="mt-1 text-sm font-bold font-mono text-emerald-900 dark:text-emerald-100">
            {formatCurrency(result.achievedAmount)}
          </p>
        </div>

        <div className="rounded-xl border border-amber-200/80 bg-amber-50/60 p-3 dark:border-amber-900/60 dark:bg-amber-950/30">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">Remaining Target</p>
          <p className="mt-1 text-sm font-bold font-mono text-amber-900 dark:text-amber-100">
            {result.hasValidTarget ? formatCurrency(result.remainingTarget) : '—'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800/70">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Achievement %</p>
          <p className={cn(
            'mt-1 text-sm font-bold font-mono',
            isAchieved ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-900 dark:text-slate-100'
          )}>
            {result.hasValidTarget ? `${result.achievementPct}%` : '—'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-700 dark:bg-slate-800/70">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">Remaining %</p>
          <p className="mt-1 text-sm font-bold font-mono text-slate-900 dark:text-slate-100">
            {result.hasValidTarget ? `${result.remainingPct}%` : '—'}
          </p>
        </div>

        <div className={cn(
          'rounded-xl border p-3',
          result.excessAchievement > 0
            ? 'border-emerald-300 bg-emerald-100/70 dark:border-emerald-800 dark:bg-emerald-950/60'
            : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-800/70'
        )}>
          <p className={cn(
            'text-[10px] font-semibold uppercase tracking-wide flex items-center gap-1',
            result.excessAchievement > 0 ? 'text-emerald-800 dark:text-emerald-300' : 'text-slate-500 dark:text-slate-400'
          )}>
            {result.excessAchievement > 0 && <TrendingUp size={11} />}
            Excess Achievement
          </p>
          <p className={cn(
            'mt-1 text-sm font-bold font-mono',
            result.excessAchievement > 0 ? 'text-emerald-800 dark:text-emerald-200' : 'text-slate-400'
          )}>
            {result.hasValidTarget ? formatCurrency(result.excessAchievement) : '—'}
          </p>
        </div>
      </div>

      {/* Vertical Bar Chart */}
      {!period.valid ? (
        <div className="flex h-60 items-center justify-center rounded-xl border border-dashed border-rose-200 bg-rose-50/40 text-xs font-medium text-rose-700 dark:border-rose-900 dark:bg-rose-950/20 dark:text-rose-300">
          {period.error || 'Select a valid date range to view Target vs Achievement.'}
        </div>
      ) : (
        <div className="w-full min-w-0 h-[300px] sm:h-[320px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 28, right: 24, left: 16, bottom: 8 }} barCategoryGap="32%">
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={chartTheme?.gridStroke || '#e2e8f0'} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 12, fontWeight: 600, fill: chartTheme?.axisTextFill || '#334155' }}
                axisLine={{ stroke: chartTheme?.gridStroke || '#e2e8f0' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fontSize: 11, fill: chartTheme?.axisTextFill || '#64748b' }}
                tickFormatter={formatCompactINR}
                axisLine={false}
                tickLine={false}
                width={68}
              />
              <Tooltip
                cursor={{ fill: 'rgba(148, 163, 184, 0.12)' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const row = payload[0].payload;
                  return (
                    <div
                      className="rounded-xl border p-3 text-xs shadow-lg"
                      style={{
                        backgroundColor: chartTheme?.tooltipBg || '#ffffff',
                        borderColor: chartTheme?.tooltipBorder || '#e2e8f0',
                        color: chartTheme?.tooltipText || '#0f172a',
                      }}
                    >
                      <p className="font-bold">{row.label}</p>
                      <p className="mt-1 font-mono text-sm font-bold">{formatCurrency(row.amount)}</p>
                      {row.label === 'Achieved Amount' && result.hasValidTarget && (
                        <p className="mt-1 text-[11px] opacity-80">
                          {result.achievementPct}% of target · {result.uniqueOrderCount} order{result.uniqueOrderCount === 1 ? '' : 's'}
                        </p>
                      )}
                    </div>
                  );
                }}
              />
              <Bar dataKey="amount" radius={[8, 8, 0, 0]} maxBarSize={110}>
                {chartData.map((entry) => (
                  <Cell key={entry.label} fill={entry.fill} />
                ))}
                <LabelList
                  dataKey="amount"
                  position="top"
                  formatter={(v) => formatCurrency(v || 0)}
                  style={{ fontSize: 12, fontWeight: 700, fill: chartTheme?.axisTextFill || '#0f172a' }}
                />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}

      {/* Empty orders note */}
      {period.valid && result.uniqueOrderCount === 0 && (
        <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3.5 py-2 text-center text-xs text-slate-500 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-400">
          No non-cancelled orders found for <strong>{result.division}</strong> in this period (Achieved: ₹0.00).
        </div>
      )}

      {/* Horizontal Achievement Progress Bar */}
      <div className="space-y-2 rounded-xl border border-slate-100 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-slate-700 dark:text-slate-200">
            Achievement Progress
          </span>
          <span className={cn('font-mono font-bold', isAchieved ? 'text-emerald-700 dark:text-emerald-400' : 'text-blue-700 dark:text-blue-400')}>
            {result.hasValidTarget ? (
              <>
                {result.achievementPct}% Achieved
                {result.excessAchievement > 0
                  ? ` · Excess ${formatCurrency(result.excessAchievement)}`
                  : ` · ${result.remainingPct}% Remaining`}
              </>
            ) : (
              'Enter a positive Target Amount to calculate %'
            )}
          </span>
        </div>

        <div className="h-3.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
          <div
            className={cn(
              'h-full rounded-full transition-all duration-500',
              isAchieved ? 'bg-emerald-600' : result.achievementPct >= 50 ? 'bg-blue-600' : 'bg-amber-500'
            )}
            style={{ width: `${progressWidth}%` }}
          />
        </div>

        {result.hasValidTarget && (
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono">
            <span>₹0</span>
            <span>Achieved: {formatCurrency(result.achievedAmount)}</span>
            <span>Target: {formatCurrency(result.targetAmount)}</span>
          </div>
        )}
      </div>

      {/* Audit Modal: Eligible Unique Orders */}
      {showOrdersModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          onClick={() => setShowOrdersModal(false)}
        >
          <div
            className="w-full max-w-4xl max-h-[85vh] flex flex-col rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4 dark:border-slate-800">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                  Target vs Achievement — Eligible Orders ({result.uniqueOrderCount})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Division: <strong>{result.division}</strong> · Total GST-Inclusive Value:{' '}
                  <strong className="font-mono">{formatCurrency(result.achievedAmount)}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowOrdersModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600 cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>
            <div className="overflow-auto flex-1">
              <table className="min-w-full divide-y divide-slate-100 text-xs dark:divide-slate-800">
                <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase tracking-wide text-slate-500 sticky top-0 dark:bg-slate-800 dark:text-slate-300">
                  <tr>
                    <th className="px-4 py-2.5">Order ID</th>
                    <th className="px-4 py-2.5">Customer</th>
                    <th className="px-4 py-2.5">Division</th>
                    <th className="px-4 py-2.5">Order Date</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Order Value (GST Incl.)</th>
                    <th className="px-4 py-2.5">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {result.orders.map((o) => (
                    <tr key={o.orderId} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-2.5 font-mono font-semibold text-slate-800 dark:text-slate-100">{o.orderId}</td>
                      <td className="px-4 py-2.5 text-slate-700 dark:text-slate-200">{o.customerName || '—'}</td>
                      <td className="px-4 py-2.5">{o.division || '—'}</td>
                      <td className="px-4 py-2.5 whitespace-nowrap">{formatDisplayDate(o.orderDate) || o.orderDate || '—'}</td>
                      <td className="px-4 py-2.5">{o.orderStatus || '—'}</td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-700 dark:text-emerald-400">
                        {formatCurrency(o.totalOrderAmount)}
                      </td>
                      <td className="px-4 py-2.5">
                        <Link href={`/orders/${o.orderId}`} className="inline-flex items-center gap-0.5 font-semibold text-blue-600 hover:underline">
                          View <ChevronRight size={13} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
