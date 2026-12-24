// Likes and everything else you did.
import { h, get, num, pct, plural, KIND, badge, isWeb, extLink, profileUrl, empty, btn } from '../util.js';
import { columns, legend, chartCard, seriesTable, C } from '../charts.js';
import { explorer } from '../explorer.js';
import { nav } from '../media.js';
import { page, patterns, openPerson, personLink, section, go, grid } from '../ui.js';
import { relation } from '../person.js';
import { terms } from './chats.js';

const activity = (title, sub, cfg) => async p => page(title, sub, explorer(p, cfg));
const ESTIMATE = 'Topics are estimates, worked out on your computer from captions, hashtags and names. Meta’s export has no account categories.';

export async function likes(p) {
  p.kind ??= 'like';
  const filtered = p.user || p.topic || p.tag || p.from || p.q;
  const ex = explorer(p, { kinds: ['like', 'comment_like', 'story_like', 'thread_like'], group: 'account', charts: true });
  if (filtered) return page(p.user ? `Likes for @${p.user}` : 'Likes', p.topic ? ESTIMATE : null, ex);
  const o = await get('overview');
  return page('Likes', o.total_likes ? `${num(o.total_likes)} liked posts from ${plural(o.liked_accounts, 'account')}. ${o.liked_not_followed ? ` ${pct(o.liked_not_followed / o.total_likes)} are from accounts you don’t follow.` : ''}` : null,
    ex,
    o.years.length > 0 && patterns('Show likes by year', () => {
      const ser = [['like', 'Posts'], ['comment_like', 'Comments'], ['story_like', 'Stories']].map(([key, label], i) => ({ key, label, color: C(i + 1) })).filter(s => o.kinds[s.key]), by = {};
      for (const r of o.years) (by[r.k] ??= { k: r.k, like: 0, comment_like: 0, story_like: 0 })[r.kind] = r.n;
      const pts = Object.values(by);
      return chartCard('Likes by year', 'Posts, comments and stories you liked.', [legend(ser), columns(pts, ser, { onpick: y => nav.go('likes', { kind: '', from: Date.UTC(+y, 0, 1) / 1000, to: Date.UTC(+y + 1, 0, 1) / 1000 }) })], seriesTable(pts, ser));
    }));
}

export async function topics() {
  const t = await get('topic_cards'), n = (label, k) => ({ label, cls: 'num', cell: r => r[k] ? num(r[k]) : h('span.muted', '0') });
  return page('Topics', `${ESTIMATE} ${pct(t.known / (t.total || 1))} of your liked posts could be matched.`,
    t.topics.length ? grid([{ label: 'Topic', cell: r => h('button.linkish', { type: 'button', onclick: () => nav.go('likes', { topic: r.key }) }, r.key) }, n('Liked', 'n'), n('Saved', 'saved'), n('Viewed', 'viewed'), n('Not interested', 'hidden'), { label: 'Accounts liked most', cls: 'wide', cell: r => r.top.slice(0, 3).map((a, i) => [i > 0 && ', ', personLink(a)]) }], t.topics, r => nav.go('likes', { topic: r.key })) : empty('No topics found'),
    t.tags.length > 0 && section('Hashtags on posts you liked', 'General ones such as #reels are left out.', terms(t.tags.map(k => ({ ...k, label: '#' + k.key })), r => nav.go('explore', { tag: r.key }))),
    t.meta.length > 0 && section('Topics Meta assigned to you', 'Taken directly from your export.', h('div.chips', t.meta.map(m => badge(m.key)))));
}

export const watched = activity('Viewed', 'Posts, reels and stories you saw. Instagram usually exports only the last few weeks of views.', { kinds: ['story_view', 'post_view', 'video_view', 'thread_view', 'suggested'], group: 'account' });
export const saved = activity('Saved', 'Posts and music you saved.', { kinds: ['saved', 'saved_music'], group: 'list' });
export const replies = activity('Comments', 'Your comments, and the polls, quizzes and questions you answered. The export shows which polls you voted in, but not your choice.', { kinds: ['comment', 'poll', 'question', 'quiz', 'slider', 'countdown', 'repost', 'note'], group: 'list' });
export const feedback = activity('Hidden', 'Posts and profiles you hid, and posts you asked to see more or less of. Instagram left the post out of many of these.', { kinds: ['not_interested', 'feedback', 'profile_hidden'], group: 'account' });
export const searches = activity('Searches', 'Your recent searches, and links you opened inside Instagram.', { kinds: ['search', 'link'], group: 'list', groups: ['list', 'title', 'month', 'year'], noTopic: true, noWall: true });
export const explore = activity('All activity', 'Every kind of activity in one list, with filters.', { kinds: Object.keys(KIND).filter(k => !['login', 'logout', 'account_event', 'profile_change', 'app', 'ad_form', 'ad_message', 'advertiser', 'meta_topic'].includes(k)), group: 'list', groups: ['list', 'kind', 'account', 'topic', 'tag', 'title', 'month', 'year', 'ptype'] });

export async function account(p) {
  const a = await get('account', { user: p.user });
  return page(a.name || '@' + a.username, [a.name && `@${a.username}. `, relation(a)],
    h('div.actions', btn('Summary', () => openPerson(a)), a.threads.slice(0, 3).map(t => go(`Chat (${num(t.count)})`, 'messages', { thread: t.id })), extLink(profileUrl(a.username), 'Instagram ↗', 'a.button.ghost'), isWeb(a.profile_url) && extLink(a.profile_url, 'Link in bio ↗', 'a.button.ghost')),
    a.tags.length > 0 && section('Hashtags on their posts', null, h('div.chips', a.tags.map(t => h('button.chip', { type: 'button', onclick: () => nav.go('explore', { tag: t.key }) }, '#' + t.key, h('b', num(t.n)))))),
    a.shared_by.length > 0 && section('Who shares their posts in your chats', null, h('div.chips', a.shared_by.map(s => h('span.badge', s.key, ' ', h('b', num(s.n)))))),
    a.kinds.length ? explorer(p, { kinds: a.kinds.map(k => k.kind), user: a.username, group: 'list', inline: true }) : empty('No activity with this account', 'It only appears in a list or a chat.'));
}
