import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { planElements, PlanSvg, type PlanInput } from '../src/ui/Plan2D';

const input = (over: Partial<PlanInput> = {}): PlanInput => ({
  lv: 1, W: 3.4, D: 11, D1: 9, vw: 1280, vh: 800,
  P: (x, z) => [100 + x * 60, 50 + z * 60],
  plan: [{ kind: 'wall', item: 'shell', x1: 0, x2: 0.1, z1: 0, z2: 9 }],
  labels: [], sel: null, ...over,
});
const svg = (i: PlanInput) => renderToStaticMarkup(<PlanSvg input={i} />);

describe('2D plan SVG', () => {
  it('escapes every text from the project files: notes, labels, item name and IKEA list', () => {
    const evil = '<script>alert(1)</script> & "q"';
    const html = svg(input({
      level: { notes: [{ at: [1, 1], text: evil, color: '#555' }] },
      labels: [{ x: 1, z: 2, text: evil }],
      sel: { id: 'x', name: evil, sub: `BILLY 80 · ${evil}`, x1: 1, x2: 2, z1: 2, z2: 3 },
    }));
    expect(html).not.toContain('<script>');
    expect(html.match(/&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;q&quot;/g)?.length).toBeGreaterThanOrEqual(4);
  });
  it('dimension chains are labelled in mm; segments < 18 px get only ticks', () => {
    const html = svg(input({ level: { chains: [{ axis: 'x', at: -0.4, ticks: [0, 2.4, 2.6, 3.4] }] } }));
    expect(html).toContain('>2400</text>');
    expect(html).not.toContain('>200</text>'); // 0.2 m × 60 px/m = 12 px
    expect(html).toContain('>800</text>');
  });
  it('selected item: footprint size card and distances to the side walls', () => {
    const html = svg(input({ sel: { id: 'sofa', name: '沙发', sub: '', x1: 0.5, x2: 2.5, z1: 3, z2: 4 } }));
    expect(html).toContain('沙发 · 2000 × 1000 mm');
    expect(html).toContain('>500</text>'); // left wall → item
    expect(html).toContain('>900</text>'); // item → right wall
  });
  it('2F: stair treads dashed, other-floor note', () => {
    const els = planElements(input({ lv: 2, stairSteps: [{ poly: [[1, 1], [2, 1], [2, 2]] }] }));
    const html = renderToStaticMarkup(<svg>{els}</svg>);
    expect(html).toContain('stroke-dasharray="4 3"');
    expect(html).toContain('虚线 = 1F 外轮廓');
    expect(html).toContain('data-ghost');
  });
  it('1F: the other floor\'s outline note says how much longer 2F is, from the dims (no loft-specific text)', () => {
    const html = renderToStaticMarkup(<svg>{planElements(input())}</svg>);
    expect(html).toContain('虚线 = 2F 外轮廓：比 1F 长 2000');
    expect(html).not.toContain('衣帽区');
  });
  it('no ghost outline when both floors are equally deep (D1 = D, e.g. a one-floor house)', () => {
    const html = renderToStaticMarkup(<svg>{planElements(input({ D1: 11 }))}</svg>);
    expect(html).not.toContain('data-ghost');
    expect(html).not.toContain('虚线');
  });
  it('hidden when there is no plan input', () => {
    expect(renderToStaticMarkup(<PlanSvg input={null} />)).toContain('display:none');
  });
  it('door swings: arc sweep flag follows the opening direction', () => {
    const html = svg(input({ level: { doors: [
      { hinge: [1.8, 9.27], closed: [0.83, 9.27], open: [1.8, 8.3] }, // 1F entry door (house.json plan2d)
      { hinge: [1.9, 7.9], closed: [2.6, 7.9], open: [1.9, 7.2] },    // mirrored: opens the other way round
    ] } }));
    const arcs = [...html.matchAll(/d="M[\d.]+ [\d.]+ A([\d.]+) [\d.]+ 0 0 ([01]) /g)];
    expect(arcs.map(a => a[2])).toEqual(['1', '0']);
    expect(Number(arcs[0][1])).toBeCloseTo(0.97 * 60, 6);
    expect(Number(arcs[1][1])).toBeCloseTo(0.7 * 60, 6);
  });
  it('long IKEA list (storage): wrapped at a " · " join into two balanced lines, each squeezed to the card width', () => {
    const sub = 'IVAR 83+42×179×50（侧板 ×3） · SAMLA 收纳箱 39×28×28 ×4 · KUGGIS 收纳盒 26×35×15 ×8 · 感应 LED（带感应电池款）';
    const html = svg(input({ sel: { id: 'storage', name: '储藏区', sub, x1: 0, x2: 1, z1: 9.5, z2: 11 } }));
    expect(html).toContain('<rect x="-150" y="0" width="300" height="55"');
    expect(html).toContain('textLength="284" lengthAdjust="spacingAndGlyphs">IVAR 83+42×179×50（侧板 ×3） · SAMLA 收纳箱 39×28×28 ×4</text>');
    expect(html).toContain('textLength="284" lengthAdjust="spacingAndGlyphs">KUGGIS 收纳盒 26×35×15 ×8 · 感应 LED（带感应电池款）</text>');
  });
  it('IKEA list (poang): only the line that is still too wide is squeezed; a short list stays on one line', () => {
    const sub = 'POÄNG 桦木/Knisa 浅米色 · ULLERSLEV 羊皮垫 浅棕 · KUSTFLY 靠垫 · SANDBRODD 盖毯 橙红';
    const html = svg(input({ sel: { id: 'poang', name: 'POÄNG', sub, x1: 1, x2: 2, z1: 1, z2: 2 } }));
    expect(html).toContain('textLength="284" lengthAdjust="spacingAndGlyphs">POÄNG 桦木/Knisa 浅米色 · ULLERSLEV 羊皮垫 浅棕</text>');
    expect(html).toMatch(/fill="#d8d8d8" font-size="11" text-anchor="middle">KUSTFLY 靠垫 · SANDBRODD 盖毯 橙红<\/text>/);
    const short = svg(input({ sel: { id: 'b', name: 'B', sub: 'BILLY 80×30×202', x1: 1, x2: 2, z1: 1, z2: 2 } }));
    expect(short).toContain('height="40"');
    expect(short).not.toContain('textLength');
    const none = svg(input({ sel: { id: 'c', name: 'C', sub: '', x1: 1, x2: 2, z1: 1, z2: 2 } }));
    expect(none).toContain('height="24"');
  });
  it('size card stays inside a narrow viewport', () => {
    // vw 320: card 300 wide, centred between 160 and 160; item centre at x ≈ 115 px
    const html = svg(input({ vw: 320, sel: { id: 'a', name: 'A', sub: '', x1: 0, x2: 0.5, z1: 1, z2: 2 } }));
    expect(html).toContain('transform="translate(160 182)"');
    expect(html).toContain('width="300"');
    const tiny = svg(input({ vw: 200, sel: { id: 'a', name: 'A', sub: '', x1: 3, x2: 3.4, z1: 1, z2: 2 } }));
    expect(tiny).toContain('<rect x="-90" y="0" width="180"'); // vw − 20
  });
  it('labels drawn with a white halo; item at the wall gets no zero-length wall distance', () => {
    const html = svg(input({ labels: [{ x: 1, z: 1, text: '客厅' }], sel: { id: 'k', name: 'K', sub: '', x1: 0, x2: 1, z1: 1, z2: 2 } }));
    expect(html).toContain('paint-order="stroke">客厅</text>');
    expect(html).not.toContain('>0</text>');
    expect(html).toContain('>2400</text>'); // item → right wall
  });
});
