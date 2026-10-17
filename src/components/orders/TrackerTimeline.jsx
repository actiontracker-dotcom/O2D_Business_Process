'use client';

import { useState, useEffect } from 'react';
import { CheckCircle, Circle, HelpCircle, XCircle, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils/cn';
import { STAGE_STATE, formatDateForDisplay } from '@/lib/orders/orderTracker';

/**
 * Individual tracker stage node
 */
function TrackerStage({ stage, isLast, layout = 'horizontal', connectorColor = '#e2e8f0', gapAfter = null }) {
  const { state, label, shortLabel, date, isCancelled, key, elapsedFromPrevious } = stage;

  const isCompleted = state === STAGE_STATE.COMPLETED;
  const isCurrent = state === STAGE_STATE.CURRENT;
  const isUpcoming = state === STAGE_STATE.UPCOMING;
  const isCancelledStage = state === STAGE_STATE.CANCELLED;

  // Icon based on state
  const getIcon = () => {
    if (isCancelledStage) {
      return <XCircle className="w-5 h-5 text-rose-500" />;
    }
    if (isCompleted) {
      return <CheckCircle className="w-5 h-5 text-emerald-600" />;
    }
    if (isCurrent) {
      return <Circle className="w-5 h-5 text-blue-600 ring-2 ring-white ring-offset-2" />;
    }
    if (isUpcoming) {
      return <Circle className="w-5 h-5 text-slate-300" />;
    }
    return <HelpCircle className="w-5 h-5 text-slate-400" />;
  };

  // Connector line style
  const connectorStyle = layout === 'horizontal'
    ? { width: '100%', height: '2px', background: connectorColor, marginLeft: '8px' }
    : { width: '2px', height: '100%', background: connectorColor, marginLeft: '11px' };

  const labelText = layout === 'horizontal' ? shortLabel : label;

  return (
    <div className={cn('flex', layout === 'horizontal' ? 'flex-col items-center' : 'flex-row items-start')} style={{ flex: layout === 'horizontal' ? '1 1 auto' : 'none' }}>
      <div className="relative flex flex-col items-center" style={{ zIndex: 1 }}>
        {/* Connector line (except for last stage) — horizontal connector carries
            the elapsed-time label between the two completed steps */}
        {!isLast && layout === 'horizontal' && (
          <div className="absolute top-[12px] left-full w-full h-[2px]" style={{ background: connectorColor, zIndex: 0 }}>
            {gapAfter && (
              <span
                className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-white px-1.5 text-[9px] font-medium text-slate-400"
                title={gapAfter}
              >
                {gapAfter}
              </span>
            )}
          </div>
        )}
        {!isLast && layout === 'vertical' && (
          <div className="absolute top-full left-[11px] w-[2px] h-full" style={{ background: connectorColor, zIndex: 0 }} />
        )}

        {/* Stage indicator */}
        <div className={cn(
          'flex items-center justify-center w-10 h-10 rounded-full bg-white border-2 transition-all duration-200',
          isCompleted && 'border-emerald-500 bg-emerald-50',
          isCurrent && 'border-blue-500 bg-blue-50 ring-4 ring-blue-100',
          isUpcoming && 'border-slate-200',
          isCancelledStage && 'border-rose-300 bg-rose-50'
        )}>
          {getIcon()}
        </div>

        {/* Date label */}
        {date && layout === 'vertical' && (
          <span className="mt-1.5 text-[11px] text-slate-500 whitespace-nowrap">{date}</span>
        )}
      </div>

      {/* Labels (vertical layout) */}
      {layout === 'vertical' && (
        <div className="ml-4 flex-1 min-w-0 pt-1">
          <p className={cn(
            'text-sm font-medium truncate',
            isCompleted && 'text-emerald-700',
            isCurrent && 'text-blue-700',
            isUpcoming && 'text-slate-500',
            isCancelledStage && 'text-rose-600 line-through'
          )}>
            {label}
          </p>
          {date && (
            <p className="text-[11px] text-slate-500 mt-0.5">{date}</p>
          )}
          {isCompleted && !date && (
            <p className="text-[11px] text-slate-400 mt-0.5 italic">Date not recorded</p>
          )}
          {elapsedFromPrevious && (
            <p className="text-[11px] text-slate-400 mt-0.5">{elapsedFromPrevious.label}</p>
          )}
          {isCurrent && !isCancelledStage && (
            <p className="text-[11px] text-blue-600 mt-0.5 font-medium">Waiting for completion</p>
          )}
          {isUpcoming && (
            <p className="text-[11px] text-slate-400 mt-0.5">Upcoming</p>
          )}
          {isCancelledStage && (
            <p className="text-[11px] text-rose-600 mt-0.5">Order cancelled</p>
          )}
        </div>
      )}

      {/* Labels (horizontal layout) */}
      {layout === 'horizontal' && (
        <div className="mt-2 text-center">
          <p className={cn(
            'text-xs font-medium truncate max-w-[80px]',
            isCompleted && 'text-emerald-700',
            isCurrent && 'text-blue-700',
            isUpcoming && 'text-slate-500',
            isCancelledStage && 'text-rose-600 line-through'
          )}>
            {labelText}
          </p>
          {date && (
            <p className="text-[10px] text-slate-500 mt-0.5 max-w-[80px] truncate">{date}</p>
          )}
          {isCompleted && !date && (
            <p className="text-[10px] text-slate-400 mt-0.5 italic">Date not recorded</p>
          )}
          {isCurrent && !isCancelledStage && (
            <p className="text-[10px] text-blue-600 mt-0.5">Waiting for completion</p>
          )}
          {isUpcoming && (
            <p className="text-[10px] text-slate-400 mt-0.5">Upcoming</p>
          )}
          {isCancelledStage && (
            <p className="text-[10px] text-rose-600 mt-0.5">Cancelled</p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Loading skeleton for tracker
 */
function TrackerSkeleton({ layout = 'horizontal', stagesCount = 8 }) {
  const items = Array.from({ length: stagesCount }, (_, i) => i);

  return (
    <div className={cn('flex gap-4', layout === 'horizontal' ? 'overflow-x-auto pb-4' : 'flex-col')}>
      {items.map((_, index) => (
        <div key={index} className={cn('flex', layout === 'horizontal' ? 'flex-col items-center flex-shrink-0' : 'flex-row items-start')} style={{ flex: layout === 'horizontal' ? '1 1 auto' : 'none' }}>
          <div className="relative flex flex-col items-center">
            <div className="skeleton w-10 h-10 rounded-full border-2 border-slate-200" />
            {layout === 'vertical' && <div className="mt-1.5 skeleton h-3 w-24" />}
          </div>
          {layout === 'vertical' && (
            <div className="ml-4 flex-1 min-w-0 pt-1 space-y-2">
              <div className="skeleton h-4 w-3/4" />
              <div className="skeleton h-3 w-1/2" />
            </div>
          )}
          {layout === 'horizontal' && (
            <div className="mt-2 text-center space-y-1">
              <div className="skeleton h-3 w-full mx-auto max-w-[80px]" />
              <div className="skeleton h-2 w-full mx-auto max-w-[80px]" />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * Error state for tracker
 */
function TrackerError({ onRetry }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-slate-500">
      <HelpCircle className="w-10 h-10 text-slate-300" />
      <p className="text-sm font-medium text-slate-700">Unable to load order tracking</p>
      <p className="text-xs max-w-sm">Tracking data could not be loaded at this time.</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-2 flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
        >
          <Loader2 size={14} /> Retry
        </button>
      )}
    </div>
  );
}

/**
 * Main Tracker Timeline Component
 *
 * @param {Object} props
 * @param {Object} props.timeline - Timeline data from API
 * @param {boolean} props.loading - Loading state
 * @param {string} props.error - Error message
 * @param {Function} props.onRetry - Retry callback
 * @param {string} props.layout - 'horizontal' | 'vertical' | 'auto'
 */
export default function TrackerTimeline({
  timeline,
  loading = false,
  error = null,
  onRetry,
  layout = 'auto',
}) {
  const [isMobile, setIsMobile] = useState(false);

  // Detect mobile layout
  useEffect(() => {
    const checkMobile = () => {
      setIsMobile(window.innerWidth < 768);
    };
    checkMobile();
    window.addEventListener('resize', checkMobile);
    return () => window.removeEventListener('resize', checkMobile);
  }, []);

  const effectiveLayout = layout === 'auto' ? (isMobile ? 'vertical' : 'horizontal') : layout;

  // Loading state
  if (loading) {
    return <TrackerSkeleton layout={effectiveLayout} />;
  }

  // Error state
  if (error) {
    return <TrackerError onRetry={onRetry} />;
  }

  // No timeline data
  if (!timeline?.stages?.length) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-8 text-center text-slate-500">
        <HelpCircle className="w-10 h-10 text-slate-300" />
        <p className="text-sm font-medium text-slate-700">No tracking data available</p>
        <p className="text-xs max-w-sm text-slate-500">Order timeline could not be generated.</p>
      </div>
    );
  }

  const { stages, isCancelled, hasPartialFulfillment, fulfillment, currentStageKey } = timeline;

  return (
    <div className="tracker-timeline">
      {/* Header with fulfillment progress */}
      {(fulfillment?.totalRequired > 0 || hasPartialFulfillment) && (
        <div className="mb-4 p-3 rounded-lg bg-slate-50 border border-slate-200">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="font-medium text-slate-700">Order Fulfillment Progress</span>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span>Required: <span className="font-medium text-slate-900">{fulfillment.totalRequired}</span></span>
              <span className="text-blue-600">Invoiced: <span className="font-medium">{fulfillment.totalInvoiced}</span></span>
              <span className="text-indigo-600">Dispatched: <span className="font-medium">{fulfillment.totalDispatched}</span></span>
              <span className="text-teal-600">Delivered: <span className="font-medium">{fulfillment.totalDelivered}</span></span>
            </div>
          </div>
          <div className="mt-2 h-2 bg-slate-200 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-all duration-500"
              style={{ width: `${fulfillment.percentage}%` }}
            />
          </div>
          <p className="mt-1 text-right text-xs text-slate-500">
            {fulfillment.percentage}% delivered ({fulfillment.totalDelivered} / {fulfillment.totalRequired})
          </p>
        </div>
      )}

      {/* Cancelled order banner */}
      {isCancelled && (
        <div className="mb-4 p-3 rounded-lg bg-rose-50 border border-rose-200 flex items-center gap-2">
          <XCircle className="w-5 h-5 text-rose-600 flex-shrink-0" />
          <div>
            <p className="text-sm font-medium text-rose-800">Order Cancelled</p>
            <p className="text-xs text-rose-600">This order has been cancelled. Timeline shows progress up to cancellation.</p>
          </div>
        </div>
      )}

      {/* Timeline */}
      <div className={cn(
        'tracker-container',
        effectiveLayout === 'horizontal' && 'flex gap-4 overflow-x-auto pb-4 -mx-2 px-2',
        effectiveLayout === 'vertical' && 'flex-col'
      )}>
        {stages.map((stage, index) => (
          <TrackerStage
            key={stage.key}
            stage={stage}
            isLast={index === stages.length - 1}
            layout={effectiveLayout}
            gapAfter={
              index < stages.length - 1
                ? (stages[index + 1].elapsedFromPrevious?.label ?? null)
                : null
            }
          />
        ))}
      </div>

      {/* Current stage summary */}
      <div className="mt-4 p-3 rounded-lg bg-slate-50 border border-slate-200">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium text-slate-700">Current Status:</span>
          <span className={cn(
            'inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium ring-1 ring-inset',
            timeline.orderStatus === 'Cancelled' && 'bg-rose-50 text-rose-700 ring-rose-200',
            timeline.orderStatus === 'Delivered' && 'bg-emerald-100 text-emerald-800 ring-emerald-300',
            timeline.orderStatus === 'Closed' && 'bg-slate-100 text-slate-600 ring-slate-300',
            timeline.orderStatus === 'Processing' && 'bg-amber-50 text-amber-700 ring-amber-200',
            timeline.orderStatus === 'Won' && 'bg-amber-50 text-amber-700 ring-amber-200',
            timeline.orderStatus === 'Material Required' && 'bg-violet-50 text-violet-700 ring-violet-200',
            timeline.orderStatus === 'Material Available' && 'bg-emerald-50 text-emerald-700 ring-emerald-200',
            timeline.orderStatus === 'Invoice' && 'bg-blue-50 text-blue-700 ring-blue-200',
            timeline.orderStatus === 'Payment' && 'bg-cyan-50 text-cyan-700 ring-cyan-200',
            timeline.orderStatus === 'Dispatch' && 'bg-indigo-50 text-indigo-700 ring-indigo-200',
            timeline.orderStatus === 'Delivery' && 'bg-teal-50 text-teal-700 ring-teal-200',
            'bg-slate-100 text-slate-600 ring-slate-200'
          )}>
            {timeline.orderStatus}
          </span>
        </div>
        {hasPartialFulfillment && (
          <p className="mt-2 text-xs text-amber-700 bg-amber-50 px-2 py-1 rounded inline-block">
            ⚠ Partial fulfillment: Order re-entered processing for remaining quantity
          </p>
        )}
      </div>
    </div>
  );
}