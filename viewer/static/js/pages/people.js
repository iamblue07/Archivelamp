// People: follower lists, how much contact there is, and what changed between two exports.
import { h, fill, get, num, pct, part, plural, date, select, searchBox, tabs, badge, empty, filePicker, span, ask, saveCsv, midDay, bucketLabel, bucketRange, btn, LISTS, RELATION } from '../util.js';
import { nav } from '../media.js';
import { table } from '../table.js';
import { meta, rangePicker } from '../range.js';
import { plot, plots, PERIODS } from '../plot.js';
import { readZip } from '../zip.js';
import { page, people as rowsOf, instagram, patterns, openPerson, personLink, section, grid, wide, figs, count } from '../ui.js';

const MAIN = [['not_back', 'Don’t follow you back'], ['fans', 'You don’t follow back'], ['mutual', 'Follow each other'], ['followers', 'All followers'], ['following', 'All following']];
const MORE = [
  ['liked_strangers', 'Liked, not followed'], ['silent', 'Followed, never interacted'], ...Object.entries(LISTS).filter(([k]) => !['follower', 'following'].includes(k)).map(([k, l]) => [`rel:${k}`, l]),
  ['all', 'Every account in your export'],
];
const history = r => [r.likes && plural(r.likes, 'like'), r.story_likes && plural(r.story_likes, 'story like'), r.comments && plural(r.comments, 'comment'), r.messages && plural(r.messages, 'message')].filter(Boolean).join(', ') || 'no likes, comments or messages from you';

