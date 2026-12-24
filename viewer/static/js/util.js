// DOM, formatting and API helpers. All text goes in as text nodes, never as HTML:
// captions, names and messages were written by other people.

// An export can hold an object where text is expected, and it would arrive here as attributes.
// So nothing that turns text into HTML or code is ever set, and links only go to web pages.
const NEVER = new Set(['innerHTML', 'outerHTML', 'srcdoc']);
function safeUrl(u) {
  try { return ['https:', 'http:', 'blob:'].includes(new URL(u, document.baseURI).protocol); } catch { return false; }
}

export function h(spec, attrs, ...kids) {
  const [tag, ...cls] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (NEVER.has(k) || ((k === 'href' || k === 'src') && !safeUrl(v))) continue;
    if (k.startsWith('on')) { if (typeof v === 'function') el.addEventListener(k.slice(2), v); }
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'class') el.className += ' ' + v;
    else if (k in el && !['list', 'form', 'width', 'height'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  add(el, kids);
  return el;
}
export function add(el, kids) {
  for (const k of [kids].flat(9)) if (k != null && k !== false && k !== '') el.append(k instanceof Node ? k : String(k));
  return el;
}
export function svg(tag, attrs, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null) el.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) el.append(k instanceof Node ? k : String(k));
  return el;
}
export const fill = (el, ...kids) => { el.replaceChildren(); return add(el, kids); };

