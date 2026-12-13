// 2D plan overlay: SVG drawn over the top-down orthographic view (walls, stair treads, door swings, dimension chains in mm,
// the other floor's outline, room labels, the selected item's size card). Built as React elements, so every text from
// the project files is escaped by React. planElements() is pure (no DOM) so it can be unit-tested with react-dom/server.
import type { ReactElement } from 'react';
import type { PlanRect } from '../three/builder';
import type { PlanLevel, XZ } from '../layout';

export interface PlanSel {
  id: string; name: string; sub: string;
  /** footprint AABB of the visible meshes (size card, distances) */
  x1: number; x2: number; z1: number; z2: number;
  /** furniture only: can be moved in the editor (not locked) */
  movable?: boolean;
  /** furniture only: rotation in degrees, outline polygon of the (rotated) footprint, overlaps something */
  rotY?: number;
  poly?: XZ[];
  collides?: boolean;
  /** furniture only: the footprint stands where its floor has no floor (2F void, past the 1F end); the note to show */
  floorWarn?: string | null;
  /** furniture only: added in the editor (复制一件 / 添加) / moved from its repo pose (复原这件 applies) */
  added?: boolean;
  moved?: boolean;
  /** wall items (mount): the axis they slide along (x: a wall along x, 离左墙; z: 离窗墙) */
  wall?: { slide: 'x' | 'z' };
  /** wall items: bottom of the item above the floor under it (离地) and its top above the level's floor, m */
  height?: number;
  top?: number;
}
/** 多选 (2 or more members): the group's union footprint (size card, distances) and every member's outline */
export interface GroupSel {
  ids: string[];
  /** changes whenever the member set changes (a distance typed for one group is not applied to another) */
  key: string;
  x1: number; x2: number; z1: number; z2: number;
  /** bad: the member collides with a non-member / the house, or stands off its floor (its note) */
  members: { id: string; poly: XZ[]; bad: 'collides' | 'offfloor' | null; note: string | null }[];
}
export interface PlanInput {
  lv: 1 | 2;
  W: number; D: number; D1: number;
  /** viewport size in CSS px */
  vw: number; vh: number;
  /** plan point (x, z) on this floor -> screen [px, py] */
  P: (x: number, z: number) => [number, number];
  plan: PlanRect[];
  stairSteps?: { poly: XZ[] }[];
  level?: PlanLevel;
  /** label texts on this floor (only when labels are on) */
  labels: { x: number; z: number; text: string }[];
  sel: PlanSel | null;
  /** 多选 group (edit mode, 2 or more members): drawn instead of the selection */
  group?: GroupSel | null;
  /** 2D edit mode: the selection is drawn as its rotated outline (red when it collides) */
  edit?: boolean;
  /** px at the bottom of the screen taken by the edit toolbar: the size card stays above it */
  inset?: number;
  /** edit mode: wall items on this floor as bars along their wall face (a -> b in plan metres) */
  wallItems?: { id: string; a: XZ; b: XZ; sel: boolean }[];
}

const mm = (v: number) => Math.round(v * 1000);
/** rough text width: CJK/fullwidth ≈ 1 em, others ≈ 0.6 em */
export const textW = (t: string, fs: number) => [...t].reduce((n, c) => n + (c.charCodeAt(0) > 0x2e80 ? fs : fs * 0.6), 0);

