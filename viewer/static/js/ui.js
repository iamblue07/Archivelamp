// Building blocks shared by every page.
import { h, fill, get, num, avatar, nameOf, extLink, profileUrl, icon, saveCsv, debounce } from './util.js';
import { nav } from './media.js';

export const page = (title, sub, ...kids) => h('div.page', h('header.head', h('h1', title), sub && h('p', sub)), kids);
export const section = (title, sub, ...kids) => h('section.sec', h('header', h('h2', title), sub && h('p', sub)), kids);

export const openPerson = r => nav.person({ user: r.username, thread: r.thread, name: r.name });
const personRow = (r, line, side) => h('div.prow',
  h('button.prow-main', { type: 'button', onclick: () => openPerson(r) }, avatar(r.name || r.username), h('span.prow-text', h('b', nameOf(r)), h('span', line))), side && h('span.prow-side', side));
export const people = (rows, line, side) => h('div.prows', rows.map((r, i) => personRow(r, line(r, i), side?.(r, i))));
export const instagram = (user, label = 'Instagram') => extLink(profileUrl(user), label + ' ↗', 'a.button.ghost.small');
export const go = (label, view, params, cls = 'ghost') => h('button', { type: 'button', class: cls, onclick: () => nav.go(view, params) }, label);
export const personLink = r => h('button.linkish', { type: 'button', onclick: () => openPerson(r) }, nameOf(r));

// Label and value pairs. Empty values are left out.
export const facts = pairs => h('dl.facts', pairs.filter(p => p && p[1] != null && p[1] !== '' && p[1] !== false).map(([k, v]) => [h('dt', k), h('dd', v)]));
// A plain list of names with counts.
export const ranked = (rows, onpick, format = num) => h('ol.ranked', rows.map(r => { const kids = [h('b', r.label || r.key), h('span.count', format(r.n))]; return h('li', onpick ? h('button', { type: 'button', onclick: () => onpick(r) }, kids) : kids); }));
// A row of figures: label above, value below. Empty ones are left out.
export const figs = pairs => { const some = pairs.filter(p => p && p[1] != null && p[1] !== '' && p[1] !== false); return some.length > 0 && h('dl.figs', some.map(([k, v, note]) => h('div', h('dt', k), h('dd', v), note && h('dd.note', note)))); };
// A table for lists that are already complete. cols: [{label, cell(row), cls?, val(row)?}]; columns with val can be sorted.
// opts: {csv: file name, size: rows shown at first}
export function grid(cols, rows, onrow, { csv, size = 0 } = {}) {
  cols = cols.filter(Boolean);
  const root = h('div.table-block');
  let by = null, up = false, shown = size || rows.length;
  const plain = v => v == null || v === '' ? null : v;
  const draw = () => {
    const list = by ? [...rows].sort((a, b) => { const x = plain(by.val(a)), y = plain(by.val(b)); if (x == null || y == null) return (x == null) - (y == null); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * (up ? 1 : -1); }) : rows;
    fill(root, h('div.scroll-x', h('table', h('thead', h('tr', cols.map(c => h('th', { class: c.cls, 'aria-sort': by === c ? (up ? 'ascending' : 'descending') : null }, c.val
      ? h('button.sort', { type: 'button', onclick: () => { if (by === c) up = !up; else { by = c; up = rows.some(r => typeof c.val(r) === 'string'); } draw(); } }, c.label, h('span.arrow', by === c ? (up ? '↑' : '↓') : '')) : c.label)))),
      h('tbody', list.slice(0, shown).map(r => h(onrow ? 'tr.click' : 'tr', { onclick: onrow && (e => { if (!e.target.closest('a,button')) onrow(r); }) }, cols.map(c => h('td', { class: c.cls }, c.cell(r)))))))),
      (csv || shown < rows.length) && h('div.pager', shown < rows.length && h('button.ghost.small', { type: 'button', onclick: () => { shown += Math.max(size, 100); draw(); } }, `Show more (${num(rows.length - shown)} left)`), h('span.spacer'),
        csv && h('button.ghost.small', { type: 'button', onclick: () => { const c = cols.filter(x => x.val && x.label); saveCsv(csv, c.map(x => x.label), list.map(r => c.map(x => x.val(r)))); } }, 'Save as CSV')));
  };
  draw();
  return root;
}
// Columns of plain numbers for grid.
export const count = (label, key, show = num) => ({ label, cls: 'num', val: r => r[key] === null ? null : r[key] ?? 0, cell: r => r[key] ? show(r[key]) : h('span.muted', r[key] === null ? '–' : '0') });

// A box to find one conversation, account or hashtag. The names come from the same place as the charts.
const known = new Map();
export function chooser(label, data, dim, value, onpick) {
  const id = k => `${data}/${dim}/${k}`, list = h('div.menu-list', { hidden: true });
  const input = h('input', { type: 'search', value: value ? known.get(id(value)) || String(value) : '', placeholder: 'All', autocomplete: 'off', spellcheck: false, 'aria-label': label });
  let seq = 0;
  const find = async () => {
    const mine = ++seq, r = await get('choices', { data, dim, q: input.value }).catch(() => ({ rows: [] }));
    if (mine !== seq || document.activeElement !== input) return;
    fill(list, r.rows.length ? r.rows.map(x => h('button', { type: 'button', onpointerdown: e => e.preventDefault(), onclick: () => { known.set(id(x.k), x.label); input.value = x.label; list.hidden = true; onpick(String(x.k)); } }, h('span.clamp1', x.label), h('small', num(x.n)))) : h('p.muted', 'Nothing found'));
    list.hidden = false;
  }, soon = debounce(find, 150);
  input.addEventListener('focus', () => { input.select(); find(); });
  input.addEventListener('input', () => { if (!input.value && value) onpick(''); else soon(); });
  input.addEventListener('blur', () => { seq++; list.hidden = true; });
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); list.querySelector('button')?.click(); } if (e.key === 'ArrowDown') { e.preventDefault(); list.querySelector('button')?.focus(); } });
  return h('div.field.chooser', h('span', label), input, list);
}
export const wide = () => innerWidth > 860;

// Charts are here for whoever wants them, but never in the way.
export function patterns(label, build) {
  const box = h('div.stack', { hidden: true });
  const b = h('button.reveal', { type: 'button', 'aria-expanded': 'false', onclick: async () => {
    box.hidden = !box.hidden;
    b.setAttribute('aria-expanded', String(!box.hidden));
    if (!box.hidden && !box.childElementCount) box.append(...[await build()].flat().filter(Boolean));
  } }, icon('right'), h('span', label));
  return h('div.patterns', b, box);
}
