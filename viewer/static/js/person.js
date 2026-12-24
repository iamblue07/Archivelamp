// Side panel about one person: opens over any page, so looking someone up never loses your place.
import { h, fill, get, ask, num, pct, date, duration, plural, avatar, nameOf, select, extLink, profileUrl, icon, toast, empty, span, midDay, bucketLabel, KIND, KICON, btn } from './util.js';
import { dialog, nav, openPost } from './media.js';
import { meta } from './range.js';
import { plot } from './plot.js';
import { DAYS } from './charts.js';
import { facts, patterns, ranked } from './ui.js';

export function openPanel(who) {
  document.querySelectorAll('dialog.panel').forEach(d => d.close());
  const body = h('div.panel-body', h('p.muted', 'Loading…'));
  const dlg = dialog(d => d.append(h('button.panel-x', { type: 'button', 'aria-label': 'Close', onclick: () => d.close() }, icon('close')), body), { cls: 'panel' });
  const leave = (view, params) => { dlg.close(); nav.go(view, params); };
  get('person', { user: who.user, thread: who.thread }).then(a => fill(body, build(a, who, leave))).catch(e => fill(body, empty('Nothing on record', e.message)));
}

export function relation(a) {
  const r = Object.fromEntries((a.rels || []).map(x => [x.rel, x.ts]));
  if (a.follower && a.following) return `You follow each other${r.following && r.follower ? `. ${r.following < r.follower ? 'You followed first' : 'They followed first'}, ${date(Math.min(r.following, r.follower))}` : ''}.`;
  if (a.following) return `You follow them${r.following ? ` since ${date(r.following)}` : ''}. They don’t follow you back.`;
  if (a.follower) return `They follow you${r.follower ? ` since ${date(r.follower)}` : ''}. You don’t follow them back.`;
  if ('unfollowed' in r) return `You unfollowed them${r.unfollowed ? ` on ${date(r.unfollowed)}` : ''}.`;
  return 'You don’t follow each other.';
}
const EXTRA = { close: 'Close friend', favourite: 'Favourite', blocked: 'Blocked', restricted: 'Restricted', hide_story: 'Can’t see your stories', pending: 'Follow request pending', request_received: 'Asked to follow you' };

// Facts about a one-to-one conversation, as label and value pairs.
export function friendFacts(f, name, leave) {
  const gap = f.gap / 86400;
  return [
    ['Messages', `${num(f.total)} on ${plural(f.days, 'day')}`],
    ['Written by you', `${num(f.sent)} (${pct(f.sent / f.total)})`],
    f.starts >= 8 && ['Started by you', `${pct(f.starts_me / f.starts)} of the time, after a pause of 12 hours or more`],
    ['First message', date(f.first)], ['Last message', date(f.last)],
    f.reply_me != null && f.reply_them != null && ['Typical reply time', `You ${duration(f.reply_me)}, ${name} ${duration(f.reply_them)}`],
    f.best_day_n >= 20 && ['Busiest day', h('span', h('button.linkish', { type: 'button', onclick: () => leave('day', { d: f.best_day }) }, midDay(f.best_day)), `, ${num(f.best_day_n)} messages`)],
    f.streak >= 3 && ['Most days in a row', num(f.streak)],
    gap >= 45 && f.last > f.gap_end && ['Longest pause', `${span(gap)}, until ${bucketLabel(new Date(f.gap_end * 1000).toISOString().slice(0, 7))}`],
    f.reels_in + f.reels_out > 0 && ['Shared posts and reels', `${num(f.reels_in)} received, ${num(f.reels_out)} sent`],
  ];
}

