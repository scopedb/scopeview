import { compileChart } from './families/metrics/document.js';
import { chartFactory } from './views/chart-type.js';
import { layoutHeatmap } from './families/metrics/layout-heatmap.js';

export const createChart = chartFactory('heatmap', layoutHeatmap, compileChart);
export type { ChartView, ChartTheme, ThemeConfig, ThemeMode, ViewOptions } from './views/view.js';
export type { ChartDocumentInput } from './families/metrics/document.js';
export type { MetricInspectionContext } from './core/inspection-context.js';
