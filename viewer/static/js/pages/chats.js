// Messages: the conversations themselves, and tables about them.
import { h, fill, get, num, pct, date, dateTime, duration, plural, select, searchBox, tabs, card, extLink, empty, toast, avatar, first, icon, span, bucketLabel, bucketRange, midDay, btn, MKIND } from '../util.js';
import { DAYS } from '../charts.js';
import { plot, plots } from '../plot.js';
import { rangePicker } from '../range.js';
import { table } from '../table.js';
import { nav, mediaEl, canEmbed, openPost } from '../media.js';
import { page, section, people as rowsOf, openPerson, personLink, patterns, facts, figs, ranked, grid, count } from '../ui.js';
import { friendFacts } from '../person.js';

const mlabel = rows => rows.map(r => ({ ...r, label: MKIND[r.key] || r.key }));

const FILTERS = ['mq', 'mkind', 'side', 'from', 'to', 'wd', 'hr', 'size', 'sender', 'owner'], on = v => v != null && v !== '';
export async function messages(p) {
  if (p.q) { p.mq = p.q; delete p.q; }
  p.tsort ||= 'last';
  const root = h('div.mail'), left = h('aside.threads'), right = h('div.convo');
  const pick = id => { p.tab = 'chat'; p.thread = id; p.around = ''; for (const k of FILTERS) p[k] = ''; mark(); show(); };
  const mark = () => { root.classList.toggle('open', !!p.thread || !!p.searchAll); left.querySelectorAll('[data-id]').forEach(b => b.setAttribute('aria-current', String(b.dataset.id === String(p.thread || '')))); };
  const list = table({
    api: 'threads', params: p, sortKeys: ['tsort', 'tdir', 'toff'], size: 40, emptyText: 'No conversations found.', query: () => ({ q: p.tq, size: p.tsize }), cols: [], onload: mark,
    body: rows => h('div', rows.map(t => h('button.thread', { type: 'button', 'data-id': t.id, onclick: () => { p.searchAll = false; pick(t.id); } }, avatar(t.title), h('span.prow-text', h('b', t.title), h('span', `${plural(t.count, 'message')}${t.size > 2 ? `, ${plural(t.size, 'person', 'people')}` : ''}${t.folder === 'message_requests' ? ', request' : ''}`)), h('small', date(t.last))))),
  });
  left.append(h('div.thread-tools', searchBox(p.tq, 'Find a chat', v => { p.tq = v; list.reload(); }),
    h('div.two', select('Show', p.tsize, [['', 'All chats'], ['direct', 'One to one'], ['group', 'Groups']], v => { p.tsize = v; list.reload(); }),
      select('Sort by', p.tsort, [['last', 'Most recent'], ['count', 'Most messages'], ['first', 'Newest chat'], ['sent', 'Most sent by you'], ['share', 'Largest part by you'], ['title', 'Name']], v => { p.tsort = v; list.reload(); }))), list);
  let seq = 0;
  const back = () => btn([icon('left'), 'All chats'], () => { p.thread = ''; p.searchAll = false; mark(); show(); }, 'ghost small only-narrow');
  async function show() {
    const mine = ++seq;
    if (!p.thread) {
      if (p.searchAll) return fill(right, h('header.thread-head', back(), h('h2', 'All conversations')), chat(p));
      return fill(right, h('div.pick-chat', h('h2', 'Choose a conversation'), h('p.muted', 'Or search for a word in all of them.'), btn('Search all conversations', () => { p.searchAll = true; mark(); show(); }, 'primary')));
    }
    right.classList.add('busy');
    try {
      const info = await get('thread', { thread: p.thread });
      if (mine !== seq) return;
      const go = v => { p.tab = v; show(); }, one = info.size <= 2, isStats = p.tab === 'stats';
      fill(right,
        h('header.thread-head', back(), h('button.prow-main', { type: 'button', disabled: !one, onclick: () => openPerson({ thread: +p.thread, username: info.username, name: info.title }) }, avatar(info.title), h('span.prow-text', h('b', info.title), h('span', `${plural(info.count, 'message')}, ${date(info.first)} to ${date(info.last)}`))),
          tabs([['chat', 'Read'], ['stats', 'Summary']], isStats ? 'stats' : 'chat', go)),
        isStats ? await summary(info, p, one) : chat(p));
    } catch (e) { if (mine === seq) fill(right, empty('Could not open this chat', e.message)); }
    finally { if (mine === seq) right.classList.remove('busy'); }
  }
  await show();
  root.append(left, right);
  mark();
  return h('div.page.flush', root);
}

