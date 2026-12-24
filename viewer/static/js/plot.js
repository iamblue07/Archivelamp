// One chart from start to finish: asks Python for the numbers, draws them, and adds the table, the menu and the way to the records behind it.
// A spec says what to show: {data, measure, by, split, …filters} for Python, and {type, trans, mean} for the drawing.
import { h, fill, get, num, compact, duration, empty, toast, saveCsv, saveFile, bucketRange, btn, icon, KIND, MKIND, PTYPE, RELATION, LISTS } from './util.js';
import { TYPES, COLORS, color, legend, picture, xName, hideTip, DAYS } from './charts.js';
import { nav } from './media.js';
import { meta } from './range.js';

const VIEW = new Set(['type', 'trans', 'mean', 'title', 'sub', 'known']);   // known: leave out what has no topic
export const OTHER = '\u0001';
export const PERIODS = { day: 'Day', week: 'Week', month: 'Month', quarter: 'Quarter', year: 'Year' };
export const CYCLES = { hour: 'Hour of the day', weekday: 'Day of the week', monthday: 'Day of the month', yearmonth: 'Month of the year' };
export const DRAW = { columns: 'Columns', grouped: 'Columns side by side', lines: 'Lines', area: 'Areas', bars: 'Bars', matrix: 'Shaded table', calendar: 'Calendar', tiles: 'Tiles', panels: 'Small charts', dots: 'Dots' };
export const TRANS = { '': 'As counted', running: 'Running total', smooth: 'Moving average', share: 'Share of the total', change: 'Change from the one before' };
const WORDS = { side: { me: 'You', them: 'Others' }, size: { direct: 'One to one', group: 'Groups' }, kind: KIND, mkind: MKIND, ptype: PTYPE, rel: RELATION, list: LISTS, topic: { '-': 'Not identified' } };
const FIXED = { side: { me: 0, them: 1 }, rel: { mutual: 0, following: 1, follower: 2, stranger: COLORS }, list: { follower: 0, following: 1 }, size: { direct: 0, group: 1 }, kind: { like: 0, comment_like: 1, story_like: 2, not_interested: 3, saved: 4, comment: 5 } };
const cap = t => String(t).replace(/^./, c => c.toUpperCase());
export const nameKey = (shown, k, label) => k === OTHER ? label || 'Other' : WORDS[shown]?.[k] ?? (shown === 'utype' ? cap(k) : null) ?? label ?? (shown === 'account' ? '@' + k : shown === 'weekday' ? DAYS[k] : String(k));

// Which drawings make sense for a question.
export function typesFor(spec, info) {
  const over = spec.by in PERIODS || spec.by in CYCLES || spec.by === 'auto' || info?.ordered, two = !!spec.split, adds = info?.adds ?? true;
  if (spec.measure2) return ['dots'];
  return [...(over ? ['columns', ...(two ? ['grouped'] : []), 'lines', ...(two && adds ? ['area'] : [])] : []), 'bars', ...(!over && adds ? ['tiles'] : []), ...(spec.by === 'day' && adds ? ['calendar'] : []), ...(two ? ['matrix', 'panels'] : [])];
}
const seriesRoom = { matrix: 16, panels: 12, tiles: 7, calendar: 7 };
function toQuery(spec) {
  const q = Object.fromEntries(Object.entries(spec).filter(([k, v]) => !VIEW.has(k) && v !== '' && v != null));
  if (q.split && !q.splits && !q.skeys) q.splits = seriesRoom[spec.type] || 6;
  return q;
}
// Python answers one question at a time. Charts that have left the screen give up their place in the queue.
let line = Promise.resolve();
export function answer(spec, wanted = () => true) {
  const q = toQuery(spec), id = JSON.stringify(Object.entries(q).sort()), store = meta.charts;
  if (store.has(id)) return store.get(id);
  const job = line.then(() => {
    if (store.has(id)) return store.get(id);
    if (!wanted()) return null;
    const p = get('chart', q);
    store.set(id, p);
    p.catch(() => store.delete(id));
    return p;
  });
  line = job.catch(() => {});
  return job;
}

