// Draws charts as SVG, with no dependencies. Colours come from CSS custom properties.
// Every chart takes the same data: {x: [{k, label}], s: [{k, label, color}], v: one row of values per series,
// fmt(value), tick(value), period: 'month'|'weekday'|… or null, adds: whether values may be stacked}
import { h, svg, num, compact, fill, bucketLabel } from './util.js';

const tip = h('div.tip', { hidden: true });
document.body.append(tip);
function showTip(x, y, title, rows) {
  fill(tip, h('div.tip-title', title), rows.map(([v, label, color]) => h('div.tip-row', color && h('i', { style: { background: color } }), h('b', v), label && h('span', label))));
  tip.hidden = false;
  const r = tip.getBoundingClientRect();
  tip.style.left = Math.max(6, Math.min(innerWidth - r.width - 6, x + 14)) + 'px';
  tip.style.top = Math.max(6, y + r.height + 20 > innerHeight ? y - r.height - 12 : y + 14) + 'px';
}
export const hideTip = () => { tip.hidden = true; };
addEventListener('scroll', hideTip, true);

export const COLORS = 7;
export const color = i => i < COLORS ? `var(--series-${i + 1})` : 'var(--other)';
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export const MONTHS = Array.from({ length: 12 }, (_, i) => new Intl.DateTimeFormat(undefined, { month: 'long', timeZone: 'UTC' }).format(Date.UTC(2020, i, 1)));

// ------------------------------------------------------------------ helpers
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
const pen = document.createElement('canvas').getContext('2d');
const FONT = '12px "Segoe UI Variable Text", system-ui, -apple-system, "Segoe UI", sans-serif';
const widths = new Map();
function wide(text) {
  if (!widths.has(text)) { if (widths.size > 5000) widths.clear(); pen.font = FONT; widths.set(text, pen.measureText(text).width); }
  return widths.get(text);
}
function fit(text, room) {
  const t = String(text ?? '');
  if (wide(t) <= room) return t;
  const letters = [...t];
  let lo = 0, hi = letters.length;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (wide(letters.slice(0, m).join('') + '…') <= room) lo = m; else hi = m - 1; }
  return lo ? letters.slice(0, lo).join('').trimEnd() + '…' : '';
}
function ticks(min, max, n = 4, whole = true, percent = false) {
  if (percent && min >= 0 && max > 50) return [0, 25, 50, 75, 100];
  if (max <= min) return [min, min + 1];
  const raw = (max - min) / n, p = 10 ** Math.floor(Math.log10(raw));
  let step = [1, 2, 5, 10].map(m => m * p).find(s => s >= raw * .999);
  if (whole) step = Math.max(1, step);
  const out = [];
  for (let v = Math.floor(min / step) * step; out.length < 20; v += step) { out.push(+v.toFixed(6)); if (v >= max) break; }
  return out;
}
const top = (x, y, w, hh, r) => { r = Math.min(r, w / 2, hh); return `M${x},${y + hh}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hh}Z`; };
const end = (x, y, w, hh, r) => { r = Math.min(r, hh / 2, w); return `M${x},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hh - r}Q${x + w},${y + hh} ${x + w - r},${y + hh}H${x}Z`; };
const text = (x, y, cls, t) => svg('text', { x, y, class: cls }, t);
const canvas = (W, H, label, focus = true) => svg('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': label, tabindex: focus ? 0 : null });
const describe = (d, kind) => `${kind}: ${d.name || 'values'}, ${d.x.length} ${d.period ? 'periods' : 'entries'}. The table view lists every value.`;

// Full and short names of a position on the x axis.
export function xName(d, i) {
  const { k, label } = d.x[i];
  if (label != null) return label;
  switch (d.period) {
    case 'weekday': return DAYS[k];
    case 'hour': return `${String(k).padStart(2, '0')}:00 to ${String((k + 1) % 24).padStart(2, '0')}:00`;
    case 'yearmonth': return MONTHS[k - 1];
    case 'monthday': return `Day ${k}`;
    case 'week': return `Week of ${bucketLabel(k)}`;
    case 'quarter': return `${k.slice(5)} ${k.slice(0, 4)}`;
    default: return typeof k === 'string' && /^\d{4}(-\d\d)*$/.test(k) ? bucketLabel(k) : String(k);
  }
}
const shortName = (d, i) => {
  const { k, label } = d.x[i];
  if (label != null) return label;
  if (d.period === 'weekday') return DAYS[k].slice(0, 3);
  if (d.period === 'hour') return String(k).padStart(2, '0');
  if (d.period === 'yearmonth') return MONTHS[k - 1].slice(0, 3);
  if (d.period === 'monthday') return String(k);
  if (d.period === 'day' || d.period === 'week') return bucketLabel(k).replace(/^\S+\s/, '').replace(/,?\s\d{4}$/, '');
  return xName(d, i);
};
const datedAxis = d => ['day', 'week', 'month', 'quarter'].includes(d.period);

