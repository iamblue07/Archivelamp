// Charts: ready-made ones by subject, one you put together yourself, comparisons, and the ones you kept.
import { h, fill, get, num, select, searchBox, tabs, empty, btn, bucketLabel, KIND, MKIND, PTYPE, LISTS } from '../util.js';
import { nav } from '../media.js';
import { page, section, grid, chooser } from '../ui.js';
import { meta, rangePicker } from '../range.js';
import { plot, plots, answer, typesFor, nameKey, board, PERIODS, CYCLES, DRAW, TRANS, OTHER } from '../plot.js';

// ------------------------------------------------------------- ready-made
const S = (title, data, rest, sub) => ({ title, data, sub, ...rest });
const LIKES = 'like', SEEN = 'story_view,post_view,video_view', M = 'month', two = { split: 'side' };
const SETS = [
  ['messages', 'Messages', [
    S('Messages over time', 'messages', { by: M, ...two }),
    S('All messages added up', 'messages', { by: M, ...two, type: 'area', trans: 'running' }),
    S('Largest conversations', 'messages', { by: 'chat', ...two, top: 15 }, 'You and the others.'),
    S('Conversations by year', 'messages', { by: 'year', split: 'chat', type: 'matrix' }, 'The largest conversations and when they were active.'),
    S('Which conversations took the most room', 'messages', { by: 'quarter', split: 'chat', type: 'area', trans: 'share' }, 'Part of all messages in each quarter.'),
    S('Time of the week', 'messages', { by: 'hour', split: 'weekday', type: 'matrix' }),
    S('Hour of the day', 'messages', { by: 'hour', ...two }),
    S('Day of the week', 'messages', { by: 'weekday', ...two, type: 'grouped' }),
    S('Every day', 'messages', { by: 'day', type: 'calendar' }),
    S('What was sent', 'messages', { by: 'mkind', ...two }),
    S('What was sent over the years', 'messages', { by: 'year', split: 'mkind', type: 'area', trans: 'share' }),
    S('Part written by you', 'messages', { by: M, measure: 'share', type: 'lines' }),
    S('One to one and groups', 'messages', { by: M, split: 'size' }),
    S('Most active senders in groups', 'messages', { by: 'sender', size: 'group', top: 15 }),
    S('Conversations in use', 'messages', { by: M, measure: 'chats' }, 'Different conversations with at least one message.'),
    S('Days with messages', 'messages', { by: M, measure: 'days' }),
    S('Conversations side by side', 'messages', { by: 'quarter', split: 'chat', type: 'panels', splits: 9 }, 'Each on the same scale.'),
    S('Minutes in calls', 'messages', { by: M, measure: 'minutes' })]],
  ['writing', 'Writing and replies', [
    S('Words written', 'messages', { by: M, measure: 'words', ...two }),
    S('Words per text message', 'messages', { by: 'year', measure: 'avg_words', ...two, type: 'lines' }),
    S('Length of the texts', 'messages', { by: 'length', ...two, type: 'grouped', trans: 'share' }, 'How the texts of each length divide between you and others.'),
    S('Messages with a question', 'messages', { by: M, measure: 'questions', ...two }),
    S('How long replies take', 'replies', { by: 'wait', measure: 'count', ...two, type: 'grouped' }),
    S('Typical reply time by year', 'replies', { by: 'year', ...two, type: 'lines' }, 'In minutes.'),
    S('Typical reply time by hour', 'replies', { by: 'hour', ...two, type: 'lines' }, 'In minutes.'),
    S('Quick replies by conversation', 'replies', { by: 'chat', measure: 'quick', ...two, top: 20 }, 'Replies that came within five minutes.'),
    S('Reactions by emoji', 'reactions', { by: 'emoji', ...two, top: 15 }),
    S('Reactions over time', 'reactions', { by: M, ...two }),
    S('Emoji over the years', 'reactions', { by: 'year', split: 'emoji', type: 'matrix' }),
    S('Who reacts most', 'reactions', { by: 'reactor', top: 15 }),
    S('Accounts whose posts were shared', 'messages', { by: 'owner', ...two, top: 20 }),
    S('Shared posts and reels', 'messages', { by: M, split: 'mkind', mkind: 'reel,post,story' })]],
  ['people', 'People', [
    S('New followers and following', 'follows', { by: M, split: 'rel' }),
    S('Followers and following added up', 'follows', { by: M, split: 'rel', type: 'lines', trans: 'running' }),
    S('New followers and following by year', 'follows', { by: 'year', split: 'rel', type: 'grouped' }),
    S('Your connection with new followers', 'follows', { by: 'year', list: 'follower', split: 'mutual' }),
    S('Your connection with accounts you followed', 'follows', { by: 'year', list: 'following', split: 'mutual' }),
    S('Hour people followed', 'follows', { by: 'hour', split: 'rel' }),
    S('Messages and likes per account', 'accounts', { by: 'account', measure: 'likes', measure2: 'messages', top: 150, type: 'dots' }, 'Each dot is an account. Select one to see it.'),
    S('Accounts with the most interaction', 'accounts', { by: 'account', measure: 'engaged', top: 20 }, 'Likes, comments, saves and messages.'),
    S('Accounts by topic', 'accounts', { known: 1, by: 'account', measure: 'likes', split: 'topic', type: 'tiles', top: 120 }, 'Size is the number of posts you liked.'),
    S('Topics of accounts you follow', 'accounts', { known: 1, by: 'topic', rel: 'following', top: 20 }),
    S('Your likes by connection', 'accounts', { by: 'rel', measure: 'likes' }),
    S('Posts you sent to others, by account', 'accounts', { by: 'account', measure: 'shares', top: 20 })]],
  ['likes', 'Likes', [
    S('Liked posts over time', 'activity', { kind: LIKES, by: M }),
    S('Posts, comments and stories', 'activity', { kind: 'like,comment_like,story_like', by: 'year', split: 'kind' }),
    S('Most liked accounts', 'activity', { kind: LIKES, by: 'account', top: 20 }),
    S('Most liked accounts by year', 'activity', { kind: LIKES, by: 'year', split: 'account', type: 'matrix' }),
    S('Accounts side by side', 'activity', { kind: LIKES, by: 'year', split: 'account', type: 'panels', splits: 9 }),
    S('Your connection with the account', 'activity', { kind: LIKES, by: 'year', split: 'rel', trans: 'share' }),
    S('Age of the posts you liked', 'activity', { kind: LIKES, by: 'age' }, 'How long a post had been online. Worked out from its link.'),
    S('Age of the posts over the years', 'activity', { kind: LIKES, by: 'year', split: 'age', trans: 'share' }),
    S('Posts under a day old', 'activity', { kind: LIKES, by: 'quarter', measure: 'fresh', type: 'lines' }),
    S('Posts and reels', 'activity', { kind: LIKES, by: 'quarter', split: 'ptype', trans: 'share' }),
    S('Time of the week', 'activity', { kind: LIKES, by: 'hour', split: 'weekday', type: 'matrix' }),
    S('Every day', 'activity', { kind: LIKES, by: 'day', type: 'calendar' }),
    S('Different accounts', 'activity', { kind: LIKES, by: M, measure: 'accounts' }),
    S('Average on days with likes', 'activity', { kind: LIKES, by: M, measure: 'per_day', type: 'lines' }),
    S('How much goes to the top accounts', 'activity', { kind: LIKES, by: 'account', top: 100, trans: 'running', type: 'lines' }, 'From the most liked account to the hundredth, added up.'),
    S('Hashtags on liked posts', 'activity', { kind: LIKES, by: 'tag', top: 25 }),
    S('Saved posts', 'activity', { kind: 'saved', by: M }),
    S('Liked and hidden', 'activity', { kind: 'like,not_interested', by: M, split: 'kind', type: 'lines' })]],
  ['topics', 'Topics', [
    S('Topics you liked', 'activity', { kind: LIKES, known: 1, by: 'topic', top: 25 }, 'Topics are estimates. Posts without one are left out here.'),
    S('Topics by year', 'activity', { kind: LIKES, by: 'year', known: 1, split: 'topic', type: 'matrix' }),
    S('Topics as part of your likes', 'activity', { kind: LIKES, by: 'year', known: 1, split: 'topic', type: 'area', trans: 'share' }),
    S('Topics side by side', 'activity', { kind: LIKES, by: 'quarter', known: 1, split: 'topic', type: 'panels', splits: 12 }),
    S('Liked and marked not interested', 'activity', { kind: 'like,not_interested', known: 1, by: 'topic', split: 'kind', top: 25, type: 'bars' }),
    S('Topics by hour', 'activity', { kind: LIKES, by: 'hour', known: 1, split: 'topic', type: 'matrix' }),
    S('Topics of posts and reels you saw', 'activity', { kind: SEEN, known: 1, by: 'topic', top: 20 }),
    S('Topics of posts you saved', 'activity', { kind: 'saved', known: 1, by: 'topic', top: 20 }),
    S('Topics and accounts', 'activity', { kind: LIKES, by: 'account', known: 1, split: 'topic', type: 'tiles', top: 120 })]],
  ['other', 'Everything else you did', [
    S('Every kind of activity', 'activity', { by: M, split: 'kind' }),
    S('Every kind of activity by year', 'activity', { by: 'year', split: 'kind', type: 'matrix' }),
    S('Marked not interested', 'activity', { kind: 'not_interested', by: M }),
    S('Accounts you hid most', 'activity', { kind: 'not_interested,profile_hidden', by: 'account', top: 20 }),
    S('Viewed posts, reels and stories', 'activity', { kind: SEEN, by: 'day', split: 'kind', type: 'columns' }, 'Instagram usually exports only the last few weeks.'),
    S('When you view', 'activity', { kind: SEEN, by: 'hour', split: 'weekday', type: 'matrix' }),
    S('Accounts you viewed most', 'activity', { kind: SEEN, by: 'account', top: 20 }),
    S('Comments', 'activity', { kind: 'comment', by: 'year' }),
    S('Polls, quizzes and questions', 'activity', { kind: 'poll,quiz,question,slider', by: M, split: 'kind' }),
    S('Whose polls you answer', 'activity', { kind: 'poll,quiz,question,slider', by: 'account', top: 15 }),
    S('Ads by account', 'activity', { kind: 'ad_view,ad_click', by: 'account', top: 20 })]],
  ['habits', 'Habits', [
    S('Sessions', 'sessions', { by: M }, 'Stretches of activity without a pause of half an hour.'),
    S('Minutes in sessions', 'sessions', { by: M, measure: 'minutes' }),
    S('Typical length of a session', 'sessions', { by: 'quarter', measure: 'median', type: 'lines' }, 'In minutes.'),
    S('Lengths of sessions', 'sessions', { by: 'sitting' }),
    S('Hour a session starts', 'sessions', { by: 'hour' }),
    S('Time of the week', 'sessions', { by: 'hour', split: 'weekday', type: 'matrix' }),
    S('Sessions per active day', 'sessions', { by: M, measure: 'per_day', type: 'lines' }),
    S('Active days', 'sessions', { by: M, measure: 'days' }),
    S('Minutes every day', 'sessions', { by: 'day', measure: 'minutes', type: 'calendar' })]],
  ['uploads', 'Your posts', [
    S('Uploads', 'uploads', { by: M, split: 'utype' }), S('Uploads by year', 'uploads', { by: 'year', split: 'utype' }), S('Accounts reached', 'uploads', { by: 'quarter', measure: 'reach', type: 'lines' }, 'By a typical story or post.'), S('Impressions', 'uploads', { by: 'quarter', measure: 'impressions', type: 'lines' }, 'Of a typical story or post.'),
    S('Reach by day of the week', 'uploads', { by: 'weekday', measure: 'reach' }), S('Reach by hour', 'uploads', { by: 'hour', measure: 'reach' }), S('Replies', 'uploads', { by: 'year', measure: 'replies' }), S('Profile visits', 'uploads', { by: 'year', measure: 'visits' })]],
  ['account', 'Logins and companies', [
    S('Logins and account activity', 'logins', { by: M, split: 'type' }), S('Devices by year', 'logins', { by: 'year', split: 'device', type: 'matrix' }), S('Places by year', 'logins', { by: 'year', split: 'place', type: 'matrix' }), S('Places', 'logins', { by: 'place', top: 20 }), S('Different internet addresses', 'logins', { by: 'year', measure: 'ips' }), S('Hour of logins', 'logins', { by: 'hour' }),
    S('Reports from companies', 'companies', { by: M, split: 'company' }), S('Companies that report most', 'companies', { by: 'company', top: 20 }), S('What companies report', 'companies', { by: 'what' }), S('Companies and what they report', 'companies', { by: 'company', split: 'what', top: 15 })]],
];

