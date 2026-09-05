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
      ...filters,
      ...extraParams,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [debouncedSearch, sortBy, sortDir, page, JSON.stringify(filters), JSON.stringify(extraParams)]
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

  const activeFilterCount = Object.values(filters).filter((v) => (Array.isArray(v) ? v.length > 0 : Boolean(v))).length;

  return (
    <div className="space-y-4">
      {showFilters && (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <SearchInput value={search} onChange={(v) => { setSearch(v); setPage(1); }} />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setFilterDrawerOpen(true)}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <Filter size={14} /> Filters {activeFilterCount > 0 && <span className="rounded-full bg-blue-600 px-1.5 text-[10px] text-white">{activeFilterCount}</span>}
            </button>
            <button
              type="button"
              onClick={refetch}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <RefreshCw size={14} /> Refresh
            </button>
            <a
              href={`/api/inventory/export?format=xlsx&search=${encodeURIComponent(debouncedSearch)}`}
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              title={isAdmin ? 'Export to Excel' : 'Admin login required to export'}
            >
              <Download size={14} /> Export
            </a>
          </div>
        </div>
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
