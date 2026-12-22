import { choice, object, text, fail, ChartValidationError } from '../data/validation.js';
import { parseMetricSpec, ref, DOCUMENT_LIMITS } from '../families/metrics/parse.js';
import type { ViewNode, ViewSpec } from './types.js';

export function within<T>(path: string, parse: () => T): T {
  try {
    return parse();
  } catch (error) {
    if (error instanceof ChartValidationError)
      fail(`${path}.${error.path}`, error.message.slice(error.path.length + 2));
    throw error;
  }
}

/** Validate external input before resolving source aliases. Never retain caller objects. */
export function parseViewSpec(value: unknown): ViewSpec {
  const spec = object(value, 'view', ['version', 'root']);
  if (spec.version !== 1) fail('view.version', 'Expected version 1.');
  const ids = new Set<string>();
  function visit(input: unknown, path: string, depth: number): ViewNode {
    if (depth > 8 || ids.size >= 64) fail(path, 'A view supports at most 64 nodes and 8 levels.');
    const n = object(input, path);
    const kind = choice(n.kind, ['group', 'chart', 'table', 'text'], `${path}.kind`);
    const id = text(n.id, `${path}.id`, true);
    if (ids.has(id)) fail(`${path}.id`, 'Duplicate node id.');
    ids.add(id);
    if (kind === 'group') {
      object(n, path, ['kind', 'id', 'direction', 'children']);
      const direction = choice(n.direction, ['row', 'column'], `${path}.direction`);
      if (!Array.isArray(n.children) || !n.children.length || n.children.length > 64)
        fail(`${path}.children`, 'Expected 1–64 children.');
      return {
        id,
        kind,
        direction,
        children: Array.from(n.children, (child, i) =>
          visit(child, `${path}.children[${i}]`, depth + 1)
        )
      };
    }
    if (kind === 'text') {
      object(n, path, ['kind', 'id', 'text']);
      return { id, kind, text: text(n.text, `${path}.text`) };
    }
    object(n, path, ['kind', 'id', 'source', 'linkTime', kind === 'chart' ? 'spec' : 'fields']);
    const source = text(n.source, `${path}.source`, true);
    const common = {
      id,
      source,
      ...(n.linkTime === undefined ? {} : { linkTime: text(n.linkTime, `${path}.linkTime`, true) })
    };
    if (kind === 'chart')
      return { ...common, kind, spec: within(path, () => parseMetricSpec(n.spec)) };
    if (!Array.isArray(n.fields) || !n.fields.length || n.fields.length > DOCUMENT_LIMITS.columns)
      fail(`${path}.fields`, 'Expected a nonempty field list.');
    return {
      ...common,
      kind,
      fields: Array.from(n.fields, (field, i) => ref(field, `${path}.fields[${i}]`))
    };
  }
  return { version: 1, root: visit(spec.root, 'root', 1) };
}