// A name on two lines, for a few columns with long names.
function twoLines(name, room) {
  const words = name.split(' ');
  let a = words.shift();
  while (words.length && wide(`${a} ${words[0]}`) <= room) a += ` ${words.shift()}`;
  return [fit(a, room), fit(words.join(' '), room)].filter(Boolean);
}
const below = d => d.period ? 24 : 38;
// Labels under the plot: as many as fit. Long stretches of time are labelled by year.
function xLabels(root, d, X, slot, y, L, R) {
  const n = d.x.length;
  let last = -1e9;
  const years = datedAxis(d) && slot < 48 && d.x[n - 1].k.slice(0, 4) - d.x[0].k.slice(0, 4) > 1;
  if (!d.period && !d.x.every((_, i) => wide(shortName(d, i)) < slot - 4)) return d.x.forEach((_, i) => twoLines(shortName(d, i), slot - 4).forEach((t, j) => root.append(text(X(i), y - 13 + j * 13, 'tick mid', t))));
  // Every label, or every second, third …, so that the gaps are even.
  const every = years ? 1 : Math.max(1, Math.ceil((Math.max(...d.x.map((_, i) => wide(shortName(d, i)))) + 8) / slot));
  for (let i = 0; i < n; i += every) {
    let t;
    if (years) {
      const y4 = d.x[i].k.slice(0, 4);
      if (i && d.x[i - 1].k.slice(0, 4) === y4) continue;
      if (!i && !/^\d{4}-(01|Q1)/.test(d.x[i].k)) continue;
      t = y4;
    } else t = d.period ? shortName(d, i) : fit(shortName(d, i), Math.max(slot - 6, 30));
    const half = wide(t) / 2, x = X(i);
    if (x - half < Math.max(last + 6, L - 30, 0) || x + half > R + 15) continue;
    last = x + half;
    root.append(text(x, y, 'tick mid', t));
  }
}
function yAxis(root, d, tk, Y, L, R) {
  for (const v of tk) root.append(svg('line', { x1: L, x2: R, y1: Y(v), y2: Y(v), class: v ? 'grid' : 'axis' }), text(L - 8, Y(v) + 4, 'tick end', d.tick(v, tk.at(-1) >= 1e4)));
}
const yRoom = (d, tk) => Math.max(30, ...tk.map(v => wide(d.tick(v, tk.at(-1) >= 1e4)) + 12));
const extent = (d, stacked) => {
  const at = i => stacked ? d.v.reduce((s, r) => s + Math.max(0, r[i] || 0), 0) : Math.max(0, ...d.v.map(r => r[i] ?? 0));
  const low = Math.min(0, ...d.v.flat().map(x => x ?? 0));
  return [low, Math.max(...d.x.map((_, i) => at(i)), low < 0 ? 0 : .0001)];
};
const tipRows = (d, i) => {
  const rows = d.s.map((s, j) => [d.v[j][i], s]).filter(([v]) => d.s.length === 1 || v), many = d.s.length > 1;
  const out = rows.slice(0, 12).map(([v, s]) => [v == null ? 'no data' : d.fmt(v), many ? s.label : d.name, many && s.color]);
  if (many && d.adds) out.push([d.fmt(rows.reduce((s, [v]) => s + v, 0)), 'in total']);
  return rows.length ? out : [[d.adds ? d.fmt(0) : 'no data', '']];
};