// You and the others in two columns, worked out over the same messages.
const per = (a, b) => b ? num(Math.round(a / b * 10) / 10) : '–';
function sideBySide(f, other, go) {
  const { me = {}, them = {} } = f.sides, line = (label, k, show = num) => (me[k] || them[k]) && [label, show(me[k] || 0), show(them[k] || 0)], part = (label, k, of) => (me[k] || them[k]) && [label, me[of] ? pct((me[k] || 0) / me[of]) : '–', them[of] ? pct((them[k] || 0) / them[of]) : '–'];
  const long = x => x.longest?.n ? h('button.linkish', { type: 'button', onclick: () => go(x.longest) }, `${num(x.longest.n)} characters`) : '–';
  const rows = [line('Messages', 'n'), line('Texts', 'texts'), line('Words', 'words'), ['Words per text', per(me.words, me.texts), per(them.words, them.texts)], ['Longest text', long(me), long(them)], line('Questions', 'questions'), part('Part of texts with a question', 'questions', 'texts'), line('Photos and videos', 'media'), line('Voice messages', 'audio'), line('Shared posts, reels, stories and links', 'shared'), line('Reactions given', 'reactions'), line('Days with messages', 'days'), part('Between midnight and six', 'night', 'n'), part('On weekends', 'weekend', 'n')].filter(Boolean);
  return grid([{ label: '', cell: r => r[0] }, { label: 'You', cls: 'num', cell: r => r[1] }, { label: other, cls: 'num', cell: r => r[2] }], rows);
}
const chatFigures = f => figs([['Days with messages', num(f.days), `of ${num(f.span)}`], ['Average on those days', per((f.sides.me?.n || 0) + (f.sides.them?.n || 0), f.days)], f.busiest_n > 1 && ['Busiest day', h('button.linkish', { type: 'button', onclick: () => nav.go('day', { d: f.busiest }) }, midDay(f.busiest)), plural(f.busiest_n, 'message')], f.month && ['Busiest month', bucketLabel(f.month.k), plural(f.month.n, 'message')], f.weekday && ['Most active', `${DAYS[f.weekday.k]}, ${String(f.hour.k).padStart(2, '0')}:00`], f.streak > 1 && ['Most days in a row', num(f.streak), `until ${midDay(f.streak_end)}`], f.pause > 1 && ['Longest pause', span(f.pause), `until ${midDay(f.pause_end)}`],
  f.calls?.n > 0 && ['Calls', num(f.calls.n), `${duration(f.calls.secs)}, longest ${duration(f.calls.longest)}`], f.links > 0 && ['Texts with a link', num(f.links)], f.reacted > 0 && ['Messages with reactions', num(f.reacted)]]);
const yearTable = (f, open, all) => f.years.length > 0 && section('By year', null, grid([{ label: 'Year', val: r => r.k, cell: r => h('button.linkish', { type: 'button', onclick: () => open(r.k) }, r.k) }, count('Messages', 'n'), count('By you', 'sent'), { label: 'Part by you', cls: 'num', val: r => r.sent / r.n, cell: r => pct(r.sent / r.n) }, all && count('Conversations', 'chats'), count('Days', 'days'), { label: 'Per day', cls: 'num', val: r => r.n / r.days, cell: r => per(r.n, r.days) }, count('Words', 'words'), count('Photos, videos, voice', 'media'), count('Shared posts and links', 'shared')], f.years, r => open(r.k), { csv: 'messages-by-year' }));
const chatCharts = q => plots(2, [
  { by: 'month', split: 'side', title: 'Messages over time' }, { by: 'hour', split: 'weekday', type: 'matrix', title: 'Time of the week' }, { by: 'year', split: 'mkind', trans: 'share', title: 'What was sent' }, { data: 'replies', by: 'wait', measure: 'count', split: 'side', type: 'grouped', title: 'How long replies take' }].map(c => plot({ data: 'messages', ...q, ...c })));