// --------------------------------------------------------- numbers to a chart
const round = v => v == null ? '–' : num(Math.abs(v) < 10 ? Math.round(v * 100) / 100 : Math.abs(v) < 1000 ? Math.round(v * 10) / 10 : Math.round(v));
const format = unit => unit === '%' ? v => v == null ? '–' : `${round(v)}%` : unit === 'min' ? v => v == null ? '–' : duration(v * 60) : unit === 'days' ? v => v == null ? '–' : `${round(v)} ${v === 1 ? 'day' : 'days'}` : round;
function paint(r, taken, type) {
  // Shades suit filled shapes; thin lines need colours that differ more.
  const ordinal = !(type === 'lines' && r.s.length <= COLORS) && (r.split in PERIODS || r.split in CYCLES || ['age', 'length', 'wait', 'sitting'].includes(r.split)), n = r.s.length, fixed = FIXED[r.sshown];
  return r.s.map((s, i) => {
    if (n === 1) return color(0);
    if (s.k === OTHER) return color(COLORS);
    if (fixed && s.k in fixed) return color(fixed[s.k]);
    if (ordinal) return n > COLORS ? `color-mix(in oklab, var(--q7) ${Math.round((i + 1) / n * 100)}%, var(--q2))` : `var(--q${Math.round(2 + i / Math.max(1, n - 1) * 5)})`;
    // A group keeps its colour while filters change.
    if (!taken.has(s.k)) { const used = new Set(r.s.map(x => fixed?.[x.k] ?? taken.get(x.k))); let c = 0; while (used.has(c)) c++; taken.set(s.k, c); }
    return color(taken.get(s.k));
  });
}
const SMOOTH = { day: 7, week: 4, month: 3, quarter: 4, year: 3 };
const without = (r, xs, ss) => ({ ...r, x: xs.map(i => r.x[i]), s: ss.map(j => r.s[j]), v: ss.map(j => xs.map(i => r.v[j][i])), ...(r.v2 ? { v2: ss.map(j => xs.map(i => r.v2[j][i])) } : {}) });
export function shape(r, spec, off = new Set(), taken = new Map()) {
  // The rest would set the scale in small charts and shaded tables, and hide every difference between the others.
  const rest = ['matrix', 'panels'].includes(spec.type) && r.s.length > 2, all_ = n => Array.from({ length: n }, (_, i) => i), known = k => !spec.known || k !== '-', fixed_ = FIXED[r.sshown];
  const series = all_(r.s.length).filter(j => known(r.s[j].k) && !(rest && r.s[j].k === OTHER));
  if (fixed_) series.sort((a, b) => (fixed_[r.s[a].k] ?? 99) - (fixed_[r.s[b].k] ?? 99));
  r = without(r, all_(r.x.length).filter(i => known(r.x[i].k)), series);
  const paints = paint(r, taken, spec.type), keep = r.s.map((s, i) => i).filter(i => !off.has(r.s[i].k)), total = r.total || 0;
  const all = r.s.map((s, i) => ({ k: s.k, label: r.split ? nameKey(r.sshown, s.k, s.label) : r.measure, color: paints[i] }));
  const d = {
    x: r.x.map(x => ({ k: x.k, label: r.by in PERIODS || r.by in CYCLES ? null : nameKey(r.xshown, x.k, x.label) })), s: keep.map(i => all[i]), v: keep.map(i => r.v[i]), all, period: r.by in PERIODS || r.by in CYCLES ? r.by : null,
    name: r.measure, adds: r.adds, fmt: format(r.unit), tick: (v, short) => r.unit === '%' ? `${num(v)}%` : compact(v, short), whole: !r.unit && r.adds, percent: r.unit === '%',
  };
  if (r.v2) { d.v2 = keep.map(i => r.v2[i]); d.name2 = r.measure2; }
  const pctOf = (v, sum) => v == null || !sum ? null : Math.round(v / sum * 1000) / 10, percent = () => { d.fmt = format('%'); d.tick = v => `${num(v)}%`; d.whole = false; d.percent = true; };
  if (spec.trans === 'running' && r.adds) { d.v = d.v.map(row => { let t = 0; return row.map(v => t += v ?? 0); }); if (!r.split && !d.period && total) { d.v = d.v.map(row => row.map(v => pctOf(v, total))); percent(); d.name = `Part of all (${r.measure.toLowerCase()})`; } else d.name = `${r.measure} so far`; }
  if (spec.trans === 'share' && r.adds) {
    const sums = d.x.map((_, i) => r.split ? d.v.reduce((s, row) => s + (row[i] ?? 0), 0) : total);
    d.v = d.v.map(row => row.map((v, i) => pctOf(v, sums[i]))); d.name = `Part of ${r.measure.toLowerCase()}`; percent();
  }
  if (spec.trans === 'smooth' && d.period) { const w = SMOOTH[r.by] || 3; d.v = d.v.map(row => row.map((_, i) => { const part = row.slice(Math.max(0, i - w + 1), i + 1).filter(v => v != null); return part.length ? part.reduce((a, b) => a + b, 0) / part.length : null; })); d.name = `${r.measure}, average of ${w}`; d.whole = false; }
  if (spec.trans === 'change' && (d.period || r.ordered)) { d.v = d.v.map(row => row.map((v, i) => i && v != null && row[i - 1] != null ? v - row[i - 1] : null)); d.name = `${r.measure}, change`; d.adds = d.percent = false; }
  return d;
}
const draw = (d, type, o) => type === 'grouped' ? TYPES.columns(d, { ...o, mode: 'grouped' }) : type === 'area' ? TYPES.lines(d, { ...o, mode: 'area' }) : TYPES[type](d, o);