// Pointer, keyboard and "drag across to zoom" for charts with a horizontal axis.
function explore(root, d, o, { L, R, T, B, slot, X, centred }) {
  const n = d.x.length;
  let active = -1, from = null, moved = false;
  const mark = centred ? svg('line', { y1: T, y2: B, class: 'cross', visibility: 'hidden' }) : svg('rect', { y: T, height: B - T, width: Math.max(slot, 2), class: 'hover', visibility: 'hidden' });
  const brush = svg('rect', { y: T, height: B - T, class: 'brush', visibility: 'hidden' });
  root.prepend(mark);
  root.append(brush);
  const local = e => e.clientX - root.getBoundingClientRect().left, at = px => centred ? Math.max(0, Math.min(n - 1, Math.round((px - L) / slot))) : Math.floor((px - L) / slot);
  const hide = () => { hideTip(); mark.setAttribute('visibility', 'hidden'); };
  const point = (i, cx, cy) => {
    active = Math.max(0, Math.min(n - 1, i));
    const box = root.getBoundingClientRect();
    if (centred) { mark.setAttribute('x1', X(active)); mark.setAttribute('x2', X(active)); } else mark.setAttribute('x', L + active * slot);
    mark.setAttribute('visibility', 'visible');
    showTip(cx ?? box.left + X(active), cy ?? box.top + T, xName(d, active), tipRows(d, active));
  };
  root.addEventListener('pointermove', e => {
    const px = local(e), i = at(px);
    if (from != null) {
      moved ||= Math.abs(px - from) > 8;
      if (moved) { const a = Math.max(L, Math.min(px, from)), b = Math.min(R, Math.max(px, from)); brush.setAttribute('x', a); brush.setAttribute('width', Math.max(0, b - a)); brush.setAttribute('visibility', 'visible'); }
    }
    if (px >= L - 4 && px <= R + 4 && i >= 0 && i < n) point(i, e.clientX, e.clientY); else hide();
  });
  root.addEventListener('pointerleave', hide);
  root.addEventListener('blur', hide);
  if (o.onrange && datedAxis(d) && n > 2) {
    root.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.button === 0) { from = local(e); moved = false; root.setPointerCapture(e.pointerId); } });
    root.addEventListener('pointerup', e => {
      if (from == null) return;
      const a = at(Math.max(L, Math.min(from, local(e)))), b = at(Math.min(R - 1, Math.max(from, local(e))));
      from = null;
      brush.setAttribute('visibility', 'hidden');
      if (moved && b > a) { hide(); o.onrange(d.x[a].k, d.x[Math.min(b, n - 1)].k); }
    });
  }
  const pick = i => { if (d.x[i] && o.onpick) { hide(); o.onpick(d.x[i], null); } };
  if (o.onpick) { root.classList.add('pick'); root.addEventListener('click', e => { if (!moved) pick(at(local(e))); moved = false; }); }
  root.addEventListener('keydown', e => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); point(active + (e.key === 'ArrowRight' ? 1 : -1)); }
    if (e.key === 'Enter' && active >= 0) pick(active);
  });
}
function average(root, d, Y, L, R) {
  const all = d.x.map((_, i) => d.v.reduce((s, r) => s + (r[i] ?? 0), 0));
  if (!all.length) return;
  const m = all.reduce((a, b) => a + b, 0) / all.length, y = Y(m), t = `Average ${d.fmt(Math.round(m * 10) / 10)}`;
  root.append(svg('line', { x1: L, x2: R, y1: y, y2: y, class: 'mean' }), svg('text', { x: R, y: y - 5, class: 'tick end halo' }, t));
}

// ------------------------------------------------------------------- columns
// mode: 'stacked' or 'grouped'
export const columns = (d, o = {}) => responsive(W => {
  const H = o.height || 240, stacked = o.mode !== 'grouped' && d.adds && d.s.length > 1, [lo, hi] = extent(d, stacked);
  const tk = ticks(lo, hi, H > 260 ? 6 : 4, d.whole, d.percent), L = yRoom(d, tk), R = W - 6, T = 14, B = H - below(d), Y = v => B - (v - tk[0]) / (tk.at(-1) - tk[0]) * (B - T);
  const slot = (R - L) / d.x.length, root = canvas(W, H, describe(d, 'Column chart'));
  yAxis(root, d, tk, Y, L, R);
  const gap = slot > 6 ? 2 : slot > 3 ? 1 : 0, side = !stacked && d.s.length > 1, bw = Math.max(.8, Math.min(side ? 24 * d.s.length : 24, slot - gap)), X = i => L + i * slot + slot / 2;
  const labels = d.s.length === 1 && d.x.length <= 31 && d.v[0].every(v => !v || wide(d.tick(v)) < slot - 4);
  d.x.forEach((_, i) => {
    const x = X(i) - bw / 2;
    if (side) {
      const w = bw / d.s.length;
      d.s.forEach((s, j) => { const v = d.v[j][i]; if (v) root.append(svg('path', { d: top(x + j * w, Math.min(Y(v), Y(0)), Math.max(.6, w - (w > 4 ? 2 : 0)), Math.max(1, Math.abs(Y(v) - Y(0))), 3), fill: s.color })); });
      return;
    }
    let y = Y(0);
    const live = d.s.map((s, j) => [s, d.v[j][i]]).filter(([, v]) => v);
    live.forEach(([s, v], j) => {
      const full = Math.abs(Y(v) - Y(0)), g = j ? Math.min(2, full / 2) : 0, hh = Math.max(full - g, .75);
      if (v < 0) { root.append(svg('rect', { x, y: Y(0), width: bw, height: full, fill: s.color })); return; }
      y -= full;
      root.append(svg('path', { d: j === live.length - 1 ? top(x, y, bw, hh, 4) : `M${x},${y}h${bw}v${hh}h${-bw}Z`, fill: s.color }));
    });
    if (labels && live.length) root.append(text(X(i), Y(Math.max(0, live[0][1])) - 5, 'tick mid', d.tick(live[0][1])));
  });
  if (o.mean && !side) average(root, d, Y, L, R);
  xLabels(root, d, X, slot, H - 6, L, R);
  explore(root, d, o, { L, R, T, B, slot, X });
  return root;
});