function build(a, who, leave) {
  const f = a.friend, name = nameOf({ name: a.name || f?.name || who.name, username: a.username }), jump = (label, fn) => h('button.linkish', { type: 'button', onclick: fn }, label);
  const tid = f?.thread || a.threads?.[0]?.id;
  const top = a.by_year?.[0];
  const rows = a.events || [];
  const w = a.writing, sides = w?.sides || {}, me = sides.me, them = sides.them, per = x => x?.texts ? num(Math.round(x.words / x.texts * 10) / 10) : null;
  return [
    h('div.panel-head', avatar(name, 'lg'), h('h2', name), a.username && a.name && h('p.muted', '@' + a.username),
      a.id ? h('p', relation(a)) : h('p.muted', 'This chat could not be matched to an account.'),
      h('div.chips', (a.rels || []).filter(r => EXTRA[r.rel]).map(r => h('span.badge', EXTRA[r.rel])))),
    h('div.actions', tid && btn('Open conversation', () => leave('messages', { thread: tid })), a.id && btn('All activity', () => leave('account', { user: a.username })), a.username && extLink(profileUrl(a.username), 'Instagram ↗', 'a.button.ghost')),
    a.likes + a.story_likes + a.views + a.saves + a.hidden > 0 && h('div', h('h3', 'Your activity'), facts([
      a.likes > 0 && ['Liked posts', `${num(a.likes)}${a.rank <= 100 ? ` (number ${num(a.rank)} among accounts you like)` : ''}`], a.story_likes > 0 && ['Liked stories', num(a.story_likes)],
      a.first_like?.[0]?.ts > 0 && ['First like', jump(date(a.first_like[0].ts), () => openPost(a.first_like, 0))], top && a.by_year.length > 1 && ['Most active year', `${top.y}, ${num(top.n)} likes and comments`],
      a.views > 0 && ['Viewed', plural(a.views, 'time')], a.saves > 0 && ['Saved posts', num(a.saves)], a.hidden > 0 && ['Marked not interested', num(a.hidden)],
      a.my_shares?.length > 0 && ['Posts you sent to', a.my_shares.slice(0, 3).map(s => s.name).join(', ')],
      a.figures?.days > 1 && ['Active days', `${num(a.figures.days)} between ${midDay(a.figures.first_day)} and ${midDay(a.figures.last_day)}`], a.figures?.dated > 4 && ['Typical age of the post', span(a.figures.age / 86400)], a.figures?.weekday && a.figures.n > 9 && ['Most often', `${DAYS[a.figures.weekday.k]}, around ${String(a.figures.hour.k).padStart(2, '0')}:00`], a.share_of_likes > .001 && ['Part of all your likes', `${(a.share_of_likes * 100).toFixed(1)}%`]])),
    f && h('div', h('h3', 'Conversation'), facts([...friendFacts(f, 'they', leave), a.emoji?.length > 0 && ['Reactions used', a.emoji.slice(0, 6).map(e => `${e.key} ${num(e.n)}`).join('   ')],
      f.share_of_messages > 0 && ['Part of all your messages', `${(f.share_of_messages * 100).toFixed(1)}%`], w?.month && ['Busiest month', `${bucketLabel(w.month.k)}, ${num(w.month.n)} messages`], w?.weekday && ['Most often', `${DAYS[w.weekday.k]}, around ${String(w.hour.k).padStart(2, '0')}:00`],
      per(me) && per(them) && ['Words per text', `You ${per(me)}, they ${per(them)}`], me && them && me.questions + them.questions > 0 && ['Questions asked', `You ${num(me.questions)}, they ${num(them.questions)}`], me && them && me.media + them.media + me.audio + them.audio > 0 && ['Photos, videos and voice messages', `You ${num(me.media + me.audio)}, they ${num(them.media + them.audio)}`]])),
    f && w?.years.length > 1 && h('div', h('h3', 'Messages by year'), ranked(w.years.map(y => ({ label: y.k, n: y.n })))),
    a.by_year?.length > 1 && h('div', h('h3', 'Likes and comments by year'), ranked([...a.by_year].sort((x, y) => y.y - x.y).map(y => ({ label: y.y, n: y.n })))),
    a.groups?.length > 0 && h('div', h('h3', 'Groups you are both in'), h('div.chips', a.groups.map(g => h('button.chip', { type: 'button', onclick: () => leave('messages', { thread: g.thread }) }, g.name, h('b', num(g.n)))))),
    (tid || a.likes > 4) && patterns('Show charts', () => [f && plot({ data: 'messages', thread: String(tid), by: 'month', split: 'side', title: 'Messages over time' }), f && plot({ data: 'messages', thread: String(tid), by: 'hour', split: 'weekday', type: 'matrix', title: 'Time of the week' }), a.likes > 4 && plot({ data: 'activity', user: a.username, kind: 'like,story_like,comment', by: 'month', split: 'kind', title: 'Your activity over time' })]),
    f && (f.first_text || f.last_text) && h('div.records',
      f.first_text && h('button.record', { type: 'button', onclick: () => leave('messages', { thread: f.thread, around: f.first_id }) }, h('span', `First message, ${date(f.first)}`), h('p', f.first_text)),
      f.last_text && f.last_id !== f.first_id && h('button.record', { type: 'button', onclick: () => leave('messages', { thread: f.thread, around: f.last_id }) }, h('span', `Latest message, ${date(f.last)}`), h('p', f.last_text))),
    rows.length > 0 && h('div', h('h3', 'Latest activity'), h('div.mini-feed', rows.map((r, i) => h('button', { type: 'button', onclick: () => openPost(rows, i) }, icon(KICON[r.kind] || 'dot'), h('span.clamp1', r.title || r.text || KIND[r.kind]), h('small', date(r.ts)))))),
    a.id && h('div', select('Topic (estimate)', a.topic || '-', [['-', 'Not identified'], ...(meta.info?.topics || []).map(t => [t, t])], async v => { try { await ask('topic', a.username, v === '-' ? '' : v); meta.charts.clear(); toast('Topic updated until you close the app.'); } catch (e) { toast(e.message); } })),
  ];
}
