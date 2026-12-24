// Building blocks shared by every page.
import { h, num, avatar, nameOf, extLink, profileUrl, icon } from './util.js';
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
// A table for lists that are already complete. cols: [{label, cell(row), cls?}]
export const grid = (cols, rows, onrow) => h('div.table-block', h('div.scroll-x', h('table', h('thead', h('tr', cols.map(c => h('th', { class: c.cls }, c.label)))),
  h('tbody', rows.map(r => h(onrow ? 'tr.click' : 'tr', { onclick: onrow && (e => { if (!e.target.closest('a,button')) onrow(r); }) }, cols.map(c => h('td', { class: c.cls }, c.cell(r)))))))));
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