// --------------------------------------------------------------------- lines
export const lines = (d, o = {}) => d.x.length < 2 ? columns(d, o) : responsive(W => {
  const H = o.height || 240, area = o.mode === 'area' && d.adds, [lo, hi] = extent(d, area);
  const named = d.s.length > 1 && d.s.length <= 4 && W > 520, room = named ? Math.min(130, Math.max(...d.s.map(s => wide(s.label) + 14))) : 16;
  const tk = ticks(lo, hi, H > 260 ? 6 : 4, d.whole, d.percent), L = yRoom(d, tk), R = W - room, T = 14, B = H - below(d), Y = v => B - (v - tk[0]) / (tk.at(-1) - tk[0]) * (B - T);
  const slot = (R - L) / (d.x.length - 1), X = i => L + i * slot, root = canvas(W, H, describe(d, 'Line chart'));
  yAxis(root, d, tk, Y, L, R);
  const base = d.x.map(() => 0), ends = [];
  d.s.forEach((s, j) => {
    const val = d.v[j].map((v, i) => v == null ? null : area ? base[i] + v : v);
    if (area) {
      root.append(svg('path', { d: `M${val.map((v, i) => `${X(i).toFixed(1)},${Y(v ?? base[i]).toFixed(1)}`).join('L')}L${base.map((v, i) => `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).reverse().join('L')}Z`, fill: s.color, class: 'area' }));
      val.forEach((v, i) => { base[i] = v ?? base[i]; });
    }
    let path = '', down = false;
    val.forEach((v, i) => { if (v == null) { down = false; return; } path += `${down ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; down = true; });
    root.append(svg('path', { d: path, class: 'line', stroke: s.color }));
    // A value with nothing on either side would leave no line at all.
    if (!area) val.forEach((v, i) => { if (v != null && val[i - 1] == null && val[i + 1] == null) root.append(svg('circle', { cx: X(i), cy: Y(v), r: 3, fill: s.color })); });
    const last = val.findLastIndex(v => v != null);
    if (last >= 0 && !area) root.append(svg('circle', { cx: X(last), cy: Y(val[last]), r: 4, fill: s.color, class: 'dot' }));
    if (last >= 0) ends.push({ y: Y(val[last]), s });
  });
  if (named) {
    ends.sort((a, b) => a.y - b.y);
    if (ends.every((e, i) => !i || e.y - ends[i - 1].y >= 14)) for (const e of ends) root.append(text(R + 9, e.y + 4, 'tick', fit(e.s.label, room - 10)));
  }
  if (o.mean && (area || d.s.length === 1)) average(root, d, Y, L, R);
  xLabels(root, d, X, slot, H - 6, L, R);
  explore(root, d, o, { L, R, T, B, slot, X, centred: true });
  return root;
});

// ---------------------------------------------------------- horizontal bars
export const bars = (d, o = {}) => responsive(W => {
  const n = d.x.length, row = 27, T = 4, H = T + n * row + 6, total = i => d.v.reduce((s, r) => s + (r[i] ?? 0), 0);
  const side = d.s.length > 1 && !d.adds, value = i => side ? Math.max(...d.v.map(r => r[i] ?? 0)) : total(i);
  const L = Math.min(W * .4, 14 + Math.max(...d.x.map((_, i) => wide(xName(d, i))))), end_ = Math.max(...d.x.map((_, i) => wide(d.fmt(value(i))))) + 10, max = Math.max(.0001, ...d.x.map((_, i) => value(i))), iw = Math.max(20, W - L - end_ - 4);
  const root = canvas(W, H, describe(d, 'Bar chart'));
  d.x.forEach((x, i) => {
    const y = T + i * row, g = svg('g', { class: o.onpick ? 'row pick' : 'row' });
    g.append(svg('rect', { x: 0, y, width: W, height: row, class: 'hover-row' }), text(0, y + row / 2 + 4, 'name', fit(xName(d, i), L - 12)));
    if (side) {
      const hh = (row - 8) / d.s.length;
      d.s.forEach((s, j) => { const v = d.v[j][i]; if (v) g.append(svg('path', { d: end(L, y + 4 + j * hh, Math.max(1, v / max * iw), Math.max(2, hh - 1), 3), fill: s.color })); });
    } else {
      let px = L;
      const live = d.s.map((s, j) => [s, d.v[j][i], j]).filter(([, v]) => v > 0);
      live.forEach(([s, v], j) => {
        const w = v / max * iw, last = j === live.length - 1, seen = Math.max(last ? 1.5 : w - Math.min(2, w / 2), .5);
        g.append(svg('path', { d: last ? end(px, y + 6, Math.max(seen, w), row - 12, 4) : `M${px},${y + 6}h${seen}v${row - 12}h${-seen}Z`, fill: s.color }));
        px += w;
      });
    }
    g.append(text(L + value(i) / max * iw + 7, y + row / 2 + 4, 'tick', d.fmt(value(i))));
    g.addEventListener('pointermove', e => showTip(e.clientX, e.clientY, xName(d, i), tipRows(d, i)));
    g.addEventListener('pointerleave', hideTip);
    if (o.onpick) g.addEventListener('click', () => { hideTip(); o.onpick(x, null); });
    root.append(g);
  });
  let active = -1;
  root.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = Math.max(0, Math.min(n - 1, active + (e.key === 'ArrowDown' ? 1 : -1)));
      root.querySelectorAll('.row').forEach((g, i) => g.classList.toggle('on', i === active));
      const b = root.getBoundingClientRect();
      showTip(b.left + L, b.top + T + active * row + row, xName(d, active), tipRows(d, active));
    }
    if (e.key === 'Enter' && active >= 0) o.onpick?.(d.x[active], null);
  });
  root.addEventListener('blur', () => { hideTip(); root.querySelectorAll('.on').forEach(g => g.classList.remove('on')); });
  return root;
});

