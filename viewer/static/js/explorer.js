// One tool for every kind of activity: filter it, chart it, group it, open it.
import { h, add, fill, get, num, date, dateTime, bucketLabel, bucketRange, select, searchBox, tabs, extLink, KIND, PTYPE, KICON, avatar, nameOf, icon, plural } from './util.js';
import { columns, heatmap, heatTable, chartCard, fillGaps, seriesTable, C } from './charts.js';
import { table } from './table.js';
import { openPost, postWall, nav } from './media.js';
import { wide } from './ui.js';

export const meta = { info: null };            // filled after import: topics, first/last dates
const REL = [['', 'Anyone'], ['following', 'Accounts I follow'], ['not_following', 'Accounts I don’t follow'], ['follower', 'Accounts that follow me'], ['mutual', 'We follow each other'], ['stranger', 'No connection']];
const GROUPS = { list: 'Not grouped', account: 'Account', topic: 'Topic', tag: 'Hashtag', month: 'Month', year: 'Year', ptype: 'Post or reel', kind: 'Kind of activity', title: 'Title' };

function datePresets() {
  const { first, last } = meta.info || {};
  const out = [['', 'All time']];
  if (!last) return out;
  for (const [d, l] of [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [365, 'Last 12 months']]) out.push([`${last - d * 86400}-${last + 1}`, l]);
  for (let y = new Date(last * 1000).getUTCFullYear(); y >= new Date(first * 1000).getUTCFullYear(); y--) out.push([bucketRange(String(y)).join('-'), String(y)]);
  return out;
}

const accountCell = r => r.username ? h('div.acct', h('button.linkish', { type: 'button', onclick: () => nav.person({ user: r.username }) }, '@' + r.username), r.name && h('span.muted.clip', r.name)) : h('span.muted', '–');
// For records without a title or caption: their other details in one line.
const detailLine = r => Object.entries(r.extra || {}).filter(([, v]) => typeof v === 'string').map(([k, v]) => `${k}: ${v}`).join(' · ');
const textCell = r => {
  const opts = r.extra?.Options?.join(' / ');
  const main = r.title || r.text || (opts ? '' : detailLine(r));
  return h('div', main && h('div.clamp', main), r.title && r.text && h('div.clamp.muted', r.text), opts && h('div.clamp.muted', opts), !main && !opts && h('span.muted', 'No caption'));
};