// -------------------------------------------------------- records behind a mark
const FOLLOW_LIST = { mutual: 'mutual', following: 'not_back', follower: 'fans', stranger: 'liked_strangers' };
const FILTER = { chat: 'thread', side: 'side', sender: 'sender', mkind: 'mkind', size: 'size', owner: 'owner', kind: 'kind', account: 'user', topic: 'topic', tag: 'tag', ptype: 'ptype', age: 'age', title: 'title', rel: 'rel', weekday: 'wd', hour: 'hr', utype: 'mkind', device: 'q', place: 'q', ip: 'q', type: 'type', company: 'title', list: 'list' };
const READS = { messages: ['chat', 'side', 'sender', 'mkind', 'size', 'owner'], reactions: ['chat'], replies: ['chat'], activity: ['kind', 'account', 'topic', 'tag', 'ptype', 'age', 'title', 'rel'], follows: ['rel', 'topic', 'mutual'], accounts: ['account', 'topic', 'rel'], uploads: ['utype'], logins: ['device', 'place', 'ip', 'type'], companies: ['company'], sessions: [] };
const leads = (data, dim) => dim in PERIODS || dim === 'auto' || (['weekday', 'hour'].includes(dim) && ['messages', 'activity'].includes(data)) || READS[data].includes(dim);
export function openRecords(spec, r, x, s) {
  const p = {}, picked = [[r.by, x], [r.split, s]].filter(([dim, item]) => dim && item && item.k !== OTHER);
  for (const f of ['from', 'to', 'thread', 'side', 'mkind', 'size', 'q', 'kind', 'user', 'topic', 'tag', 'rel', 'ptype', 'age', 'list', 'wd', 'hr']) if (spec[f] != null && spec[f] !== '') p[f] = spec[f];
  if (spec.utype) p.mkind = spec.utype;
  let connection = null, any = false;
  for (const [dim, { k }] of picked) {
    if (!leads(spec.data, dim)) continue;
    any = true;
    if (dim in PERIODS) { const [a, b] = bucketRange(k, dim); p.from = Math.max(a, p.from || 0); p.to = Math.min(b, p.to || Infinity); }
    else if (dim === 'mutual' || (dim === 'rel' && spec.data === 'accounts')) connection = k;
    else if (dim === 'rel' && spec.data === 'follows') p.list = k;
    else if (dim === 'rel') p.rel = { following: 'only_following', follower: 'only_follower' }[k] || k;
    else p[FILTER[dim]] = k;
  }
  if (!any) return;
  const day = picked.find(([dim]) => dim === 'day')?.[1].k, month = p.from ? new Date(p.from * 1000).toISOString().slice(0, 7) : null;
  switch (spec.data) {
    case 'messages': return nav.go('messages', { ...p, searchAll: !p.thread });
    case 'activity': return nav.go('explore', { ...p, group: 'list' });
    case 'accounts': return p.user ? nav.person({ user: p.user }) : nav.go('follow', { list: connection ? FOLLOW_LIST[connection] : 'all', topic: p.topic, sort: 'engaged' });
    case 'follows': { const l = p.list || 'follower'; return nav.go('follow', { list: { follower: 'followers', following: 'following' }[l] || `rel:${l}`, from: p.from, to: p.to, topic: p.topic, rel: connection && ({ following: 'only_following', follower: 'only_follower' }[connection] || connection) }); }
    case 'uploads': return nav.go('content', p);
    case 'logins': return nav.go('security', p);
    case 'companies': return nav.go('tracking', { title: p.title });
    default: return p.thread && !month ? nav.person({ thread: p.thread }) : p.thread ? nav.go('messages', { thread: p.thread, from: p.from, to: p.to }) : day ? nav.go('day', { d: day }) : month && nav.go('calendar', { m: month });
  }
}