export async function follow(p) {
  const counts = await get('people_counts');
  p.list ||= 'not_back'; p.sort ||= p.list === 'liked_strangers' || p.list === 'all' ? 'engaged' : 'since';
  const main = MAIN.find(m => m[0] === p.list), more = MORE.filter(m => counts[m[0]]);
  const pick = list => nav.go('follow', { list }, true);
  const c = (label, sort) => ({ label, sort, cls: 'num', cell: r => r[sort] ? num(r[sort]) : h('span.muted', '0') });
  const holder = h('div');
  let rows;
  const drawRows = () => { rows = table({
    api: 'people', params: p, query: () => ({ list: p.list, q: p.q, topic: p.topic, contact: p.contact, rel: p.rel, from: p.from, to: p.to }), exportName: 'people', emptyText: 'Nobody here.', size: 40, onrow: openPerson,
    body: (p.view || (wide() ? 'table' : 'list')) === 'table' ? null : rs => rowsOf(rs, r => `${r.since ? `${p.list === 'fans' || p.list === 'followers' ? 'Follows you' : 'Since'} ${p.list === 'fans' || p.list === 'followers' ? 'since ' : ''}${date(r.since)} · ` : ''}${history(r)}`, r => [!main && r.follower ? badge('Follows you') : null, instagram(r.username)]),
    cols: [{ label: 'Account', sort: 'username', asc: true, cell: r => '@' + r.username }, { label: 'Name', cell: r => r.name }, { label: 'Since', sort: 'since', cls: 'nowrap', cell: r => date(r.since) }, { label: 'Topic (estimate)', sort: 'topic', asc: true, cell: r => r.topic || '–' }, c('Posts liked', 'likes'), c('Stories liked', 'story_likes'), c('Messages', 'messages'), c('Interactions', 'engaged'), { label: 'Last activity', sort: 'last', cls: 'nowrap', cell: r => date(r.last) },
      { label: 'Your connection', off: true, cell: r => RELATION[r.following ? r.follower ? 'mutual' : 'following' : r.follower ? 'follower' : 'stranger'] }, ...[['Comments', 'comments'], ['Comments liked', 'comment_likes'], ['Saved', 'saves'], ['Viewed', 'views'], ['Sent to others', 'shares'], ['Marked not interested', 'hidden'], ['Ads seen', 'ads']].map(([l, k]) => ({ ...c(l, k), off: true })), { label: 'First activity', sort: 'first', off: true, cls: 'nowrap', cell: r => date(r.first) }],
  }); fill(holder, rows); };
  drawRows();
  const base = list => ({ not_back: counts.following, fans: counts.followers, mutual: counts.following }[list]);
  const has = counts.followers || counts.following;
  return page('Followers and following', has ? `You follow ${num(counts.following)}, and ${num(counts.followers)} follow you.` : 'This export has no follower lists. When you request one, include “Followers and following”.',
    h('div.list-head', tabs(MAIN.filter(m => counts[m[0]]).map(([id, label]) => [id, label, counts[id]]), p.list, pick),
      more.length > 0 && select('Other lists', main ? '' : p.list, [['', 'Choose a list…'], ...more.map(([id, l]) => [id, `${l} (${num(counts[id])})`])], v => v && pick(v))),
    has && figs([['Follow you back', counts.following && pct(counts.mutual / counts.following), `${num(counts.mutual)} of ${num(counts.following)}`], ['You follow back', counts.followers && pct(counts.mutual / counts.followers), `${num(counts.mutual)} of ${num(counts.followers)}`], ['Followers per account you follow', counts.following && num(Math.round(counts.followers / counts.following * 100) / 100)], ['Followed, never interacted', num(counts.silent), counts.following && pct(counts.silent / counts.following)], ['Liked, not followed', num(counts.liked_strangers), 'three interactions or more'], base(p.list) && ['This list', num(counts[p.list]), `${pct(counts[p.list] / base(p.list))} of ${p.list === 'fans' ? 'your followers' : 'the accounts you follow'}`]]),
    h('div.filters', searchBox(p.q, 'Username or name', v => { p.q = v; rows.reload(); }),
      select('Sort by', p.sort, [['since', 'Newest'], ['engaged', 'Most interaction'], ['likes', 'Most likes from you'], ['messages', 'Most messages'], ['last', 'Latest activity'], ['username', 'Username']], v => { p.sort = v; p.dir = v === 'username' ? 'asc' : ''; rows.reload(); }),
      select('Topic', p.topic, [['', 'Any'], ...meta.info.topics.map(t => [t, t]), ['-', 'Not identified']], v => { p.topic = v; rows.reload(); }),
      select('Contact', p.contact, [['', 'Any'], ['none', 'No interaction'], ['any', 'Any interaction'], ['little', '1 to 5'], ['some', '6 to 20'], ['often', '21 to 100'], ['most', 'More than 100']], v => { p.contact = v; rows.reload(); }),
      p.list.startsWith('rel:') && select('Connection', p.rel, [['', 'Any'], ['mutual', RELATION.mutual], ['only_following', RELATION.following], ['only_follower', RELATION.follower], ['stranger', RELATION.stranger]], v => { p.rel = v; rows.reload(); }),
      rangePicker(p.from, p.to, (a, b) => nav.go('follow', { ...p, from: a, to: b, offset: 0 }, true)),
      select('Show as', p.view || (wide() ? 'table' : 'list'), [['table', 'Table'], ['list', 'List']], v => { p.view = v; drawRows(); })),
    holder,
    has && patterns('Show charts', () => plots(2, plot({ data: 'follows', by: 'month', split: 'rel', type: 'lines', trans: 'running', title: 'Followers and following added up', sub: 'Only people who are still there.' }), plot({ data: 'follows', by: 'month', split: 'rel', title: 'New followers and following' }))));
}