let options = null, of = null;                     // the menus, for the export that is open now
async function menus() {
  if (of !== meta.info) { options = await get('chart_options'); of = meta.info; }
  return options;
}
const COLS = [['1', 'One column'], ['2', 'Two columns'], ['3', 'Three columns']];

export async function gallery(p) {
  const o = await menus(), has = new Set(o.data.map(d => d.key)), kinds = new Set(o.kinds);
  const usable = s => has.has(s.data) && (!s.kind || s.kind.split(',').some(k => kinds.has(k)));
  const sets = SETS.map(([id, label, list]) => [id, label, list.filter(usable)]).filter(x => x[2].length);
  if (!sets.length) return page('Charts', null, empty('Nothing to chart in this export'));
  p.set ||= sets[0][0]; p.cols ||= '2';
  const out = h('div');
  const drawAll = () => {
    const q = (p.q || '').trim().toLowerCase(), shown = q ? sets.map(([id, l, list]) => [id, l, list.filter(s => `${s.title} ${s.sub || ''} ${l}`.toLowerCase().includes(q))]) : sets.filter(([id]) => id === p.set || p.set === 'all');
    // Charts with a date follow the filters above; charts of accounts always cover the whole export.
    const fitted = s => { const free = o.data.find(d => d.key === s.data).dated, by = s.by === M ? p.step || (p.from ? 'auto' : M) : s.by === 'quarter' && p.from ? p.step || 'auto' : s.by; return { ...s, by, ...(free && p.from ? { from: p.from, to: p.to } : {}) }; };
    const found = shown.filter(x => x[2].length);
    fill(out, found.length ? h('div.stack', found.map(([, label, list]) => { const wrap = section((q || p.set === 'all') && label, null, plots(p.cols, list.map(s => { const el = plot(fitted(s), { onrange: (a, b) => set({ from: a, to: b }), onempty: () => { el.remove(); if (!wrap.querySelector('.plot')) fill(wrap, empty('Nothing here in this period', label)); } }); return el; }))); return wrap; })) : empty('No chart by that name', 'Try “likes”, “year” or “reply”, or build your own.'));
  };
  const top = h('div.stack');
  const set = next => { Object.assign(p, next); draw(); };
  const draw = () => {
    fill(top, tabs([...sets.map(([id, label, list]) => [id, label, list.length]), ['all', 'All', sets.reduce((s, x) => s + x[2].length, 0)]], p.set, v => set({ set: v, q: '' })),
      h('div.filters', rangePicker(p.from, p.to, (from, to) => set({ from, to })), select('Show by', p.step, [['', 'Automatic'], ...Object.entries(PERIODS)], v => set({ step: v })), innerWidth >= 900 && select('Layout', p.cols, COLS, v => set({ cols: v })), searchBox(p.q, 'Find a chart', v => { p.q = v; drawAll(); })));
    drawAll();
  };
  draw();
  return page('Charts', 'Select part of a chart to see the records behind it. On charts over time, drag across to zoom in. The ⋯ menu changes a chart, keeps it, or saves it as a picture or CSV.', top, out);
}