// ----------------------------------------------------------------- the card
const twin = d => ({
  head: [d.period ? 'Period' : 'Name', ...(d.v2 ? [d.name, d.name2] : d.s.length > 1 ? [...d.s.map(s => s.label), ...(d.adds ? ['Total'] : [])] : [d.name])],
  rows: d.x.map((_, i) => [xName(d, i), ...(d.v2 ? [d.v[0][i], d.v2[0][i]] : [...d.v.map(r => r[i]), ...(d.s.length > 1 && d.adds ? [d.v.reduce((s, r) => s + (r[i] ?? 0), 0)] : [])])]),
});
function table(d) {
  const t = twin(d), rows = d.period && d.x.length > 12 ? [...t.rows].reverse() : t.rows;
  return h('div.mini-table', h('table', h('thead', h('tr', t.head.map((c, i) => h('th', { class: i ? 'num' : '' }, c)))), h('tbody', rows.slice(0, 500).map(r => h('tr', r.map((c, i) => h('td', { class: i ? 'num' : '' }, i ? d.fmt(c) : c)))))), rows.length > 500 && h('p.muted.pad', `First 500 of ${num(rows.length)} rows. “Save as CSV” has all of them.`));
}
// A line of figures about what is on screen.
function numbers(d, r, plain) {
  if (!plain) return null;
  const all = d.x.map((_, i) => d.v.reduce((s, row) => row[i] == null ? s : (s ?? 0) + row[i], null)), have = all.map((v, i) => [v, i]).filter(([v]) => v != null);
  if (!have.length || d.v2 || (d.s.length > 1 && !d.adds)) return null;
  const by = [...have].sort((a, b) => b[0] - a[0]), low = by.findLast(([v]) => v > 0) || by.at(-1), sum = have.reduce((s, [v]) => s + v, 0), mid = by[by.length >> 1][0], at = ([v, i]) => `${d.fmt(v)} (${xName(d, i)})`;
  return h('dl.figs', [[r.adds ? 'Total' : 'Overall', format(r.unit)(r.total)], ['Records', num(r.rows)], [d.period ? 'Average per period' : 'Average', d.fmt(sum / have.length)], ['Middle value', d.fmt(mid)], ['Highest', at(by[0])], ['Lowest above zero', low[0] > 0 && low !== by[0] && at(low)], [d.period ? 'Periods with records' : 'Groups shown', num(have.filter(([v]) => v).length)]].filter(f => f[1]).map(([k, v]) => h('div', h('dt', k), h('dd', v))));
}
export const board = [];                          // charts the user kept, until the app is closed
export const sameSpec = (a, b) => JSON.stringify(Object.entries(a).filter(([, v]) => v !== '' && v != null).sort()) === JSON.stringify(Object.entries(b).filter(([, v]) => v !== '' && v != null).sort());

