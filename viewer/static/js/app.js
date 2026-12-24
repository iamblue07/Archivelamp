import { h, fill, ask, engine, startEngine, num, bytes, empty, icon, btn, filePicker } from './util.js';
import { readZip } from './zip.js';
import { archive, nav, releaseMedia } from './media.js';
import { meta } from './range.js';
import { board } from './plot.js';
import { hideTip } from './charts.js';
import { PLACES, placeOf, tabOf } from './places.js';
import { openPalette } from './palette.js';
import { openPanel } from './person.js';
import * as home from './pages/home.js';
import * as people from './pages/people.js';
import * as chats from './pages/chats.js';
import * as activity from './pages/activity.js';
import * as timeline from './pages/timeline.js';
import * as about from './pages/about.js';
import * as charts from './pages/charts.js';

const app = document.getElementById('app');
const views = { ...home, ...people, ...chats, ...activity, ...timeline, ...about, ...charts };

// ----------------------------------------------------------------- routing
// Routes live in memory, not in the address bar, so usernames never enter the browser's history.
let stack = [], at = -1, main = null, subnav = null, seq = 0;
function go(view, params = {}, replace = false) {
  if (stack[at]) stack[at].scroll = scrollY;
  if (replace) stack[at] = { view, params: { ...params } };
  else { stack = stack.slice(0, at + 1); stack.push({ view, params: { ...params } }); at++; history.pushState({ i: at }, ''); }
  render(replace && 'stay');
}
nav.go = go;
nav.view = () => stack[at].view;
nav.person = openPanel;
addEventListener('popstate', e => {
  if (!main) return;
  if (stack[at]) stack[at].scroll = scrollY;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  at = Math.max(0, Math.min(stack.length - 1, e.state?.i ?? 0));
  render('back');
});
async function render(how) {
  const r = stack[at], mine = ++seq, place = placeOf(r.view), tab = tabOf(r.view);
  hideTip();
  document.querySelectorAll('.places button').forEach(b => b.setAttribute('aria-current', b.dataset.p === place.id ? 'page' : 'false'));
  fill(subnav, place.views.length > 1 && place.views.map(([v, label, ask]) => h('button', { type: 'button', title: ask, 'aria-current': v === tab ? 'page' : null, onclick: () => go(v) }, label)));
  subnav.hidden = place.views.length < 2;
  const on = subnav.querySelector('[aria-current]');
  if (on) subnav.scrollLeft = on.offsetLeft - subnav.clientWidth / 2 + on.clientWidth / 2;
  main.classList.add('busy');
  let el;
  try { el = await views[r.view](r.params); } catch (e) { console.error(e); el = empty('This page could not be shown', e.message); }
  if (mine !== seq) return;
  main.classList.remove('busy');
  fill(main, el);
  if (how === 'back') setTimeout(() => scrollTo(0, r.scroll || 0), 120); else if (how !== 'stay') scrollTo(0, 0);
}

// ------------------------------------------------------------------- shell
const theme = () => {
  const root = document.documentElement, dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
};
function shell() {
  main = h('main', { id: 'main' });
  subnav = h('nav.subnav', { 'aria-label': 'Pages' });
  fill(app, h('div.shell',
    h('header.top',
      h('nav.places', { 'aria-label': 'Places' }, PLACES.map(p => h('button', { type: 'button', 'data-p': p.id, onclick: () => go(p.views[0][0]) }, icon(p.id), h('span', p.label)))),
      h('button.finder', { type: 'button', onclick: openPalette }, icon('search'), h('span', 'Search'), h('kbd', 'Ctrl K')),
      h('div.top-end', btn('Light or dark', theme, 'ghost small'), btn('Erase and close', erase, 'ghost small'))),
    subnav, main));
}
addEventListener('keydown', e => {
  if (!main) return;
  const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName);
  if ((e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) { e.preventDefault(); if (!document.querySelector('dialog[open]')) openPalette(); }
});
function erase() {
  startEngine();
  start('Your data was erased from memory.');
}

// ------------------------------------------------------------------ import
async function attach(files) {
  const zips = files.filter(f => /\.zip$/i.test(f.name));
  if (!zips.length) throw new Error(files.some(f => /\.json$/i.test(f.name)) ? 'Choose the whole .zip file, not a single .json from inside it.' : 'Choose the .zip file you downloaded from Instagram.');
  const entries = (await Promise.all(zips.map(readZip))).flat();
  const map = new Map();
  for (const e of entries) map.set(e.path, e);
  archive.files = map;
  return entries;
}

