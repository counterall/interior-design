// READ_ONLY build mode (issue #43): the env parser and the switch-only scheme dropdown. The page wiring is covered by the E2E
// tools/readonlytest.mjs on a READ_ONLY=true build.
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { READ_ONLY, parseReadOnly } from '../src/buildInfo';
import { SchemeSwitch, type SchemeEnv } from '../src/ui/SchemeMenu';
import { emptyIndex } from '../src/schemes';

describe('parseReadOnly', () => {
  it('true / 1 in any case, trimmed → read-only', () => {
    for (const v of ['true', 'TRUE', 'True', '1', ' true ', '\t1\n', 'tRuE']) expect(parseReadOnly(v), JSON.stringify(v)).toBe(true);
  });
  it('anything else or unset → editable', () => {
    for (const v of [undefined, null, '', ' ', 'false', '0', 'yes', 'on', 'truee', '11', 't', '1 1', 'true1']) expect(parseReadOnly(v), JSON.stringify(v)).toBe(false);
  });
  it('READ_ONLY is false under vitest, even with READ_ONLY set in the shell', () => {
    expect(READ_ONLY).toBe(false);
  });
});

describe('SchemeSwitch (read-only scheme dropdown)', () => {
  const s: SchemeEnv = {
    current: 'b', index: emptyIndex(), taken: [], go: () => {},
    list: [{ sid: 'main', name: '主方案' }, { sid: 'b', name: '沙发靠窗' }],
  };
  it('lists the schemes for switching, without the 方案操作', () => {
    const html = renderToStaticMarkup(<SchemeSwitch s={s} />);
    expect(html).toContain('id="scheme"');
    expect(html).toContain('主方案');
    expect(html).toContain('沙发靠窗');
    expect(html).not.toContain('方案操作');
    expect(html).not.toMatch(/另存为新方案|改名|删除方案/);
    expect(html.match(/<option/g)).toHaveLength(2);
  });
});