// ---------------------------------------------------------------- formatting
const NF = new Intl.NumberFormat();
export const num = n => NF.format(n || 0);
export const compact = (n, short) => n >= 10000 || (short && n >= 1000) ? new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n) : num(n);
export const plural = (n, one, many = one + 's') => `${num(n)} ${n === 1 ? one : many}`;
export const pct = x => `${Math.round((x || 0) * 100)}%`;
export const part = x => x > 0 && x < .1 ? `${x < .001 ? '<0.1' : (x * 100).toFixed(1)}%` : pct(x);   // for lists, where most parts are small
const DF = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const DTF = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const isDate = ts => ts && Math.abs(ts) < 8.64e12;      // the last moment a browser can show
export const date = ts => isDate(ts) ? DF.format(ts * 1000) : '–';
export const dateTime = ts => isDate(ts) ? DTF.format(ts * 1000) : '–';
export const bytes = n => n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`;
export function duration(s) {
  if (s == null) return '–';
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  return `${Math.floor(s / 3600)} h ${Math.round(s % 3600 / 60)} min`;
}
const MONTH = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
const DAY = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
export function bucketLabel(k) {
  if (k.includes('Q')) return `${k.slice(5)} ${k.slice(0, 4)}`;
  const p = k.split('-').map(Number);
  return p.length === 1 ? k : p.length === 2 ? MONTH.format(Date.UTC(p[0], p[1] - 1, 1)) : DAY.format(Date.UTC(p[0], p[1] - 1, p[2]));
}
// Wall-clock range of a bucket key ("2024", "2024-05", "2024-05-01"), in the Python side's local-seconds units.
export function bucketRange(k, step) {
  if (step === 'quarter') { const y = +k.slice(0, 4), q = +k.slice(6) - 1; return [Date.UTC(y, q * 3, 1) / 1000, Date.UTC(y, q * 3 + 3, 1) / 1000]; }
  if (step === 'week') { const a = Date.parse(k) / 1000; return [a, a + 604800]; }
  const [y, m, d] = k.split('-').map(Number);
  const a = Date.UTC(y, (m || 1) - 1, d || 1);
  const b = d ? Date.UTC(y, m - 1, d + 1) : m ? Date.UTC(y, m, 1) : Date.UTC(y + 1, 0, 1);
  return [a / 1000, b / 1000];
}

export const KIND = {
  like: 'Liked posts', comment_like: 'Liked comments', story_like: 'Liked stories', saved: 'Saved posts', saved_music: 'Saved music',
  story_view: 'Reels & stories viewed', post_view: 'Posts viewed', video_view: 'Videos watched', ad_view: 'Ads viewed', ad_click: 'Ads clicked',
  suggested: 'Suggested profiles', not_interested: 'Marked not interested', feedback: 'Asked for more or less', profile_hidden: 'Hidden profiles',
  comment: 'Comments', poll: 'Polls', quiz: 'Quizzes', question: 'Question stickers', slider: 'Emoji sliders', countdown: 'Countdowns',
  thread_view: 'Threads viewed', thread_like: 'Liked threads', repost: 'Reposts', note: 'Notes & reposts', search: 'Searches', link: 'Links opened',
  account_event: 'Account activity', login: 'Logins', logout: 'Logouts', profile_change: 'Profile changes', offsite: 'Activity outside Instagram',
  ad_hidden: 'Hidden ads', ad_message: 'In-app messages', ad_form: 'Info given to advertisers', app: 'Connected apps', advertiser: 'Advertisers with your data', meta_topic: 'Topics Meta assigned',
};
export const MKIND = { text: 'Text', reel: 'Shared reels', post: 'Shared posts', story: 'Stories', link: 'Links', photo: 'Photos', video: 'Videos', audio: 'Voice messages', call: 'Calls', reaction: 'Reactions', unavailable: 'Not in export' };
export const RELATION = { mutual: 'You follow each other', following: 'Only you follow', follower: 'Only they follow', stranger: 'No connection' };
export const AGES = ['Within an hour', 'Within a day', 'Within a week', 'Within a month', 'Within a year', 'Older than a year'];
export const LISTS = {
  follower: 'Followers', following: 'Following', unfollowed: 'Recently unfollowed by you', close: 'Close friends', favourite: 'Favourites', pending: 'Follow requests still waiting', requested: 'Recent follow requests', request_received: 'People who asked to follow you',
  blocked: 'Blocked', restricted: 'Restricted', hide_story: 'Can’t see your stories', removed_suggestion: 'Dismissed suggestions', threads_follower: 'Threads followers', threads_following: 'Threads following', threads_request_received: 'Asked to follow on Threads',
};
export const PTYPE = { post: 'Post', reel: 'Reel', story: 'Story', other: 'Other' };

// ----------------------------------------------------------------------- API
class ApiError extends Error {}
// The Python side runs in a background worker. Each request gets a number, and its answer carries the same one.
let worker = null, asked = 0;
const pending = new Map();
export const engine = { ready: null, onstep: null };      // onstep: called with {file, done} and {progress} while an export is read
const lost = msg => { for (const p of pending.values()) p.reject(new ApiError(msg)); pending.clear(); };
export function startEngine() {
  worker?.terminate();                                    // frees everything that was loaded
  lost('Stopped.');
  const w = worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  engine.ready = new Promise((resolve, reject) => {
    const fail = why => {
      console.error(why);
      reject(new ApiError('The app could not start in this browser. Check your connection and reload the page. If that does not help, update your browser or try another one.'));
      if (w === worker) lost('The app stopped working. Reload the page and open your export again.');
    };
    w.onerror = e => fail(e.message || 'The worker could not be loaded');
    w.onmessage = ({ data: d }) => {
      if (w !== worker) return;
      if (d.ready) return resolve();
      if (d.failed) return fail(d.failed);
      if (!d.id) return engine.onstep?.(d);
      const p = pending.get(d.id);
      pending.delete(d.id);
      if (!d.error) return p.resolve(d.value);
      const crashed = d.fatal || /out of memory|memory access|fatally failed/i.test(d.error);
      p.reject(new ApiError(crashed ? 'The app stopped while reading this. The browser tab ran out of memory, or a file in the export is damaged. Close other tabs, or try on a computer with more memory.' : d.error));
      if (crashed || d.gone) dispatchEvent(new CustomEvent('data-lost'));
    };
  });
  engine.ready.catch(() => {});
}
export async function ask(op, ...args) {
  await engine.ready;
  return new Promise((resolve, reject) => { const id = ++asked; pending.set(id, { resolve, reject }); worker.postMessage({ id, op, args }); });
}
const query = p => JSON.stringify(Object.fromEntries(Object.entries(p || {}).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)])));
export const get = async (name, params) => JSON.parse(await ask('get', name, query(params)));
export function saveFile(name, data, type) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  h('a', { href: url, download: name.replace(/[^\p{L}\p{N}._-]+/gu, '-').slice(0, 80) }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const CSV = 'text/csv;charset=utf-8';
export const exportCsv = async (name, params) => saveFile(`instagram-${name}.csv`, await ask('export', name, query(params)), CSV);
// Names and captions come from strangers: a leading quote stops a spreadsheet from running one as a formula.
const csvCell = v => { let t = v == null ? '' : String(v); if (typeof v !== 'number' && (/^[\t\r\n]/.test(t) || /^\s*[=+\-@＝＋－＠]/.test(t))) t = "'" + t; return /[",\r\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; };
export const saveCsv = (name, head, rows) => saveFile(`instagram-${name}.csv`, '\ufeff' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n'), CSV);

// ---------------------------------------------------------------- small parts
export const isWeb = u => /^https?:\/\//i.test(u || '');
export const extLink = (url, label, cls = 'a.link') => isWeb(url) ? h(cls, { href: url, target: '_blank', rel: 'noopener noreferrer' }, label) : h('span', label);
export const profileUrl = u => `https://www.instagram.com/${encodeURIComponent(u)}/`;
export function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = h('div.toast', { role: 'status' }, msg);
  document.body.append(t);
  setTimeout(() => t.remove(), 6000);
}
export const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
export const empty = (title, text) => h('div.empty', h('strong', title), text && h('p', text));
export const select = (label, value, options, onchange) => h('label.field', h('span', label), h('select', { onchange: e => onchange(e.target.value) },
  options.map(([v, l]) => h('option', { value: v, selected: String(v) === String(value ?? '') }, l))));
