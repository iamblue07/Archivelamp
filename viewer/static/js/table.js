import { h, fill, get, exportCsv, num, empty, toast } from './util.js';

// Server-paged, sortable table. Only one page of rows is ever in the DOM.
// cols: [{label, cell(row), sort?, cls?}]
// params: sort/dir/offset state, kept by the route so Back restores it. query(): the filters to send.
export function table({ api, params, query = () => ({}), cols, size = 50, onrow, exportName, emptyText = 'Nothing matches these filters.', body: customBody, onload, sortKeys = ['sort', 'dir', 'offset'] }) {
  const [S, D, O] = sortKeys;
  let seq = 0;
  const host = h('div.table-host'), foot = h('div.pager'), root = h('div.table-block', host, foot);
  async function load(scroll) {
    const mine = ++seq;
    root.classList.add('busy');
    try {
      const r = await get(api, { ...query(), sort: params[S], dir: params[D], offset: params[O] || 0, limit: size });
      if (mine !== seq) return;
      if (!r.rows.length && r.total && params[O]) { params[O] = 0; return load(); }
      draw(r);
      onload?.(r);
      if (scroll) root.scrollIntoView({ block: 'start' });
    } catch (e) {
      if (mine === seq) { fill(host, empty('Could not load this list', e.message)); fill(foot); }
    } finally { if (mine === seq) root.classList.remove('busy'); }
  }
  const go = o => { params[O] = Math.max(0, o); load(true); };
  function draw(r) {
    const off = Number(params[O] || 0);
    if (!r.rows.length) fill(host, empty(emptyText));
    else if (customBody) fill(host, customBody(r.rows, off));
    else fill(host, h('div.scroll-x', h('table',
      h('thead', h('tr', cols.map(c => {
        const on = c.sort && params[S] === c.sort;
        return h('th', { class: c.cls, 'aria-sort': on ? (params[D] === 'asc' ? 'ascending' : 'descending') : null }, c.sort
          ? h('button.sort', { type: 'button', onclick: () => { params[D] = on ? (params[D] === 'asc' ? 'desc' : 'asc') : (c.asc ? 'asc' : 'desc'); params[S] = c.sort; params[O] = 0; load(); } }, c.label, h('span.arrow', on ? (params[D] === 'asc' ? '↑' : '↓') : ''))
          : c.label);
      }))),
      h('tbody', r.rows.map((row, i) => h(onrow ? 'tr.click' : 'tr', { onclick: onrow && (e => { if (!e.target.closest('a,button,select,audio,video')) onrow(row, i, r.rows); }) }, cols.map(c => h('td', { class: c.cls }, c.cell(row, i, r.rows)))))))));
    fill(foot,
      h('span.muted', `${num(off + (r.rows.length ? 1 : 0))}–${num(off + r.rows.length)} of ${num(r.total)}`),
      h('span.spacer'),
      exportName && r.total > 0 && h('button.ghost.small', { type: 'button', onclick: async e => { const b = e.currentTarget; b.disabled = true; try { await exportCsv(exportName, { ...query(), sort: params[S], dir: params[D] }); } catch (x) { toast(x.message); } b.disabled = false; } }, 'Save as CSV'),
      r.total > size && [
        h('button.ghost.small', { type: 'button', disabled: off <= 0, onclick: () => go(off - size) }, 'Previous'),
        h('span.muted', `Page ${num(Math.floor(off / size) + 1)} of ${num(Math.ceil(r.total / size))}`),
        h('button.ghost.small', { type: 'button', disabled: off + size >= r.total, onclick: () => go(off + size) }, 'Next')]);
  }
  root.reload = () => { params[O] = 0; load(); };
  load();
  return root;
}
