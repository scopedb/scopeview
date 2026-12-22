import { parseChartDocument, type ChartDocument } from './parse.js';
import { compileMetric } from './compile.js';
import { buildSeriesInfo } from './series.js';
import { validateChartConfig, validateMapping } from './validation.js';

export { parseChartDocument, DOCUMENT_LIMITS } from './parse.js';
export type {
  ChartAnnotation,
  ChartCompare,
  ChartDocument,
  ChartDocumentInput,
  ChartOptions,
  ChartThreshold,
  ChartYAxisOptions
} from './parse.js';
export type { CompiledChart } from './compile.js';

/** The DOM-free public boundary for all metric types. */
export function compileChart(value: unknown) {
  return compileChartDocument(parseChartDocument(value));
}

export function compileChartDocument(document: ChartDocument) {
  return compileMetric(
    document,
    (dataset, config) =>
      dataset.rows.length
        ? validateChartConfig(dataset, config)
        : validateMapping(dataset, config.mapping),
    buildSeriesInfo
  );
}