// p is the route's own params object. cfg: {kinds, group, groups, fixed:{user}, charts}
export function explorer(p, cfg) {
  p.group ??= cfg.group || 'list';
  const kinds = cfg.kinds;
  const root = h('div.stack'), bar = h('div.stack.tight'), chips = h('div.chips'), charts = h('div.grid2', { hidden: true }), list = h('div'), kindTabs = h('div');
  const base = () => ({ kind: p.kind || kinds.join(','), user: cfg.user || p.user, topic: p.topic, tag: p.tag, ptype: p.ptype, rel: p.rel, q: p.q, title: p.title, from: p.from, to: p.to });
  let chartsOn = false, filtersOn = false;
  const changed = () => { p.offset = 0; draw(); };
  const set = (k, v) => { p[k] = v; changed(); };

  function drawBar() {
    const range = p.from ? `${p.from}-${p.to}` : '';
    const presets = datePresets();
    if (range && !presets.some(([v]) => v === range)) presets.push([range, `${date(p.from - tz(p.from))} – ${date(p.to - 1 - tz(p.to))}`]);
    presets.push(['custom', 'Custom range…']);
    const extra = ['topic', 'ptype', 'rel'].filter(k => p[k]).length;
    const groups = (cfg.groups || ['list', 'account', 'topic', 'tag', 'month', 'year', 'ptype']).filter(g => !(cfg.user && g === 'account'));
    const more = h('div.filters.more', { hidden: !filtersOn },
      !cfg.noTopic && select('Topic', p.topic, [['', 'All topics'], ...(meta.info?.topics || []).map(t => [t, t]), ['-', 'Not identified']], v => set('topic', v)),
      !cfg.noTopic && select('Type', p.ptype, [['', 'All types'], ...Object.entries(PTYPE).filter(([k]) => k !== 'other')], v => set('ptype', v)),
      !cfg.user && select('Account is', p.rel, REL, v => set('rel', v)),
      cfg.charts !== false && h('button.ghost', { type: 'button', 'aria-pressed': String(chartsOn), onclick: () => { chartsOn = !chartsOn; drawBar(); drawCharts(); } }, chartsOn ? 'Hide charts' : 'Show charts'));
    fill(bar,
      h('div.filters', searchBox(p.q, 'Captions, accounts, titles', v => { p.q = v; p.offset = 0; drawBody(); }),
        select('Group by', p.group, groups.map(g => [g, GROUPS[g]]), g => { p.group = g; p.sort = ''; p.dir = ''; changed(); }),
        select('Dates', range, presets, v => {
          if (v === 'custom') return customRange();
          [p.from, p.to] = v ? v.split('-').map(Number) : ['', '']; changed();
        }),
        h('button.ghost', { type: 'button', 'aria-expanded': String(filtersOn), onclick: e => { filtersOn = more.hidden; more.hidden = !filtersOn; e.currentTarget.setAttribute('aria-expanded', String(filtersOn)); } }, icon('filter'), extra ? `More filters (${extra} on)` : 'More filters')), more);
  }
  function customRange() {
    const a = h('input', { type: 'date' }), b = h('input', { type: 'date' });
    bar.querySelector('form.custom')?.remove();
    bar.append(h('form.custom', { onsubmit: e => { e.preventDefault(); if (!a.value || !b.value) return; const x = bucketRange(a.value), y = bucketRange(b.value); p.from = Math.min(x[0], y[0]); p.to = Math.max(x[1], y[1]); changed(); } }, h('label.field', h('span', 'From'), a), h('label.field', h('span', 'To'), b), h('button.ghost', 'Apply')));
    a.focus();
  }
  function drawChips() {
    const on = [];
    const chip = (text, ...keys) => on.push(h('button.chip.x', { type: 'button', title: 'Remove this filter', onclick: () => { for (const k of keys) p[k] = ''; changed(); } }, text));
    if (p.user && !cfg.user) chip('@' + p.user, 'user');
    if (p.tag) chip('#' + p.tag, 'tag');
    if (p.topic) chip(p.topic === '-' ? 'Topic not identified' : p.topic, 'topic');
    if (p.title) chip(p.title, 'title');
    if (p.ptype) chip(PTYPE[p.ptype], 'ptype');
    if (p.rel) chip(REL.find(r => r[0] === p.rel)[1], 'rel');
    if (p.from) chip(`${date(p.from - tz(p.from))} – ${date(p.to - 1 - tz(p.to))}`, 'from', 'to');
    if (on.length > 1) on.push(h('button.linkish', { type: 'button', onclick: () => { for (const k of ['user', 'tag', 'topic', 'title', 'ptype', 'rel', 'from', 'to', 'q']) p[k] = ''; changed(); } }, 'Clear all'));
    fill(chips, on);
    chips.hidden = !on.length;
  }
  let seq = 0;
  async function drawCharts() {
    const mine = ++seq;
    if (!chartsOn) { charts.hidden = true; return; }
    charts.classList.add('busy');
    try {
      const s = await get('series', base());
      if (mine !== seq) return;
      charts.hidden = !s.points.length;
      const ser = [{ key: 'n', label: 'Count', color: C(1) }], pts = fillGaps(s.points, s.bucket);
      if (s.points.length) fill(charts,
        chartCard('Over time', `By ${s.bucket}. Select a column to zoom in.`, columns(pts, ser, { unit: 'entries', onpick: k => { [p.from, p.to] = bucketRange(k); changed(); } }), seriesTable(s.points, ser)),
        chartCard('Time of day', 'Weekday and hour, in this computer’s time zone.', heatmap(s.heat), heatTable(s.heat)));
    } catch { /* the list below reports the problem */ } finally { if (mine === seq) charts.classList.remove('busy'); }
  }
  function drawList() {
    const query = () => ({ ...base(), by: p.group });
    if (p.group !== 'list') {
      p.sort ||= ['month', 'year'].includes(p.group) ? 'key' : 'count';
      const pick = r => {
        // A step of its own, so Back returns to the grouped list. Embedded explorers change in place.
        const from = { ...p };
        if (p.group === 'account') p.user = r.key; else if (p.group === 'topic') p.topic = r.key; else if (p.group === 'tag') p.tag = r.key;
        else if (p.group === 'ptype') p.ptype = r.key === 'other' ? '' : r.key; else if (p.group === 'kind') p.kind = r.key; else if (p.group === 'title') p.title = r.key;
        else [p.from, p.to] = bucketRange(r.key);
        const next = ['topic', 'tag', 'kind'].includes(p.group) && !cfg.user ? 'account' : 'list';
        p.group = next; p.sort = ''; p.dir = ''; p.offset = 0;
        if (cfg.inline) { draw(); root.scrollIntoView({ block: 'start' }); return; }
        const to = { ...p };
        for (const k of Object.keys(p)) delete p[k];
        Object.assign(p, from);
        nav.go(nav.view(), to);
      };
      const name = r => p.group === 'account' ? '@' + r.key : p.group === 'tag' ? '#' + r.key : p.group === 'topic' ? (r.key === '-' ? 'Not identified' : r.key) : p.group === 'ptype' ? PTYPE[r.key] : p.group === 'kind' ? KIND[r.key] || r.key : ['month', 'year'].includes(p.group) ? bucketLabel(r.key) : r.key;
      const face = r => p.group === 'account' ? avatar(r.name || r.key) : icon(p.group === 'kind' ? KICON[r.key] || 'dot' : p.group === 'tag' ? 'tag' : ['month', 'year'].includes(p.group) ? 'date' : 'dot');
      const dates = r => !r.last ? '' : date(r.first) === date(r.last) ? date(r.last) : `${date(r.first)} to ${date(r.last)}`;
      const body = rows => h('div.prows', rows.map(r => h('div.prow', h('button.prow-main', { type: 'button', onclick: () => pick(r) }, face(r), h('span.prow-text', h('b', p.group === 'account' ? nameOf({ name: r.name, username: r.key }) : name(r)), h('span', [p.group === 'account' && r.name && '@' + r.key, p.group === 'account' && r.topic, !['account', 'title'].includes(p.group) && r.accounts > 1 && plural(r.accounts, 'account'), !['month', 'year'].includes(p.group) && dates(r)].filter(Boolean).join(' · '))), h('span.count', num(r.n))),
          p.group === 'account' && h('span.prow-side', h('button.ghost.small', { type: 'button', onclick: () => nav.person({ user: r.key }) }, 'Summary')))));
      const period = ['month', 'year'].includes(p.group), acc = p.group === 'account';
      const cols = [{ label: GROUPS[p.group], sort: 'key', asc: !period, cell: r => h('button.linkish', { type: 'button', onclick: () => pick(r) }, acc ? nameOf({ name: r.name, username: r.key }) : name(r)) }, acc && { label: 'Username', cell: r => r.name ? '@' + r.key : '' }, acc && !cfg.noTopic && { label: 'Topic (estimate)', cell: r => r.topic || h('span.muted', '–') },
        !acc && p.group !== 'title' && { label: 'Accounts', cls: 'num', cell: r => num(r.accounts) }, { label: 'Entries', sort: 'count', cls: 'num', cell: r => num(r.n) }, !period && { label: 'First', sort: 'first', cls: 'nowrap', cell: r => date(r.first) }, !period && { label: 'Last', sort: 'last', cls: 'nowrap', cell: r => date(r.last) },
        acc && { label: '', cls: 'end', cell: r => h('button.ghost.small', { type: 'button', onclick: () => nav.person({ user: r.key }) }, 'Summary') }].filter(Boolean);
      if (wide()) return fill(list, table({ api: 'group', params: p, query, cols, onrow: pick, emptyText: none(), exportName: 'group' }));
      const sorter = select('Sort by', `${p.sort}:${p.dir || 'desc'}`, [['count:desc', 'Most first'], ['count:asc', 'Fewest first'], ['last:desc', 'Latest'], ['first:asc', 'Oldest'], [['month', 'year'].includes(p.group) ? 'key:desc' : 'key:asc', ['month', 'year'].includes(p.group) ? 'Newest period' : 'Name']], v => { [p.sort, p.dir] = v.split(':'); p.offset = 0; drawList(); });
      return fill(list, h('div.list-head', sorter), table({ api: 'group', params: p, query, body, cols: [], emptyText: none(), exportName: 'group' }));
    }
    p.sort ||= 'ts';
    const view = p.view || (wide() ? 'table' : 'feed'), wall = view === 'wall';
    const head = h('div.list-head', tabs([['table', 'Table'], ['feed', 'List'], ...(cfg.noWall ? [] : [['wall', 'Posts']])], view, v => { p.view = v; p.offset = 0; drawList(); }),
      view !== 'table' && select('Sort by', `${p.sort}:${p.dir || 'desc'}`, [['ts:desc', 'Newest'], ['ts:asc', 'Oldest'], ['username:asc', 'Account']], v => { [p.sort, p.dir] = v.split(':'); p.offset = 0; drawList(); }));
    const many = kinds.length > 1 && !(p.kind && !p.kind.includes(','));
    const cols = [
      { label: 'When', sort: 'ts', cls: 'nowrap', cell: r => dateTime(r.ts) },
      !cfg.user && !cfg.noAccount && { label: 'Account', sort: 'username', asc: true, cell: accountCell },
      many && { label: 'Activity', sort: 'kind', cell: r => KIND[r.kind] || r.kind },
      { label: 'Details', cls: 'wide', cell: textCell },
      !cfg.noTopic && { label: 'Topic (estimate)', sort: 'topic', asc: true, cell: r => r.topic || h('span.muted', '–') },
      { label: '', cls: 'nowrap end', cell: (r, i, rows) => h('span.row-actions', h('button.ghost.small', { type: 'button', onclick: () => openPost(rows, i) }, r.url && r.ptype !== 'story' ? 'View' : 'Details'), r.url && extLink(r.url, 'Open ↗', 'a.button.ghost.small')) },
    ].filter(Boolean);
    const t = table({ api: 'events', params: p, query, cols, emptyText: none(), size: wall ? 9 : 40, onrow: (r, i, rows) => openPost(rows, i), exportName: 'events', body: wall ? (rows, off) => postWall(rows, off, () => drawList()) : view === 'table' ? null : feed });
    fill(list, head, t);
  }
  const none = () => ['user', 'topic', 'tag', 'ptype', 'rel', 'q', 'title', 'from'].some(k => p[k]) ? 'Nothing matches these filters.' : 'Your export has nothing of this kind.';
  const feed = rows => h('div', rows.map((r, i) => {
    const text = r.title || r.text || (r.extra?.Options ? r.extra.Options.join(' / ') : detailLine(r));
    return h('div.item', r.username && !cfg.user ? h('button.face-btn', { type: 'button', 'aria-label': `About @${r.username}`, onclick: () => nav.person({ user: r.username }) }, avatar(r.name || r.username)) : h('span.face-btn', icon(KICON[r.kind] || 'dot')),
      h('button.item-main', { type: 'button', onclick: () => openPost(rows, i) },
        h('span.item-top', r.username && !cfg.user && h('b', nameOf(r)), kinds.length > 1 && h('span', KIND[r.kind] || r.kind), r.topic && !cfg.noTopic && h('span', r.topic), r.ptype && r.ptype !== 'other' && h('span', PTYPE[r.ptype]), h('time', dateTime(r.ts))),
        text ? h('span.clamp', text) : h('span.muted', 'No caption')));
  }));
  function drawTabs() {
    if (kinds.length < 2) return;
    get('group', { ...base(), kind: kinds.join(','), by: 'kind', limit: 50 }).then(r => {
      const n = Object.fromEntries(r.rows.map(x => [x.key, x.n]));
      fill(kindTabs, tabs([['', 'All', r.sum], ...kinds.filter(k => n[k] || k === p.kind).map(k => [k, KIND[k], n[k] || 0])], p.kind && !p.kind.includes(',') ? p.kind : '', v => { p.kind = v; changed(); }));
    }).catch(() => {});
  }
  const drawBody = () => { drawTabs(); drawChips(); drawList(); if (cfg.charts !== false) drawCharts(); };
  const draw = () => { drawBar(); drawBody(); };
  add(root, [kindTabs, bar, chips, cfg.charts !== false && charts, list]);
  draw();
  return root;
}
// Local-seconds value -> offset to subtract to get real time, for display only.
const tz = lt => -new Date(lt * 1000).getTimezoneOffset() * 60;