// ------------------------------------------------------------------ shading
// Square roots, so that a few very busy cells do not leave all others blank.
const shade = (v, max) => v > 0 ? Math.max(1, Math.ceil(Math.sqrt(v / max) * 7)) : 0;
function key(root, d, max, W, y) {
  const a = d.fmt(0), b = d.fmt(max), w = 14;
  let x = W - wide(b) - 7 * (w + 2) - 8;
  root.append(text(x - 6, y + 9, 'tick end', a));
  for (let i = 1; i <= 7; i++, x += w + 2) root.append(svg('rect', { x, y, width: w, height: 10, rx: 2, class: 'q' + i }));
  root.append(text(x + 4, y + 9, 'tick', b));
}
// Rows are series, columns are positions.
export const matrix = (d, o = {}) => responsive(W => {
  const L = Math.min(W * .34, 12 + Math.max(...d.s.map(s => wide(s.label)))), slot = Math.max(1, (W - L) / d.x.length), row = Math.max(18, Math.min(26, slot * 1.1)), H = d.s.length * row + 46;
  const max = Math.max(.0001, ...d.v.flat().map(v => v ?? 0)), g = slot > 6 ? 2 : slot > 3 ? 1 : 0, root = canvas(W, H, describe(d, 'Shaded table'), false);
  d.s.forEach((s, j) => {
    root.append(text(0, j * row + row / 2 + 4, 'name', fit(s.label, L - 10)));
    d.x.forEach((x, i) => {
      const v = d.v[j][i], c = svg('rect', { x: L + i * slot, y: j * row, width: slot - g, height: row - 2, rx: Math.min(3, slot / 4), class: `cell q${shade(v, max)}${o.onpick ? ' pick' : ''}` });
      c.addEventListener('pointermove', e => showTip(e.clientX, e.clientY, `${s.label}, ${xName(d, i)}`, [[v == null ? 'no data' : d.fmt(v), d.name]]));
      c.addEventListener('pointerleave', hideTip);
      if (o.onpick) c.addEventListener('click', () => { hideTip(); o.onpick(x, s); });
      root.append(c);
    });
  });
  xLabels(root, d, i => L + (i + .5) * slot - g / 2, slot, d.s.length * row + 13, L, W);
  key(root, d, max, W, H - 13);
  return root;
});
// Every day of every year, as weeks from left to right. Needs one value per day.
export const calendar = (d, o = {}) => responsive(W => {
  const sum = d.x.map((_, i) => d.v.reduce((s, r) => s + (r[i] ?? 0), 0)), max = Math.max(1, ...sum), years = new Map();
  d.x.forEach((x, i) => { const y = x.k.slice(0, 4); if (!years.has(y)) years.set(y, []); years.get(y).push(i); });
  const list = [...years].reverse(), L = 38, cols = Math.max(1, Math.min(3, list.length, Math.floor(W / 420))), each = (W - (cols - 1) * 22) / cols, size = Math.max(3, Math.min(17, (each - L) / 53)), g = size > 6 ? 2 : 1, block = size * 7 + 26;
  const H = Math.ceil(list.length / cols) * block + 22, root = canvas(W, H, describe(d, 'Calendar'), false);
  list.forEach(([y, days], n) => {
    const T = Math.floor(n / cols) * block + 14, left = n % cols * (each + 22), start = Date.UTC(+y, 0, 1), lead = (new Date(start).getUTCDay() + 6) % 7;
    root.append(text(left, T + size * 4, 'name', y));
    for (let m = 0; m < 12; m++) { const x = left + L + Math.floor(((Date.UTC(+y, m, 1) - start) / 864e5 + lead) / 7) * size; if (size > 7 || !(m % 3)) root.append(text(x, T - 4, 'tick', MONTHS[m].slice(0, 3))); }
    for (const i of days) {
      const at = (Date.parse(d.x[i].k) - start) / 864e5 + lead, c = svg('rect', { x: left + L + Math.floor(at / 7) * size, y: T + at % 7 * size, width: size - g, height: size - g, rx: Math.min(3, size / 5), class: `cell q${shade(sum[i], max)}${o.onpick ? ' pick' : ''}` });
      c.addEventListener('pointermove', e => showTip(e.clientX, e.clientY, xName(d, i), tipRows(d, i)));
      c.addEventListener('pointerleave', hideTip);
      if (o.onpick) c.addEventListener('click', () => { hideTip(); o.onpick(d.x[i], null); });
      root.append(c);
    }
  });
  key(root, d, max, W, H - 13);
  return root;
});

