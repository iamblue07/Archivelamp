// The date filter shared by lists and charts, and what is known about the open export.
import { h, fill, date, bucketRange, select } from './util.js';

export const meta = { info: null, charts: new Map() };   // info: topics, first and last dates. charts: answers already worked out
// Local-seconds value -> real time, for display only.
const real = lt => lt + new Date(lt * 1000).getTimezoneOffset() * 60;
export const rangeText = (from, to) => `${date(real(from))} – ${date(real(to - 1))}`;

function presets() {
  const { first, last } = meta.info || {}, out = [['', 'All time']];
  if (!last) return out;
  for (const [d, l] of [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last 12 months'], [1095, 'Last 3 years']]) out.push([`${last - d * 86400}-${last + 1}`, l]);
  for (let y = new Date(last * 1000).getUTCFullYear(); y >= new Date(first * 1000).getUTCFullYear(); y--) out.push([bucketRange(String(y)).join('-'), String(y)]);
  return out;
}
// A menu of usual periods, with two date boxes when "Custom range" is chosen.
export function rangePicker(from, to, onpick) {
  const root = h('div.range'), now = from ? `${from}-${to}` : '', list = presets();
  if (now && !list.some(([v]) => v === now)) list.push([now, rangeText(+from, +to)]);
  list.push(['custom', 'Custom range…']);
  const custom = () => {
    const a = h('input', { type: 'date' }), b = h('input', { type: 'date' });
    root.querySelector('form')?.remove();
    root.append(h('form.custom', { onsubmit: e => { e.preventDefault(); if (!a.value || !b.value) return; const x = bucketRange(a.value), y = bucketRange(b.value); onpick(Math.min(x[0], y[0]), Math.max(x[1], y[1])); } }, h('label.field', h('span', 'From'), a), h('label.field', h('span', 'To'), b), h('button.ghost', 'Apply')));
    a.focus();
  };
  fill(root, select('Dates', now, list, v => v === 'custom' ? custom() : onpick(...(v ? v.split('-').map(Number) : ['', '']))));
  return root;
}
