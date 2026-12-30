'use client';

import { Check, Clock, Circle, XCircle, HelpCircle, Loader2, Calendar } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { STAGE_STATE } from '@/lib/orders/orderTracker';

/**
 * Individual vertical stage node for the SaaS Order History Timeline
 */
function VerticalTimelineStage({ stage, isLast }) {
  const { state, label, date, detail, elapsedFromPrevious } = stage;

  const isCompleted = state === STAGE_STATE.COMPLETED;
  const isCurrent = state === STAGE_STATE.CURRENT;
  const isUpcoming = state === STAGE_STATE.UPCOMING;
  const isCancelled = state === STAGE_STATE.CANCELLED;

  return (
    <div className="relative flex items-start gap-3 pb-5 last:pb-0">
      {/* Vertical Connecting Line */}
      {!isLast && (
        <span
          className={cn(
            'absolute left-[11px] top-6 -bottom-1 w-[2px] rounded-full transition-colors',
            isCompleted ? 'bg-emerald-500' : 'bg-slate-200 dark:bg-slate-800'
          )}
          aria-hidden="true"
        />
      )}

      {/* Node Icon */}
      <div className="relative z-10 flex-shrink-0 mt-0.5">
        {isCompleted && (
          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-emerald-600 text-white shadow-sm ring-2 ring-emerald-100 dark:ring-emerald-900">
            <Check size={13} strokeWidth={3} />
          </div>
        )}
        {isCurrent && !isCancelled && (
          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-white shadow-md ring-4 ring-blue-100 dark:ring-blue-900">
            <Clock size={13} strokeWidth={2.5} className="animate-pulse" />
          </div>
        )}
        {isCancelled && (
          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-rose-600 text-white shadow-sm ring-2 ring-rose-100 dark:ring-rose-900">
            <XCircle size={13} strokeWidth={2.5} />
          </div>
        )}
        {isUpcoming && (
          <div className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 border border-slate-300 text-slate-400 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-500">
            <Circle size={8} className="fill-slate-300 text-slate-300 dark:fill-slate-600 dark:text-slate-600" />
          </div>
        )}
      </div>

      {/* Content Area */}
      <div className="flex-1 min-w-0 pt-0.5">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <p className={cn(
            'text-xs font-bold leading-none',
            isCompleted && 'text-slate-900 dark:text-slate-100',
            isCurrent && 'text-blue-700 dark:text-blue-400 font-extrabold',
            isCancelled && 'text-rose-700 dark:text-rose-400 line-through',
            isUpcoming && 'text-slate-400 dark:text-slate-500 font-normal'
          )}>
            {label}
          </p>

          {/* Status Badge */}
          {isCompleted && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:ring-emerald-800/60">
              Completed
            </span>
          )}
          {isCurrent && !isCancelled && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-blue-50 text-blue-700 ring-1 ring-inset ring-blue-200 dark:bg-blue-950/60 dark:text-blue-400 dark:ring-blue-800/60">
              In Progress
            </span>
          )}
          {isCancelled && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-bold bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-200 dark:bg-rose-950/60 dark:text-rose-400 dark:ring-rose-800/60">
              Cancelled
            </span>
          )}
          {isUpcoming && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-50 text-slate-400 ring-1 ring-inset ring-slate-200 dark:bg-slate-800 dark:text-slate-500 dark:ring-slate-700">
              Upcoming
            </span>
          )}
        </div>

        {/* Date & Elapsed Time Details */}
        {(date || isCompleted || isCurrent) && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            {date ? (
              <span className="flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300">
                <Calendar size={11} className="text-slate-400" />
                {date}
              </span>
            ) : isCompleted ? (
              <span className="text-slate-400 dark:text-slate-500 italic">Date not recorded</span>
            ) : null}

            {elapsedFromPrevious && (
              <span className="text-slate-400 dark:text-slate-500 font-medium">· {elapsedFromPrevious.label}</span>
            )}
          </div>
        )}

        {detail && (
          <p className="mt-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
            {detail}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Main Order History Timeline Redesign
 */
export default function TrackerTimeline({
  timeline,
  loading = false,
  error = null,
  onRetry,
}) {
  if (loading) {
    return (
      <div className="space-y-3 py-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="skeleton h-5 w-5 rounded-full" />
            <div className="space-y-1 flex-1">
              <div className="skeleton h-3.5 w-1/2" />
              <div className="skeleton h-2.5 w-1/3" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-6 text-center text-slate-500 dark:text-slate-400">
        <HelpCircle className="w-8 h-8 text-slate-300 dark:text-slate-600" />
        <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">Unable to load timeline</p>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="mt-1 flex items-center gap-1 rounded bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            <Loader2 size={12} /> Retry
          </button>
        )}
      </div>
    );
  }

  if (!timeline?.stages?.length) {
    return (
      <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
        No tracking data available.
      </div>
    );
  }

  const { stages, isCancelled, hasPartialFulfillment, fulfillment } = timeline;

  return (
    <div className="space-y-4">
      {/* Optional Partial Fulfillment Warning */}
      {hasPartialFulfillment && (
        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 dark:bg-amber-950/60 dark:border-amber-800 text-[11px] font-medium text-amber-800 dark:text-amber-300">
          ⚠ Partial fulfillment in progress ({fulfillment?.totalDelivered || 0} / {fulfillment?.totalRequired || 0} items delivered)
        </div>
      )}

      {/* Vertical Timeline List */}
      <div className="pt-1">
        {stages.map((stage, index) => (
          <VerticalTimelineStage
            key={stage.key}
            stage={stage}
            isLast={index === stages.length - 1}
          />
        ))}
      </div>

      {/* Current Status Highlight Card at Bottom */}
      <div className="mt-2 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 p-3 flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">Current Order Status:</span>
        <span className={cn(
          'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ring-1 ring-inset',
          timeline.orderStatus === 'Cancelled' && 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950/60 dark:text-rose-400 dark:ring-rose-800/60',
          timeline.orderStatus === 'Delivered' && 'bg-emerald-100 text-emerald-800 ring-emerald-300 dark:bg-emerald-950/80 dark:text-emerald-300 dark:ring-emerald-800',
          timeline.orderStatus === 'Closed' && 'bg-slate-100 text-slate-700 ring-slate-300 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
          timeline.orderStatus === 'Processing' && 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:ring-amber-800/60',
          timeline.orderStatus === 'Won' && 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-400 dark:ring-amber-800/60',
          timeline.orderStatus === 'Material Required' && 'bg-purple-50 text-purple-700 ring-purple-200 dark:bg-purple-950/60 dark:text-purple-400 dark:ring-purple-800/60',
          timeline.orderStatus === 'Material Available' && 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-400 dark:ring-emerald-800/60',
          timeline.orderStatus === 'Invoice' && 'bg-blue-50 text-blue-700 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-400 dark:ring-blue-800/60',
          timeline.orderStatus === 'Payment' && 'bg-cyan-50 text-cyan-700 ring-cyan-200 dark:bg-cyan-950/60 dark:text-cyan-400 dark:ring-cyan-800/60',
          timeline.orderStatus === 'Dispatch' && 'bg-indigo-50 text-indigo-700 ring-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-400 dark:ring-indigo-800/60',
          timeline.orderStatus === 'Delivery' && 'bg-teal-50 text-teal-700 ring-teal-200 dark:bg-teal-950/60 dark:text-teal-400 dark:ring-teal-800/60',
          timeline.orderStatus === 'Partially Delivered' && 'bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:ring-amber-800/60',
          'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:ring-slate-700'
        )}>
          {timeline.orderStatus}
        </span>
      </div>
    </div>
  );
}