async function summary(info, p, one) {
  const thread = p.thread, [s, f, m] = await Promise.all([get('thread_stats', { thread }), get('chat_figures', { thread }), one ? null : get('members', { thread })]);
  let friend = null;
  if (one) { try { friend = (await get('person', { thread })).friend; } catch { /* very short chats have no summary */ } }
  const share = s.total ? s.sent / s.total : 0, read = next => nav.go('messages', { thread, ...next }), day = k => { const [from, to] = bucketRange(k); read({ from, to }); };
  return h('div.stack.pad',
    friend ? facts([...friendFacts(friend, first(info.title), (v, x) => nav.go(v, x)), s.secs > 0 && ['Time in calls', duration(s.secs)]])
      : facts([['Messages', num(s.total)], ['Written by you', `${num(s.sent)} (${pct(share)})`], s.secs > 0 && ['Time in calls', duration(s.secs)]]),
    f.days > 0 && chatFigures(f),
    section('You and the others', null, sideBySide(f, one ? first(info.title) : 'Others', x => read({ around: x.id }))),
    m?.rows.length > 0 && section(`Members who wrote (${num(m.rows.length)})`, 'A conversation starts after twelve hours without a message.', grid([{ label: 'Member', val: r => r.name, cell: r => r.mine ? 'You' : r.name }, count('Messages', 'n'), { label: 'Part', cls: 'num', val: r => r.n, cell: r => pct(r.n / s.total) }, count('Words', 'words'), { label: 'Words per text', cls: 'num', val: r => r.texts ? r.words / r.texts : null, cell: r => per(r.words, r.texts) }, count('Questions', 'questions'), count('Photos, videos, voice', 'media'), count('Shared', 'shared'), count('Reactions given', 'given'), count('Reactions received', 'received'), count('Conversations started', 'starts'), count('Days', 'days'), { label: 'First', cls: 'nowrap', val: r => r.first, cell: r => date(r.first) }, { label: 'Last', cls: 'nowrap', val: r => r.last, cell: r => date(r.last) }], m.rows, r => read({ sender: r.person }), { csv: 'members', size: 30 })),
    yearTable(f, day),
    s.words.length > 0 && section('Frequent words', 'Common filler words are left out.', terms(s.words, r => read({ mq: r.key }))),
    s.emoji.length > 0 && section('Emoji in texts', null, terms(s.emoji, null)),
    s.reactions.length > 0 && section('Reactions', null, terms(s.reactions, null)),
    s.owners.length > 0 && section('Accounts whose posts were shared', null, h('div.chips', s.owners.map(o => h('button.chip', { type: 'button', onclick: () => nav.person({ user: o.key }) }, '@' + o.key, h('b', num(o.n)))))),
    section('What was sent', null, ranked(mlabel(s.kinds), r => read({ mkind: r.key }))),
    patterns('Show charts', () => chatCharts({ thread })));
}
// Words with their counts. onpick: null for plain labels, left out to search for the word.
export const terms = (rows, onpick) => h('div.chips', rows.map(r => onpick === null ? h('span.badge', r.label || r.key, h('span.muted', num(r.n))) : h('button.chip', { type: 'button', onclick: () => onpick ? onpick(r) : nav.go('search', { q: r.key }) }, r.label || r.key, h('b', num(r.n)))));

export async function chatstats(p) {
  const q = { from: p.from, to: p.to, size: p.size }, whole = !p.from && !p.size, [s, f] = await Promise.all([whole ? get('thread_stats', {}) : null, get('chat_figures', q)]), { me, them } = f.sides, total = (me?.n || 0) + (them?.n || 0), again = x => nav.go('chatstats', { ...p, ...x }, true);
  return page('Totals', 'All conversations together.',
    h('div.filters', rangePicker(p.from, p.to, (from, to) => again({ from, to })), select('Conversations', p.size, [['', 'All'], ['direct', 'One to one'], ['group', 'Groups']], v => again({ size: v }))),
    !total ? empty('No messages in this period') : [
      figs([['Messages', num(total)], ['Written by you', num(me?.n || 0), pct((me?.n || 0) / total)], ['Received', num(them?.n || 0)]]), chatFigures(f),
      h('div.grid2', section('You and the others', null, sideBySide(f, 'Others', x => nav.go('messages', { thread: x.thread, around: x.id }))),
        s && h('div.stack', s.threads && card('Largest conversations', null, ranked(s.threads, r => nav.go('messages', { thread: r.id }))), card('What was sent', null, ranked(mlabel(s.kinds), r => nav.go('messages', { searchAll: true, mkind: r.key }))))),
      yearTable(f, k => { const [from, to] = bucketRange(k); again({ from, to }); }, true),
      s && h('div.grid2', card('Messages by sender', null, ranked(s.senders.slice(0, 15).map(x => ({ ...x, label: x.mine ? 'You' : x.key })))), s.emoji.length > 0 && card('Emoji in texts', null, terms(s.emoji, null)), s.words.length > 0 && card('Frequent words', 'Of everybody together.', terms(s.words, r => nav.go('words', { q: r.key })))),
      patterns('Show charts', () => chatCharts(q))]);
}

