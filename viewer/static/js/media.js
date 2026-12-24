// Photos and videos from the archive, and the post viewer.
import { h, fill, get, extLink, profileUrl, dateTime, KIND, PTYPE, num, badge, empty, isWeb } from './util.js';
import { mediaBlob } from './zip.js';

export const archive = { files: new Map() };
export const nav = { go: () => {}, view: () => '', person: () => {} };   // set by app.js
let previewsAllowed = false;                     // asked once per page load, never stored

// Blob URLs, oldest released first so long galleries do not pile up memory.
const urls = new Map();
async function mediaUrl(uri) {
  if (urls.has(uri)) { const u = urls.get(uri); urls.delete(uri); urls.set(uri, u); return u; }
  const entry = archive.files.get(uri);
  if (!entry) return null;
  const blob = await mediaBlob(entry);
  const item = { url: URL.createObjectURL(blob), type: blob.type };
  urls.set(uri, item);
  if (urls.size > 300) { const [k, v] = urls.entries().next().value; URL.revokeObjectURL(v.url); urls.delete(k); }
  return item;
}
export function releaseMedia() { for (const v of urls.values()) URL.revokeObjectURL(v.url); urls.clear(); }

const watcher = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { watcher.unobserve(e.target); e.target.load?.(); } }, { rootMargin: '300px' });

// Loads only when scrolled near. thumb: no controls, used in grids.
export function mediaEl(uri, { thumb = false } = {}) {
  const box = h('div.media', !thumb && h('span.muted', 'Loading…'));
  box.load = async () => {
    // Some exports hold a link to Meta's internal servers where the file should be.
    if (/^https?:/.test(uri)) return fill(box, h('span.muted', 'Instagram left this file out of the export'));
    try {
      const m = await mediaUrl(uri);
      if (!m) return fill(box, h('span.muted', 'File is not in this archive'));
      const fail = () => fill(box, h('span.muted', m.type === 'image/heic' ? 'HEIC photo – this browser cannot show it' : 'This file cannot be shown'), !thumb && m.type && h('a.link', { href: m.url, download: uri.split('/').pop() }, 'Save a copy'));
      if (m.type.startsWith('video')) fill(box, h('video', { src: m.url + (thumb ? '#t=0.1' : ''), controls: !thumb, muted: thumb, preload: 'metadata', playsInline: true, onerror: fail }), thumb && h('span.play', '▶'));
      else if (m.type.startsWith('audio')) fill(box, h('audio', { src: m.url, controls: true, preload: 'metadata', onerror: fail }));
      else if (m.type.startsWith('image')) fill(box, h('img', { src: m.url, alt: '', decoding: 'async', onerror: fail }));
      else fail();
    } catch { fill(box, h('span.muted', 'Could not read this file from the archive')); }
  };
  watcher.observe(box);
  return box;
}

// ---------------------------------------------------------------- dialogs
export function dialog(build, { onkey, cls = '' } = {}) {
  const d = h('dialog', { class: cls, onclick: e => { if (e.target === d) d.close(); }, onclose: () => d.remove(), onkeydown: e => onkey?.(e) });
  build(d);
  document.body.append(d);
  d.showModal();
  return d;
}