// ------------------------------------------------------------ over the years
export async function since(p) {
  p.step ||= 'year';
  const r = await get('follow_history', { step: p.step }), both = r.you_first + r.they_first + r.same, list = (l, k, n) => n ? h('button.linkish', { type: 'button', onclick: () => { const [from, to] = bucketRange(k, p.step); nav.go('follow', { list: l, from, to }); } }, num(n)) : h('span.muted', '0');
  if (!r.rows.length) return page('Over the years', null, empty('No dated follower lists in this export'));
  return page('Over the years', 'When the people on your lists were added. Anyone who left since then is missing from the export.',
    figs([['You followed first', both && pct(r.you_first / both), `${num(r.you_first)} of ${num(both)} people you both follow`], ['They followed first', both && pct(r.they_first / both), `${num(r.they_first)} of ${num(both)}`], r.you_wait != null && ['Until they followed back', span(r.you_wait / 86400) , 'typical wait after you followed'], r.they_wait != null && ['Until you followed back', span(r.they_wait / 86400), 'typical wait after they followed'], r.best_day_n > 1 && ['Most new followers in a day', num(r.best_day_n), midDay(r.best_day)], ['Follow each other', num(r.mutual)]]),
    h('div.filters', select('Show by', p.step, Object.entries(PERIODS).filter(([k]) => k !== 'day'), v => nav.go('since', { step: v }, true))),
    grid([{ label: PERIODS[p.step], val: x => x.k, cell: x => bucketLabel(x.k) }, { label: 'New followers', cls: 'num', val: x => x.followers, cell: x => list('followers', x.k, x.followers) }, { label: 'You follow them too', cls: 'num', val: x => x.followers ? x.you_too / x.followers : null, cell: x => x.followers ? pct(x.you_too / x.followers) : '–' }, { label: 'You followed', cls: 'num', val: x => x.following, cell: x => list('following', x.k, x.following) }, { label: 'They follow you too', cls: 'num', val: x => x.following ? x.they_too / x.following : null, cell: x => x.following ? pct(x.they_too / x.following) : '–' }, count('Followed, never interacted', 'silent'), count('Followers by then', 'all_followers'), count('Following by then', 'all_following')], r.rows, null, { csv: 'followers-over-time', size: 60 }),
    patterns('Show charts', () => plots(2, plot({ data: 'follows', by: 'year', split: 'rel', type: 'grouped', title: 'New followers and following' }), plot({ data: 'follows', by: 'year', list: 'follower', split: 'mutual', title: 'Your connection with new followers' }), plot({ data: 'follows', by: 'hour', split: 'rel', title: 'Hour people followed' }), plot({ data: 'follows', by: 'yearmonth', split: 'rel', title: 'Month of the year' }))));
}

// ----------------------------------------------------------------- groups
const BY = { rel: 'Connection', topic: 'Topic (estimate)', contact: 'How much contact', year: 'Year you followed, or they did', last: 'Year of the last activity' };
const CONTACT = [['none', 'No interaction'], ['little', '1 to 5 interactions'], ['some', '6 to 20 interactions'], ['often', '21 to 100 interactions'], ['most', 'More than 100 interactions']];
export async function peoplegroups(p) {
  p.by ||= 'rel'; p.scope ||= p.by === 'rel' ? 'all' : 'connected';
  const { rows } = await get('people_groups', { by: p.by, scope: p.scope }), all = rows.reduce((s, r) => s + r.n, 0) || 1, set = x => nav.go('peoplegroups', { ...p, ...x }, true);
  const name = r => p.by === 'rel' ? RELATION[r.key] : p.by === 'contact' ? CONTACT[r.key][1] : r.key === '-' ? 'Not identified' : r.key;
  const scoped = { following: 'following', follower: 'followers', mutual: 'mutual', connected: 'all', all: 'all' }[p.scope];
  const open = r => p.by === 'rel' ? nav.go('follow', { list: { mutual: 'mutual', following: 'not_back', follower: 'fans', stranger: 'all' }[r.key], sort: 'engaged' }) : p.by === 'topic' ? nav.go('follow', { list: scoped, topic: r.key, sort: 'engaged' }) : p.by === 'contact' ? nav.go('follow', { list: scoped, contact: CONTACT[r.key][0], sort: 'engaged' }) : p.by === 'year' ? nav.go('follow', { list: scoped, from: bucketRange(r.key)[0], to: bucketRange(r.key)[1] }) : null;
  return page('Groups', 'Accounts put together, with everything you did there. Interactions are likes, comments, saves, poll answers and messages.',
    h('div.filters', select('Group by', p.by, Object.entries(BY), v => set({ by: v, scope: '' })), select('Accounts', p.scope, [['connected', 'Followers and following'], ['following', 'You follow'], ['follower', 'Followers'], ['mutual', 'You follow each other'], ['all', 'Every account in the export']], v => set({ scope: v }))),
    rows.length ? grid([{ label: BY[p.by], val: r => p.by === 'contact' ? r.key : name(r), cell: r => p.by === 'last' ? name(r) : h('button.linkish', { type: 'button', onclick: () => open(r) }, name(r)) }, { label: 'Accounts', cls: 'num', val: r => r.n, cell: r => num(r.n) }, { label: 'Part', cls: 'num', val: r => r.n / all, cell: r => part(r.n / all) }, { label: 'With interaction', cls: 'num', val: r => r.active / r.n, cell: r => pct(r.active / r.n) }, p.by !== 'rel' && count('Follow each other', 'mutual'), count('Posts liked', 'likes'), count('Stories liked', 'story_likes'), count('Comments', 'comments'), count('Messages', 'messages'), count('Saved', 'saves'), count('Sent to others', 'shares'), count('Viewed', 'views'), count('Not interested', 'hidden'),
      { label: 'Likes per account', cls: 'num', val: r => r.likes / r.n, cell: r => num(Math.round(r.likes / r.n * 10) / 10) }, { label: 'Last activity', cls: 'nowrap', val: r => r.last, cell: r => date(r.last) }], rows, p.by === 'last' ? null : open, { csv: `accounts-by-${p.by}`, size: 60 }) : empty('No accounts to group'));
}

