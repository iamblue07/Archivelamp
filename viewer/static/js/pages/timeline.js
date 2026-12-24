// Timeline: months, days, years, and the user's own uploads.
import { h, get, num, plural, date, icon, longDay, midDay, monthName, shiftDay, select, tabs, card, empty, KIND, KICON, btn } from '../util.js';
import { columns, chartCard, fillGaps, seriesTable, C } from '../charts.js';
import { table } from '../table.js';
import { nav, mediaEl, openMedia, openPost, photo } from '../media.js';
import { page, section, personLink, facts, patterns, go } from '../ui.js';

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
      ['Profile changes', d.changes.map(c => c.title).join(', ')], ['Places', d.places.join('; ')], ['Devices', d.devices.join(', ')]]))));
}
const join = els => els.length ? h('span', els.map((e, i) => [i > 0 && ', ', e])) : null;

export async function calendar(p) {
  const span = await get('month', { m: p.m || '2020-01' });
  if (!p.m && span.last < '1971') return page('Calendar', null, empty('No dated records in this export'));
  if (!p.m) return calendar(Object.assign(p, { m: span.last.slice(0, 7) }));
  const [y, m] = p.m.split('-').map(Number), n = new Date(Date.UTC(y, m, 0)).getUTCDate(), lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
  const shift = k => { const t = new Date(Date.UTC(y, m - 1 + k, 1)); return t.toISOString().slice(0, 7); }, to = v => nav.go('calendar', { m: v }, true);
  const top = Math.max(1, ...Object.values(span.days).map(d => d.messages + d.activity)), total = Object.values(span.days).reduce((s, d) => s + d.messages, 0);
  const years = [];
  for (let i = +span.last.slice(0, 4); i >= +span.first.slice(0, 4); i--) years.push([i, i]);
  return page(monthName(p.m), total ? `${plural(total, 'message')} this month. Stronger shading means more activity. Select a day to see its records.` : 'No messages this month. Select a day to see its records.',
    h('div.filters', btn(icon('left'), () => to(shift(-1))), btn(icon('right'), () => to(shift(1))),
      select('Month', m, Array.from({ length: 12 }, (_, i) => [i + 1, monthName(`2024-${i + 1}`).replace(/\s*2024\s*/, '')]), v => to(`${y}-${String(v).padStart(2, '0')}`)), select('Year', y, years, v => to(`${v}-${String(m).padStart(2, '0')}`))),
    h('div.cal', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => h('span.cal-head', d)), Array.from({ length: lead }, () => h('span')),
      Array.from({ length: n }, (_, i) => { const key = `${p.m}-${String(i + 1).padStart(2, '0')}`, d = span.days[key], v = d ? d.messages + d.activity : 0;
        return h('button.cal-day', { type: 'button', class: `c${v ? Math.max(1, Math.ceil(Math.sqrt(v / top) * 4)) : 0}`, 'aria-label': `${midDay(key)}: ${d ? `${d.messages} messages, ${d.activity} other actions, ${d.media_n} photos or videos` : 'nothing'}`, onclick: () => nav.go('day', { d: key }) }, h('b', i + 1), d && h('small', [d.messages && plural(d.messages, 'message'), !d.messages && d.activity && plural(d.activity, 'action'), d.media_n && plural(d.media_n, 'upload')].filter(Boolean).join(', '))); })));
}

export async function years() {
  const { rows } = await get('years');
  if (!rows.length) return page('By year', null, empty('No dated records in this export'));
  const range = y => ({ from: Date.UTC(+y, 0, 1) / 1000, to: Date.UTC(+y + 1, 0, 1) / 1000 }), some = (a, n) => a?.length ? a.slice(0, n).join('; ') + (a.length > n ? ` and ${num(a.length - n)} more` : '') : null;
  return page('By year', 'Followers are counted only if they still follow you.', h('div.grid2', rows.map(y => h('section.card', h('header', h('h2', y.year)), facts([
    y.messages && ['Messages', `${num(y.messages)}, ${num(y.sent)} by you`],
    y.top_chat && ['Most messages with', h('span', personLink(y.top_chat), h('span.muted', ` (${num(y.top_chat.n)})`))],
    y.likes && ['Liked posts', h('button.linkish', { type: 'button', onclick: () => nav.go('likes', { kind: 'like', ...range(y.year) }) }, num(y.likes))],
    y.top_account && ['Most liked account', h('span', personLink(y.top_account), h('span.muted', ` (${num(y.top_account.n)})`))],
    y.topic && ['Main topic', y.topic.topic], y.comments && ['Comments', num(y.comments)], y.saved && ['Saved', num(y.saved)], y.media_n && ['Photos and videos', num(y.media_n)],
    y.new_followers + y.new_following > 0 && ['New followers, following', `${num(y.new_followers)}, ${num(y.new_following)}`],
    ['New places', some(y.new_place, 6)], ['New devices', some(y.new_device, 4)], y.changes?.length > 0 && ['Profile changes', num(y.changes.length)]]), h('div.actions', go('Open calendar', 'calendar', { m: `${y.year}-01` }, 'ghost small')))))); 
}

export async function content(p) {
  p.sort ||= 'ts';
  const [head, ins] = await Promise.all([get('my_media', { limit: 1 }), get('insights')]);
  const list = table({ api: 'my_media', params: p, size: 48, query: () => ({ mkind: p.mkind }), cols: [], emptyText: 'No posts or stories here.',
    body: rows => h('div.gallery', rows.map((r, i) => h('button.shot', { type: 'button', onclick: () => openMedia(rows, i) }, mediaEl(r.uri, { thumb: true }), h('span.shot-meta', h('span', date(r.ts)), h('b', p.sort === 'reach' ? `${r.insights?.['Accounts reached'] ?? '–'} reached` : p.sort === 'impressions' ? `${r.insights?.Impressions ?? '–'} views` : p.sort === 'replies' ? `${r.insights?.Replies ?? '–'} replies` : r.likes != null ? `${num(r.likes)} likes` : ''))))) });
  const nice = { audience_insights: 'Your audience', content_interactions: 'Interactions', profiles_reached: 'Reach' }, ser = [{ key: 'n', label: 'Uploads', color: C(1) }];
  return page('Your posts', head.total ? `${plural(head.total, 'photo or video', 'photos and videos')} you uploaded as posts, stories and reels.` : 'This export has no photos or videos.',
    head.total > 0 && [tabs([['', 'All', head.total], ...head.kinds.map(k => [k.key, k.key[0].toUpperCase() + k.key.slice(1), k.n])], p.mkind || '', v => nav.go('content', { ...p, mkind: v, offset: 0 }, true)),
      h('div.filters', select('Sort by', p.sort, [['ts', 'Newest'], ['reach', 'Accounts reached'], ['impressions', 'Impressions'], ['likes', 'Likes'], ['replies', 'Replies']], v => { p.sort = v; list.reload(); })), list],
    Object.keys(ins).length > 0 && h('div.grid2', Object.entries(ins).map(([k, rows]) => card(nice[k], rows.find(r => r[0] === 'Date range')?.[1], h('dl.facts', rows.filter(r => r[0] !== 'Date range').map(([a, v]) => [h('dt', a), h('dd', v)]))))),
    head.total > 0 && patterns('Show uploads over time', () => chartCard('Uploads over time', 'By month.', columns(fillGaps(head.months, 'month'), ser, { height: 140 }), seriesTable(head.months, ser))));
}
