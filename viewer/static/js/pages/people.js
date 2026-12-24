// People: follower lists, how much contact there is, and what changed between two exports.
import { h, fill, get, num, plural, date, select, searchBox, tabs, badge, empty, filePicker, span, ask } from '../util.js';
import { nav } from '../media.js';
import { table } from '../table.js';
import { meta } from '../explorer.js';
import { lines, legend, C } from '../charts.js';
import { readZip } from '../zip.js';
import { page, people as rowsOf, instagram, patterns, openPerson, personLink, section, grid, wide } from '../ui.js';

const MAIN = [['not_back', 'Don’t follow you back'], ['fans', 'You don’t follow back'], ['mutual', 'Follow each other'], ['followers', 'All followers'], ['following', 'All following']];
const MORE = [
  ['liked_strangers', 'Liked, not followed'], ['silent', 'Followed, never interacted'], ['rel:unfollowed', 'Recently unfollowed by you'], ['rel:close', 'Close friends'], ['rel:favourite', 'Favourites'],
  ['rel:pending', 'Follow requests still waiting'], ['rel:requested', 'Recent follow requests'], ['rel:request_received', 'People who asked to follow you'], ['rel:blocked', 'Blocked'], ['rel:restricted', 'Restricted'],
  ['rel:hide_story', 'Can’t see your stories'], ['rel:removed_suggestion', 'Dismissed suggestions'], ['rel:threads_follower', 'Threads followers'], ['rel:threads_following', 'Threads following'],
  ['rel:threads_request_received', 'Asked to follow on Threads'], ['all', 'Every account in your export'],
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
    api: 'people', params: p, query: () => ({ list: p.list, q: p.q, topic: p.topic }), exportName: 'people', emptyText: 'Nobody here.', size: 40, onrow: openPerson,
    body: (p.view || (wide() ? 'table' : 'list')) === 'table' ? null : rs => rowsOf(rs, r => `${r.since ? `${p.list === 'fans' || p.list === 'followers' ? 'Follows you' : 'Since'} ${p.list === 'fans' || p.list === 'followers' ? 'since ' : ''}${date(r.since)} · ` : ''}${history(r)}`, r => [!main && r.follower ? badge('Follows you') : null, instagram(r.username)]),
    cols: [{ label: 'Account', sort: 'username', asc: true, cell: r => '@' + r.username }, { label: 'Name', cell: r => r.name }, { label: 'Since', sort: 'since', cls: 'nowrap', cell: r => date(r.since) }, { label: 'Topic (estimate)', sort: 'topic', asc: true, cell: r => r.topic || '–' }, c('Posts liked', 'likes'), c('Stories liked', 'story_likes'), c('Messages', 'messages'), c('Interactions', 'engaged'), { label: 'Last activity', sort: 'last', cls: 'nowrap', cell: r => date(r.last) }],
  }); fill(holder, rows); };
  drawRows();
  const has = counts.followers || counts.following;
  return page('Followers and following', has ? `You follow ${num(counts.following)}, and ${num(counts.followers)} follow you.` : 'This export has no follower lists. When you request one, include “Followers and following”.',
    h('div.list-head', tabs(MAIN.filter(m => counts[m[0]]).map(([id, label]) => [id, label, counts[id]]), p.list, pick),
      more.length > 0 && select('Other lists', main ? '' : p.list, [['', 'Choose a list…'], ...more.map(([id, l]) => [id, `${l} (${num(counts[id])})`])], v => v && pick(v))),
    h('div.filters', searchBox(p.q, 'Username or name', v => { p.q = v; rows.reload(); }),
      select('Sort by', p.sort, [['since', 'Newest'], ['engaged', 'Most interaction'], ['likes', 'Most likes from you'], ['messages', 'Most messages'], ['last', 'Latest activity'], ['username', 'Username']], v => { p.sort = v; p.dir = v === 'username' ? 'asc' : ''; rows.reload(); }),
      select('Topic', p.topic, [['', 'Any'], ...meta.info.topics.map(t => [t, t]), ['-', 'Not identified']], v => { p.topic = v; rows.reload(); }),
      select('Show as', p.view || (wide() ? 'table' : 'list'), [['table', 'Table'], ['list', 'List']], v => { p.view = v; drawRows(); })),
    holder,
    has && patterns('Show growth over time', async () => {
      const g = await get('growth'), sets = [{ label: 'Followers', color: C(1), points: g.follower }, { label: 'Following', color: C(2), points: g.following }];
      return h('section.card', h('p.muted', 'Only people who are still there. Anyone who left is missing from the export.'), legend(sets), lines(sets));
    }));
}