export const searchBox = (value, placeholder, oninput) => {
  const run = debounce(v => oninput(v));
  return h('label.field.grow', h('span', 'Search'), h('input', { type: 'search', value: value || '', placeholder, spellcheck: false, autocomplete: 'off', oninput: e => run(e.target.value) }));
};
export const tabs = (items, value, onpick) => h('div.tabs', { role: 'tablist' }, items.map(([v, label, n]) =>
  h('button.tab', { type: 'button', role: 'tab', 'aria-selected': String(v === value), onclick: () => onpick(v) }, label, n != null && h('span.n', compact(n)))));
export const card = (title, sub, ...kids) => h('section.card', title && h('header', h('h2', title), sub && h('p', sub)), kids);
export const badge = (text, cls = '') => h('span.badge', { class: cls }, text);
export const btn = (label, onclick, cls = 'ghost') => h('button', { type: 'button', class: cls, onclick }, label);
export function filePicker(label, onpick, cls = 'ghost') {
  const input = h('input', { type: 'file', accept: '.zip,application/zip', multiple: true, hidden: true, onchange: async () => { const f = [...input.files]; input.value = ''; if (f.length) try { await onpick(f); } catch (e) { toast(e.message); } } });
  return h('span', input, h('button', { type: 'button', class: cls, onclick: () => input.click() }, label));
}

