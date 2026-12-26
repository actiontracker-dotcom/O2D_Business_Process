'use client';

import { useState } from 'react';
import { Search, RefreshCw, X, Filter, Calendar, AlertCircle, Layers, CheckCircle2, RotateCcw, Building2 } from 'lucide-react';
import { DATE_PRESET_OPTIONS } from '@/lib/utils/datePresets';
import { cn } from '@/lib/utils/cn';

export default function CommonFilterBar({
  search = '',
  onSearchChange,
  searchPlaceholder = 'Search...',
  dateRange = 'All',
  onDateRangeChange,
  dateFrom = '',
  onDateFromChange,
  dateTo = '',
  onDateToChange,
  dropdowns = [],
  onClearFilters,
  onApplyFilters,
  onRefresh,
  loading = false,
  stageTitle = '',
  quickFilter = 'all',
  onQuickFilterChange = null,
  materialRequiredActive = false,
  onMaterialRequiredToggle = null,
  showFilterButton = true,
  showInlineSearch = false,
}) {
  const [panelOpen, setPanelOpen] = useState(false);

  const isCustomDate = dateRange === 'Custom Date Range';

  // Default is All (no date restriction)
  const isDefaultDate =
    (!dateRange || dateRange === 'All' || dateRange === 'All Time') && !dateFrom && !dateTo;

  const activeCount = [
    Boolean(search),
    !isDefaultDate,
    ...dropdowns.map((d) => Boolean(d.value)),
  ].filter(Boolean).length;

  const isInvalidCustomDate =
    isCustomDate && Boolean(dateFrom) && Boolean(dateTo) && dateFrom > dateTo;

  const handleApply = () => {
    if (onApplyFilters) onApplyFilters();
    setPanelOpen(false);
  };

  const handleClear = () => {
    if (onClearFilters) onClearFilters();
  };

  const renderInlineSearch = Boolean(showInlineSearch || (!showFilterButton && onSearchChange));

  return (
    <div className="space-y-2.5">
      {/* Top Control Bar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 bg-white dark:bg-slate-900 p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 shadow-xs text-xs">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          {/* Filter Toggle Button */}
          {showFilterButton && (
            <button
              type="button"
              onClick={() => setPanelOpen(!panelOpen)}
              className={cn(
                'flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold shadow-sm transition-all duration-150 cursor-pointer',
                panelOpen || activeCount > 0
                  ? 'bg-blue-600 text-white ring-2 ring-blue-600/30'
                  : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-700 dark:hover:bg-slate-800'
              )}
            >
              <Filter size={14} className={panelOpen || activeCount > 0 ? 'text-white' : 'text-slate-500 dark:text-slate-400'} />
              <span>Filter</span>
              {activeCount > 0 && (
                <span
                  className={cn(
                    'ml-0.5 flex h-4 min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold',
                    panelOpen || activeCount > 0 ? 'bg-white text-blue-600 dark:bg-slate-900 dark:text-blue-400' : 'bg-blue-600 text-white'
                  )}
                >
                  {activeCount}
                </span>
              )}
            </button>
          )}

          {/* Inline Search Input (Left side of All, Available, Material Required) */}
          {renderInlineSearch && (
            <div className="relative flex-1 min-w-[260px] max-w-md">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => onSearchChange && onSearchChange(e.target.value)}
                placeholder={searchPlaceholder || "Advanced Search: Customer Name, Order ID/PO, Quotation No, Division, Value..."}
                className="w-full rounded-lg border border-slate-200 bg-slate-50/60 pl-10 pr-10 py-2.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800/60 dark:border-slate-700 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:bg-slate-800"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => onSearchChange && onSearchChange('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          )}

          {/* Quick Filter Buttons: All | Available | Material Required */}
          {onQuickFilterChange && (
            <div className="flex items-center gap-2 flex-wrap">
              {/* All Button */}
              <button
                type="button"
                onClick={() => onQuickFilterChange('all')}
                className={cn(
                  'flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold shadow-sm transition-all duration-150 cursor-pointer',
                  quickFilter === 'all'
                    ? 'bg-slate-900 text-white ring-2 ring-slate-900/30 font-bold dark:bg-slate-100 dark:text-slate-900'
                    : 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50 dark:bg-slate-900 dark:text-slate-200 dark:border-slate-700'
                )}
                title="View all orders"
              >
                <Layers size={14} className={quickFilter === 'all' ? 'text-white dark:text-slate-900' : 'text-slate-500 dark:text-slate-400'} />
                <span>All</span>
              </button>

              {/* Available Button */}
              <button
                type="button"
                onClick={() => onQuickFilterChange('available')}
                className={cn(
                  'flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold shadow-sm transition-all duration-150 cursor-pointer',
                  quickFilter === 'available'
                    ? 'bg-emerald-600 text-white ring-2 ring-emerald-600/30 font-bold'
                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800'
                )}
                title="View only orders where material is available"
              >
                <CheckCircle2 size={14} className={quickFilter === 'available' ? 'text-white' : 'text-emerald-600 dark:text-emerald-400'} />
                <span>Available</span>
              </button>

              {/* Material Required Button */}
              <button
                type="button"
                onClick={() => onQuickFilterChange('materialRequired')}
                className={cn(
                  'flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold shadow-sm transition-all duration-150 cursor-pointer',
                  quickFilter === 'materialRequired'
                    ? 'bg-rose-600 text-white ring-2 ring-rose-600/30 font-bold'
                    : 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-800'
                )}
                title="View only orders requiring material shortage"
              >
                <AlertCircle size={14} className={quickFilter === 'materialRequired' ? 'text-white' : 'text-rose-600 dark:text-rose-400'} />
                <span>Material Required</span>
              </button>

              {/* Order to Company Button */}
              <button
                type="button"
                onClick={() => onQuickFilterChange('orderToCompany')}
                className={cn(
                  'flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold shadow-sm transition-all duration-150 cursor-pointer',
                  quickFilter === 'orderToCompany'
                    ? 'bg-amber-500 text-white ring-2 ring-amber-500/30 font-bold'
                    : 'bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800'
                )}
                title="View orders containing items submitted to Company"
              >
                <Building2 size={14} className={quickFilter === 'orderToCompany' ? 'text-white' : 'text-amber-600 dark:text-amber-400'} />
                <span>Order to Company</span>
              </button>
            </div>
          )}
        </div>

        {/* Right Controls Group: Date Range & Clear Filters when Filter button is hidden */}
        {!showFilterButton && (onDateRangeChange || (dropdowns && dropdowns.length > 0) || activeCount > 0) && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {dropdowns && dropdowns.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {dropdowns.map((dd) => (
                  <select
                    key={dd.key}
                    value={dd.value || ''}
                    onChange={(e) => dd.onChange && dd.onChange(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 cursor-pointer shadow-2xs"
                  >
                    <option value="">{`All ${dd.label}s`}</option>
                    {(dd.options || []).map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ))}
              </div>
            )}

            {onDateRangeChange && (
              <div className="flex items-center gap-1.5">
                <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">Date:</label>
                <select
                  value={dateRange}
                  onChange={(e) => onDateRangeChange(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 cursor-pointer shadow-2xs"
                >
                  {DATE_PRESET_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>{opt}</option>
                  ))}
                </select>

                {isCustomDate && (
                  <div className="flex items-center gap-1">
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => onDateFromChange && onDateFromChange(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100"
                    />
                    <span className="text-slate-400 text-xs">to</span>
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => onDateToChange && onDateToChange(e.target.value)}
                      className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-medium text-slate-800 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100"
                    />
                  </div>
                )}
              </div>
            )}

            {activeCount > 0 && onClearFilters && (
              <button
                type="button"
                onClick={handleClear}
                className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 transition-colors dark:border-rose-900/60 dark:bg-rose-950/60 dark:text-rose-300 dark:hover:bg-rose-900/80 cursor-pointer shadow-2xs"
                title="Clear all filters and search"
              >
                <RotateCcw size={13} />
                <span>Clear</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Filter Panel / Popover */}
      {showFilterButton && panelOpen && (
        <div className="card p-4 bg-white border border-slate-200 dark:bg-slate-900 dark:border-slate-800 rounded-xl shadow-md space-y-3.5 animate-in fade-in slide-in-from-top-2 duration-150">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-2">
            <h4 className="text-xs font-semibold text-slate-800 dark:text-slate-200 uppercase tracking-wider flex items-center gap-1.5">
              <Filter size={13} className="text-blue-600 dark:text-blue-400" />
              {stageTitle ? `${stageTitle} Filters` : 'Filter Options'}
            </h4>
            <button
              type="button"
              onClick={() => setPanelOpen(false)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-300 rounded p-1 transition-colors"
            >
              <X size={14} />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
            {/* Search Input inside Panel */}
            <div className="col-span-1 sm:col-span-2">
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Search</label>
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => onSearchChange && onSearchChange(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-8 py-1.5 text-xs text-slate-800 placeholder-slate-400 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100 dark:placeholder-slate-500"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => onSearchChange && onSearchChange('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-300"
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
            </div>

            {/* Date Range Selector */}
            <div>
              <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Date Range</label>
              <select
                value={dateRange}
                onChange={(e) => onDateRangeChange && onDateRangeChange(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100"
              >
                {DATE_PRESET_OPTIONS.map((opt) => (
                  <option key={opt} value={opt}>
                    {opt}
                  </option>
                ))}
              </select>
            </div>

            {/* Custom Date Inputs (when Custom Date Range selected) */}
            {isCustomDate && (
              <div className="col-span-1 sm:col-span-2 grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">Start Date</label>
                  <div className="flex items-center gap-1 bg-white rounded-lg border border-slate-300 px-2 py-1 dark:bg-slate-800 dark:border-slate-700">
                    <Calendar size={13} className="text-slate-400 shrink-0" />
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => onDateFromChange && onDateFromChange(e.target.value)}
                      className="w-full bg-transparent text-xs text-slate-700 dark:text-slate-100 focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">End Date</label>
                  <div className="flex items-center gap-1 bg-white rounded-lg border border-slate-300 px-2 py-1 dark:bg-slate-800 dark:border-slate-700">
                    <Calendar size={13} className="text-slate-400 shrink-0" />
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => onDateToChange && onDateToChange(e.target.value)}
                      className="w-full bg-transparent text-xs text-slate-700 dark:text-slate-100 focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Route Dropdown Filters */}
            {dropdowns.map((dd) => (
              <div key={dd.key}>
                <label className="block text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1">{dd.label}</label>
                <select
                  value={dd.value || ''}
                  onChange={(e) => dd.onChange && dd.onChange(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-100"
                >
                  <option value="">{`All ${dd.label}s`}</option>
                  {(dd.options || []).map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          {/* Custom Date Validation Warning */}
          {isInvalidCustomDate && (
            <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">
              Start Date cannot be after End Date.
            </p>
          )}

          {/* Action Row */}
          <div className="flex items-center justify-between pt-2.5 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={handleClear}
              className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 font-medium underline-offset-2 hover:underline"
            >
              Clear Filters
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPanelOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                Close
              </button>
              <button
                type="button"
                onClick={handleApply}
                className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 shadow-sm"
              >
                Apply Filters
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

