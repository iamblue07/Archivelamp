// Overview: who the export is about, the main lists in short, and an index of every kind of record.
import { h, fill, get, num, pct, date, duration, plural, wall, avatar, tabs } from '../util.js';
import { nav, photo, showable } from '../media.js';
import { page, facts, grid, personLink } from '../ui.js';

const pick = (rec, re) => { const k = Object.keys(rec || {}).find(x => re.test(x)); return k ? rec[k] : null; };
const plain = v => v?.ts ? date(v.ts) : v == null ? null : String(v);
function identity({ facts: f }) {
  const me = f.personal_information?.[0], up = f.signup_details?.[0], base = f.profile_based_in?.[0];
  const list = (k, re) => (f[k] || []).map(r => pick(r, re)).filter(Boolean).map(String);
  const some = a => [...new Set(a)].join('\n');
  return [['Name', plain(pick(me, /^name$/i))], ['Username', plain(pick(me, /^username$/i))], ['Date of birth', plain(pick(me, /birth/i))], ['Gender', plain(pick(me, /gender/i))],
    ['Phone', some(list('confirmed_mobile_numbers', /phone|number/i))], ['Email', some([...list('confirmed_emails', /^(normali|email)/i), ...list('possible_emails', /email/i)])],
    ['Based in', base && [...new Set(Object.values(base).filter(v => v && typeof v !== 'object').join(', ').split(', '))].join(', ')], ['Account created', plain(pick(up, /time/i))]];
}

// The last days next to the days before them.
const RECENT = {
  sent: ['Messages you wrote', 'messages'], received: ['Messages you received', 'messages'], chats: ['Conversations in use', 'history'], reply_me: ['Your typical reply time', 'history', duration], reply_them: ['Their typical reply time', 'history', duration],
  likes: ['Posts you liked', 'likes', null, { kind: 'like' }], accounts: ['Different accounts liked', 'likes'], story_likes: ['Stories you liked', 'likes', null, { kind: 'story_like' }], comment_likes: ['Comments you liked', 'likes', null, { kind: 'comment_like' }], comments: ['Comments you wrote', 'replies'], answers: ['Polls and questions answered', 'replies'],
  saved: ['Posts saved', 'saved'], hidden: ['Marked not interested', 'feedback'], followers: ['New followers still there', 'since'], following: ['Accounts you followed', 'since'], uploads: ['Your uploads', 'content'], sessions: ['Sessions', 'habits'], minutes: ['Time in sessions', 'habits', m => duration(m * 60)], days: ['Active days', 'habits'], reports: ['Reports from companies', 'tracking'], logins: ['Logins and account events', 'security'],
};
function lately(p) {
  const root = h('div');
  const show = async days => {
    p.days = days;
    const r = await get('recent', { days });
    const change = x => !x.before ? (x.now ? 'new' : '') : x.now === x.before ? 'same' : x.now / x.before >= 10 ? `${num(Math.round(x.now / x.before))}×` : `${x.now >= x.before ? '+' : '−'}${pct(Math.abs(x.now - x.before) / x.before)}`;
    fill(root, h('section.sec', h('div.list-head', h('header', h('h2', 'Lately'), h('p.muted', `${wall(r.from)} to ${wall(r.to - 1)}, next to the ${num(days)} days before.`)), tabs([[7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '12 months']], days, show)),
      r.rows.length ? grid([{ label: 'What', val: x => RECENT[x.key][0], cell: x => h('button.linkish', { type: 'button', onclick: () => nav.go(RECENT[x.key][1], RECENT[x.key][3]) }, RECENT[x.key][0]) }, { label: `Last ${num(days)} days`, cls: 'num', val: x => x.now, cell: x => (RECENT[x.key][2] || num)(x.now) }, { label: 'Before that', cls: 'num', val: x => x.before, cell: x => (RECENT[x.key][2] || num)(x.before) }, { label: 'Change', cls: 'num', val: x => x.before ? (x.now - x.before) / x.before : null, cell: change }], r.rows, null, { csv: `last-${days}-days` }) : h('p.muted', 'No dated records in this period.')));
  };
  show(p.days || 30);
  return root;
}

