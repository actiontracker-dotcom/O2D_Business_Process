'use client';

import { useTheme } from 'next-themes';
import { useEffect, useState } from 'react';

export function useChartTheme() {
  const { resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const isDark = mounted && resolvedTheme === 'dark';

  return {
    isDark,
    gridStroke: isDark ? '#1e293b' : '#e2e8f0',
    axisTextFill: isDark ? '#94a3b8' : '#64748b',
    axisTextMuted: isDark ? '#64748b' : '#94a3b8',
    axisLineStroke: isDark ? '#334155' : '#e2e8f0',
    tooltipBg: isDark ? '#0f172a' : '#ffffff',
    tooltipBorder: isDark ? '#1e293b' : '#e2e8f0',
    tooltipText: isDark ? '#f8fafc' : '#1e293b',
    tooltipSubtext: isDark ? '#94a3b8' : '#475569',
    referenceLineStroke: isDark ? '#64748b' : '#94a3b8',
    cursorFill: isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(148, 163, 184, 0.08)',
  };
}
