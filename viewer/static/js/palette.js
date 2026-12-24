// Quick search: people, chats, pages, hashtags and dates from one box, from anywhere.
import { h, fill, get, num, avatar, icon, debounce, midDay, monthName } from './util.js';
import { dialog, nav } from './media.js';
import { PLACES } from './places.js';

// Month names in English, Romanian and the browser's own languages.
const MONTHS = Array.from({ length: 12 }, (_, i) => [...new Set(['en', 'ro', ...navigator.languages])].map(l => new Date(2020, i, 1).toLocaleString(l, { month: 'long' }).toLowerCase()));
const pad = n => String(n).padStart(2, '0');
// "12 may 2021", "may 12 2021", "2021-05-12", "12.05.2021", "may 2021", "2021"
function parseDate(q) {
  const s = q.trim().toLowerCase().replace(/,/g, '');
  let m, y, mo, d;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) [, y, mo, d] = m.map(Number);
  else if ((m = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(s))) [, d, mo, y] = m.map(Number);
  else {
    const w = s.split(/\s+/), mi = w.findIndex(x => x.length > 2 && MONTHS.some(n => n.some(k => k.startsWith(x))));
    if (mi < 0) return /^20\d\d$/.test(s) ? { year: s } : null;
    mo = MONTHS.findIndex(n => n.some(k => k.startsWith(w[mi]))) + 1;
    const nums = w.filter((_, i) => i !== mi).map(Number);
    if (nums.some(Number.isNaN)) return null;
    y = nums.find(n => n > 1990 && n < 2200); d = nums.find(n => n >= 1 && n <= 31);
    if (!y) return null;
    if (!d) return { month: `${y}-${pad(mo)}` };
  }
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCMonth() === mo - 1 && t.getUTCDate() === d ? { day: `${y}-${pad(mo)}-${pad(d)}` } : null;
}

export function openPalette() {
  if (document.querySelector('dialog.palette')) return;
  let items = [], at = 0, seq = 0, dlg;
  const list = h('div.pal-list', { role: 'listbox', id: 'pal-list' });
  const input = h('input', { type: 'text', placeholder: 'A person, a word, a page or a date', 'aria-label': 'Search', role: 'combobox', 'aria-controls': 'pal-list', 'aria-expanded': 'true', autocomplete: 'off', spellcheck: false, oninput: () => { quick(); more(); } });
  const run = f => { dlg.close(); f(); };
  const show = groups => {
    items = [];
    fill(list, groups.filter(g => g[1].length).map(([title, rows]) => [h('h3', title), rows.map(r => {
      const i = items.push(r) - 1;
      return h('button.pal', { type: 'button', role: 'option', 'data-i': i, onpointermove: () => mark(i), onclick: () => run(r.run) }, r.face, h('span', h('b', r.label), r.note && h('small', r.note)));
    })]));
    mark(0);
  };
  const mark = i => { at = i; list.querySelectorAll('.pal').forEach(b => b.setAttribute('aria-selected', String(+b.dataset.i === i))); };
  const word = () => input.value.trim();
  let found = { accounts: [], threads: [], tags: [] };
  function quick() {
    const q = word(), low = q.toLowerCase(), d = parseDate(q);
    const pages = PLACES.flatMap(p => p.views.map(([view, label, ask]) => ({ view, label, ask, p }))).filter(x => !q || `${x.label} ${x.ask} ${x.p.label}`.toLowerCase().includes(low));
    show([
      ['Dates', d ? [d.day ? { face: icon('date'), label: midDay(d.day), note: 'Records of that day', run: () => nav.go('day', { d: d.day }) } : d.month ? { face: icon('date'), label: monthName(d.month), note: 'Calendar', run: () => nav.go('calendar', { m: d.month }) } : { face: icon('date'), label: d.year, note: 'Calendar', run: () => nav.go('calendar', { m: `${d.year}-01` }) }] : []],
      ['People', found.accounts.map(a => ({ face: avatar(a.name || a.username), label: a.name || '@' + a.username, note: ['@' + a.username, a.following && a.follower ? 'you follow each other' : a.following ? 'you follow them' : a.follower ? 'follows you' : null, a.likes ? `${num(a.likes)} likes` : null].filter(Boolean).join(' · '), run: () => nav.person({ user: a.username }) }))],
      ['Chats', found.threads.map(t => ({ face: icon('chats'), label: t.title, note: `${num(t.count)} messages`, run: () => nav.go('messages', { thread: t.id }) }))],
      [q ? 'Pages' : 'Go to', pages.slice(0, q ? 5 : 30).map(x => ({ face: icon(x.p.id), label: x.label, note: x.ask, run: () => nav.go(x.view) }))],
      ['Hashtags', found.tags.map(t => ({ face: icon('tag'), label: '#' + t.key, run: () => nav.go('explore', { tag: t.key }) }))],
      ['Search in all data', q.length > 1 ? [{ face: icon('search'), label: `“${q}” in messages, captions and comments`, run: () => nav.go('search', { q }) }] : []],
    ]);
  }
  const more = debounce(async () => {
    const mine = ++seq;
    try { const r = word() ? await get('lookup', { q: word() }) : { accounts: [], threads: [], tags: [] }; if (mine === seq) { found = r; quick(); } } catch { /* the pages above still work */ }
  }, 140);
  dlg = dialog(d => d.append(h('div.pal-box', icon('search'), input, h('kbd', 'Esc')), list), { cls: 'palette', onkey: e => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!items.length) return; mark((at + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length); list.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: 'nearest' }); }
    if (e.key === 'Enter') { e.preventDefault(); if (items[at]) run(items[at].run); }
  } });
  quick();
  input.focus();
}
