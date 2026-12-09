import type { ChartView } from './views/host.js';
import {
  buildTableModel,
  renderTableView,
  type TableDocumentInput,
  type TableViewOptions
} from './views/table.js';

/** Multi-column metric tables as semantic HTML: exact readings, no Canvas runtime. */
export function createTable(
  host: HTMLElement,
  document: TableDocumentInput,
  options: TableViewOptions = {}
): ChartView {
  return renderTableView(host, buildTableModel(document, options), options);
}
export type { ChartTheme, ChartView, ThemeConfig, ThemeMode } from './views/host.js';
export {
  buildTableModel,
  renderTableView,
  sortTableRows,
  type TableColumn,
  type TableDocumentInput,
  type TableEncoding,
  type TableOptions,
  type TableRowTarget,
  type TableSortDirection,
  TableView,
  type TableViewInput,
  type TableViewModel,
  type TableViewOptions
} from './views/table.js';