function chat(p) {
  const PAGE = 80, MAX = 400;
  const box = h('div.chat', { tabindex: 0 }), root = h('div.chat-wrap');
  // Offsets count from the newest message. [lo, hi) is what is on screen.
  let lo = 0, hi = 0, total = 0, busy = false;
  const q = () => ({ thread: p.thread, q: p.mq, ...Object.fromEntries(FILTERS.slice(1).map(k => [k, p[k]])) });
  const searching = () => FILTERS.some(k => on(p[k])) || !p.thread;
  const bubble = m => {
    const url = m.link;
    const shared = (m.link || m.owner || m.caption) && h('div.shared',
      m.owner && h('button.linkish', { type: 'button', onclick: () => nav.person({ user: m.owner }) }, '@' + m.owner), m.caption && h('div.clamp', m.caption),
      url && h('span.row-actions', canEmbed(url) && h('button.ghost.small', { type: 'button', onclick: () => openPost([{ url, ptype: m.kind, kind: 'Shared in chat', username: m.owner, text: m.caption, ts: m.ms / 1000 }], 0) }, 'View'), extLink(url, 'Open ↗', 'a.button.ghost.small')));
    return h('div.msg', { class: m.mine ? 'mine' : '', 'data-id': m.id }, h('time', dateTime(m.ms / 1000)), h('b', m.mine ? 'You' : m.sender), h('div.msg-body',
      !p.thread && h('small', `In ${m.thread_title}`),
      m.kind === 'reaction' ? h('p.muted', m.text || 'Reacted') : m.text && h('p', m.text), shared, (m.media || []).map(([, uri]) => mediaEl(uri)),
      m.kind === 'call' && m.secs > 0 && h('p.muted', `Call, ${duration(m.secs)}`),
      m.kind === 'unavailable' && h('p.muted', 'Content not included in the export'),
      m.reactions.length > 0 && h('small', 'Reactions: ', m.reactions.map(r => `${r[0]} ${r[1]}`).join(', ')),
      searching() && h('button.linkish', { type: 'button', onclick: () => { p.thread ? (p.around = m.id, FILTERS.forEach(k => { p[k] = ''; }), draw()) : nav.go('messages', { thread: m.thread, around: m.id }); } }, 'Show in conversation')));
  };
  const older = h('button.ghost.small', { type: 'button', onclick: () => load('older') }, 'Load older'), newer = h('button.ghost.small', { type: 'button', onclick: () => load('newer') }, 'Load newer');
  const label = h('span.muted');
  async function load(dir) {
    if (busy) return;
    busy = true;
    try {
      const offset = dir === 'newer' ? Math.max(0, lo - PAGE) : hi, limit = dir === 'newer' ? lo - offset : PAGE;
      const r = await get('messages', { ...q(), limit, offset, around: dir === 'start' ? p.around : '' });
      total = r.total;
      const els = r.rows.reverse().map(bubble);
      if (dir === 'start') { lo = r.offset; hi = lo + els.length; fill(box, els); }
      else if (dir === 'older') { const before = box.scrollHeight - box.scrollTop; hi += els.length; box.prepend(...els); while (box.childElementCount > MAX) { box.lastChild.remove(); lo++; } box.scrollTop = box.scrollHeight - before; }
      else { lo = offset; box.append(...els); while (box.childElementCount > MAX) { box.firstChild.remove(); hi--; } }
      older.hidden = hi >= total; newer.hidden = lo <= 0;
      label.textContent = total ? `${num(total - hi + 1)}–${num(total - lo)} of ${num(total)}` : '';
      if (!total) fill(box, empty(!p.thread && !FILTERS.some(k => on(p[k])) ? 'Type a word to search all conversations' : 'No messages found'));
      if (dir === 'start') requestAnimationFrame(() => {
        const hit = p.around && box.querySelector(`[data-id="${CSS.escape(String(p.around))}"]`);
        if (hit) { hit.classList.add('hit'); box.scrollTop += hit.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2; } else box.scrollTop = box.scrollHeight;
      });
    } catch (e) { toast(e.message); } finally { busy = false; }
  }
  const chips = h('div.chips.chat-chips'), set = (k, v) => { p[k] = v; p.around = ''; load('start'); };
  const draw = () => {
    fill(root, h('div.chat-tools', searchBox(p.mq, 'Words in messages', v => set('mq', v)), select('Kind', p.mkind, [['', 'Everything'], ...(p.mkind?.includes(',') ? [[p.mkind, 'Several kinds']] : []), ...Object.entries(MKIND)], v => set('mkind', v)),
      select('Written by', p.side, [['', 'Everybody'], ['me', 'You'], ['them', 'Others']], v => set('side', v)), rangePicker(p.from, p.to, (a, b) => { p.from = a; p.to = b; p.around = ''; draw(); }), h('div.chat-bar', older, label, newer)), chips, box);
    const some = [on(p.wd) && [DAYS[p.wd], 'wd'], on(p.hr) && [`Around ${String(p.hr).padStart(2, '0')}:00`, 'hr'], p.size && [p.size === 'group' ? 'Groups' : 'One to one', 'size'], p.sender && ['One member', 'sender'], p.owner && ['@' + p.owner, 'owner']].filter(Boolean);
    fill(chips, some.map(([l, k]) => h('button.chip.x', { type: 'button', title: 'Remove filter', onclick: () => { p[k] = ''; draw(); } }, l)));
    chips.hidden = !some.length;
    load('start');
  };
  draw();
  return root;
}

