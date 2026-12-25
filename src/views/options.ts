import { object, choice, boolean, text, fail } from '../data/validation.js';
import type { AxisMode, ChartInteraction } from '../core/scene.js';
import { defineTheme, type ChartTheme } from '../theme/config.js';
import type { InspectionContext } from '../core/inspection-context.js';

export interface ViewOptions<Source, Context extends InspectionContext = InspectionContext> {
  /** Unique source field for carrying scatter selections across updates of the same dataset. */
  scatterId?: string;
  theme?: ChartTheme;
  axes?: AxisMode;
  tooltip?: boolean;
  loading?: boolean;
  refreshing?: boolean;
  error?: string | null;
  onInspect?(target: ChartInteraction<Source> | null, context: Context | null): void;
  onSelect?(target: ChartInteraction<Source> | null, context: Context | null): void;
  onNavigate?(href: string, target: ChartInteraction<Source>, context: Context | null): void;
  onError?(error: unknown): void;
}

export function parseViewOptions<Source, Context extends InspectionContext>(
  value: ViewOptions<Source, Context>
): ViewOptions<Source, Context> {
  const input = object(value, 'options', [
    'scatterId',
    'theme',
    'axes',
    'tooltip',
    'loading',
    'refreshing',
    'error',
    'onInspect',
    'onSelect',
    'onNavigate',
    'onError'
  ]);
  const theme =
    input.theme === undefined ? undefined : defineTheme(input.theme as ChartTheme, 'options.theme');
  if (input.scatterId !== undefined) text(input.scatterId, 'options.scatterId');
  if (input.axes !== undefined) choice(input.axes, ['full', 'minimal', 'none'], 'options.axes');
  if (input.tooltip !== undefined) boolean(input.tooltip, 'options.tooltip');
  if (input.loading !== undefined) boolean(input.loading, 'options.loading');
  if (input.refreshing !== undefined) boolean(input.refreshing, 'options.refreshing');
  if (input.error !== undefined && input.error !== null) text(input.error, 'options.error');
  for (const name of ['onInspect', 'onSelect', 'onNavigate', 'onError'])
    if (input[name] !== undefined && typeof input[name] !== 'function')
      fail(`options.${name}`, 'Expected a callback.');
  return { ...input, theme } as ViewOptions<Source, Context>;
}
