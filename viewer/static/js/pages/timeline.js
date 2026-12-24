// Timeline: months, days, years, and the user's own uploads.
import { h, get, num, pct, part, plural, date, duration, icon, longDay, midDay, monthName, shiftDay, bucketLabel, bucketRange, span as timeSpan, wall, select, tabs, card, empty, KIND, KICON, btn } from '../util.js';
import { DAYS } from '../charts.js';
import { plot, plots, PERIODS } from '../plot.js';
import { rangePicker } from '../range.js';
import { table } from '../table.js';
import { nav, mediaEl, openMedia, openPost, photo } from '../media.js';
import { page, section, personLink, facts, figs, grid, count, patterns, go } from '../ui.js';

const doing = r => KIND[r.kind] === undefined ? r.kind : { like: 'Liked a post', comment_like: 'Liked a comment', story_like: 'Liked a story', saved: 'Saved a post', comment: 'Commented', poll: 'Voted in a poll', search: 'Searched for', link: 'Opened a link', quiz: 'Answered a quiz', question: 'Answered a question', slider: 'Used an emoji slider', repost: 'Reposted' }[r.kind] || KIND[r.kind];

export async function day(p) {
  const [d, other] = await Promise.all([get('day', { d: p.d }), get('on_this_day', { md: p.d.slice(5) }).catch(() => ({ years: [] }))]), n = d.chats.reduce((s, c) => s + c.n, 0), k = d.kinds;
  const did = [n && plural(n, 'message'), k.like && plural(k.like, 'like'), k.story_like && plural(k.story_like, 'story like'), k.saved && `${num(k.saved)} saved`, k.comment && plural(k.comment, 'comment'), d.media.length && plural(d.media.length, 'photo or video', 'photos and videos')].filter(Boolean);
  const same = other.years.filter(y => y.date !== p.d);
  return page(longDay(p.d), did.length ? did.join(', ') + '.' : 'Nothing on record for this day.',
    h('div.actions', btn([icon('left'), 'Day before'], () => nav.go('day', { d: shiftDay(p.d, -1) }, true)), btn(['Day after', icon('right')], () => nav.go('day', { d: shiftDay(p.d, 1) }, true)), go('Whole month', 'calendar', { m: p.d.slice(0, 7) }),
      same.length > 0 && h('span.muted', 'Same date in ', same.map((y, i) => [i > 0 && ', ', h('button.linkish', { type: 'button', onclick: () => nav.go('day', { d: y.date }) }, y.date.slice(0, 4))]))),
    d.chats.length > 0 && section('Conversations', null, h('div.records', d.chats.map(c => h('button.record', { type: 'button', onclick: () => nav.go('messages', { thread: c.thread, around: c.first_id }) }, h('span', h('b', c.name), ` ${plural(c.n, 'message')}`), (c.lines || []).map(l => h('p', h('span.muted', l.mine ? 'You: ' : `${l.sender}: `), l.text)))))),
    d.events.length > 0 && section('Activity', null, h('div.card.mini-feed', d.events.map((r, i) => h('button', { type: 'button', onclick: () => openPost(d.events, i) }, icon(KICON[r.kind] || 'dot'), h('span.clamp1', `${doing(r)} `, r.username ? '@' + r.username : '', r.title || r.text ? `: ${r.title || r.text}` : ''))))),
    d.media.length > 0 && section('Photos and videos', null, h('div.day-media', d.media.slice(0, 60).map((m, i) => h('button', { type: 'button', 'aria-label': 'Open', onclick: () => openMedia(d.media, i) }, photo(m.uri))))),
    d.follows.length + d.changes.length + d.places.length + d.devices.length > 0 && section('Account', null, h('div.card', facts([
      ['Followed you', join(d.follows.filter(f => f.rel === 'follower').map(personLink))], ['You followed', join(d.follows.filter(f => f.rel !== 'follower').map(personLink))],
      ['Profile changes', d.changes.map(c => c.title).join(', ')], ['Places', d.places.join('; ')], ['Devices', d.devices.join(', ')]]))),
    did.length > 0 && patterns('Show the hours', () => { const [from, to] = bucketRange(p.d); return plots(2, n > 0 && plot({ data: 'messages', from, to, by: 'hour', split: 'side', title: 'Messages' }), d.events.length > 0 && plot({ data: 'activity', from, to, by: 'hour', split: 'kind', title: 'Other activity' })); }));
}
const join = els => els.length ? h('span', els.map((e, i) => [i > 0 && ', ', e])) : null;