// -------------------------------------------------------------- by person
export async function history(p) {
  p.sort ||= 'total';
  const b = await get('bonds');
  const n = (label, sort, cell) => ({ label, sort, cls: 'num', cell: cell || (r => num(r[sort])) }), d = (label, sort) => ({ label, sort, cls: 'nowrap', cell: r => date(r[sort]) });
  const list = table({ api: 'friendships', params: p, size: 40, query: () => ({ q: p.q }), onrow: openPerson, emptyText: 'No one-to-one conversations found.', cols: [
    { label: 'Person', sort: 'name', asc: true, cell: personLink }, n('Messages', 'total'), n('By you', 'sent', r => `${num(r.sent)} (${pct(r.sent / r.total)})`), d('First', 'first'), d('Last', 'last'), n('Days', 'days'), n('Last 60 days', 'recent'), n('Most days in a row', 'streak'), n('Posts received', 'reels_in'), n('Posts sent', 'reels_out'),
    ...[['Your reply time', 'reply_me'], ['Their reply time', 'reply_them']].map(([l, k]) => ({ ...n(l, k, r => r[k] == null ? '–' : duration(r[k])), asc: true })), { ...n('Started by you', 'starts_me', r => r.starts ? pct(r.starts_me / r.starts) : '–'), off: true }, { ...n('Conversations started', 'starts'), off: true }, { ...n('Longest pause', 'gap', r => span(r.gap / 86400)), off: true }, { ...n('Most in a day', 'best_day_n', r => `${num(r.best_day_n)} (${midDay(r.best_day)})`), off: true }, { label: 'Busiest month', off: true, cls: 'nowrap', cell: r => bucketLabel(r.peak) }] });
  const part = (title, sub, rows, line) => rows.length > 0 && section(title, sub, rowsOf(rows.slice(0, 8), line));
  return page('By person', 'One-to-one conversations only. Reply times are typical ones and leave out pauses of more than twelve hours.',
    h('div.filters', searchBox(p.q, 'Name', v => { p.q = v; list.reload(); })), list,
    h('div.grid2',
      part('More contact than before', 'Last 60 days compared with the year before.', b.closer, r => `${num(r.recent)} messages in the last 60 days, ${num(r.before)} on average before`),
      part('No contact for six months or more', 'Conversations with at least 100 messages.', b.drifted, r => `${num(r.total)} messages, last one ${span(r.quiet)} ago, most in ${bucketLabel(r.peak)}`),
      part('Deleted accounts', 'The account no longer exists, but the conversation is in your export.', b.gone, r => `${plural(r.total, 'message')}, ${date(r.first)} to ${date(r.last)}`)));
}

export async function open() {
  const b = await get('bonds');
  const q = (title, none, rows) => section(`${title} (${num(rows.length)})`, null, rows.length ? h('div.records', rows.map(r => h('button.record', { type: 'button', onclick: () => nav.go('messages', { thread: r.thread, around: r.message }) }, h('span', h('b', r.name), ` ${date(r.last)}`), h('p', r.text)))) : h('p.muted', none));
  return page('Unanswered and requests', 'Conversations that ended on a question, and messages from people you don’t follow.',
    h('div.grid2', q('Questions to you without an answer', 'None.', b.waiting_me), q('Your questions without an answer', 'None.', b.waiting_them)),
    section(`Message requests (${num(b.requests.length)})`, 'Instagram keeps these in a separate folder. Be careful with links from strangers.', b.requests.length ? h('div.records', b.requests.map(r => h('button.record', { type: 'button', onclick: () => nav.go('messages', { thread: r.thread }) }, h('span', h('b', r.name), ` ${date(r.last)}`), h('p', r.text || 'Shared something')))) : h('p.muted', 'None.')));
}