// ------------------------------------------------------- how much contact
const why = r => [!r.follower && 'doesn’t follow you back', !r.engaged && !r.messages ? 'no likes, comments or messages from you' : r.quiet > 365 ? `no contact for ${span(r.quiet)}` : null, r.views && !r.engaged ? 'you viewed their posts' : null].filter(Boolean).join(', ');

export async function cleanup(p) {
  const { rows } = await get('cleanup'), out = h('div'), PAGE = 50;
  p.shown ||= PAGE;
  const draw = () => {
    const q = (p.q || '').toLowerCase(), hit = rows.filter(r => !q || `${r.username} ${r.name || ''}`.toLowerCase().includes(q));
    fill(out, hit.length ? h('div.stack.tight', grid([{ label: 'Account', cell: personLink }, { label: 'Username', cell: r => r.name ? '@' + r.username : '' }, { label: 'Following since', cls: 'nowrap', cell: r => date(r.following_ts) }, { label: 'Why it is listed', cls: 'wide', cell: why }, { label: 'Last contact', cls: 'nowrap', cell: r => date(r.last) }, { label: '', cls: 'end', cell: r => instagram(r.username) }], hit.slice(0, p.shown), openPerson),
      hit.length > p.shown && h('div', h('button.ghost', { type: 'button', onclick: () => { p.shown += PAGE; draw(); } }, `Show more (${num(hit.length - p.shown)} left)`))) : empty(rows.length ? 'Nobody by that name' : 'No accounts to list'));
  };
  draw();
  return page('Little contact', `${plural(rows.length, 'account')} you follow but hardly interact with, least contact first. Close friends and people you chat with are left out. To unfollow someone, open their profile on Instagram.`,
    h('div.filters', searchBox(p.q, 'Username or name', v => { p.q = v; draw(); })), out);
}

export async function circle(p) {
  p.period ||= 'all';
  const { rows } = await get('circle', { period: p.period });
  return page('Most contact', 'Ranked by two-way messages first, then likes, story likes and comments. Only people who write back or follow you are counted.',
    tabs([['all', 'All time'], ['year', 'Last 12 months']], p.period, v => nav.go('circle', { period: v }, true)),
    rows.length ? grid([{ label: '', cls: 'num', cell: r => rows.indexOf(r) + 1 }, { label: 'Person', cell: personLink }, { label: 'Username', cell: r => r.username ? '@' + r.username : '–' }, { label: 'Messages', cls: 'num', cell: r => num(r.messages) }, { label: 'Your likes', cls: 'num', cell: r => num(r.likes) }], rows, openPerson) : empty('Not enough activity', 'No chats or likes with people who follow you in this period.'));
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
        h('p.muted', 'Someone who changed their username, or whose account was deleted, shows up as having left.'));
    } catch (e) { fill(out, empty('Could not compare', e.message)); }
  };
  const unf = await get('people', { list: 'rel:unfollowed', limit: 50, sort: 'since' });
  return page('Compare exports', 'One export only shows who follows you now. Add a second one from another date to see who stopped following you and who started.',
    h('section.card.compare', h('div', h('h2', 'Second export'), h('p.muted', 'Pick an older or newer zip of the same account. Only its follower lists are read, and they are forgotten right after.')), filePicker('Choose the other .zip', run, 'primary')),
    out, h('p.muted', 'If you have no older export, keep this one and compare it with a newer one later.'),
    unf.rows.length > 0 && section('Accounts you unfollowed recently', 'Listed in the current export.', rowsOf(unf.rows, r => r.since ? date(r.since) : '', r => instagram(r.username))));
}