const MEASURES = { '': ['Everything', d => d.messages + d.activity], messages: ['Messages', d => d.messages], activity: ['Likes and other actions', d => d.activity], media: ['Photos and videos', d => d.media_n] };
export async function calendar(p) {
  const span = await get('month', { m: p.m || '2020-01' });
  if (!p.m && span.last < '1971') return page('Calendar', null, empty('No dated records in this export'));
  if (!p.m) return calendar(Object.assign(p, { m: span.last.slice(0, 7) }));
  const [y, m] = p.m.split('-').map(Number), n = new Date(Date.UTC(y, m, 0)).getUTCDate(), lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const shift = k => { const t = new Date(Date.UTC(y, m - 1 + k, 1)); return t.toISOString().slice(0, 7); }, to = v => nav.go('calendar', { ...p, m: v }, true);
  const size = MEASURES[p.shade]?.[1] || MEASURES[''][1], list = Object.entries(span.days), sum = f => list.reduce((s, [, d]) => s + f(d), 0);
  const top = Math.max(1, ...list.map(([, d]) => size(d))), total = sum(d => d.messages), busy = [...list].sort((a, b) => size(b[1]) - size(a[1]))[0];
  const years = [];
  for (let i = +span.last.slice(0, 4); i >= +span.first.slice(0, 4); i--) years.push([i, i]);
  return page(monthName(p.m), total ? `${plural(total, 'message')} this month. Stronger shading means more activity. Select a day to see its records.` : 'No messages this month. Select a day to see its records.',
    h('div.filters', btn(icon('left'), () => to(shift(-1))), btn(icon('right'), () => to(shift(1))),
      select('Month', m, Array.from({ length: 12 }, (_, i) => [i + 1, monthName(`2024-${i + 1}`).replace(/\s*2024\s*/, '')]), v => to(`${y}-${String(v).padStart(2, '0')}`)), select('Year', y, years, v => to(`${v}-${String(m).padStart(2, '0')}`)), select('Shading shows', p.shade, Object.entries(MEASURES).map(([k, [l]]) => [k, l]), v => nav.go('calendar', { ...p, shade: v }, true))),
    list.length > 0 && figs([['Active days', num(list.length), `of ${n}`], ['Messages', num(total)], ['Likes and other actions', num(sum(d => d.activity))], ['Photos and videos', num(sum(d => d.media_n))], busy && ['Busiest day', h('button.linkish', { type: 'button', onclick: () => nav.go('day', { d: busy[0] }) }, midDay(busy[0])), num(size(busy[1]))]]),
    h('div.cal', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => h('span.cal-head', d)), Array.from({ length: lead }, () => h('span')),
      Array.from({ length: n }, (_, i) => { const key = `${p.m}-${String(i + 1).padStart(2, '0')}`, d = span.days[key], v = d ? size(d) : 0;
        return h('button.cal-day', { type: 'button', class: `c${v ? Math.max(1, Math.ceil(Math.sqrt(v / top) * 4)) : 0}`, 'aria-label': `${midDay(key)}: ${d ? `${d.messages} messages, ${d.activity} other actions, ${d.media_n} photos or videos` : 'nothing'}`, onclick: () => nav.go('day', { d: key }) }, h('b', i + 1), d && h('small', [d.messages && plural(d.messages, 'message'), !d.messages && d.activity && plural(d.activity, 'action'), d.media_n && plural(d.media_n, 'upload')].filter(Boolean).join(', '))); })),
    patterns(`Show all of ${y}`, () => { const [from, to] = bucketRange(String(y)); return plots(1, plot({ data: 'messages', from, to, by: 'day', type: 'calendar', title: `Messages in ${y}` }), plot({ data: 'activity', from, to, by: 'day', type: 'calendar', title: `Likes and other activity in ${y}` })); }));
}