// ------------------------------------------------------------ your own chart
const SMALLEST = { spec: { data: 'messages', by: M, split: 'side' } };
export async function builder(p) {
  const o = await menus();
  if (!o.data.length) return page('Build a chart', null, empty('Nothing to chart in this export'));
  p.spec ||= { ...SMALLEST.spec };
  if (!o.data.some(d => d.key === p.spec.data)) p.spec = { data: o.data[0].key };
  let info = null;
  const controls = h('div.stack.tight'), src = () => o.data.find(d => d.key === p.spec.data), change = (next, whole) => { p.spec = whole ? next : { ...p.spec, ...next }; clean(); draw(); view.update(p.spec); };
  const measureOf = () => src().measures.find(m => m[0] === p.spec.measure) || src().measures[0];
  // Leaves out what does not go together, so every combination gives an answer.
  const clean = () => {
    const s = p.spec, d = src(), dims = new Set([...d.dims.map(x => x[0]), ...(d.dated ? [...Object.keys(PERIODS), ...Object.keys(CYCLES), 'auto'] : [])]);
    if (!dims.has(s.by)) s.by = d.dated ? M : d.dims[0][0];
    if (!dims.has(s.split) || s.split === s.by) s.split = '';
    if (!d.measures.some(m => m[0] === s.measure)) s.measure = d.measures[0][0];
    if (s.measure2 && (!d.measures.some(m => m[0] === s.measure2) || d.dated || s.split)) s.measure2 = '';
    if (!typesFor(s, facts()).includes(s.type)) s.type = typesFor(s, facts())[0];
    if (!measureOf()[2] && ['running', 'share'].includes(s.trans)) s.trans = '';
    if (!facts().ordered && ['smooth', 'change'].includes(s.trans)) s.trans = '';
    delete s.title; delete s.sub;
  };
  const facts = () => { const s = p.spec, d = src(); return { ordered: s.by in PERIODS || s.by in CYCLES || s.by === 'auto' || !!d.dims.find(x => x[0] === s.by)?.[2], adds: measureOf()[2] }; };
  const view = plot(p.spec, { big: true, height: 380, caption: r => headline(p.spec, src(), r), onanswer: r => { info = r; }, onrange: (from, to) => change({ from, to }) });
  const names = (list, words) => list.map(k => [k, words[k] || k.replace(/^./, c => c.toUpperCase())]);
  const FILTERS = {
    kind: () => select('Kind of activity', p.spec.kind, [['', 'All kinds'], ...(p.spec.kind?.includes(',') ? [[p.spec.kind, p.spec.kind.split(',').map(k => KIND[k] || k).join(', ')]] : []), ...names(o.kinds, KIND)], v => change({ kind: v })),
    mkind: () => select('What was sent', p.spec.mkind, [['', 'Everything'], ...(p.spec.mkind?.includes(',') ? [[p.spec.mkind, p.spec.mkind.split(',').map(k => MKIND[k]).join(', ')]] : []), ...names(o.mkinds, MKIND)], v => change({ mkind: v })),
    side: () => select('Written by', p.spec.side, [['', 'Everybody'], ['me', 'You'], ['them', 'Others']], v => change({ side: v })),
    size: () => select('Conversations', p.spec.size, [['', 'All'], ['direct', 'One to one'], ['group', 'Groups']], v => change({ size: v })),
    rel: () => select('Account is', p.spec.rel, [['', 'Anyone'], ['following', 'An account you follow'], ['not_following', 'Not followed by you'], ['follower', 'A follower'], ['mutual', 'Both ways'], ['stranger', 'No connection']], v => change({ rel: v })),
    topic: () => select('Topic', p.spec.topic, [['', 'All topics'], ...meta.info.topics.map(t => [t, t]), ['-', 'Not identified']], v => change({ topic: v })),
    ptype: () => select('Type', p.spec.ptype, [['', 'All types'], ...Object.entries(PTYPE).filter(([k]) => k !== 'other')], v => change({ ptype: v })),
    list: () => select('List', p.spec.list, [['', 'Followers and following'], ...names(o.lists, LISTS)], v => change({ list: v })),
    utype: () => select('Kind', p.spec.utype, [['', 'All'], ...names(o.utypes, {})], v => change({ utype: v })),
    thread: () => chooser('Conversation', p.spec.data, 'chat', p.spec.thread, v => change({ thread: v })),
    user: () => chooser('Account', 'activity', 'account', p.spec.user, v => change({ user: v })),
    tag: () => chooser('Hashtag', 'activity', 'tag', p.spec.tag, v => change({ tag: v })),
    q: () => searchBox(p.spec.q, 'Containing the words', v => change({ q: v })),
  };
  function draw() {
    const s = p.spec, d = src(), f = facts(), dims = d.dims.map(x => [x[0], x[1]]), over = d.dated ? [...Object.entries(PERIODS), ...Object.entries(CYCLES)] : [], types = typesFor(s, f);
    const count = !f.ordered && select('Show', s.top || 15, [...new Set([5, 10, 15, 20, 30, 50, 100, 200, +s.top || 15])].sort((a, b) => a - b).map(n => [n, `Top ${n}`]), v => change({ top: v }));
    const splits = s.split && !(s.split in CYCLES) && !(s.split in PERIODS) && ['matrix', 'panels'].includes(s.type) && select('Groups', s.splits || '', [['', 'Automatic'], ...[4, 6, 9, 12, 16, 24, 40].map(n => [n, `Top ${n}`])], v => change({ splits: v }));
    fill(controls,
      h('div.filters', select('Data', s.data, o.data.map(x => [x.key, x.label]), v => change({ data: v, by: '', split: '', measure: '', type: '' }, true)), select('Measure', s.measure, d.measures.map(m => [m[0], m[1]]), v => change({ measure: v })), select('By', s.by, [...over, ...(s.by === 'auto' ? [['auto', 'Automatic']] : []), ...dims], v => change({ by: v })),
        select('Split by', s.split, [['', 'Not split'], ...dims, ...(d.dated ? [['year', 'Year'], ['weekday', 'Day of the week'], ['yearmonth', 'Month of the year'], ['hour', 'Hour of the day']] : [])].filter(x => x[0] !== s.by), v => change({ split: v })), !d.dated && !s.split && select('Compare with', s.measure2, [['', 'Nothing'], ...d.measures.filter(m => m[0] !== s.measure && m[2]).map(m => [m[0], m[1]])], v => change({ measure2: v })), count, splits),
      h('div.filters.more', select('Drawn as', s.type, types.map(t => [t, DRAW[t]]), v => change({ type: v })), !s.measure2 && select('Values', s.trans, Object.entries(TRANS).filter(([k]) => !k || (f.adds && ['running', 'share'].includes(k)) || (f.ordered && ['smooth', 'change'].includes(k))), v => { p.spec.trans = v; view.redraw(p.spec); }), (['columns', 'area'].includes(s.type) || (s.type === 'lines' && !s.split)) && h('label.check', h('input', { type: 'checkbox', checked: !!s.mean, onchange: e => { p.spec.mean = e.target.checked || ''; view.redraw(p.spec); } }), 'Average line'),
        d.dated && rangePicker(s.from, s.to, (from, to) => change({ from, to })), d.filters.map(x => FILTERS[x]?.())));
  }
  clean(); draw();
  view.redraw(p.spec);
  return page('Build a chart', 'Choose what to count and how to group it. Select part of the chart to see the records behind it.', controls, view,
    h('div.actions', btn('Start again', () => nav.go('builder', { spec: { ...SMALLEST.spec } }, true)), btn('Keep this chart', () => { board.push({ ...p.spec, title: headline(p.spec, src(), info) }); nav.go('kept'); })));
}
const headline = (s, d, r) => { const by = PERIODS[s.by] || CYCLES[s.by] || d.dims.find(x => x[0] === s.by)?.[1] || 'period', sp = s.split && (PERIODS[s.split] || CYCLES[s.split] || d.dims.find(x => x[0] === s.split)?.[1]); return `${r?.measure || d.label} by ${by.toLowerCase()}${sp ? ` and ${sp.toLowerCase()}` : ''}`; };