export function planElements(o: PlanInput): ReactElement[] {
  const { lv, W, D, D1, vw, P } = o;
  const out: ReactElement[] = [];
  let key = 0;
  const k = () => key++;
  // dimension line between two plan points, labelled with its length in mm; side (+1/-1) = which side the text sits on
  const dim = ([x1, z1]: XZ, [x2, z2]: XZ, { side = -1, color = '#2f6fb3', text }: { side?: number; color?: string; text?: string } = {}) => {
    const [a, b] = P(x1, z1), [c, d] = P(x2, z2);
    const dx = c - a, dy = d - b, L = Math.hypot(dx, dy);
    if (L < 1) return;
    const nx = -dy / L * side, ny = dx / L * side;
    out.push(<line key={k()} x1={a} y1={b} x2={c} y2={d} stroke={color} strokeWidth="1" />);
    for (const [px, py] of [[a, b], [c, d]]) out.push(<line key={k()} x1={px - 4} y1={py + 4} x2={px + 4} y2={py - 4} stroke={color} strokeWidth="1.4" />);
    if (L < 18) return; // too short for a readable number: tick only
    const ang = Math.atan2(dy, dx) * 180 / Math.PI, rot = ang > 90 || ang <= -90 ? ang + 180 : ang;
    const fs = Math.max(9, Math.min(13, L / 3.2)), tx = (a + c) / 2 + nx * 8, ty = (b + d) / 2 + ny * 8;
    out.push(<text key={k()} x={tx} y={ty} fill={color} fontSize={fs} textAnchor="middle" dominantBaseline="middle" transform={`rotate(${rot} ${tx} ${ty})`}>{text ?? mm(Math.hypot(x2 - x1, z2 - z1))}</text>);
  };
  const rect = (r: { x1: number; x2: number; z1: number; z2: number }, attrs: Record<string, string>) => {
    const [a, b] = P(r.x1, r.z1), [c, d] = P(r.x2, r.z2);
    out.push(<rect key={k()} x={Math.min(a, c)} y={Math.min(b, d)} width={Math.abs(c - a)} height={Math.abs(d - b)} {...attrs} />);
  };
  const Dl = lv === 2 ? D : D1;
  for (const r of o.plan) rect(r, r.kind === 'window' ? { fill: '#9fd0ec', stroke: '#4d93bf', strokeWidth: '1' } : r.kind === 'door' ? { fill: '#d9e6ea', stroke: '#6f9aa6', strokeWidth: '1' } : { fill: '#3b3f45' });
  // stairs: every tread outline (dashed on 2F, where the flights are below the floor)
  for (const s of o.stairSteps || []) {
    const pts = s.poly.map(([x, z]) => P(x, z).join(',')).join(' ');
    out.push(<polygon key={k()} points={pts} fill="none" stroke="#8a6d3b" strokeWidth="1" {...(lv === 2 ? { strokeDasharray: '4 3' } : {})} />);
  }
  // dimension chains from layout.plan2d
  for (const c of o.level?.chains || []) {
    const t = c.ticks;
    for (let i = 0; i + 1 < t.length; i++) {
      const p1: XZ = c.axis === 'z' ? [c.at, t[i]] : [t[i], c.at], p2: XZ = c.axis === 'z' ? [c.at, t[i + 1]] : [t[i + 1], c.at];
      dim(p1, p2, { side: c.side ?? -1, color: c.color });
    }
  }
  // door swings
  for (const d of o.level?.doors || []) {
    const [hx, hy] = P(...d.hinge), [cx, cy] = P(...d.closed), [ox, oy] = P(...d.open), R = Math.hypot(cx - hx, cy - hy);
    const sweep = ((cx - hx) * (oy - hy) - (cy - hy) * (ox - hx)) > 0 ? 1 : 0;
    out.push(<line key={k()} x1={hx} y1={hy} x2={ox} y2={oy} stroke="#555" strokeWidth="1.5" />);
    out.push(<path key={k()} d={`M${cx} ${cy} A${R} ${R} 0 0 ${sweep} ${ox} ${oy}`} fill="none" stroke="#888" strokeWidth="1" strokeDasharray="3 3" />);
  }
  // ghost of the other floor's outline, when the floors differ in depth (1F ends at dims.D1, 2F at D)
  if (D1 !== D) {
    const other = lv === 1 ? D : D1, [a, b] = P(0, 0), [c, d] = P(W, other), [e, f] = P(W / 2, Math.max(D, D1) + 0.4);
    const diff = Math.round(Math.abs(D - D1) * 1000), text = lv === 1 ? `虚线 = 2F 外轮廓：比 1F ${D > D1 ? '长' : '短'} ${diff}` : '虚线 = 1F 外轮廓';
    out.push(<rect key={k()} x={Math.min(a, c)} y={Math.min(b, d)} width={Math.abs(c - a)} height={Math.abs(d - b)} fill="none" stroke="#d0453a" strokeWidth="1.2" strokeDasharray="6 4" data-ghost="" />);
    out.push(<text key={k()} x={e} y={f} fill="#d0453a" fontSize="11" textAnchor="middle" dominantBaseline="middle">{text}</text>);
  }
  // 1 m scale bar
  {
    const [a, b] = P(W + 0.15, -1.0), [c] = P(W + 1.15, -1.0);
    out.push(<line key={k()} x1={a} y1={b} x2={c} y2={b} stroke="#1f2d3d" strokeWidth="3" />);
    out.push(<text key={k()} x={(a + c) / 2} y={b + 12} fill="#1f2d3d" fontSize="10" textAnchor="middle">1 m</text>);
  }
  dim([-1.0, 0], [-1.0, Dl], { side: -1, color: '#1f2d3d' });
  dim([0, -1.0], [W, -1.0], { side: -1, color: '#1f2d3d' });
  for (const n of o.level?.notes || []) { const [a, b] = P(n.at[0], n.at[1]); out.push(<text key={k()} x={a} y={b} fill={n.color || '#555'} fontSize="11" textAnchor="middle" dominantBaseline="middle">{n.text}</text>); }
  for (const l of o.labels) { const [a, b] = P(l.x, l.z); out.push(<text key={k()} x={a} y={b} fill="#26282b" fontSize="11" textAnchor="middle" dominantBaseline="middle" stroke="rgba(255,255,255,.85)" strokeWidth="3" paintOrder="stroke">{l.text}</text>); }
  // wall items (edit mode): a bar along the wall face, so pictures hung above the plan cut can be seen and tapped
  for (const w of o.wallItems || []) {
    const [a, b] = P(...w.a), [c, d] = P(...w.b);
    out.push(<line key={k()} x1={a} y1={b} x2={c} y2={d} stroke={w.sel ? '#e08a00' : '#8a5cc2'} strokeWidth="5" strokeLinecap="round" opacity=".85" data-wall={w.id} />);
  }
  // 多选 group: every member's outline (red when it collides / stands off its floor), the dashed union rect, its size and distances
  if (o.group) {
    const g = o.group, zc = (g.z1 + g.z2) / 2;
    for (const m of g.members) {
      out.push(<polygon key={k()} points={m.poly.map(([x, z]) => P(x, z).join(',')).join(' ')} fill={m.bad ? 'rgba(220,40,40,.2)' : 'rgba(255,170,0,.18)'} stroke={m.bad ? '#d42a2a' : '#e08a00'} strokeWidth="2" data-member={m.id} data-state={m.bad ?? 'ok'} />);
    }
    rect(g, { fill: 'none', stroke: '#c26b00', strokeWidth: '1.5', strokeDasharray: '6 4', 'data-group': String(g.ids.length) });
    dim([g.x1, g.z1], [g.x2, g.z1], { side: -1, color: '#c26b00' });
    dim([g.x2, g.z1], [g.x2, g.z2], { side: -1, color: '#c26b00' });
    if (g.x1 > 0.02) dim([0, zc], [g.x1, zc], { side: -1, color: '#7a4fb3' });
    if (W - g.x2 > 0.02) dim([g.x2, zc], [W, zc], { side: -1, color: '#7a4fb3' });
    const xc = (g.x1 + g.x2) / 2, [a, b0] = P(xc, g.z2), w = Math.min(300, vw - 20), ax = Math.max(w / 2 + 10, Math.min(vw - w / 2 - 10, a));
    const notes = [...new Set(g.members.map(m => m.note).filter((n): n is string => !!n))];
    const line2 = notes.length ? notes.join(' · ') : '';
    const cardH = 24 + (line2 ? 16 : 0);
    let b = b0;
    if (o.inset && b0 + 12 + cardH > o.vh - o.inset) b = Math.min(P(xc, g.z1)[1], b0) - 24 - cardH;
    out.push(
      <g key={k()} id="group-card" transform={`translate(${ax} ${b + 12})`}>
        <rect x={-w / 2} y="0" width={w} height={cardH} rx="6" fill="rgba(38,40,43,.9)" />
        <text x="0" y="16" fill="#fff" fontSize="12" textAnchor="middle">{`已选 ${g.ids.length} 件 · ${mm(g.x2 - g.x1)} × ${mm(g.z2 - g.z1)} mm`}</text>
        {line2 && <text x="0" y="32" fill="#ffb4ad" fontSize="11" textAnchor="middle" {...(textW(line2, 11) > w - 16 ? { textLength: w - 16, lengthAdjust: 'spacingAndGlyphs' } : {})}>{line2}</text>}
      </g>,
    );
  }
  // selected item: footprint, size, distances to the side walls
  else if (o.sel) {
    const s = o.sel, zc = (s.z1 + s.z2) / 2, xc = (s.x1 + s.x2) / 2;
    if (o.edit && s.poly) {
      const bad = !!s.collides || !!s.floorWarn;
      out.push(<polygon key={k()} points={s.poly.map(([x, z]) => P(x, z).join(',')).join(' ')} fill={bad ? 'rgba(220,40,40,.2)' : 'rgba(255,170,0,.18)'} stroke={bad ? '#d42a2a' : '#e08a00'} strokeWidth="2" {...(s.movable ? {} : { strokeDasharray: '5 3' })} data-sel={s.floorWarn ? 'offfloor' : bad ? 'collides' : 'ok'} />);
      if (s.floorWarn) { const [a, b] = P((s.x1 + s.x2) / 2, s.z1); out.push(<text key={k()} id="floorwarn" x={a} y={b - 10} fill="#d42a2a" fontSize="12" fontWeight="600" textAnchor="middle" stroke="rgba(255,255,255,.9)" strokeWidth="3" paintOrder="stroke">{s.floorWarn}</text>); }
    } else rect(s, { fill: 'rgba(255,170,0,.18)', stroke: '#e08a00', strokeWidth: '2' });
    dim([s.x1, s.z1], [s.x2, s.z1], { side: -1, color: '#c26b00' });
    dim([s.x2, s.z1], [s.x2, s.z2], { side: -1, color: '#c26b00' });
    if (s.x1 > 0.02) dim([0, zc], [s.x1, zc], { side: -1, color: '#7a4fb3' });
    if (W - s.x2 > 0.02) dim([s.x2, zc], [W, zc], { side: -1, color: '#7a4fb3' });
    const [a, b0] = P(xc, s.z2), w = Math.min(300, vw - 20), ax = Math.max(w / 2 + 10, Math.min(vw - w / 2 - 10, a));
    // long ikea lists: wrap onto two lines at a " · " join, then squeeze any line that is still too wide
    let lines = s.sub ? [s.sub] : [];
    if (s.sub && textW(s.sub, 11) > w - 16) {
      const parts = s.sub.split(' · '), wide = (n: number) => Math.max(textW(parts.slice(0, n).join(' · '), 11), textW(parts.slice(n).join(' · '), 11));
      let n = 1; for (let c = 2; c < parts.length; c++) if (wide(c) < wide(n)) n = c;
      lines = [parts.slice(0, n).join(' · '), parts.slice(n).join(' · ')].filter(Boolean);
    }
    const cardH = 24 + lines.length * 15 + (lines.length ? 1 : 0);
    // the card sits below the item; with the edit toolbar it flips above the item when it would run under the toolbar
    let b = b0;
    if (o.inset && b0 + 12 + cardH > o.vh - o.inset) b = Math.min(P(xc, s.z1)[1], b0) - 24 - cardH;
    out.push(
      <g key={k()} transform={`translate(${ax} ${b + 12})`}>
        <rect x={-w / 2} y="0" width={w} height={cardH} rx="6" fill="rgba(38,40,43,.9)" />
        <text x="0" y="16" fill="#fff" fontSize="12" textAnchor="middle">{`${s.name} · ${mm(s.x2 - s.x1)} × ${mm(s.z2 - s.z1)} mm`}</text>
        {lines.map((t, n) => <text key={n} x="0" y={32 + n * 15} fill="#d8d8d8" fontSize="11" textAnchor="middle" {...(textW(t, 11) > w - 16 ? { textLength: w - 16, lengthAdjust: 'spacingAndGlyphs' } : {})}>{t}</text>)}
      </g>,
    );
  }
  return out;
}

export function PlanSvg({ input }: { input: PlanInput | null }) {
  return (
    <svg id="plan2d" xmlns="http://www.w3.org/2000/svg" style={{ display: input ? 'block' : 'none' }} viewBox={input ? `0 0 ${input.vw} ${input.vh}` : undefined}>
      {input && planElements(input)}
    </svg>
  );
}