export async function years() {
  const { rows } = await get('years');
  if (!rows.length) return page('By year', null, empty('No dated records in this export'));
  const range = y => { const [from, to] = bucketRange(y); return { from, to }; }, some = (a, n) => a?.length ? a.slice(0, n).join('; ') + (a.length > n ? ` and ${num(a.length - n)} more` : '') : null;
  return page('By year', 'Followers are counted only if they still follow you.', h('div.grid2', rows.map(y => h('section.card', h('header', h('h2', y.year)), facts([
    y.messages && ['Messages', `${num(y.messages)}, ${num(y.sent)} by you`],
    y.top_chat && ['Most messages with', h('span', personLink(y.top_chat), h('span.muted', ` (${num(y.top_chat.n)})`))],
    y.likes && ['Liked posts', h('button.linkish', { type: 'button', onclick: () => nav.go('likes', { kind: 'like', ...range(y.year) }) }, num(y.likes))],
    y.top_account && ['Most liked account', h('span', personLink(y.top_account), h('span.muted', ` (${num(y.top_account.n)})`))],
    y.topic && ['Main topic', y.topic.topic], y.comments && ['Comments', num(y.comments)], y.saved && ['Saved', num(y.saved)], y.media_n && ['Photos and videos', num(y.media_n)],
    y.new_followers + y.new_following > 0 && ['New followers, following', `${num(y.new_followers)}, ${num(y.new_following)}`],
    ['New places', some(y.new_place, 6)], ['New devices', some(y.new_device, 4)], y.changes?.length > 0 && ['Profile changes', num(y.changes.length)]]), h('div.actions', go('Month by month', 'months', { year: y.year }, 'ghost small'), go('Open calendar', 'calendar', { m: `${y.year}-01` }, 'ghost small')))))); 
}

// ---------------------------------------------------------- month by month
const TOTALS = [['Written', 'sent', 'messages', { side: 'me' }], ['Received', 'received', 'messages', { side: 'them' }], ['Conversations', 'chats'], ['Likes', 'likes', 'likes', { kind: 'like' }], ['Stories liked', 'story_likes', 'likes', { kind: 'story_like' }], ['Comments liked', 'comment_likes', 'likes', { kind: 'comment_like' }], ['Comments', 'comments', 'replies', { kind: 'comment' }], ['Saved', 'saved', 'saved', { kind: 'saved' }], ['Not interested', 'hidden', 'feedback', { kind: 'not_interested' }], ['New followers', 'followers', 'follow', { list: 'followers' }], ['Followed', 'following', 'follow', { list: 'following' }], ['Uploads', 'uploads', 'content'], ['Sessions', 'sessions'], ['Time in sessions', 'minutes', null, null, m => duration(m * 60)], ['Active days', 'days'], ['Company reports', 'reports', 'tracking']];
export async function months(p) {
  p.step ||= 'month';
  const all = (await get('periods', { step: p.step })).rows, years = [...new Set(all.map(r => r.k.slice(0, 4)))], rows = all.filter(r => !p.year || r.k.startsWith(p.year)), again = x => nav.go('months', { ...p, ...x }, true);
  if (!all.length) return page('Month by month', null, empty('No dated records in this export'));
  const used = TOTALS.filter(([, k]) => rows.some(r => r[k])), sum = k => rows.reduce((s, r) => s + (r[k] || 0), 0);
  return page('Month by month', 'All totals side by side. Select a number to see the records, or a heading to sort. Followers are counted only if they still follow you.',
    h('div.filters', select('One row per', p.step, Object.entries(PERIODS), v => again({ step: v })), p.step !== 'year' && select('Year', p.year, [['', 'All years'], ...years.map(y => [y, y])], v => again({ year: v }))),
    figs([[`${PERIODS[p.step]}s with records`, num(rows.length)], ...[['Messages written', 'sent'], ['Liked posts', 'likes'], ['Sessions', 'sessions']].map(([l, k]) => sum(k) > 0 && [`${l}, average`, num(Math.round(sum(k) / rows.length)), `per ${p.step}`])]),
    grid([{ label: PERIODS[p.step], cls: 'nowrap', val: r => r.k, cell: r => p.step === 'week' || p.step === 'day' ? midDay(r.k) : bucketLabel(r.k) }, ...used.map(([label, k, view, extra, show = num]) => ({ label, cls: 'num', val: r => r[k] || 0, cell: r => !r[k] ? h('span.muted', '0') : !view ? show(r[k]) : h('button.linkish', { type: 'button', onclick: () => { const [from, to] = bucketRange(r.k, p.step); nav.go(view, { ...extra, from, to, ...(view === 'messages' ? { searchAll: true } : view === 'follow' || view === 'content' ? {} : { group: 'list' }) }); } }, show(r[k])) }))], rows, null, { csv: `totals-by-${p.step}`, size: 60 }),
    patterns('Show charts', () => { const [from, to] = p.year ? bucketRange(p.year) : ['', '']; return plots(2, plot({ data: 'messages', from, to, by: p.step, split: 'side', title: 'Messages' }), plot({ data: 'activity', from, to, by: p.step, split: 'kind', title: 'Activity' }), plot({ data: 'sessions', from, to, by: p.step, measure: 'minutes', title: 'Minutes in sessions' }), plot({ data: 'follows', from, to, by: p.step, split: 'rel', title: 'New followers and following' })); }));
}