export async function words(p) {
  const v = await get('voice'), out = h('div.stack'), written = w => h('button.linkish', { type: 'button', onclick: () => nav.go('messages', { searchAll: true, mq: w.key, side: 'me' }) }, w.key);
  let seq = 0;
  const find = async () => {
    const mine = ++seq;
    if ((p.q || '').trim().length < 2) return fill(out);
    out.classList.add('busy');
    try {
      const r = await get('word', { q: p.q });
      if (mine !== seq) return;
      const open = x => nav.go('messages', { searchAll: true, mq: p.q, ...x }), quote = ([m], label) => m && h('button.record', { type: 'button', onclick: () => nav.go('messages', { thread: m.thread, around: m.id }) }, h('span', h('b', label), ` ${date(m.ts)}, ${m.mine ? 'you' : m.sender}`), h('p', m.text));
      fill(out, !r.n ? empty('Nobody wrote that', 'Try a shorter form of the word.') : [figs([['Messages with it', num(r.n)], ['By you', num(r.by_you), pct(r.by_you / r.n)], ['Conversations', num(r.chats)], ['People who wrote it', num(r.people)]]), h('div.actions', btn('Read them', () => open({}))), h('div.grid2', quote(r.first, 'First'), quote(r.last, 'Last')),
        h('div.grid2', card('By year', null, ranked(r.years.map(y => ({ label: y.k, key: y.k, n: y.n })), y => { const [from, to] = bucketRange(y.key); open({ from, to }); })), card('Who wrote it', null, ranked(r.senders.map(x => ({ label: x.mine ? 'You' : x.name, n: x.n })))), card('Where', null, ranked(r.threads.map(t => ({ label: t.name, n: t.n, thread: t.thread })), t => nav.go('messages', { thread: t.thread, mq: p.q })))),
        plot({ data: 'messages', q: p.q, mkind: 'text', by: 'auto', split: 'side', title: `“${p.q}” over time` })]);
    } catch (e) { if (mine === seq) fill(out, empty('Could not look that up', e.message)); } finally { if (mine === seq) out.classList.remove('busy'); }
  };
  find();
  const look = section('Look up a word', 'How often it was written in all your conversations, by whom and when.', h('div.filters', searchBox(p.q, 'Word or phrase', x => { p.q = x; find(); })), out);
  if (!v.words.length && !v.emoji.length) return page('Words and emoji', null, look, empty('Not enough messages', 'There are too few texts from you.'));
  const { me, them } = v.style, part = k => [me, them].map(x => x.texts ? pct(x[k] / x.texts) : '–');
  return page('Words and emoji', `From the messages you wrote, about ${num(v.written)} words in total and ${num(v.different)} different ones.`, look,
    section('How messages are written', 'Part of all texts.', grid([{ label: '', cell: r => r[0] }, { label: 'You', cls: 'num', cell: r => r[1] }, { label: 'Others', cls: 'num', cell: r => r[2] }], [['With laughter', 'laugh'], ['With an emoji', 'emoji'], ['With a question mark', 'question'], ['With an exclamation mark', 'exclaim'], ['Only one word', 'one'], ['All in capitals', 'shout'], ['With a link', 'links']].map(([l, k]) => [l, ...part(k)]))),
    v.words.length > 0 && section('Words you use more than others do', 'Compared with what the people in your conversations write. Select a word to see the messages.',
      grid([{ label: 'Word', val: w => w.key, cell: written }, count('Times used', 'n'), count('By others', 'others'), { label: 'Compared with others', cls: 'num', val: w => w.x, cell: w => `${num(w.x)}× as often` }], v.words, null, { csv: 'typical-words', size: 20 })),
    v.years.length > 1 && section('Words of each year', 'Words you used more in that year than in the others.', grid([{ label: 'Year', val: y => y.year, cell: y => y.year }, { label: 'Words', cls: 'wide', cell: y => terms(y.words, w => { const [from, to] = bucketRange(y.year); nav.go('messages', { searchAll: true, mq: w.key, side: 'me', from, to }); }) }, count('Words written', 'total'), count('Different words', 'different')], v.years)),
    v.common.length > 0 && section('Words you use most', 'Common filler words are left out.', terms(v.common.slice(0, 80), w => nav.go('messages', { searchAll: true, mq: w.key, side: 'me' }))),
    v.emoji.length > 0 && section('Emoji', null, grid([{ label: 'Emoji', cell: e => e.key }, count('By you', 'n'), count('By others', 'others')], v.emoji, null, { size: 15 })));
}

