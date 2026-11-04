'use client';

import { useState, useMemo } from 'react';
import { Filter, RefreshCw, Download } from 'lucide-react';
import SearchInput from './SearchInput';
import FilterDrawer from './FilterDrawer';
import InventoryTable from './InventoryTable';
import EditRecordModal from './EditRecordModal';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { useInventoryQuery } from '@/hooks/useInventoryQuery';
import { useSession } from '@/hooks/useSession';
import CommonFilterBar from '@/components/ui/CommonFilterBar';
import { computePresetDates } from '@/lib/utils/datePresets';

const EMPTY_FILTERS = {};

/**
 * Generic list view used by: /inventory, /inventory/low-stock, /inventory/out-of-stock,
 * /inventory/in-stock, /inventory/need-to-order, /locations/[code], /reports/*.
 *
 * `endpoint` - API endpoint to query.
 * `extraParams` - fixed query params merged into every request (e.g. a location filter).
 * `showFilters` - whether to show the advanced filter drawer + search bar (reports can hide it for a simpler read-only table).
 */
export default function InventoryPageClient({ endpoint = '/api/inventory', extraParams = {}, showFilters = true, exportFilename }) {
  const { isAdmin } = useSession();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebouncedValue(search, 350);
  const [dateRange, setDateRange] = useState('All');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [groupFilter, setGroupFilter] = useState('');
  const [stockStatusFilter, setStockStatusFilter] = useState('');
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [filterDrawerOpen, setFilterDrawerOpen] = useState(false);
  const [sortBy, setSortBy] = useState('partNo');
  const [sortDir, setSortDir] = useState('asc');
  const [page, setPage] = useState(1);
  const [editingRecord, setEditingRecord] = useState(null);

  const params = useMemo(
    () => ({
      search: debouncedSearch,
      sortBy,
      sortDir,
      page,
      pageSize: 25,
      group: groupFilter || undefined,
      stockStatus: stockStatusFilter || undefined,
      lastPurchaseFrom: dateFrom || undefined,
      lastPurchaseTo: dateTo || undefined,
      ...filters,
      ...extraParams,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [debouncedSearch, sortBy, sortDir, page, groupFilter, stockStatusFilter, dateFrom, dateTo, JSON.stringify(filters), JSON.stringify(extraParams)]
  );

  const { data, pagination, loading, error, refetch } = useInventoryQuery(endpoint, params);

  const handleSort = (col) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
  };

  const handleDateRangeChange = (preset) => {
    if (preset === 'All' || preset === 'All Time') {
      setDateRange('All');
      setDateFrom('');
      setDateTo('');
    } else if (preset === 'Custom Date Range' || preset === 'Custom Date') {
      setDateRange('Custom Date Range');
    } else {
      setDateRange(preset);
      const computed = computePresetDates(preset);
      setDateFrom(computed.from);
      setDateTo(computed.to);
    }
    setPage(1);
  };

  const handleClearAllFilters = () => {
    setSearch('');
    setGroupFilter('');
    setStockStatusFilter('');
    setDateRange('All');
    setDateFrom('');
    setDateTo('');
    setFilters(EMPTY_FILTERS);
    setPage(1);
  };

  return (
    <div className="space-y-4">
      {showFilters && (
        <CommonFilterBar
          stageTitle="Inventory Stock"
          search={search}
          onSearchChange={(val) => { setSearch(val); setPage(1); }}
          searchPlaceholder="Search Part No, Material, Description, SKU..."
          dateRange={dateRange}
          onDateRangeChange={handleDateRangeChange}
          dateFrom={dateFrom}
          onDateFromChange={(val) => { setDateFrom(val); setDateRange('Custom Date Range'); setPage(1); }}
          dateTo={dateTo}
          onDateToChange={(val) => { setDateTo(val); setDateRange('Custom Date Range'); setPage(1); }}
          dropdowns={[
            { key: 'group', label: 'Group', value: groupFilter, onChange: (val) => { setGroupFilter(val); setPage(1); }, options: ['Consumables', 'Raw Material', 'Finished Goods', 'Spares'] },
            { key: 'stockStatus', label: 'Stock Status', value: stockStatusFilter, onChange: (val) => { setStockStatusFilter(val); setPage(1); }, options: ['In Stock', 'Low Stock', 'Out of Stock'] },
          ]}
          onClearFilters={handleClearAllFilters}
          onApplyFilters={() => refetch()}
          onRefresh={refetch}
          loading={loading}
        />
      )}

      <InventoryTable
        records={data}
        loading={loading}
        error={error}
        pagination={pagination}
        sortBy={sortBy}
        sortDir={sortDir}
        onSort={handleSort}
        onPageChange={setPage}
        onRetry={refetch}
        onEdit={setEditingRecord}
        isAdmin={isAdmin}
      />

      <FilterDrawer
        open={filterDrawerOpen}
        onClose={() => setFilterDrawerOpen(false)}
        filters={filters}
        onApply={(f) => { setFilters(f); setPage(1); setFilterDrawerOpen(false); }}
      />

      <EditRecordModal record={editingRecord} onClose={() => setEditingRecord(null)} onSaved={refetch} />
    </div>
  );
}
