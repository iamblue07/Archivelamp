// Small SVG charts with no dependencies. Colours come from CSS custom properties.
import { h, svg, num, compact, bucketLabel, fill } from './util.js';

const tip = h('div.tip', { hidden: true });
document.body.append(tip);
function showTip(x, y, title, rows) {
  fill(tip, rows.map(([v, label, color]) => h('div.tip-row', color && h('i', { style: { background: color } }), h('b', v), h('span', label))), h('div.tip-title', title));
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.max(6, Math.min(innerWidth - r.width - 6, x + 12)) + 'px';
  tip.style.top = (y + r.height + 20 > innerHeight ? y - r.height - 12 : y + 14) + 'px';
}
export const hideTip = () => { tip.hidden = true; };
addEventListener('scroll', hideTip, true);

// Redraw at the real width so text never scales or blurs.
function responsive(draw) {
  const box = h('div.chart');
  let last = 0;
  new ResizeObserver(([e]) => {
    const w = Math.floor(e.contentRect.width);
    if (w > 0 && w !== last) { last = w; requestAnimationFrame(() => box.replaceChildren(draw(w))); }
  }).observe(box);
  return box;
}
function ticks(max, n = 3) {
  if (max <= 1) return [0, 1];
  const raw = max / n, p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map(m => m * p).find(s => s >= raw));
  const out = [];
  for (let v = 0; v < max + step; v += step) out.push(v);
  return out;
}
const tickText = (v, max) => max >= 10000 ? compact(v) : num(v);
const cap = (x, y, w, hh, r) => { r = Math.min(r, w / 2, hh); return `M${x},${y + hh}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hh}Z`; };

export function fillGaps(points, bucket) {
  if (points.length < 2 || bucket === 'year') return points;
  const by = new Map(points.map(p => [p.k, p])), out = [];
  const zero = Object.fromEntries(Object.keys(points[0]).filter(k => k !== 'k').map(k => [k, 0]));
  let [y, m, d] = points[0].k.split('-').map(Number);
  const end = points.at(-1).k;
  for (let i = 0; i < 5000; i++) {
    const k = `${y}-${String(m).padStart(2, '0')}` + (d ? `-${String(d).padStart(2, '0')}` : '');
    out.push(by.get(k) || { k, ...zero });
    if (k >= end) break;
    if (d) { const n = new Date(Date.UTC(y, m - 1, d + 1)); y = n.getUTCFullYear(); m = n.getUTCMonth() + 1; d = n.getUTCDate(); }
    else if (++m > 12) { m = 1; y++; }
  }
  return out;
}