// ------------------------------------------------------- how much contact
const why = r => [!r.follower && 'doesn’t follow you back', !r.engaged && !r.messages ? 'no likes, comments or messages from you' : r.quiet > 365 ? `no contact for ${span(r.quiet)}` : null, r.views && !r.engaged ? 'you viewed their posts' : null].filter(Boolean).join(', ');

const REASONS = { back: ['Don’t follow you back', r => !r.follower], never: ['No contact at all', r => !r.engaged && !r.messages], year: ['No contact for a year', r => r.quiet > 365], viewed: ['You viewed their posts', r => r.views > 0], mutual: ['Follow you back', r => r.follower] };
export async function cleanup(p) {
  const { rows } = await get('cleanup'), out = h('div'), topics = [...new Set(rows.map(r => r.topic).filter(Boolean))].sort(), some = k => rows.filter(REASONS[k][1]).length;
  const draw = () => {
    const q = (p.q || '').toLowerCase(), hit = rows.filter(r => (!q || `${r.username} ${r.name || ''}`.toLowerCase().includes(q)) && (!p.why || REASONS[p.why][1](r)) && (!p.topic || r.topic === p.topic));
    fill(out, hit.length ? grid([{ label: 'Account', val: r => r.name || r.username, cell: personLink }, { label: 'Username', val: r => r.username, cell: r => r.name ? '@' + r.username : '' }, { label: 'Following since', cls: 'nowrap', val: r => r.following_ts, cell: r => date(r.following_ts) }, { label: 'Why it is listed', cls: 'wide', val: why, cell: why }, { label: 'Interactions', cls: 'num', val: r => r.engaged, cell: r => num(r.engaged) }, { label: 'Topic (estimate)', val: r => r.topic, cell: r => r.topic || '–' }, { label: 'Last contact', cls: 'nowrap', val: r => r.last, cell: r => date(r.last) }, { label: '', cls: 'end', cell: r => instagram(r.username) }], hit, openPerson, { csv: 'little-contact', size: 50 }) : empty(rows.length ? 'Nobody matches' : 'No accounts to list'));
  };
  draw();
  return page('Little contact', `${plural(rows.length, 'account')} you follow but hardly interact with, least contact first. Close friends and people you chat with are left out. To unfollow someone, open their profile on Instagram.`,
    rows.length > 0 && figs(['back', 'never', 'year', 'viewed'].map(k => [REASONS[k][0], num(some(k)), pct(some(k) / rows.length)])),
    h('div.filters', searchBox(p.q, 'Username or name', v => { p.q = v; draw(); }), select('Reason', p.why, [['', 'All'], ...Object.entries(REASONS).map(([k, [l]]) => [k, l])], v => { p.why = v; draw(); }), topics.length > 0 && select('Topic', p.topic, [['', 'All topics'], ...topics.map(t => [t, t])], v => { p.topic = v; draw(); })), out);
}