// ---------------------------------------------------------- habits, firsts
export async function habits(p) {
  const r = await get('habits', { from: p.from, to: p.to }), s = r.sessions, bar = h('div.filters', rangePicker(p.from, p.to, (from, to) => nav.go('habits', { from, to }, true)));
  if (!s.n) return page('Habits', null, bar, empty('No activity in this period'));
  const table = (label, rows, name) => { const all = rows.reduce((t, x) => t + x.sessions, 0) || 1; return grid([{ label, cls: 'nowrap', val: x => x.k, cell: x => name(x.k) }, count('Sessions', 'sessions'), { label: 'Part', cls: 'num', val: x => x.sessions, cell: x => part(x.sessions / all) }, count('Minutes', 'minutes', m => num(Math.round(m))), count('Messages written', 'sent'), count('Received', 'received'), count('Likes', 'likes'), count('Not interested', 'hidden'), count('Other', 'other'), { label: 'Your reply time', cls: 'num', val: x => x.reply, cell: x => x.reply == null ? '–' : duration(x.reply) }], rows, null, { csv: `habits-by-${label.toLowerCase()}` }); };
  const during = (list, f) => pct(list.filter(f).reduce((t, x) => t + x.sessions, 0) / s.n);
  return page('Habits', 'Worked out from the times of your messages, likes and other actions. A session is a stretch without a pause of half an hour. Time spent only looking is not in the export, so real use is longer.', bar,
    figs([['Sessions', num(s.n), `${num(Math.round(s.n / s.days * 10) / 10)} per active day`], ['Active days', num(s.days), `${pct(s.days / r.span)} of ${num(r.span)}`], ['Time in sessions', duration(s.secs)], s.median && ['Typical session', duration(s.median), 'with more than one action'], ['With a single action', pct(s.single / s.n)], ['Actions per session', num(Math.round(s.actions * 10) / 10)],
      ['Most days in a row', num(r.streak), `until ${midDay(r.streak_end)}`], r.run > 1 && ['Days in a row at the end', num(r.run)], r.pause > 0 && ['Longest pause', timeSpan(r.pause), `until ${midDay(r.pause_end)}`], ['Between midnight and six', during(r.hours, x => x.k < 6)], ['On weekends', during(r.weekdays, x => x.k > 4)]]),
    section('Days of the week', null, table('Weekday', r.weekdays, k => DAYS[k])), section('Hours', null, table('Hour', r.hours, k => `${String(k).padStart(2, '0')}:00`)),
    section('Longest sessions', null, grid([{ label: 'Started', cls: 'nowrap', val: x => x.lt, cell: x => `${wall(x.lt)}, ${new Date(x.lt * 1000).toISOString().slice(11, 16)}` }, count('Length', 'secs', duration), count('Actions', 'n')], r.longest, x => nav.go('day', { d: x.day }))),
    patterns('Show charts', () => plots(2, plot({ data: 'sessions', from: p.from, to: p.to, by: 'auto', title: 'Sessions' }), plot({ data: 'sessions', from: p.from, to: p.to, by: 'auto', measure: 'minutes', title: 'Minutes in sessions' }), plot({ data: 'sessions', from: p.from, to: p.to, by: 'hour', split: 'weekday', type: 'matrix', title: 'Time of the week' }), plot({ data: 'sessions', from: p.from, to: p.to, by: 'sitting', title: 'Lengths of sessions' }))));
}

export async function firsts() {
  const { rows } = await get('firsts'), groups = [...new Set(rows.map(r => r.group))];
  if (!rows.length) return page('Firsts and records', null, empty('No dated records in this export'));
  return page('Firsts and records', 'Only what is still in the export counts. Select a row to go there.', groups.map(g => section(g, null, grid([{ label: '', cls: 'wide', val: r => r.what, cell: r => r.what }, { label: 'Date', cls: 'nowrap', val: r => r.lt, cell: r => wall(r.lt) }, { label: 'Details', cls: 'wide', cell: r => r.text }], rows.filter(r => r.group === g), r => nav.go(r.view, { ...r.params })))));
}