// ------------------------------------------------------------------- tiles
// Areas in proportion to the values, grouped by series (squarified treemap).
function squarify(items, x, y, w, hh, out = []) {
  const all = items.reduce((s, r) => s + r.n, 0);
  let left = items.filter(r => r.n > 0), scale = w * hh / (all || 1);
  while (left.length && w > .5 && hh > .5) {
    const short = Math.min(w, hh), worst = (row, sum) => { const s = sum * scale; return Math.max(short * short * row[0].n * scale / (s * s), s * s / (short * short * row.at(-1).n * scale)); };
    let row = [left[0]], sum = left[0].n;
    for (const r of left.slice(1)) { if (worst([...row, r], sum + r.n) > worst(row, sum)) break; row.push(r); sum += r.n; }
    const thick = sum * scale / short;
    let at = 0;
    for (const r of row) { const len = r.n * scale / thick; out.push(w >= hh ? { ...r, x, y: y + at, w: thick, h: len } : { ...r, x: x + at, y, w: len, h: thick }); at += len; }
    if (w >= hh) { x += thick; w -= thick; } else { y += thick; hh -= thick; }
    left = left.slice(row.length);
  }
  return out;
}
export const tiles = (d, o = {}) => responsive(W => {
  const H = o.height && o.height > 260 ? o.height : 320, root = canvas(W, H, describe(d, 'Tiles'), false), many = d.s.length > 1;
  const groups = d.s.map((s, j) => ({ s, items: d.x.map((x, i) => ({ x, i, n: d.v[j][i] ?? 0 })).filter(r => r.n > 0).sort((a, b) => b.n - a.n) })).map(r => ({ ...r, n: r.items.reduce((a, b) => a + b.n, 0) })).filter(r => r.n > 0).sort((a, b) => b.n - a.n);
  for (const G of many ? squarify(groups, 0, 0, W, H) : groups.map(r => ({ ...r, x: 0, y: 0, w: W, h: H }))) {
    const head = many && G.h > 44 && G.w > 60 ? 20 : 0;
    if (head) root.append(text(G.x + 4, G.y + 14, 'name', fit(`${G.s.label} ${d.fmt(G.n)}`, G.w - 10)));
    for (const r of squarify(G.items, G.x, G.y + head, Math.max(1, G.w - (many ? 4 : 0)), Math.max(1, G.h - head - (many ? 4 : 0)))) {
      const g = svg('g', { class: o.onpick ? 'tile pick' : 'tile' });
      g.append(svg('rect', { x: r.x, y: r.y, width: Math.max(.5, r.w - 2), height: Math.max(.5, r.h - 2), rx: 3, fill: G.s.color, class: 'tint' }));
      if (r.w > 44 && r.h > 20) g.append(text(r.x + 7, r.y + 16, 'name', fit(xName(d, r.i), r.w - 16)));
      if (r.w > 44 && r.h > 38) g.append(text(r.x + 7, r.y + 32, 'tick', fit(d.fmt(r.n), r.w - 16)));
      g.addEventListener('pointermove', e => showTip(e.clientX, e.clientY, xName(d, r.i), [[d.fmt(r.n), many ? G.s.label : d.name, many && G.s.color]]));
      g.addEventListener('pointerleave', hideTip);
      if (o.onpick) g.addEventListener('click', () => { hideTip(); o.onpick(r.x, many ? G.s : null); });
      root.append(g);
    }
  }
  return root;
});