async function importArchive(files) {
  const bar = h('progress', { max: 1, value: 0 }), line = h('p.muted', { role: 'status' }, 'Reading the file list…');
  fill(app, h('div.start', h('div.drop', h('h1', 'Reading your archive'), bar, line, h('p.muted', 'Photos and videos stay in the zip and are opened only when you look at them.'))));
  const entries = await attach(files);
  const json = entries.filter(e => /\.json$/i.test(e.path)), other = entries.filter(e => !/\.(json|html?|txt|css|js)$/i.test(e.path));
  if (!json.length) {
    if (entries.some(e => /\.html?$/i.test(e.path))) throw new Error('This export is in HTML format. Request it again from Instagram and choose JSON as the format.');
    throw new Error('No Instagram data was found in this zip.');
  }
  const total = json.reduce((s, e) => s + e.csize, 0) || 1;
  let where = 'Starting';
  line.textContent = 'Starting…';
  // Live count, so one very large file never looks frozen.
  engine.onstep = s => {
    if (s.progress) line.textContent = `${where}, ${num(s.progress)} entries read`;
    else {
      where = s.file ? `${bytes(s.done)} of ${bytes(total)}: ${s.file.split('/').pop()}` : 'Connecting everything';
      line.textContent = where; bar.value = s.done / total * .92;
    }
  };
  try { open(JSON.parse(await ask('open', json, { count: other.length, bytes: other.reduce((s, e) => s + e.size, 0) }))); } finally { engine.onstep = null; }
}
function open(info) {
  meta.info = info;
  stack = []; at = -1;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  shell();
  stack.push({ view: 'home', params: {} }); at = 0;
  history.replaceState({ i: 0 }, '');
  render();
}

let working = false;
function start(message, error) {
  main = null; stack = []; at = -1; seq++;
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  releaseMedia(); archive.files = new Map(); meta.info = null; meta.charts.clear(); board.length = 0;
  const run = async files => {
    if (working) return;
    working = true;
    try { await importArchive(files); } catch (e) { console.error(e); startEngine(); start(e.message, true); } finally { working = false; }
  };
  const zone = h('div.drop',
    h('h1', 'Open your Instagram export'),
    h('p', 'Read and search the information Instagram stored about you: profile, contacts, messages, likes, searches, logins and advertising data. Drop the .zip file here or choose it below.'),
    filePicker('Choose the .zip file', run, 'primary big'),
    h('p.muted', 'If your export came in several parts, select them all together.'),
    message && h('p', { class: error ? 'error' : 'muted', role: 'status' }, message));
  fill(app, h('div.start', zone,
    h('div.start-notes',
      h('section', h('h2', 'Where your data goes'), h('ul',
        h('li', 'Nowhere. The file is read inside this browser tab and is never uploaded.'),
        h('li', 'Nothing is saved. Closing or reloading the page erases it.'),
        h('li', 'Want to check? Go offline once this page has loaded. It still works.'),
        h('li', 'Instagram is contacted only if you choose to show a post or open a link.'))),
      h('section', h('h2', 'How to get your export'), h('ol',
        h('li', 'In Instagram, open Accounts Centre, then Your information and permissions.'),
        h('li', 'Choose Download your information and select your account.'),
        h('li', 'Set the format to JSON and the date range to All time.'),
        h('li', 'Download the zip when Instagram emails you.')))),
    h('footer', h('a.link', { href: 'privacy.html' }, 'Privacy'), h('a.link', { href: 'licenses.txt' }, 'Licences'), h('span', 'Not made or endorsed by Instagram or Meta.'))));
  zone.addEventListener('dragover', () => zone.classList.add('over'));
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  onDrop = files => { zone.classList.remove('over'); run(files); };
}
let onDrop = null;
// Without this, dropping a file outside the box would navigate away to it.
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); if (!main && onDrop && e.dataTransfer.files.length) onDrop([...e.dataTransfer.files]); });
addEventListener('data-lost', () => { if (main) { startEngine(); start('The app ran into a problem and your data was erased from memory. Open the export again to continue.', true); } });

startEngine();
start();
engine.ready.catch(e => { if (!main && !working) start(e.message, true); });