// About how many pixels a chart will take, to fill the columns evenly before anything is drawn.
const guess = s => 120 + (s.type === 'panels' ? 130 * (s.splits || 12) / 2 : s.type === 'matrix' ? (s.split === 'weekday' ? 200 : 420) : ['tiles', 'dots'].includes(s.type) ? 340 : (s.type === 'bars' || !(s.by in PERIODS || s.by in CYCLES || s.by === 'auto' || s.type)) && !['age', 'length', 'wait', 'sitting'].includes(s.by) ? 27 * (s.top || 12) : 250);
// Puts charts in columns, always adding to the shortest one. Calendars get the full width.
export function plots(cols, ...list) {
  const n = innerWidth < 900 ? 1 : +cols, root = h('div.stack');
  let open = null;
  for (const p of list.flat().filter(Boolean)) {
    if (p.classList.contains('full')) { root.append(p); open = null; continue; }
    if (!open) { open = Array.from({ length: n }, () => ({ el: h('div.stack'), tall: 0 })); root.append(h('div.plots', { class: `cols${n}` }, open.map(c => c.el))); }
    const c = open.reduce((a, b) => b.tall < a.tall ? b : a);
    c.el.append(p);
    c.tall += p.tall;
  }
  return root;
}
// opts: {height, big, caption(r), figures: false to leave out the figures below, onrange(from, to), onanswer(r), tools: extra buttons, onempty()}
export function plot(first, opts = {}) {
  let spec = { ...first }, r = null, d = null, asTable = false, seq = 0, seen = false;
  const off = new Set(), taken = new Map(), title = h('h2'), sub = h('p'), key = h('div'), body = h('div.plot-body'), foot = h('div.plot-foot'), extra = h('div');
  const menu = h('details.menu', h('summary', { 'aria-label': 'More' }, icon('more')), h('div.menu-list'));
  const tableBtn = h('button.ghost.small', { type: 'button', 'aria-pressed': 'false', onclick: () => { asTable = !asTable; show(); } }, 'Table');
  const root = h('section.card.plot', { class: spec.type === 'calendar' ? 'full' : '' }, h('header.with-btn', h('div', title, sub), h('div.plot-tools', tableBtn, menu)), key, body, foot, extra);
  const act = (label, run) => h('button', { type: 'button', onclick: async () => { menu.open = false; try { await run(); } catch (e) { toast(e.message); } } }, label);
  const caption = () => spec.title || (r && (opts.caption?.(r) || r.measure)) || 'Chart';
  const plain = () => [caption(), [opts.sub ?? spec.sub].filter(Boolean).join(' ')];
  function drawMenu() {
    const kept = board.findIndex(b => sameSpec(b, spec));
    fill(menu.lastChild, !opts.big && act('Change this chart', () => nav.go('builder', { spec: { ...spec } })), act(kept < 0 ? 'Keep this chart' : 'Stop keeping it', () => { if (kept < 0) board.push({ ...spec, title: caption() }); else board.splice(kept, 1); toast(kept < 0 ? 'Added to “Kept charts” until you close the app.' : 'Removed from “Kept charts”.'); drawMenu(); opts.onkeep?.(); }),
      act('Save numbers as CSV', () => { const t = twin(d); saveCsv(caption(), t.head, t.rows); }), act('Save as picture', async () => { if (asTable) { asTable = false; show(); await new Promise(ok => setTimeout(ok, 250)); } saveFile(`${caption()}.png`, await picture(body, caption(), d.s.length > 1 && spec.type !== 'panels' && spec.type !== 'matrix' ? d.s : [])); }), opts.tools?.(act));
  }
  menu.addEventListener('toggle', () => { if (menu.open) drawMenu(); });
  menu.addEventListener('focusout', e => { if (!menu.contains(e.relatedTarget)) menu.open = false; });
  function show() {
    hideTip();
    d = shape(r, spec, off, taken);
    fill(title, caption());
    fill(sub, plain()[1]);
    sub.hidden = !sub.textContent;
    tableBtn.textContent = asTable ? 'Chart' : 'Table';
    tableBtn.setAttribute('aria-pressed', String(asTable));
    const types = typesFor(spec, r), type = types.includes(spec.type) ? spec.type : types[0];
    const none = !r.rows || !d.x.length || !r.s.length;
    fill(key, !none && d.all.length > 1 && !['matrix', 'panels', 'tiles'].includes(type) && legend(d.all, off, k => { off.has(k) ? off.delete(k) : off.size < d.all.length - 1 && off.add(k); show(); }));
    const pick = leads(spec.data, r.by) || (type !== 'columns' && r.split && leads(spec.data, r.split)) ? (x, s) => openRecords(spec, r, x, s) : null;
    fill(body, none ? empty('Nothing to show', 'There are no records of this kind in the chosen period.') : asTable ? table(d) : draw(d, type, { height: opts.height, onpick: pick, mean: spec.mean, onrange: opts.onrange && ((a, b) => opts.onrange(bucketRange(a, r.by)[0], bucketRange(b, r.by)[1])) }));
    body.style.setProperty('min-height', '0');
    fill(foot, !none && [r.left > 0 && !d.period && `${num(r.left)} more not shown. `, opts.big && r.note]);
    foot.hidden = !foot.textContent;
    fill(extra, opts.big && !none && opts.figures !== false && numbers(d, r, !spec.trans));
  }
  async function load() {
    const mine = ++seq;
    root.classList.add('busy');
    try {
      const got = await answer(spec, () => (opts.big || root.isConnected) && mine === seq);
      if (mine !== seq || !got) { if (!got) seen = false; return; }
      r = got;
      opts.onanswer?.(r);
      if (!r.rows && opts.onempty) return opts.onempty();
      show();
    } catch (e) { if (mine === seq) fill(body, empty('This chart could not be made', e.message)); }
    finally { if (mine === seq) root.classList.remove('busy'); }
  }
  root.update = next => { spec = { ...next }; off.clear(); fill(title, caption()); return load(); };
  root.redraw = next => { spec = { ...next }; if (r) show(); };
  fill(title, caption());
  fill(sub, plain()[1]);
  body.style.setProperty('min-height', (opts.height || 240) + 'px');
  root.tall = guess(spec);
  if (opts.big) load();
  else {
    // Only charts that come near the screen are worked out.
    new IntersectionObserver(es => { if (es.some(e => e.isIntersecting) && !seen) { seen = true; load(); } }, { rootMargin: '400px' }).observe(root);
  }
  return root;
}