export async function circle(p) {
  p.period ||= 'all';
  const last = new Date((meta.info?.last || 0) * 1000).getUTCFullYear(), first = new Date((meta.info?.first || 0) * 1000).getUTCFullYear(), years = Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => [String(last - i), String(last - i)]), year = /^\d{4}$/.test(p.period);
  const { rows, total } = await get('circle', year ? { year: p.period } : { days: p.period === 'all' ? '' : p.period }), top = n => rows.slice(0, n).reduce((s, r) => s + r.share, 0);
  return page('Most contact', 'Ranked by two-way messages first, then likes, story likes and comments. Only people who write back or follow you are counted.',
    h('div.filters', select('Period', p.period, [['all', 'All time'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 12 months'], ...years], v => nav.go('circle', { period: v }, true))),
    rows.length > 2 && figs([['People', num(total)], ['Part of the first person', pct(top(1)), rows[0].name], ['Part of the first five', pct(top(5))], ['Part of the first twenty', pct(top(20))]]),
    rows.length ? grid([{ label: '', cls: 'num', val: r => r.rank, cell: r => r.rank }, { label: 'Person', val: r => r.name, cell: personLink }, { label: 'Username', val: r => r.username, cell: r => r.username ? '@' + r.username : '–' }, { label: 'Part of all contact', cls: 'num', val: r => r.share, cell: r => `${(r.share * 100).toFixed(1)}%` }, count('Messages', 'messages'), { label: 'Written by you', cls: 'num', val: r => r.messages ? r.sent / r.messages : null, cell: r => r.messages ? pct(r.sent / r.messages) : '–' }, count('Days', 'days'), count('Posts liked', 'likes'), count('Stories liked', 'story_likes'), count('Comments', 'comments'), { label: 'Last contact', cls: 'nowrap', val: r => r.last, cell: r => date(r.last) }], rows, openPerson, { csv: 'most-contact', size: 50 }) : empty('Not enough activity', 'No chats or likes with people who follow you in this period.'));
}

// ---------------------------------------------------------------- compare
export async function compare() {
  const out = h('div.stack');
  const list = (title, rows, line, none) => section(`${title} (${num(rows.length)})`, null, rows.length ? h('div.scroll-box', rowsOf(rows, line, r => instagram(r.username))) : h('p.muted', none));
  const run = async files => {
    fill(out, h('p', { role: 'status' }, 'Comparing…'));
    try {
      const entries = (await Promise.all(files.map(readZip))).flat().filter(e => /(^|\/)(followers(_\d+)?|following)\.json$/i.test(e.path));
      if (!entries.length) throw new Error('That zip has no follower lists in JSON format.');
      const r = JSON.parse(await ask('compare', entries));
      fill(out, !r.shared && h('div.notice', 'These two exports have nobody in common. Are they from the same account?'), h('p', `${r.lost.length ? `${plural(r.lost.length, 'person', 'people')} stopped following you` : 'Nobody stopped following you'} between ${date(r.from)} and ${date(r.to)}.`),
        h('div.grid2', list('Stopped following you', r.lost, x => x.following ? 'You still follow them' : 'You don’t follow them either', 'Nobody.'), list('New followers', r.gained, x => x.following ? 'You follow them too' : 'You don’t follow them', 'Nobody.'),
          list('You stopped following', r.dropped, x => x.follower ? 'They still follow you' : 'They don’t follow you', 'Nobody.'), list('You started following', r.added, x => x.follower ? 'They follow you too' : 'They don’t follow you', 'Nobody.')),
        h('div.actions', btn('Save as CSV', () => saveCsv('compared-exports', ['Change', 'Username', 'Name'], [['Stopped following you', r.lost], ['New follower', r.gained], ['You stopped following', r.dropped], ['You started following', r.added]].flatMap(([what, list]) => list.map(x => [what, x.username, x.name]))))),
        h('p.muted', 'Someone who changed their username, or whose account was deleted, shows up as having left.'));
    } catch (e) { fill(out, empty('Could not compare', e.message)); }
  };
  const unf = await get('people', { list: 'rel:unfollowed', limit: 50, sort: 'since' });
  return page('Compare exports', 'One export only shows who follows you now. Add a second one from another date to see who stopped following you and who started.',
    h('section.card.compare', h('div', h('h2', 'Second export'), h('p.muted', 'Pick an older or newer zip of the same account. Only its follower lists are read, and they are forgotten right after.')), filePicker('Choose the other .zip', run, 'primary')),
    out, h('p.muted', 'If you have no older export, keep this one and compare it with a newer one later.'),
    unf.rows.length > 0 && section('Accounts you unfollowed recently', 'Listed in the current export.', rowsOf(unf.rows, r => r.since ? date(r.since) : '', r => instagram(r.username))));
}