// --------------------------------------------------------------- compare
const VERSUS = {
  years: { label: 'Years', data: { messages: 'Messages', activity: 'Liked posts', sessions: 'Sessions', follows: 'New followers' }, split: 'year', by: 'yearmonth' }, chats: { label: 'Conversations', data: { messages: 'Messages', replies: 'Replies', reactions: 'Reactions' }, split: 'chat' },
  accounts: { label: 'Accounts', data: { activity: 'Liked posts' }, split: 'account' }, topics: { label: 'Topics', data: { activity: 'Liked posts' }, split: 'topic' }, tags: { label: 'Hashtags', data: { activity: 'Liked posts' }, split: 'tag' }, kinds: { label: 'Kinds of activity', data: { activity: 'Entries' }, split: 'kind' },
};
export async function versus(p) {
  const o = await menus(), has = new Set(o.data.map(d => d.key)), modes = Object.entries(VERSUS).filter(([, m]) => Object.keys(m.data).some(k => has.has(k)));
  if (!modes.length) return page('Compare', null, empty('Nothing to compare in this export'));
  p.mode ||= modes[0][0];
  const mode = VERSUS[p.mode], datas = Object.entries(mode.data).filter(([k]) => has.has(k));
  if (!datas.some(([k]) => k === p.data)) p.data = datas[0][0];
  p.step ||= M;
  const base = () => ({ data: p.data, ...(p.data === 'activity' && p.mode !== 'kinds' ? { kind: LIKES } : {}), ...(p.data === 'follows' ? { list: 'follower' } : {}), ...(p.data === 'replies' ? { measure: 'count' } : {}), ...(p.mode === 'years' ? {} : { from: p.from, to: p.to }) });
  if (!p.keys?.length) {
    const r = p.mode === 'years' ? await answer({ ...base(), by: 'year' }) : await answer({ ...base(), by: mode.split, top: 12 });
    p.keys = (p.mode === 'years' ? r.x.map(x => x.k).slice(-4) : r.x.filter(x => x.k !== '-').slice(0, 4).map(x => x.k)).map(String);
    if (p.mode === 'years') p.allYears = r.x.map(x => x.k);
  }
  const spec = () => ({ ...base(), split: mode.split, skeys: p.keys.join('\n'), by: mode.by || p.step, type: 'lines', trans: p.trans || '' });
  const same = next => nav.go('versus', { ...p, ...next }, true), out = h('div.stack'), chips = h('div.chips'), chart = p.keys.length ? plot({ ...spec(), title: `${datas.find(([k]) => k === p.data)[1]} compared` }, { big: true, height: 340, figures: false, onanswer: r => table(r) }) : empty('Nothing chosen yet', 'Add something to compare.');
  function table(r) {
    // A row of figures for each one.
    const rows = r.s.filter(s => s.k !== OTHER).map((s, i) => { const v = r.v[i].map(x => x ?? 0), total = v.reduce((a, b) => a + b, 0), top = v.indexOf(Math.max(...v)), on = v.map((x, j) => x ? j : -1).filter(j => j >= 0), name = nameKey(r.sshown, s.k, s.label), at = j => j == null || j < 0 ? '–' : r.by === 'yearmonth' ? new Date(Date.UTC(2020, r.x[j].k - 1, 1)).toLocaleString(undefined, { month: 'long', timeZone: 'UTC' }) : bucketLabel(r.x[j].k); return { name, k: s.k, total, top: total ? `${at(top)} (${num(v[top])})` : '–', topn: v[top], active: on.length, avg: on.length ? total / on.length : 0, first: at(on[0]), last: at(on.at(-1)) }; });
    const all = rows.reduce((s, x) => s + x.total, 0) || 1, best = Math.max(...rows.map(x => x.total)) || 1, unit = r.by === 'yearmonth' ? 'month' : r.by;
    fill(chips, rows.map(x => h('button.chip.x', { type: 'button', title: 'Remove', onclick: () => same({ keys: p.keys.filter(k => k !== String(x.k)) }) }, x.name)));
    fill(out, grid([{ label: mode.label, cell: x => x.name, val: x => x.name }, { label: 'Total', cls: 'num', cell: x => num(x.total), val: x => x.total }, { label: 'Part of these', cls: 'num', cell: x => `${Math.round(x.total / all * 100)}%`, val: x => x.total }, { label: 'Compared with the largest', cls: 'num', cell: x => `${Math.round(x.total / best * 100)}%`, val: x => x.total }, { label: `Average per active ${unit}`, cls: 'num', cell: x => num(Math.round(x.avg * 10) / 10), val: x => x.avg }, { label: `Active ${unit}s`, cls: 'num', cell: x => num(x.active), val: x => x.active }, { label: 'Highest', cls: 'nowrap', cell: x => x.top, val: x => x.topn }, { label: 'First', cls: 'nowrap', cell: x => x.first }, { label: 'Last', cls: 'nowrap', cell: x => x.last }], rows, null, { csv: 'comparison' }));
  }
  const add = k => { k = String(k); if (k && !p.keys.includes(k)) same({ keys: [...p.keys, k].slice(-7) }); };
  const adder = p.mode === 'years' ? select('Add a year', '', [['', 'Choose…'], ...(p.allYears || []).filter(y => !p.keys.includes(y)).reverse().map(y => [y, y])], add) : chooser('Add', p.data, mode.split, '', add);
  return page('Compare', 'Up to seven at a time, on the same scale.',
    tabs(modes.map(([k, m]) => [k, m.label]), p.mode, v => nav.go('versus', { mode: v }, true)),
    h('div.filters', datas.length > 1 && select('Data', p.data, datas, v => same({ data: v, keys: p.mode === 'years' ? null : p.keys })), adder, p.mode !== 'years' && select('Show by', p.step, Object.entries(PERIODS), v => same({ step: v })), select('Values', p.trans, [['', TRANS['']], ['running', TRANS.running], ['smooth', TRANS.smooth], ['share', TRANS.share]], v => same({ trans: v })), p.mode !== 'years' && rangePicker(p.from, p.to, (from, to) => same({ from, to }))),
    chips, chart, out);
}

// ------------------------------------------------------------ kept charts
export async function kept(p) {
  if (!board.length) return page('Kept charts', null, empty('No charts kept yet', 'In the ⋯ menu of any chart, choose “Keep this chart”. They stay here until you close the app.'));
  p.cols ||= '2';
  const again = () => nav.go('kept', p, true), move = (i, by) => { const [c] = board.splice(i, 1); board.splice(i + by, 0, c); again(); };
  return page('Kept charts', 'Your own selection. It is forgotten when you close the app, because nothing is stored.',
    h('div.filters', innerWidth >= 900 && select('Layout', p.cols, COLS, v => { p.cols = v; again(); }), btn('Remove all', () => { board.length = 0; again(); })),
    plots(p.cols, board.map((s, i) => plot(s, { onkeep: again, tools: act => [i > 0 && act('Move forward', () => move(i, -1)), i < board.length - 1 && act('Move back', () => move(i, 1))] }))));
}