// ------------------------------------------------ groups, reactions, posts, calls
const toChat = (r, x) => nav.go('messages', { thread: r.thread, ...x });
export async function groupchats(p) {
  const { rows } = await get('group_chats'), out = h('div'), sum = k => rows.reduce((s, r) => s + r[k], 0);
  if (!rows.length) return page('Groups', null, empty('No group chats in this export'));
  const draw = () => { const q = (p.q || '').toLowerCase(), hit = rows.filter(r => r.name.toLowerCase().includes(q)); fill(out, hit.length ? grid([{ label: 'Group', val: r => r.name, cell: r => h('button.linkish', { type: 'button', onclick: () => toChat(r, { tab: 'stats' }) }, r.name) }, count('Members', 'size'), count('Members who wrote', 'writers'), count('Messages', 'n'), count('By you', 'sent'), { label: 'Part by you', cls: 'num', val: r => r.sent / r.n, cell: r => pct(r.sent / r.n) }, { label: 'Your place', cls: 'num', val: r => r.rank, cell: r => r.rank ? `${num(r.rank)} of ${num(r.writers)}` : '–' }, { label: 'Most messages by', val: r => r.top, cell: r => r.top ? `${r.top} (${pct(r.top_n / r.n)})` : '–' }, { label: 'First', cls: 'nowrap', val: r => r.first, cell: r => date(r.first) }, { label: 'Last', cls: 'nowrap', val: r => r.last, cell: r => date(r.last) }], hit, r => toChat(r, { tab: 'stats' }), { csv: 'groups', size: 50 }) : empty('No group by that name')); };
  draw();
  return page('Groups', 'Conversations with more than two people. Select one for its members.', figs([['Groups', num(rows.length)], ['Messages', num(sum('n'))], ['Written by you', num(sum('sent')), pct(sum('sent') / (sum('n') || 1))], ['You never wrote in', num(rows.filter(r => !r.sent).length)], ['You wrote the most in', num(rows.filter(r => r.rank === 1).length)]]),
    h('div.filters', searchBox(p.q, 'Name', v => { p.q = v; draw(); })), out, patterns('Show charts', () => plots(2, plot({ data: 'messages', size: 'group', by: 'chat', split: 'side', title: 'Largest groups' }), plot({ data: 'messages', size: 'group', by: 'quarter', split: 'chat', title: 'Groups over time' }))));
}

export async function reactions(p) {
  const r = await get('reactions', { from: p.from, to: p.to }), sum = k => r.people.reduce((s, x) => s + x[k], 0), all = r.emoji.reduce((s, e) => s + e.n, 0);
  return page('Reactions', 'Emoji put on messages, by you and to you.',
    h('div.filters', rangePicker(p.from, p.to, (from, to) => nav.go('reactions', { from, to }, true))),
    !all ? empty('No reactions in this period') : [figs([['Reactions', num(all)], ['Given by you', num(sum('by_you'))], ['Given to you', num(sum('to_you'))], ['Different emoji', num(r.emoji.length)], ['Most used', r.emoji[0].key, plural(r.emoji[0].n, 'time')]]),
      h('div.grid2', section('Emoji', null, grid([{ label: 'Emoji', cell: e => e.key }, count('All', 'n'), count('By you', 'by_you'), count('To you', 'to_you'), count('People', 'people')], r.emoji, null, { csv: 'reaction-emoji', size: 15 })),
        section('People', 'You put reactions on their messages, and they on yours.', grid([{ label: 'Person', val: x => x.name, cell: x => x.name }, count('By you', 'by_you'), { label: 'Your usual', cell: x => x.fav_you || '–' }, count('To you', 'to_you'), { label: 'Their usual', cell: x => x.fav_them || '–' }], r.people, null, { csv: 'reaction-people', size: 15 }))),
      r.top.length > 0 && section('Messages with the most reactions', null, grid([{ label: 'Reactions', cls: 'nowrap', val: m => m.n, cell: m => `${num(m.n)}  ${[...m.emoji].slice(0, 12).join('')}` }, { label: 'Message', cls: 'wide', cell: m => h('div.clamp', m.text || MKIND[m.kind]) }, { label: 'By', val: m => m.sender, cell: m => m.mine ? 'You' : m.sender }, { label: 'Conversation', val: m => m.chat, cell: m => m.chat }, { label: 'Date', cls: 'nowrap', val: m => m.ts, cell: m => date(m.ts) }], r.top, m => toChat(m, { around: m.id }), { size: 20 })),
      patterns('Show charts', () => plots(2, plot({ data: 'reactions', from: p.from, to: p.to, by: 'auto', split: 'side', title: 'Reactions over time' }), plot({ data: 'reactions', from: p.from, to: p.to, by: 'year', split: 'emoji', type: 'matrix', title: 'Emoji by year' })))]);
}