// Columns over time. series: [{key, label, color}] - more than one stacks. onpick(bucketKey) on click.
export function columns(points, series, { height = 180, onpick, unit = '' } = {}) {
  let active = -1;
  return responsive(W => {
    const L = 44, R = 6, T = 8, B = 22, H = height, ih = H - T - B, iw = W - L - R;
    const total = p => series.reduce((s, x) => s + (p[x.key] || 0), 0);
    const tk = ticks(Math.max(1, ...points.map(total))), max = tk.at(-1);
    const slot = iw / points.length, bw = Math.max(1, Math.min(24, slot - (slot > 5 ? 2 : slot > 2.5 ? 1 : 0)));
    const root = svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', tabindex: 0, 'aria-label': `Column chart, ${points.length} periods. Use arrow keys to read values.` });
    for (const v of tk) {
      const y = T + ih - v / max * ih;
      root.append(svg('line', { x1: L, x2: W - R, y1: y, y2: y, class: v ? 'grid' : 'axis' }), svg('text', { x: L - 8, y: y + 4, class: 'tick end' }, tickText(v, max)));
    }
    const hover = svg('rect', { y: T, height: ih, width: Math.max(slot, 2), class: 'hover', visibility: 'hidden' });
    root.append(hover);
    points.forEach((p, i) => {
      let y = T + ih;
      const x = L + i * slot + (slot - bw) / 2;
      const live = series.filter(s => p[s.key] > 0);
      live.forEach((s, j) => {
        const full = p[s.key] / max * ih, gap = j ? Math.min(2, full / 2) : 0, hh = Math.max(full - gap, .75);
        y -= full;
        root.append(svg('path', { d: j === live.length - 1 ? cap(x, y, bw, hh, 4) : `M${x},${y}h${bw}v${hh}h${-bw}Z`, fill: s.color }));
      });
    });
    // Label only as many periods as fit; prefer January for monthly data.
    let lastX = -99;
    const monthly = points[0]?.k.length === 7, long = monthly && points.length > 24;
    points.forEach((p, i) => {
      const x = L + i * slot + slot / 2;
      if (long && !p.k.endsWith('-01')) return;
      const t = long || p.k.length === 4 ? p.k.slice(0, 4) : monthly ? bucketLabel(p.k) : bucketLabel(p.k).replace(/^\S+\s/, '').replace(/,?\s\d{4}$/, '');
      const half = t.length * 3.3;
      if (x - half < lastX + 12 || x + half > W) return;
      lastX = x + half;
      root.append(svg('text', { x, y: H - 6, class: 'tick mid' }, t));
    });
    const point = (i, cx, cy) => {
      active = Math.max(0, Math.min(points.length - 1, i));
      const p = points[active], box = root.getBoundingClientRect();
      hover.setAttribute('x', L + active * slot); hover.setAttribute('visibility', 'visible');
      const rows = series.filter(s => series.length === 1 || p[s.key]).map(s => [num(p[s.key]), s.label || unit, series.length > 1 && s.color]);
      if (series.length > 1) rows.push([num(total(p)), 'total']);
      showTip(cx ?? box.left + L + active * slot, cy ?? box.top + T, bucketLabel(p.k), rows);
    };
    const at = e => Math.floor((e.clientX - root.getBoundingClientRect().left - L) / slot);
    root.addEventListener('pointermove', e => { const i = at(e); i >= 0 && i < points.length ? point(i, e.clientX, e.clientY) : (hideTip(), hover.setAttribute('visibility', 'hidden')); });
    root.addEventListener('pointerleave', () => { hideTip(); hover.setAttribute('visibility', 'hidden'); });
    root.addEventListener('blur', () => { hideTip(); hover.setAttribute('visibility', 'hidden'); });
    root.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); point(active + (e.key === 'ArrowRight' ? 1 : -1)); }
      if (e.key === 'Enter' && onpick && active >= 0) { hideTip(); onpick(points[active].k); }
    });
    if (onpick) { root.classList.add('pick'); root.addEventListener('click', e => { const i = at(e); if (points[i]) { hideTip(); onpick(points[i].k); } }); }
    return root;
  });
}

