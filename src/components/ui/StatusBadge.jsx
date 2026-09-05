import { STOCK_STATUS_BADGE_CLASS } from '@/constants/inventory';
import { cn } from '@/lib/utils/cn';

export default function StatusBadge({ status }) {
  const cls = STOCK_STATUS_BADGE_CLASS[status] || 'status-unknown';
  return <span className={cn('status-badge', cls)}>{status || 'Unknown'}</span>;
}
