// Deterministic JSON formatter for the data files (catalog/, projects/, schema/).
// 2-space indent; any object or array whose one-line form is at most 120 UTF-16 chars stays on one line.
// The limit is on the one-line form of the value itself, not the whole line (indent + key may add to it): keep it that way,
// changing it reformats every file. The output depends only on the value (key order kept), so format(JSON.parse(format(v))) === format(v).
// Used by the migration now and by the app's save later. Erasable TS only: runs under plain `node`.

export const MAX_LINE = 120;

function oneLine(v: unknown): string {
  if (Array.isArray(v)) return '[' + v.map(oneLine).join(', ') + ']';
  if (v && typeof v === 'object') return '{' + Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]) => JSON.stringify(k) + ': ' + oneLine(x)).join(', ') + '}';
  return scalar(v);
}

function scalar(v: unknown): string {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw new Error(`format: non-finite number ${v}`);
    return JSON.stringify(Object.is(v, -0) ? 0 : v);
  }
  const s = JSON.stringify(v);
  if (s === undefined) throw new Error(`format: unsupported value ${String(v)}`);
  return s;
}

function block(v: unknown, indent: string): string {
  if (v === null || typeof v !== 'object') return scalar(v);
  const flat = oneLine(v);
  if (flat.length <= MAX_LINE) return flat;
  const inner = indent + '  ';
  if (Array.isArray(v)) return '[\n' + v.map(x => inner + block(x, inner)).join(',\n') + '\n' + indent + ']';
  const entries = Object.entries(v).filter(([, x]) => x !== undefined);
  return '{\n' + entries.map(([k, x]) => inner + JSON.stringify(k) + ': ' + block(x, inner)).join(',\n') + '\n' + indent + '}';
}

/** value -> file text (with a trailing newline) */
export function formatJson(v: unknown): string {
  return block(v, '') + '\n';
}