// Cumulative lines on one shared axis.
export function lines(sets, { height = 200 } = {}) {
  const keys = [...new Set(sets.flatMap(s => s.points.map(p => p.k)))].sort();
  if (keys.length < 2) return h('p.muted', 'Not enough dated entries to draw a trend.');
  const axis = fillGaps(keys.map(k => ({ k })), 'month').map(p => p.k);
  const data = sets.map(s => { const m = new Map(s.points.map(p => [p.k, p.n])); let v = 0; return { ...s, vals: axis.map(k => (v = m.get(k) ?? v)) }; });
  return responsive(W => {
    const L = 44, R = 12, T = 8, B = 22, H = height, ih = H - T - B, iw = W - L - R;
    const tk = ticks(Math.max(...data.flatMap(d => d.vals))), max = tk.at(-1);
    const X = i => L + i / (axis.length - 1) * iw, Y = v => T + ih - v / max * ih;
    const root = svg('svg', { width: W, height: H, role: 'img', 'aria-label': data.map(d => `${d.label}: ${d.vals.at(-1)}`).join(', ') });
    for (const v of tk) root.append(svg('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: v ? 'grid' : 'axis' }), svg('text', { x: L - 8, y: Y(v) + 4, class: 'tick end' }, tickText(v, max)));
    let lastX = -99;
    axis.forEach((k, i) => { if (k.endsWith('-01') && X(i) > lastX + 44 && X(i) < W - 16) { lastX = X(i); root.append(svg('text', { x: X(i), y: H - 6, class: 'tick mid' }, k.slice(0, 4))); } });
    const cross = svg('line', { y1: T, y2: T + ih, class: 'axis', visibility: 'hidden' });
    root.append(cross);
    for (const d of data) {
      root.append(svg('path', { d: 'M' + d.vals.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('L'), class: 'line', stroke: d.color }));
      root.append(svg('circle', { cx: X(axis.length - 1), cy: Y(d.vals.at(-1)), r: 4, fill: d.color, class: 'dot' }));
    }
    root.addEventListener('pointermove', e => {
      const i = Math.max(0, Math.min(axis.length - 1, Math.round((e.clientX - root.getBoundingClientRect().left - L) / iw * (axis.length - 1))));
      cross.setAttribute('x1', X(i)); cross.setAttribute('x2', X(i)); cross.setAttribute('visibility', 'visible');
      showTip(e.clientX, e.clientY, bucketLabel(axis[i]), data.map(d => [num(d.vals[i]), d.label, d.color]));
    });
    root.addEventListener('pointerleave', () => { hideTip(); cross.setAttribute('visibility', 'hidden'); });
    return root;
  });
}

export const legend = items => h('div.legend', items.map(s => h('span', h('i', { style: { background: s.color } }), s.label)));

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export function heatmap(cells) {
  const by = new Map(cells.map(c => [c.d * 24 + c.h, c.n])), max = Math.max(1, ...cells.map(c => c.n));
  const grid = h('div.heat', { role: 'img', 'aria-label': 'Activity by weekday and hour. The table view lists the values.' });
  DAYS.forEach((d, di) => {
    grid.append(h('span.heat-day', d.slice(0, 3)));
    for (let hr = 0; hr < 24; hr++) {
      const n = by.get(di * 24 + hr) || 0;
      const level = n ? Math.max(1, Math.ceil(n / max * 7)) : 0;
      grid.append(h('span', { class: 'cell q' + level, onpointermove: e => showTip(e.clientX, e.clientY, `${d}, ${String(hr).padStart(2, '0')}:00–${String(hr + 1).padStart(2, '0')}:00`, [[num(n), n === 1 ? 'time' : 'times']]), onpointerleave: hideTip }));
    }
  });
  grid.append(h('span'));
  for (let hr = 0; hr < 24; hr++) grid.append(h('span.heat-hour', hr % 3 ? '' : String(hr).padStart(2, '0')));
  return h('div.heat-wrap', grid, h('div.heat-key', 'Fewer', [1, 2, 3, 4, 5, 6, 7].map(i => h('i.cell', { class: 'q' + i })), 'More'));
}
export const heatTable = cells => ({ head: ['Weekday', 'Hour', 'Count'], rows: [...cells].sort((a, b) => b.n - a.n).map(c => [DAYS[c.d], `${String(c.h).padStart(2, '0')}:00`, num(c.n)]) });

// Card with a chart and a table twin of the same numbers.
export function chartCard(title, sub, chart, table, cls = '') {
  const body = h('div', chart);
  const btn = table && h('button.ghost.small', { type: 'button', 'aria-pressed': 'false', onclick: () => {
    const on = btn.getAttribute('aria-pressed') !== 'true';
    btn.setAttribute('aria-pressed', String(on)); btn.textContent = on ? 'Chart' : 'Table';
    fill(body, on ? h('div.mini-table', h('table', h('thead', h('tr', table.head.map(c => h('th', c)))), h('tbody', table.rows.map(r => h('tr', r.map(c => h('td', c))))))) : chart);
  } }, 'Table');
  return h('section.card', { class: cls }, h('header.with-btn', h('div', h('h2', title), sub && h('p', sub)), btn), body);
}
export const seriesTable = (points, series) => ({ head: ['Period', ...series.map(s => s.label)], rows: [...points].reverse().map(p => [bucketLabel(p.k), ...series.map(s => num(p[s.key]))]) });
export const C = i => `var(--series-${i})`;
