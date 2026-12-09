import type { CompiledChart } from './document.js';

export type MetricLayoutKind =
  | 'axis'
  | 'scatter'
  | 'donut'
  | 'top-list'
  | 'treemap'
  | 'heatmap'
  | 'waterfall'
  | 'aggregate';

export function metricLayoutKind(compiled: CompiledChart): MetricLayoutKind {
  const { displayType, mapping } = compiled.config;
  if (displayType === 'treemap') return 'treemap';
  if (displayType === 'heatmap') return 'heatmap';
  if (displayType === 'waterfall') return 'waterfall';
  if (displayType === 'top-list' || compiled.document.options?.orientation === 'horizontal')
    return 'top-list';
  return mapping.kind === 'distribution' ? 'donut' : mapping.kind;
}