export async function shared(p) {
  const s = await get('shares'), out = h('div'), when = [{ label: 'First', cls: 'nowrap', val: r => r.first, cell: r => date(r.first) }, { label: 'Last', cls: 'nowrap', val: r => r.last, cell: r => date(r.last) }];
  if (!s.senders.length && !s.accounts.length) return page('Shared posts', null, empty('No posts were shared in your conversations'));
  p.tab ||= s.accounts.length ? 'accounts' : 'senders';
  const draw = () => {
    const q = (p.q || '').toLowerCase(), fits = (...t) => t.some(x => (x || '').toLowerCase().includes(q));
    fill(out, p.tab === 'posts' ? grid([{ label: 'Post', cls: 'wide', cell: r => h('div', h('strong', r.owner ? '@' + r.owner : MKIND[r.kind]), h('div.clamp.muted', r.caption)) }, count('Times', 'n'), count('By you', 'by_you'), count('Conversations', 'chats'), when[1], { label: '', cls: 'nowrap end', cell: r => h('span.row-actions', canEmbed(r.link) && h('button.ghost.small', { type: 'button', onclick: () => openPost([{ url: r.link, ptype: r.kind, kind: 'Shared in chat', username: r.owner, text: r.caption, ts: r.last }], 0) }, 'View'), extLink(r.link, 'Open ↗', 'a.button.ghost.small')) }], s.posts.filter(r => fits(r.owner, r.caption)), null, { size: 30 })
      : p.tab === 'senders' ? grid([{ label: 'Person', val: r => r.name, cell: r => r.mine ? 'You' : r.name }, count('Shared', 'n'), count('Reels', 'reels'), count('Posts', 'posts'), count('Stories', 'stories'), count('Different accounts', 'accounts'), when[1]], s.senders.filter(r => fits(r.name)), null, { csv: 'who-shares', size: 50 })
        : grid([{ label: 'Account', val: r => r.username, cell: r => h('button.linkish', { type: 'button', onclick: () => openPerson(r) }, '@' + r.username) }, count('Shared', 'n'), count('By you', 'by_you'), count('By others', 'by_others'), count('Conversations', 'chats'), { label: 'You follow', val: r => r.following ? 1 : 0, cell: r => r.following ? 'yes' : 'no' }, ...when, { label: '', cls: 'end', cell: r => btn('Messages', () => nav.go('messages', { searchAll: true, owner: r.username }), 'ghost small') }], s.accounts.filter(r => fits(r.username, r.name)), openPerson, { csv: 'shared-accounts', size: 50 }));
  };
  draw();
  return page('Shared posts', `Posts, reels and stories sent in your conversations, from ${plural(s.accounts_n, 'account')}.`,
    tabs([['accounts', 'Accounts', s.accounts.length], ['posts', 'Shared more than once', s.posts.length], ['senders', 'Who shares', s.senders.length]], p.tab, v => nav.go('shared', { tab: v }, true)), h('div.filters', searchBox(p.q, 'Find', v => { p.q = v; draw(); })), out,
    patterns('Show charts', () => plots(2, plot({ data: 'messages', mkind: 'reel,post,story', by: 'month', split: 'side', title: 'Shared posts over time' }), plot({ data: 'messages', by: 'quarter', split: 'owner', type: 'matrix', mkind: 'reel,post,story', title: 'Accounts over time' }))));
}

export async function calls() {
  const { chats, rows } = await get('calls'), secs = chats.reduce((s, c) => s + (c.secs || 0), 0), done = rows.filter(r => r.secs > 0), long = [...done].sort((a, b) => b.secs - a.secs)[0], n = chats.reduce((s, c) => s + c.n, 0), answered = chats.reduce((s, c) => s + c.answered, 0);
  if (!rows.length) return page('Calls', null, empty('No calls in this export'));
  return page('Calls', 'Audio and video calls in your conversations. The export notes how long a call took, not who took part.',
    figs([['Calls', num(n)], ['With a length', num(answered), pct(answered / n)], ['Time in calls', duration(secs)], ['Average', answered && duration(secs / answered)], long && ['Longest', duration(long.secs), `${long.name}, ${date(long.ts)}`]]),
    section('By conversation', null, grid([{ label: 'Conversation', val: r => r.name, cell: r => h('button.linkish', { type: 'button', onclick: () => toChat(r, { mkind: 'call' }) }, r.name) }, count('Calls', 'n'), count('With a length', 'answered'), count('Time', 'secs', duration), { label: 'Average', cls: 'num', val: r => r.answered ? r.secs / r.answered : null, cell: r => r.answered ? duration(r.secs / r.answered) : '–' }, count('Longest', 'longest', duration), { label: 'Last', cls: 'nowrap', val: r => r.last, cell: r => date(r.last) }], chats, r => toChat(r, { mkind: 'call' }), { csv: 'calls-by-conversation', size: 20 })),
    section('Every call', rows.length === 1000 ? 'The latest thousand.' : null, grid([{ label: 'Date', cls: 'nowrap', val: r => r.ts, cell: r => dateTime(r.ts) }, { label: 'Conversation', val: r => r.name, cell: r => r.name }, { label: 'Length', cls: 'num', val: r => r.secs, cell: r => r.secs ? duration(r.secs) : '–' }, { label: 'Note in the export', cls: 'wide', val: r => r.text, cell: r => r.text }], rows, r => toChat(r, { around: r.id }), { csv: 'calls', size: 30 })),
    patterns('Show charts', () => plots(2, plot({ data: 'messages', measure: 'minutes', by: 'month', title: 'Minutes in calls' }), plot({ data: 'messages', mkind: 'call', by: 'hour', title: 'Hour of the calls' }))));
}