const CODE = /^https?:\/\/(?:www\.)?instagram\.com\/(?:[A-Za-z0-9._]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/;
export const canEmbed = url => CODE.test(url || '');
const postUrl = url => `https://www.instagram.com/p/${CODE.exec(url)[2]}/`;
function embed(url) {
  return h('iframe', { src: postUrl(url) + 'embed/captioned/', loading: 'lazy', referrerpolicy: 'no-referrer', title: 'Instagram post',
    sandbox: 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox', allow: 'encrypted-media; fullscreen; picture-in-picture' });
}
// Browsers with strict tracking protection (and ad blockers) silently drop Instagram's frames. A frame that works
// reports its size to this page, so if none has reported after a few seconds, say what to do instead of staying blank.
const POST_WAIT = 5000;
let instagramWorks = false;
const waiting = new Set();
addEventListener('message', e => {
  if (e.origin !== 'https://www.instagram.com') return;
  instagramWorks = true;
  for (const box of waiting) box.hidden = true;
  waiting.clear();
});
// A real window is not affected by the blocking, and uses the browser's own Instagram sign-in.
const openWindow = url => window.open(postUrl(url), '_blank', 'popup,noopener,noreferrer,width=560,height=860');
function blockedHelp(url) {
  const box = h('div.gate.blocked', { hidden: true },
    h('strong', url ? 'This post didn’t load' : 'Posts didn’t load'),
    h('p', 'Your browser is probably blocking Instagram inside other pages. Strict tracking protection, private windows and ad blockers do this.'),
    url && h('button.primary', { type: 'button', onclick: () => openWindow(url) }, 'Open in a small window'),
    h('p', h('b', 'To show posts here in Firefox: '), 'click the shield next to the address and switch off Enhanced Tracking Protection. This only affects this app’s page. The page then reloads, so you open your export once more.'),
    h('p.muted', 'If you use an ad blocker, allow this page in it too.'));
  if (!instagramWorks) {
    waiting.add(box);
    setTimeout(() => { if (waiting.has(box)) { if (box.isConnected) box.hidden = false; else waiting.delete(box); } }, POST_WAIT);
  }
  return box;
}
function previewGate(onallow) {
  return h('div.gate',
    h('strong', 'Show posts from Instagram here?'),
    h('p', 'Your export holds links, not the posts themselves. To show one, your browser has to ask instagram.com for it, so Instagram receives your IP address and may use its own cookies. The rest of your data stays here.'),
    h('p', h('a.link', { href: 'privacy.html', target: '_blank' }, 'Privacy')),
    h('button.primary', { type: 'button', onclick: () => { previewsAllowed = true; onallow(); } }, 'Show posts'),
    h('p.muted', 'Asked once each time you open the app.'));
}

function facts(extra) {
  return Object.entries(extra || {}).map(([k, v]) => {
    const show = v && typeof v === 'object' && !Array.isArray(v) ? dateTime(v.ts) : Array.isArray(v) ? v.map(x => typeof x === 'object' ? Object.values(x).map(y => y?.ts ? dateTime(y.ts) : y).join(', ') : x).join(' · ') : String(v);
    return [h('dt', k), h('dd', isWeb(show) ? extLink(show, show) : show)];
  });
}

// rows: the visible page of the list, so Previous/Next walks through it.
export function openPost(rows, index) {
  let i = index;
  const pane = h('div.post-pane'), side = h('div.post-side');
  let dlg;
  const draw = () => {
    const r = rows[i];
    if (r.url && canEmbed(r.url)) fill(pane, ...(previewsAllowed ? [embed(r.url), blockedHelp(r.url)] : [previewGate(draw)]));
    else fill(pane, empty(r.ptype === 'story' ? 'Stories disappear after 24 hours' : 'No post is linked to this entry', r.url ? 'The link may still work if the owner saved it as a highlight.' : 'The export only has the details shown here.'));
    fill(side,
      h('div.post-nav',
        h('button.ghost.small', { type: 'button', disabled: i <= 0, onclick: () => { i--; draw(); } }, 'Previous'),
        h('span.muted', `${i + 1} of ${rows.length}`),
        h('button.ghost.small', { type: 'button', disabled: i >= rows.length - 1, onclick: () => { i++; draw(); } }, 'Next'),
        h('span.spacer'), h('button.ghost.small', { type: 'button', onclick: () => dlg.close() }, 'Close')),
      r.username && h('div.who', h('button.linkish.big', { type: 'button', onclick: () => { dlg.close(); nav.person({ user: r.username }); } }, '@' + r.username), r.name && h('span.muted', r.name)),
      h('p.muted', `${KIND[r.kind] || r.kind}${r.ts ? ` · ${dateTime(r.ts)}` : ''}`),
      h('div.chips', r.ptype && badge(PTYPE[r.ptype]), r.topic && badge(r.topic), r.following ? badge('You follow', 'on') : null, r.follower ? badge('Follows you', 'on') : null),
      r.title && h('p.strong', r.title),
      r.text && h('p.caption', r.text),
      r.tags?.length > 0 && h('div.chips', r.tags.slice(0, 30).map(t => h('button.chip', { type: 'button', onclick: () => { dlg.close(); nav.go('explore', { tag: t }); } }, '#' + t))),
      r.extra && h('dl.facts', facts(r.extra)),
      h('div.actions', r.url && canEmbed(r.url) && h('button.ghost', { type: 'button', onclick: () => openWindow(r.url) }, 'Open in a small window'), r.url && extLink(r.url, canEmbed(r.url) ? 'Open on Instagram' : 'Open link', 'a.button.ghost'), r.username && extLink(profileUrl(r.username), 'Open profile', 'a.button.ghost')));
    side.scrollTop = 0;
  };
  dlg = dialog(d => { d.append(pane, side); draw(); }, { cls: 'post', onkey: e => {
    if (e.key === 'ArrowLeft' && i > 0) { i--; draw(); }
    if (e.key === 'ArrowRight' && i < rows.length - 1) { i++; draw(); }
  } });
}

// Nine embeds at a time: enough to browse, light enough not to choke the page.
export function postWall(rows, off, redraw) {
  if (!previewsAllowed) return previewGate(redraw);
  const withPosts = rows.map((r, i) => [r, i]).filter(([r]) => canEmbed(r.url));
  if (!withPosts.length) return empty('No viewable posts on this page', 'Stories and removed items have no preview.');
  return h('div', blockedHelp(), h('div.wall', withPosts.map(([r, i]) => h('figure', embed(r.url), h('figcaption', h('button.linkish', { type: 'button', onclick: () => openPost(rows, i) }, '@' + (r.username || 'unknown')), h('span.muted', dateTime(r.ts)))))));
}

// Photos a browser can show, for collages. Phones often save stories as HEIC, which most browsers cannot open.
export const showable = uris => (uris || []).filter(u => !/\.heic$/i.test(u) && !/^https?:/.test(u));
export const photo = (uri, cls = '') => { const el = mediaEl(uri, { thumb: true }); el.className += ' photo ' + cls; return el; };

export function openMedia(rows, index) {
  let i = index, dlg;
  const pane = h('div.post-pane'), side = h('div.post-side');
  const draw = () => {
    const r = rows[i];
    fill(pane, mediaEl(r.uri));
    fill(side, h('div.post-nav',
      h('button.ghost.small', { type: 'button', disabled: i <= 0, onclick: () => { i--; draw(); } }, 'Previous'), h('span.muted', `${i + 1} of ${rows.length}`),
      h('button.ghost.small', { type: 'button', disabled: i >= rows.length - 1, onclick: () => { i++; draw(); } }, 'Next'), h('span.spacer'),
      h('button.ghost.small', { type: 'button', onclick: () => dlg.close() }, 'Close')),
    h('p.strong', dateTime(r.ts)), r.kind && badge(r.kind), r.caption && h('p.caption', r.caption),
    r.likes != null && h('p', `${num(r.likes)} likes`),
    r.insights && h('dl.facts', Object.entries(r.insights).map(([k, v]) => [h('dt', k), h('dd', String(v))])));
  };
  dlg = dialog(d => { d.append(pane, side); draw(); }, { cls: 'post', onkey: e => {
    if (e.key === 'ArrowLeft' && i > 0) { i--; draw(); }
    if (e.key === 'ArrowRight' && i < rows.length - 1) { i++; draw(); }
  } });
}