export async function home(q) {
  const [o, id] = await Promise.all([get('home'), get('identity')]), p = o.people, R = o.records;
  const who = identity(id), any = who.some(x => x[1]);
  const label = (text, view, params) => h('button.linkish', { type: 'button', onclick: () => nav.go(view, params) }, text);
  const names = (rows, el) => rows.map((r, i) => [i > 0 && ', ', el(r), r.n ? h('span.muted', ` (${num(r.n)})`) : null]);
  const text = r => r.key;

  // One line per kind of record. Kinds that belong to the same page are added up.
  const sum = (...ks) => { const x = ks.map(k => R[k]).filter(r => r?.n); return x.length ? { n: x.reduce((s, r) => s + r.n, 0), first: Math.min(...x.map(r => r.first || Infinity)), last: Math.max(...x.map(r => r.last || 0)) } : null; };
  const rec = (name, r, view, params, note) => r?.n && { name, ...r, view, params, note };
  const records = [
    rec('Messages', R.message, 'messages', {}, `in ${plural(o.threads, 'conversation')}`), rec('Liked posts', R.like, 'likes', { kind: 'like' }), rec('Liked comments and stories', sum('comment_like', 'story_like', 'thread_like'), 'likes', { kind: '' }),
    rec('Followers', { n: p.followers }, 'follow', { list: 'followers' }), rec('Following', { n: p.following }, 'follow', { list: 'following' }), rec('Saved posts and music', sum('saved', 'saved_music'), 'saved'), rec('Comments and answers', sum('comment', 'poll', 'question', 'quiz', 'slider', 'countdown', 'repost', 'note'), 'replies'),
    rec('Your photos and videos', R.media, 'content'), rec('Searches and opened links', sum('search', 'link'), 'searches'), rec('Viewed posts, reels and stories', sum('story_view', 'post_view', 'video_view', 'thread_view', 'suggested'), 'watched'), rec('Hidden or marked not interested', sum('not_interested', 'feedback', 'profile_hidden'), 'feedback'),
    rec('Reports from other companies', R.offsite, 'tracking'), rec('Ads viewed and clicked', sum('ad_view', 'ad_click'), 'tracking'), rec('Logins and account events', sum('login', 'logout', 'account_event'), 'security'), rec('Profile changes', R.profile_change, 'profile'), rec('Synced contacts', { n: o.contacts }, 'contacts'), rec('Files', { n: o.files }, 'files'),
  ].filter(Boolean);
  const day = t => Number.isFinite(t) && t ? date(t) : '–';

  return page('Overview', `Instagram export${o.username ? ` of @${o.username}` : ''}${o.first ? `, ${wall(o.first)} to ${wall(o.last)}` : ''}.`,
    o.errors.length > 0 && h('div.notice', `${plural(o.errors.length, 'file')} could not be loaded completely. `, label('See which', 'files')),
    h('div.grid2',
      any && h('section.card', h('header', h('h2', 'About you')), h('div.about-you', showable([id.photo || '']).length && id.photo ? photo(id.photo) : avatar(o.me || o.username, 'lg'), facts(who)), label('Profile and settings', 'profile')),
      h('section.card', h('header', h('h2', 'Summary')), facts([
        p.following > 0 && [label('Don’t follow you back', 'follow', { list: 'not_back' }), h('span', num(p.not_back), o.not_back.length > 0 && [': ', names(o.not_back, personLink), p.not_back > o.not_back.length && ' and others'])],
        o.liked.length > 0 && [label('Most liked accounts', 'likes'), h('span', names(o.liked, personLink))],
        o.messaged.length > 0 && [label('Most messages with', 'history'), h('span', names(o.messaged, personLink))],
        o.topics.length > 0 && [label('Main topics', 'topics'), h('span', names(o.topics, r => label(r.key, 'likes', { topic: r.key })))],
        o.little > 0 && [label('Followed, little contact', 'cleanup'), plural(o.little, 'account')],
        o.waiting + o.requests > 0 && [label('Unanswered and requests', 'open'), [o.waiting && plural(o.waiting, 'open question'), o.requests && plural(o.requests, 'message request')].filter(Boolean).join(', ')],
        o.companies_n > 0 && [label('Companies reporting on you', 'tracking'), h('span', num(o.companies_n), ': ', names(o.companies, text), o.companies_n > o.companies.length && ' and others')],
        o.places_n > 0 && [label('Places seen', 'security'), h('span', num(o.places_n), ': ', o.places.map(text).join('; '), o.places_n > o.places.length && ' and others')],
        o.devices_n > 0 && [label('Devices', 'security'), h('span', num(o.devices_n), ', latest ', o.devices.map(text).join(', '))],
      ]))),
    o.last > 86400 && lately(q),
    records.length > 0 && h('section.sec', h('header', h('h2', 'Records in this export')),
      grid([{ label: 'Record', val: r => r.name, cell: r => [h('button.linkish', { type: 'button', onclick: () => nav.go(r.view, r.params) }, r.name), r.note && h('span.muted', ' ' + r.note)] }, { label: 'Entries', cls: 'num', val: r => r.n, cell: r => num(r.n) }, { label: 'First', cls: 'nowrap', val: r => r.first, cell: r => day(r.first) }, { label: 'Last', cls: 'nowrap', val: r => r.last, cell: r => day(r.last) }], records, r => nav.go(r.view, r.params))));
}