// -------------------------------------------------------------------- dots
// One dot per entry: d.v across, d.v2 up. Both axes count in powers of ten, because a few entries are far larger than the rest.
export const dots = (d, o = {}) => responsive(W => {
  const H = o.height && o.height > 260 ? o.height : 340, log = v => Math.log10(1 + Math.max(0, v)), pts = d.x.map((x, i) => ({ x, i, a: d.v[0][i] ?? 0, b: d.v2[0][i] ?? 0 }));
  const steps = max => { const out = [0]; for (let v = 1; ; v *= 10) { out.push(v); if (v >= max) return out; } };
  const ta = steps(Math.max(1, ...pts.map(p => p.a))), tb = steps(Math.max(1, ...pts.map(p => p.b))), L = Math.max(...tb.map(v => wide(compact(v)))) + 14, R = W - 14, T = 26, B = H - 44;
  const X = v => L + log(v) / log(ta.at(-1)) * (R - L), Y = v => B - log(v) / log(tb.at(-1)) * (B - T), root = canvas(W, H, describe(d, 'Dot chart'), false);
  for (const v of tb) root.append(svg('line', { x1: L, x2: R, y1: Y(v), y2: Y(v), class: v ? 'grid' : 'axis' }), text(L - 8, Y(v) + 4, 'tick end', compact(v)));
  for (const v of ta) root.append(text(X(v), B + 16, 'tick mid', compact(v)));
  root.append(text(L, 12, 'tick', `↑ ${d.name2}`), text(R, H - 6, 'tick end', `${d.name} →`));
  for (const p of pts) { p.px = X(p.a); p.py = Y(p.b); root.append(svg('circle', { cx: p.px, cy: p.py, r: 4.5, class: 'dot see', fill: d.s[0].color })); }
  const boxes = [];
  for (const p of [...pts].sort((a, b) => log(b.a) + log(b.b) - log(a.a) - log(a.b)).slice(0, 14)) {
    const t = fit(xName(d, p.i), 110), w = wide(t), flip = p.px + w + 10 > R, x = flip ? p.px - w - 8 : p.px + 8, b = [x, p.py - 7, x + w, p.py + 7];
    if (boxes.some(c => b[0] < c[2] && b[2] > c[0] && b[1] < c[3] && b[3] > c[1])) continue;
    boxes.push(b);
    root.append(text(x, p.py + 4, 'tick halo', t));
  }
  const ring = svg('circle', { r: 7, class: 'ring', visibility: 'hidden' });
  root.append(ring);
  const near = e => { const b = root.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let best = null, far = 26 * 26; for (const p of pts) { const q = (p.px - x) ** 2 + (p.py - y) ** 2; if (q < far) { far = q; best = p; } } return best; };
  const hide = () => { hideTip(); ring.setAttribute('visibility', 'hidden'); };
  root.addEventListener('pointermove', e => { const p = near(e); if (!p) return hide(); ring.setAttribute('cx', p.px); ring.setAttribute('cy', p.py); ring.setAttribute('visibility', 'visible'); showTip(e.clientX, e.clientY, xName(d, p.i), [[d.fmt(p.a), d.name], [num(p.b), d.name2]]); });
  root.addEventListener('pointerleave', hide);
  if (o.onpick) { root.classList.add('pick'); root.addEventListener('click', e => { const p = near(e); if (p) { hide(); o.onpick(p.x, null); } }); }
  return root;
});