// --------------------------------------------------------------- your posts
const INSIGHT = { reach: 'Accounts reached', impressions: 'Impressions', replies: 'Replies', visits: 'Profile visits', shares: 'Shares' };
const kindName = k => k.replace(/^./, c => c.toUpperCase());
export async function content(p) {
  p.sort ||= 'ts'; p.look ||= 'photos';
  const range = { from: p.from, to: p.to }, [head, ins] = await Promise.all([get('my_media', { limit: 1 }), get('insights')]), again = x => nav.go('content', { ...p, offset: 0, ...x }, true);
  const value = (r, k) => k === 'likes' ? (r.likes != null ? num(r.likes) : r.insights?.Likes) : r.insights?.[INSIGHT[k]], mark = r => p.sort in INSIGHT ? `${INSIGHT[p.sort]}: ${value(r, p.sort) ?? '–'}` : r.likes != null ? `${num(r.likes)} likes` : '';
  const query = () => ({ mkind: p.mkind, ...range }), list = p.look === 'table'
    ? table({ api: 'my_media', params: p, size: 48, query, exportName: null, emptyText: 'No posts or stories here.', onrow: r => openMedia([r], 0), cols: [{ label: 'Date', sort: 'ts', cls: 'nowrap', cell: r => date(r.ts) }, { label: 'Kind', sort: 'kind', asc: true, cell: r => kindName(r.kind) }, { label: 'Caption', cls: 'wide', cell: r => h('div.clamp', r.title) }, ...Object.entries(INSIGHT).map(([k, label]) => ({ label, sort: k, cls: 'num', cell: r => value(r, k) ?? '–' })), { label: 'Likes', sort: 'likes', cls: 'num', cell: r => value(r, 'likes') ?? '–' }] })
    : table({ api: 'my_media', params: p, size: 48, query, cols: [], emptyText: 'No posts or stories here.', body: rows => h('div.gallery', rows.map((r, i) => h('button.shot', { type: 'button', onclick: () => openMedia(rows, i) }, mediaEl(r.uri, { thumb: true }), h('span.shot-meta', h('span', date(r.ts)), h('b', mark(r)))))) });
  const nice = { audience_insights: 'Your audience', content_interactions: 'Interactions', profiles_reached: 'Reach' }, some = k => head.stats?.some(r => r[k]);
  return page('Your posts', head.total ? `${plural(head.total, 'photo or video', 'photos and videos')} you uploaded as posts, stories and reels.` : 'This export has no photos or videos.',
    head.total > 0 && [section('By kind', some('reach') ? 'Reach and impressions are typical values. Instagram adds them only to some uploads.' : null, grid([{ label: 'Kind', val: r => r.kind, cell: r => h('button.linkish', { type: 'button', onclick: () => again({ mkind: r.kind }) }, kindName(r.kind)) }, count('Uploads', 'n'), { label: 'First', cls: 'nowrap', val: r => r.first, cell: r => date(r.first) }, { label: 'Last', cls: 'nowrap', val: r => r.last, cell: r => date(r.last) }, some('reach') && count('Accounts reached', 'reach'), some('reach_max') && count('Most reached', 'reach_max'), some('impressions') && count('Impressions', 'impressions'), some('replies') && count('Replies', 'replies'), some('visits') && count('Profile visits', 'visits'), some('shares') && count('Shares', 'shares'), some('likes') && count('Likes', 'likes')], head.stats, null, { csv: 'uploads-by-kind' })),
      h('div.stack.tight', tabs([['', 'All', head.kinds.reduce((s, k) => s + k.n, 0)], ...head.kinds.map(k => [k.key, kindName(k.key), k.n])], p.mkind || '', v => again({ mkind: v })),
        h('div.filters', select('Sort by', p.sort, [['ts', 'Date'], ...Object.entries(INSIGHT), ['likes', 'Likes'], ['kind', 'Kind']], v => { p.sort = v; list.reload(); }), rangePicker(p.from, p.to, (from, to) => again({ from, to })), select('Show as', p.look, [['photos', 'Pictures'], ['table', 'Table']], v => again({ look: v }))), list)],
    Object.keys(ins).length > 0 && h('div.grid2', Object.entries(ins).map(([k, rows]) => card(nice[k], rows.find(r => r[0] === 'Date range')?.[1], h('dl.facts', rows.filter(r => r[0] !== 'Date range').map(([a, v]) => [h('dt', a), h('dd', v)]))))),
    head.total > 0 && patterns('Show charts', () => plots(2, plot({ data: 'uploads', by: 'month', split: 'utype', title: 'Uploads over time' }), some('reach') && plot({ data: 'uploads', by: 'quarter', measure: 'reach', type: 'lines', title: 'Accounts reached by a typical upload' }), plot({ data: 'uploads', by: 'hour', title: 'Hour of the uploads' }), plot({ data: 'uploads', by: 'weekday', split: 'utype', title: 'Day of the uploads' }))));
}
