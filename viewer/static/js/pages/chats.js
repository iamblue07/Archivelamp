// Messages: the conversations themselves, and tables about them.
import { h, fill, get, num, pct, date, dateTime, duration, plural, select, searchBox, tabs, card, extLink, empty, toast, avatar, first, icon, span, bucketLabel, btn } from '../util.js';
import { columns, legend, heatmap, heatTable, chartCard, fillGaps, seriesTable, C } from '../charts.js';
import { table } from '../table.js';
import { nav, mediaEl, canEmbed, openPost } from '../media.js';
import { page, section, people as rowsOf, openPerson, personLink, patterns, facts, ranked, grid } from '../ui.js';
import { friendFacts } from '../person.js';

const MKIND = { text: 'Text', reel: 'Shared reels', post: 'Shared posts', story: 'Stories', link: 'Links', photo: 'Photos', video: 'Videos', audio: 'Voice messages', call: 'Calls', reaction: 'Reactions', unavailable: 'Not in export' };
const mlabel = rows => rows.map(r => ({ ...r, label: MKIND[r.key] || r.key }));

export async function messages(p) {
  p.tsort ||= 'last';
  const root = h('div.mail'), left = h('aside.threads'), right = h('div.convo');
  const pick = id => { p.tab = 'chat'; p.thread = id; p.around = ''; p.mq = ''; p.mkind = ''; mark(); show(); };
  const mark = () => { root.classList.toggle('open', !!p.thread || !!p.searchAll); left.querySelectorAll('[data-id]').forEach(b => b.setAttribute('aria-current', String(b.dataset.id === String(p.thread || '')))); };
  const list = table({
    api: 'threads', params: p, sortKeys: ['tsort', 'tdir', 'toff'], size: 40, emptyText: 'No conversations found.', query: () => ({ q: p.tq, size: p.tsize }), cols: [], onload: mark,
    body: rows => h('div', rows.map(t => h('button.thread', { type: 'button', 'data-id': t.id, onclick: () => { p.searchAll = false; pick(t.id); } }, avatar(t.title), h('span.prow-text', h('b', t.title), h('span', `${plural(t.count, 'message')}${t.size > 2 ? `, ${plural(t.size, 'person', 'people')}` : ''}${t.folder === 'message_requests' ? ', request' : ''}`)), h('small', date(t.last))))),
  });
  left.append(h('div.thread-tools', searchBox(p.tq, 'Find a chat', v => { p.tq = v; list.reload(); }),
    h('div.two', select('Show', p.tsize, [['', 'All chats'], ['direct', 'One to one'], ['group', 'Groups']], v => { p.tsize = v; list.reload(); }),
      select('Sort by', p.tsort, [['last', 'Most recent'], ['count', 'Most messages'], ['first', 'Newest chat'], ['sent', 'Most sent by you']], v => { p.tsort = v; list.reload(); }))), list);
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

async function summary(info, p, one) {
  const s = await get('thread_stats', { thread: p.thread });
  let f = null;
  if (one) { try { f = (await get('person', { thread: p.thread })).friend; } catch { /* very short chats have no summary */ } }
  const share = s.total ? s.sent / s.total : 0;
  return h('div.stack.pad',
    f ? facts([...friendFacts(f, first(info.title), (v, x) => nav.go(v, x)), s.secs > 0 && ['Time in calls', duration(s.secs)]])
      : facts([['Messages', num(s.total)], ['Written by you', `${num(s.sent)} (${pct(share)})`], s.secs > 0 && ['Time in calls', duration(s.secs)]]),
    !one && s.senders.length > 0 && section('Messages by member', null, ranked(s.senders.slice(0, 15).map(x => ({ ...x, label: x.mine ? 'You' : x.key })))),
    s.words.length > 0 && section('Frequent words', 'Common filler words are left out.', terms(s.words)),
    s.emoji.length > 0 && section('Emoji', null, terms(s.emoji.slice(0, 12), null)),
    s.owners.length > 0 && section('Accounts whose posts were shared', null, h('div.chips', s.owners.slice(0, 14).map(o => h('button.chip', { type: 'button', onclick: () => nav.person({ user: o.key }) }, '@' + o.key, h('b', num(o.n)))))),
    section('What was sent', null, ranked(mlabel(s.kinds))),
    patterns('Show charts', () => stats(s, p)));
}
// Words with their counts. onpick: null for plain labels, left out to search for the word.
export const terms = (rows, onpick) => h('div.chips', rows.map(r => onpick === null ? h('span.badge', r.label || r.key, h('span.muted', num(r.n))) : h('button.chip', { type: 'button', onclick: () => onpick ? onpick(r) : nav.go('search', { q: r.key }) }, r.label || r.key, h('b', num(r.n)))));

function stats(s, p) {
  const ser = [{ key: 'mine', label: 'You', color: C(1) }, { key: 'theirs', label: p.thread ? 'Them' : 'Others', color: C(2) }];
  return h('div.stack',
    s.months.length > 0 && chartCard('Messages over time', 'By month.', [legend(ser), columns(fillGaps(s.months, 'month'), ser)], seriesTable(s.months, ser)),
    s.heat.length > 0 && chartCard('Time of day', 'When messages are sent.', heatmap(s.heat), heatTable(s.heat)));
}
export async function chatstats(p) {
  const s = await get('thread_stats', {});
  const share = s.total ? s.sent / s.total : 0;
  return page('Totals', 'All conversations together, groups included.',
    h('section.card', facts([['Messages', num(s.total)], ['Sent by you', `${num(s.sent)} (${pct(share)})`], ['Received', num(s.total - s.sent)], s.secs > 0 && ['Time in calls', duration(s.secs)]])),
    h('div.grid2', s.threads && card('Largest conversations', null, ranked(s.threads, r => nav.go('messages', { thread: r.id }))), card('Messages by sender', null, ranked(s.senders.slice(0, 12).map(x => ({ ...x, label: x.mine ? 'You' : x.key })))), card('What was sent', null, ranked(mlabel(s.kinds)))),
    patterns('Show charts', () => stats(s, p)));
}

function chat(p) {
  const PAGE = 80, MAX = 400;
  const box = h('div.chat', { tabindex: 0 }), root = h('div.chat-wrap');
  // Offsets count from the newest message. [lo, hi) is what is on screen.
  let lo = 0, hi = 0, total = 0, busy = false;
  const q = () => ({ thread: p.thread, q: p.mq, mkind: p.mkind });
  const searching = () => p.mq || p.mkind || !p.thread;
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
      searching() && h('button.linkish', { type: 'button', onclick: () => { p.thread ? (p.around = m.id, p.mq = '', p.mkind = '', draw()) : nav.go('messages', { thread: m.thread, around: m.id }); } }, 'Show in conversation')));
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
      if (!total) fill(box, empty(searching() && !p.mq && !p.mkind ? 'Type a word to search all conversations' : 'No messages found'));
      if (dir === 'start') requestAnimationFrame(() => {
        const hit = p.around && box.querySelector(`[data-id="${CSS.escape(String(p.around))}"]`);
        if (hit) { hit.classList.add('hit'); box.scrollTop += hit.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 2; } else box.scrollTop = box.scrollHeight;
      });
    } catch (e) { toast(e.message); } finally { busy = false; }
  }
  const draw = () => {
    fill(root, h('div.chat-tools', searchBox(p.mq, 'Words in messages', v => { p.mq = v; p.around = ''; load('start'); }), select('Kind', p.mkind, [['', 'Everything'], ...Object.entries(MKIND)], v => { p.mkind = v; p.around = ''; load('start'); }), h('div.chat-bar', older, label, newer)), box);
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
    { label: 'Person', sort: 'name', asc: true, cell: personLink }, n('Messages', 'total'), n('By you', 'sent', r => `${num(r.sent)} (${pct(r.sent / r.total)})`), d('First', 'first'), d('Last', 'last'), n('Days', 'days'), n('Last 60 days', 'recent'), n('Most days in a row', 'streak'), n('Posts received', 'reels_in'), n('Posts sent', 'reels_out')] });
  const part = (title, sub, rows, line) => rows.length > 0 && section(title, sub, rowsOf(rows.slice(0, 8), line));
  return page('By person', 'One-to-one conversations only. Select a column heading to sort.',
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

export async function words() {
  const v = await get('voice');
  if (!v.words.length && !v.emoji.length) return page('Words and emoji', null, empty('Not enough messages', 'There are too few texts from you.'));
  return page('Words and emoji', `From the messages you wrote, about ${num(v.written)} words in total.`,
    v.words.length > 0 && section('Words you use more than others do', 'Compared with what the people in your conversations write. Select a word to see the messages.',
      grid([{ label: 'Word', cell: w => h('button.linkish', { type: 'button', onclick: () => nav.go('messages', { searchAll: true, mq: w.key }) }, w.key) }, { label: 'Times used', cls: 'num', cell: w => num(w.n) }, { label: 'Compared with others', cls: 'num', cell: w => `${num(w.x)}× as often` }], v.words)),
    v.emoji.length > 0 && section('Emoji', null, terms(v.emoji, null)));
}
