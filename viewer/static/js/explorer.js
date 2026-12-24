// One tool for every kind of activity: filter it, chart it, group it, open it.
import { h, add, fill, get, num, pct, part, date, dateTime, bucketLabel, bucketRange, select, searchBox, tabs, extLink, KIND, PTYPE, RELATION, AGES, KICON, avatar, nameOf, icon, plural, midDay, span } from './util.js';
import { DAYS, MONTHS } from './charts.js';
import { plot, plots, PERIODS, CYCLES } from './plot.js';
import { meta, rangePicker, rangeText } from './range.js';
import { table } from './table.js';
import { openPost, postWall, nav } from './media.js';
import { wide, figs } from './ui.js';

const REL = [['', 'Anyone'], ['following', 'Accounts I follow'], ['not_following', 'Accounts I don’t follow'], ['follower', 'Accounts that follow me'], ['mutual', 'We follow each other'], ['only_following', 'Only I follow'], ['only_follower', 'Only they follow'], ['stranger', 'No connection']];
const GROUPS = { list: 'Not grouped', account: 'Account', topic: 'Topic', tag: 'Hashtag', rel: 'Your connection', ...PERIODS, ...CYCLES, ptype: 'Post or reel', age: 'Age of the post', kind: 'Kind of activity', title: 'Title' };
const TIMES = new Set([...Object.keys(PERIODS), ...Object.keys(CYCLES)]);
const HOURS = Array.from({ length: 24 }, (_, i) => [i, `${String(i).padStart(2, '0')}:00 to ${String((i + 1) % 24).padStart(2, '0')}:00`]);
const KEYS = ['user', 'topic', 'tag', 'title', 'ptype', 'rel', 'age', 'wd', 'hr', 'from', 'to', 'q'], on = v => v != null && v !== '';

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
  const root = h('div.stack'), bar = h('div.stack.tight'), chips = h('div.chips'), charts = h('div', { hidden: true }), summary = h('div'), list = h('div'), kindTabs = h('div');
  const base = () => ({ kind: p.kind || kinds.join(','), user: cfg.user || p.user, topic: p.topic, tag: p.tag, ptype: p.ptype, rel: p.rel, age: p.age, wd: p.wd, hr: p.hr, q: p.q, title: p.title, from: p.from, to: p.to });
  let chartsOn = false, filtersOn = false;
  const changed = () => { p.offset = 0; draw(); };
  const set = (k, v) => { p[k] = v; changed(); };

  function drawBar() {
    const extra = ['topic', 'ptype', 'rel', 'age', 'wd', 'hr'].filter(k => on(p[k])).length;
    const groups = (cfg.groups || ['list', 'account', 'topic', 'tag', 'rel', ...Object.keys(PERIODS), ...Object.keys(CYCLES), 'ptype', 'age']).filter(g => !(cfg.user && g === 'account'));
    const more = h('div.filters.more', { hidden: !filtersOn },
      !cfg.noTopic && select('Topic', p.topic, [['', 'All topics'], ...(meta.info?.topics || []).map(t => [t, t]), ['-', 'Not identified']], v => set('topic', v)),
      !cfg.noTopic && select('Type', p.ptype, [['', 'All types'], ...Object.entries(PTYPE)], v => set('ptype', v)),
      !cfg.user && !cfg.noAccount && select('Account is', p.rel, REL, v => set('rel', v)),
      !cfg.noTopic && select('Age of the post', p.age, [['', 'Any age'], ...AGES.map((l, i) => [i, l])], v => set('age', v)),
      select('Weekday', p.wd, [['', 'Any day'], ...DAYS.map((l, i) => [i, l])], v => set('wd', v)),
      select('Hour', p.hr, [['', 'Any hour'], ...HOURS], v => set('hr', v)),
      cfg.charts !== false && h('button.ghost', { type: 'button', 'aria-pressed': String(chartsOn), onclick: () => { chartsOn = !chartsOn; drawBar(); drawCharts(); } }, chartsOn ? 'Hide charts' : 'Show charts'));
    fill(bar,
      h('div.filters', searchBox(p.q, 'Captions, accounts, titles', v => { p.q = v; p.offset = 0; drawBody(); }),
        select('Group by', p.group, groups.map(g => [g, GROUPS[g]]), g => { p.group = g; p.sort = ''; p.dir = ''; changed(); }),
        rangePicker(p.from, p.to, (a, b) => { p.from = a; p.to = b; changed(); }),
        h('button.ghost', { type: 'button', 'aria-expanded': String(filtersOn), onclick: e => { filtersOn = more.hidden; more.hidden = !filtersOn; e.currentTarget.setAttribute('aria-expanded', String(filtersOn)); } }, icon('filter'), extra ? `More filters (${extra} on)` : 'More filters')), more);
  }
  function drawChips() {
    const set = [];
    const chip = (text, ...keys) => set.push(h('button.chip.x', { type: 'button', title: 'Remove this filter', onclick: () => { for (const k of keys) p[k] = ''; changed(); } }, text));
    if (p.user && !cfg.user) chip('@' + p.user, 'user');
    if (p.tag) chip('#' + p.tag, 'tag');
    if (p.topic) chip(p.topic === '-' ? 'Topic not identified' : p.topic, 'topic');
    if (p.title) chip(p.title, 'title');
    if (p.ptype) chip(PTYPE[p.ptype], 'ptype');
    if (p.rel) chip(REL.find(r => r[0] === p.rel)[1], 'rel');
    if (on(p.age)) chip(`Post age: ${AGES[p.age].toLowerCase()}`, 'age');
    if (on(p.wd)) chip(DAYS[p.wd], 'wd');
    if (on(p.hr)) chip(HOURS[p.hr][1], 'hr');
    if (p.from) chip(rangeText(p.from, p.to), 'from', 'to');
    if (set.length > 1) set.push(h('button.linkish', { type: 'button', onclick: () => { for (const k of KEYS) p[k] = ''; changed(); } }, 'Clear all'));
    fill(chips, set);
    chips.hidden = !set.length;
  }
  function drawCharts() {
    charts.hidden = !chartsOn;
    if (!chartsOn) return fill(charts);
    const spec = { data: 'activity', ...base() }, zoom = { onrange: (a, b) => { p.from = a; p.to = b; changed(); } };
    fill(charts, plots(2, plot({ ...spec, by: 'auto', split: kinds.length > 1 && !p.kind ? 'kind' : '', title: 'Over time' }, zoom), plot({ ...spec, by: 'hour', split: 'weekday', type: 'matrix', title: 'Time of the week' }), !cfg.user && !cfg.noAccount && !p.user && plot({ ...spec, by: 'account', top: 12, title: 'Accounts' }), !cfg.noTopic && !p.topic && plot({ ...spec, by: 'topic', top: 12, title: 'Topics' })));
  }
  let seq = 0;
  async function drawSummary() {
    if (cfg.summary === false) return;
    const mine = ++seq;
    try {
      const f = await get('event_figures', base());
      if (mine !== seq) return;
      summary.hidden = !f.days;
      if (!f.days) return;
      const day = k => h('button.linkish', { type: 'button', onclick: () => nav.go('day', { d: k }) }, midDay(k)), of = (a, b) => b ? pct(a / b) : null;
      fill(summary, figs([
        ['Entries', num(f.n)], f.accounts > 1 && ['Different accounts', num(f.accounts)], ['Active days', num(f.days), `of ${num(f.span)}`], ['Average per active day', num(Math.round(f.n / f.days * 10) / 10)], f.busiest_n > 1 && ['Busiest day', day(f.busiest), plural(f.busiest_n, 'entry', 'entries')],
        ['Most active', `${DAYS[f.weekday.k]}, ${String(f.hour.k).padStart(2, '0')}:00`], f.streak > 2 && ['Most days in a row', num(f.streak), `until ${midDay(f.streak_end)}`], f.pause > 13 && ['Longest pause', span(f.pause), `until ${midDay(f.pause_end)}`], f.last30 + f.before30 > 0 && ['Last 30 days', num(f.last30), `${num(f.before30)} in the 30 before`],
        f.known > 0 && !cfg.user && !p.rel && ['From accounts you follow', of(f.followed, f.known)], f.dated > 4 && ['Typical age of the post', span(f.age / 86400), `${of(f.fresh, f.dated)} under a day old`], f.reels + f.posts > 0 && !p.ptype && ['Reels', of(f.reels, f.reels + f.posts), `${num(f.reels)} reels, ${num(f.posts)} posts`]]));
    } catch { summary.hidden = true; }
  }
  function drawList() {
    const query = () => ({ ...base(), by: p.group });
    if (p.group !== 'list') {
      p.sort ||= TIMES.has(p.group) ? 'key' : 'count';
      if (p.sort === 'key' && p.group in CYCLES) p.dir ||= 'asc';
      const pick = r => {
        // A step of its own, so Back returns to the grouped list. Embedded explorers change in place.
        const from = { ...p };
        if (p.group === 'account') p.user = r.key; else if (p.group === 'topic') p.topic = r.key; else if (p.group === 'tag') p.tag = r.key;
        else if (p.group === 'ptype') p.ptype = r.key; else if (p.group === 'kind') p.kind = r.key; else if (p.group === 'title') p.title = r.key;
        else if (p.group === 'rel') p.rel = { following: 'only_following', follower: 'only_follower' }[r.key] || r.key; else if (p.group === 'age') p.age = r.key; else if (p.group === 'weekday') p.wd = r.key; else if (p.group === 'hour') p.hr = r.key;
        else if (p.group in PERIODS) [p.from, p.to] = bucketRange(r.key, p.group); else return;
        const next = ['topic', 'tag', 'kind'].includes(p.group) && !cfg.user ? 'account' : 'list';
        p.group = next; p.sort = ''; p.dir = ''; p.offset = 0;
        if (cfg.inline) { draw(); root.scrollIntoView({ block: 'start' }); return; }
        const to = { ...p };
        for (const k of Object.keys(p)) delete p[k];
        Object.assign(p, from);
        nav.go(nav.view(), to);
      };
      const name = r => p.group === 'account' ? '@' + r.key : p.group === 'tag' ? '#' + r.key : p.group === 'topic' ? (r.key === '-' ? 'Not identified' : r.key) : p.group === 'ptype' ? PTYPE[r.key] : p.group === 'kind' ? KIND[r.key] || r.key : p.group === 'rel' ? RELATION[r.key] : p.group === 'age' ? AGES[r.key] : p.group === 'weekday' ? DAYS[r.key] : p.group === 'hour' ? HOURS[r.key][1] : p.group === 'yearmonth' ? MONTHS[r.key - 1] : p.group === 'week' ? `Week of ${bucketLabel(r.key)}` : p.group in PERIODS ? bucketLabel(r.key) : String(r.key);
      const face = r => p.group === 'account' ? avatar(r.name || r.key) : icon(p.group === 'kind' ? KICON[r.key] || 'dot' : p.group === 'tag' ? 'tag' : TIMES.has(p.group) ? 'date' : 'dot');
      const dates = r => !r.last ? '' : date(r.first) === date(r.last) ? date(r.last) : `${date(r.first)} to ${date(r.last)}`;
      const body = rows => h('div.prows', rows.map(r => h('div.prow', h('button.prow-main', { type: 'button', onclick: () => pick(r) }, face(r), h('span.prow-text', h('b', p.group === 'account' ? nameOf({ name: r.name, username: r.key }) : name(r)), h('span', [p.group === 'account' && r.name && '@' + r.key, p.group === 'account' && r.topic, !['account', 'title'].includes(p.group) && r.accounts > 1 && plural(r.accounts, 'account'), !TIMES.has(p.group) && dates(r)].filter(Boolean).join(' · '))), h('span.count', num(r.n))),
          p.group === 'account' && h('span.prow-side', h('button.ghost.small', { type: 'button', onclick: () => nav.person({ user: r.key }) }, 'Summary')))));
      const period = TIMES.has(p.group), acc = p.group === 'account';
      const cols = [{ label: GROUPS[p.group], sort: 'key', asc: !period, cell: r => h('button.linkish', { type: 'button', onclick: () => pick(r) }, acc ? nameOf({ name: r.name, username: r.key }) : name(r)) }, acc && { label: 'Username', cell: r => r.name ? '@' + r.key : '' }, acc && !cfg.noTopic && { label: 'Topic (estimate)', cell: r => r.topic || h('span.muted', '–') },
        !acc && p.group !== 'title' && { label: 'Accounts', cls: 'num', cell: r => num(r.accounts) }, { label: 'Entries', sort: 'count', cls: 'num', cell: r => num(r.n) }, { label: 'Part', cls: 'num', cell: (r, i, rows, all) => all.sum ? part(r.n / all.sum) : '' }, !period && { label: 'First', sort: 'first', cls: 'nowrap', cell: r => date(r.first) }, !period && { label: 'Last', sort: 'last', cls: 'nowrap', cell: r => date(r.last) },
        acc && { label: '', cls: 'end', cell: r => h('button.ghost.small', { type: 'button', onclick: () => nav.person({ user: r.key }) }, 'Summary') }].filter(Boolean);
      if (wide()) return fill(list, table({ api: 'group', params: p, query, cols, onrow: pick, emptyText: none(), exportName: 'group' }));
      const sorter = select('Sort by', `${p.sort}:${p.dir || 'desc'}`, [['count:desc', 'Most first'], ['count:asc', 'Fewest first'], ['last:desc', 'Latest'], ['first:asc', 'Oldest'], [p.group in PERIODS ? 'key:desc' : 'key:asc', p.group in PERIODS ? 'Newest period' : TIMES.has(p.group) ? 'In order' : 'Name']], v => { [p.sort, p.dir] = v.split(':'); p.offset = 0; drawList(); });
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
      !cfg.noTopic && { label: 'Age of the post', off: true, cls: 'nowrap', cell: r => r.posted ? span(Math.max(0, r.ts - r.posted) / 86400) : '–' }, !cfg.noTopic && { label: 'Posted', off: true, cls: 'nowrap', cell: r => r.posted ? date(r.posted) : '–' }, !cfg.noTopic && { label: 'Type', off: true, cell: r => PTYPE[r.ptype] || '–' },
      !cfg.noTopic && { label: 'Hashtags', off: true, cell: r => (r.tags || []).slice(0, 8).map(t => '#' + t).join(' ') }, !cfg.user && !cfg.noAccount && { label: 'Your connection', off: true, cell: r => r.username ? RELATION[r.following ? r.follower ? 'mutual' : 'following' : r.follower ? 'follower' : 'stranger'] : '–' },
      { label: '', cls: 'nowrap end', cell: (r, i, rows) => h('span.row-actions', h('button.ghost.small', { type: 'button', onclick: () => openPost(rows, i) }, r.url && r.ptype !== 'story' ? 'View' : 'Details'), r.url && extLink(r.url, 'Open ↗', 'a.button.ghost.small')) },
    ].filter(Boolean);
    const t = table({ api: 'events', params: p, query, cols, emptyText: none(), size: wall ? 9 : 40, onrow: (r, i, rows) => openPost(rows, i), exportName: 'events', body: wall ? (rows, off) => postWall(rows, off, () => drawList()) : view === 'table' ? null : feed });
    fill(list, head, t);
  }
  const none = () => KEYS.some(k => on(p[k])) ? 'Nothing matches these filters.' : 'Your export has nothing of this kind.';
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
  const drawBody = () => { drawTabs(); drawChips(); drawSummary(); drawList(); if (cfg.charts !== false) drawCharts(); };
  const draw = () => { drawBar(); drawBody(); };
  add(root, [kindTabs, bar, chips, summary, cfg.charts !== false && charts, list]);
  draw();
  return root;
}