// ------------------------------------------------------------- small charts
// One small chart per series, all on the same scale.
export const panels = (d, o = {}) => {
  const max = Math.max(...d.v.flat().map(v => v ?? 0));
  return h('div.panels', d.s.map((s, j) => h('figure', h('figcaption', s.label, h('span.muted', ` ${d.adds ? d.fmt(d.v[j].reduce((a, b) => a + (b ?? 0), 0)) : ''}`)), small({ ...d, s: [{ ...s, color: color(0) }], v: [d.v[j]] }, max, { ...o, onpick: o.onpick && (x => o.onpick(x, s)) }))));
};
const small = (d, max, o) => responsive(W => {
  const H = 96, L = 2, R = W - 2, T = 14, B = H - 18, slot = (R - L) / d.x.length, bw = Math.max(.8, Math.min(24, slot - (slot > 4 ? 2 : 0))), root = canvas(W, H, describe(d, d.s[0].label)), X = i => L + (i + .5) * slot;
  root.append(svg('line', { x1: L, x2: R, y1: B, y2: B, class: 'axis' }), text(L, 9, 'tick', d.tick(max)), svg('line', { x1: L, x2: R, y1: T, y2: T, class: 'grid' }));
  d.v[0].forEach((v, i) => { if (v > 0) { const hh = Math.max(1, v / max * (B - T)); root.append(svg('path', { d: top(X(i) - bw / 2, B - hh, bw, hh, 3), fill: d.s[0].color })); } });
  xLabels(root, d, X, slot, H - 4, L, R);
  explore(root, d, { onpick: o.onpick }, { L, R, T, B, slot, X });
  return root;
});

export const legend = (items, off, ontoggle) => h('div.legend', items.map(s => ontoggle
  ? h('button', { type: 'button', 'aria-pressed': String(!off.has(s.k)), title: off.has(s.k) ? 'Show' : 'Hide', onclick: () => ontoggle(s.k) }, h('i', { style: { background: s.color } }), s.label)
  : h('span', h('i', { style: { background: s.color } }), s.label)));

// --------------------------------------------------------------- as a picture
const STYLES = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray', 'stroke-linejoin', 'stroke-linecap', 'paint-order', 'opacity', 'text-anchor', 'visibility'];
// Copies the drawing with its colours written out, so it looks the same outside the app.
function standalone(box, title, items) {
  const parts = [...box.querySelectorAll('svg')], look = getComputedStyle(document.documentElement), ink = look.getPropertyValue('--ink').trim(), soft = look.getPropertyValue('--ink-2').trim(), paper = look.getPropertyValue('--surface').trim();
  const origin = box.getBoundingClientRect(), pad = 20, head = 34 + (items.length ? 22 : 0), W = Math.ceil(origin.width) + pad * 2, H = Math.ceil(Math.max(...parts.map(p => p.getBoundingClientRect().bottom)) - origin.top) + pad * 2 + head;
  const root = svg('svg', { xmlns: 'http://www.w3.org/2000/svg', width: W, height: H, viewBox: `0 0 ${W} ${H}` }, svg('rect', { width: W, height: H, fill: paper }), svg('text', { x: pad, y: pad + 12, fill: ink, 'font-family': 'system-ui, sans-serif', 'font-size': 16, 'font-weight': 600 }, title));
  let lx = pad;
  for (const s of items) {
    const w = wide(s.label) + 30;
    if (lx + w > W) break;
    const c = h('i', { style: { background: s.color } });
    document.body.append(c);
    root.append(svg('rect', { x: lx, y: pad + 26, width: 10, height: 10, rx: 3, fill: getComputedStyle(c).backgroundColor }), svg('text', { x: lx + 15, y: pad + 35, fill: soft, 'font-family': 'system-ui, sans-serif', 'font-size': 12 }, s.label));
    c.remove();
    lx += w;
  }
  for (const part of parts) {
    const b = part.getBoundingClientRect(), g = svg('g', { transform: `translate(${pad + b.left - origin.left},${pad + head + b.top - origin.top})` }), copy = part.cloneNode(true), from = part.querySelectorAll('*');
    copy.querySelectorAll('*').forEach((el, i) => { const st = getComputedStyle(from[i]); for (const k of STYLES) { const v = st.getPropertyValue(k); if (v) el.setAttribute(k, v); } el.setAttribute('font-family', 'system-ui, sans-serif'); el.setAttribute('font-size', st.fontSize); el.setAttribute('font-weight', st.fontWeight); el.removeAttribute('class'); });
    const name = part.closest('figure')?.querySelector('figcaption')?.textContent;
    if (name) g.append(svg('text', { x: 0, y: -6, fill: ink, 'font-family': 'system-ui, sans-serif', 'font-size': 13 }, name));
    g.append(...copy.childNodes);
    root.append(g);
  }
  return { root, W, H };
}
export async function picture(box, title, items) {
  const { root, W, H } = standalone(box, title, items), url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(root)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = h('canvas'), k = Math.min(2, 8000 / Math.max(W, H));
    c.width = W * k; c.height = H * k;
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((done, fail) => c.toBlob(b => b ? done(b) : fail(new Error('The picture could not be made.')), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}
export const TYPES = { columns, lines, bars, matrix, calendar, tiles, dots, panels };