// ------------------------------------------------------------ people & dates
// Styled letters (𝑵𝒂𝒎𝒆) become plain ones for initials and sorting; the name itself is shown as written.
const plain = s => (s || '').normalize('NFKC');
export function avatar(name, cls = '') {
  const text = plain(name).replace(/^[@_.\s]+/, ''), seg = text.match(/\p{L}|\p{N}/u) || text.match(/\p{Extended_Pictographic}/u);
  return h('span.av', { class: cls, 'aria-hidden': 'true' }, seg ? seg[0].toUpperCase() : '?');
}
export const nameOf = r => r.name || (r.username ? '@' + r.username : 'Unknown');
export const first = name => plain(name).trim().split(/\s+/)[0] || name;
const UTC = o => new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', ...o });
const LONG = UTC({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), MED = UTC({ day: 'numeric', month: 'long', year: 'numeric' }), MY = UTC({ month: 'long', year: 'numeric' });
const utc = k => { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, (m || 1) - 1, d || 1); };
export const longDay = k => LONG.format(utc(k));
export const midDay = k => MED.format(utc(k));
export const monthName = k => MY.format(utc(k));
export const wall = lt => MED.format(lt * 1000);              // for the Python side's local-seconds values
export const shiftDay = (k, n) => new Date(utc(k) + n * 864e5).toISOString().slice(0, 10);
export function span(days) {
  if (days == null) return '';
  if (days < 45) return plural(Math.max(1, Math.round(days)), 'day');
  if (days < 700) return plural(Math.round(days / 30.4), 'month');
  return `${(days / 365.25).toFixed(days < 1500 ? 1 : 0).replace(/[.,]0$/, '')} years`;
}

const PATHS = {
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z', people: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20c.4-4 3-6 6.5-6s6.1 2 6.5 6M16 4.5a3.5 3.5 0 0 1 0 6.4M18 14.5c2 .8 3.2 2.7 3.5 5.5',
  chats: 'M4 5h16v11H11l-5 4v-4H4zM8 9.5h8M8 12.5h5', charts: 'M4 4v16h16M8.5 16v-4M12.5 16V8M16.5 16v-6', activity: 'M12 20C5 15.5 3 12 3 8.8A4.6 4.6 0 0 1 12 7.5a4.6 4.6 0 0 1 9 1.3C21 12 19 15.5 12 20z',
  timeline: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4', about: 'M4 4h16v16H4zM12 11.5a2.3 2.3 0 1 0 0-4.6 2.3 2.3 0 0 0 0 4.6zM7.8 17c.5-2 2.1-3.2 4.2-3.2s3.7 1.2 4.2 3.2', file: 'M3 6h7l2 3h9v10H3zM12 12.5v3M12 17.3v.1', search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 21 21',
  close: 'M5 5l14 14M19 5 5 19', left: 'M15 5l-7 7 7 7', right: 'M9 5l7 7-7 7', more: 'M5 12h.1M12 12h.1M19 12h.1',
  saved: 'M6 4h12v16l-6-4.5L6 20z', eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 14.8a2.8 2.8 0 1 0 0-5.6 2.8 2.8 0 0 0 0 5.6z', hide: 'M4 4l16 16M9.5 5.8C15.5 4.3 21.5 12 21.5 12s-1 1.9-3 3.7M6 8c-2.2 1.8-3.5 4-3.5 4s3.5 6.5 9.5 6.5c1.3 0 2.5-.3 3.5-.8',
  tag: 'M4 4h8l8 8-8 8-8-8zM8 8v.1', dot: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', filter: 'M4 6h16M7 12h10M10 18h4', date: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
};
export const icon = (name, cls = '') => svg('svg', { viewBox: '0 0 24 24', class: 'ic ' + cls, 'aria-hidden': 'true' }, svg('path', { d: PATHS[name] || PATHS.dot }));
export const KICON = { like: 'activity', comment_like: 'activity', story_like: 'activity', thread_like: 'activity', saved: 'saved', saved_music: 'saved', comment: 'chats', poll: 'chats', question: 'chats', quiz: 'chats', slider: 'chats', repost: 'chats', note: 'chats', search: 'search', link: 'right',
  story_view: 'eye', post_view: 'eye', video_view: 'eye', ad_view: 'eye', thread_view: 'eye', not_interested: 'hide', profile_hidden: 'hide', ad_hidden: 'hide', offsite: 'file', advertiser: 'file' };
