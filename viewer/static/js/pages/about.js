// About you: profile, contacts, places, companies, and the raw files.
import { h, add, fill, get, num, bytes, date, dateTime, plural, select, searchBox, card, extLink, empty, toast, icon, KIND, btn } from '../util.js';
import { columns, chartCard, fillGaps, seriesTable, C } from '../charts.js';
import { table } from '../table.js';
import { explorer } from '../explorer.js';
import { nav, openPost } from '../media.js';
import { page, section, patterns, openPerson, people as rowsOf, grid, ranked } from '../ui.js';

export async function tracking(p) {
  const [t, ev, f] = await Promise.all([get('trackers'), get('series', { kind: 'offsite' }), get('facts', { prefix: 'other_categories_used,ads_about_meta,subscription_for_no_ads,your_activity_off_meta_technologies_settings,information_you,consents,recently_viewed_items,checkout_payment,see_less_topics' })]);
  const ser = [{ key: 'n', label: 'Events', color: C(1) }], more = h('div');
  const show = title => { fill(more, section(`Reports from ${title}`, null, explorer({ kind: 'offsite', title, group: 'list' }, { kinds: ['offsite'], group: 'list', groups: ['list', 'month'], charts: false, noWall: true, noTopic: true, inline: true }))); more.scrollIntoView({ block: 'start' }); };
  return page('Companies and ads', t.sites.length ? `${plural(t.sites.length, 'company', 'companies')} sent Meta ${plural(t.events, 'report')} about what you did on their sites and in their apps. To stop this on Instagram: Accounts Centre, Your information and permissions, Your activity off Meta technologies.` : 'No company reports in this export.',
    t.sites.length > 0 && section('Companies that reported your activity', 'Select one to see each report.', grid([{ label: 'Company', cell: s => h('button.linkish', { type: 'button', onclick: () => show(s.key) }, s.key) }, { label: 'Reports', cls: 'num', cell: s => num(s.n) }, { label: 'What they reported', cls: 'wide', cell: s => s.what.map(([w, n]) => n > 1 ? `${w} (${num(n)})` : w).join(', ') }, { label: 'First', cls: 'nowrap', cell: s => date(s.first) }, { label: 'Last', cls: 'nowrap', cell: s => date(s.last) }], t.sites.slice(0, 200), s => show(s.key))), more,
    t.ads.length > 0 && section('Accounts whose ads you were shown', `${plural(t.ads_seen, 'ad')} in the period Instagram kept.`, h('div.chips', t.ads.map(a => h('button.chip', { type: 'button', onclick: () => openPerson(a) }, a.name || '@' + a.username, h('b', num(a.n)))))),
    t.advertisers > 0 && h('p', `${num(t.advertisers)} advertisers uploaded or used a list that includes you.`),
    ev.points.length > 0 && patterns('Show reports over time', () => chartCard('Reports over time', `By ${ev.bucket}.`, columns(fillGaps(ev.points, ev.bucket), ser, { height: 140 }), seriesTable(ev.points, ser))),
    patterns('Show every entry, including ads you clicked and hid', () => explorer(p, { kinds: ['ad_view', 'ad_click', 'offsite', 'advertiser', 'ad_hidden', 'ad_form', 'ad_message', 'app'], group: 'list', groups: ['list', 'title', 'account', 'month', 'year', 'kind'], charts: false, noWall: true, noTopic: true, inline: true })),
    f.files.some(x => x.records.length) && patterns('Show ad settings and categories', () => factCards(f.files)));
}

export async function security(p) {
  const [s, fp] = await Promise.all([get('security', { limit: 1 }), get('footprint')]);
  const list = table({ api: 'security', params: p, query: () => ({ q: p.q, type: p.type }), exportName: 'security', cols: [
    { label: 'When', cls: 'nowrap', cell: r => dateTime(r.ts) }, { label: 'What', cell: r => r.type }, { label: 'Device', cell: r => [r.device, r.model && h('small.muted', ` ${r.model}`)] }, { label: 'Place', cell: r => r.place }, { label: 'IP address', cls: 'nowrap', cell: r => r.ip }, { label: 'Details', cls: 'wide', cell: r => h('div.clamp', r.detail) }] });
  const box = searchBox(p.q, 'Device, place, IP address', v => { p.q = v; list.reload(); });
  const find = q => { p.q = q; box.querySelector('input').value = q; list.reload(); box.scrollIntoView({ block: 'center' }); };
  const N = 10, trail = (label, rows) => { const box = h('div.stack.tight'); const draw = n => fill(box, grid([{ label, cell: r => h('button.linkish', { type: 'button', onclick: () => find(r.key) }, r.key) }, { label: 'First', cls: 'nowrap', cell: r => date(r.first) }, { label: 'Last', cls: 'nowrap', cell: r => date(r.last) }, { label: 'Entries', cls: 'num', cell: r => num(r.n) }], rows.slice(0, n), r => find(r.key)), rows.length > n && h('div', btn(`Show all ${num(rows.length)}`, () => draw(rows.length), 'ghost small'))); draw(N); return box; };
  return page('Places and devices', 'From logins and account activity. If a place or device looks wrong, change your password on Instagram.',
    h('div.grid2', fp.devices.length > 0 && section(`Devices and browsers (${num(fp.devices.length)})`, 'Latest first.', trail('Device', fp.devices)), fp.places.length > 0 && section(`Places (${num(fp.places.length)})`, 'Estimated from the IP address, so the town can be off.', trail('Place', fp.places))),
    section('Full log', `${plural(fp.events, 'event')} from ${plural(fp.ips, 'internet address', 'internet addresses')}.`, h('div.filters', box, select('What', p.type, [['', 'Everything'], ...s.types.map(([t, n]) => [t, `${t} (${n})`])], v => { p.type = v; list.reload(); })), list));
}

const prettyFile = path => path.split('/').pop().replace(/\.json$/, '').replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
// Internal file references (such as the photo's path) are only listed under “All files”.
const technical = ([k]) => /^(title$|media map data)/i.test(k);
const value = ([k, v, t]) => [h('dt', k), h('dd', t === 'time' ? dateTime(v) : t === 'url' ? extLink(v, v) : String(v))];
function factCards(files) {
  return h('div.masonry', files.filter(f => f.records.length).map(f => card(prettyFile(f.path), null, f.records.slice(0, 20).map(r => h('dl.facts', (r.some(x => !technical(x)) ? r.filter(x => !technical(x)) : r).map(value))), f.total > 20 && h('p.muted', `First 20 of ${num(f.total)}. The rest is under “All files”.`))));
}
export async function profile() {
  const [f, changes] = await Promise.all([get('facts', { prefix: 'personal_information,preferences,signup_details,last_known_location,profile_privacy_changes,your_meta_account,eligibility' }), get('events', { kind: 'profile_change', limit: 100 })]);
  // Most personal first, long technical lists last.
  const rank = x => /personal_information\.json|signup/.test(x) ? 0 : /emails|mobile|meta_account|based_in|location/.test(x) ? 1 : /device_|notification/.test(x) ? 3 : 2;
  const files = f.files.filter(x => x.records.length && !/profile_changes|note_and_repost/.test(x.path)).sort((a, b) => rank(a.path) - rank(b.path)), own = files.filter(x => rank(x.path) < 2), rest = files.filter(x => rank(x.path) > 1);
  const v = x => x || h('span.muted', 'empty');
  return page('Profile and settings', 'What Instagram has on file about you and your account.',
    own.length ? factCards(own) : empty('No profile details in this export'),
    changes.rows.length > 0 && section('Profile changes', null, grid([{ label: 'Date', cls: 'nowrap', cell: r => date(r.ts) }, { label: 'Changed', cell: r => r.title }, { label: 'Before', cls: 'break', cell: r => v(r.extra?.['Previous value']) }, { label: 'After', cls: 'break', cell: r => v(r.extra?.['New value']) }], changes.rows)),
    rest.length > 0 && section('Settings and other details', null, factCards(rest)));
}
export async function contacts(p) {
  p.sort ||= 'name'; p.dir ||= 'asc';
  const list = table({ api: 'contacts', params: p, size: 50, query: () => ({ q: p.q }), exportName: 'contacts', emptyText: 'No synced contacts in this export.', cols: [{ label: 'Name', sort: 'name', asc: true, cell: r => r.name || '–' }, { label: 'Phone or email', sort: 'info', asc: true, cell: r => r.info }] });
  return page('Synced contacts', 'People from your phone’s address book that were uploaded to Meta.', h('div.filters', searchBox(p.q, 'Name, phone or email', x => { p.q = x; list.reload(); })), list);
}

// ------------------------------------------------------------ search, files
export async function search(p) {
  const out = h('div.stack');
  let seq = 0;
  const run = async () => {
    const mine = ++seq;
    if ((p.q || '').trim().length < 2) return fill(out, empty('Type at least two letters', 'Looks through accounts, captions, comments, hashtags, messages and contacts. Accents don’t matter.'));
    out.classList.add('busy');
    try {
      const r = await get('search', { q: p.q });
      if (mine !== seq) return;
      const sec = (title, res, body, more) => res?.total > 0 && section(`${title} (${num(res.total)})`, null, body(res.rows), res.total > res.rows.length && more && btn('See all', more, 'ghost small'));
      const cards = [
        sec('People and accounts', r.accounts, rows => rowsOf(rows, a => [a.name && '@' + a.username, a.following && a.follower ? 'you follow each other' : a.following ? 'you follow them' : a.follower ? 'follows you' : ''].filter(Boolean).join(', ')), () => nav.go('follow', { list: 'all', q: p.q, sort: 'engaged' })),
        sec('Messages', r.messages, rows => h('div.stack.tight', rows.map(m => h('button.record', { type: 'button', onclick: () => nav.go('messages', { thread: m.thread, around: m.id }) }, h('span', h('b', m.sender), date(m.ms / 1000)), h('p.clamp', m.text || m.caption)))), () => nav.go('messages', { mq: p.q, searchAll: true })),
        sec('Chats', r.threads, rows => h('div.chips', rows.map(t => h('button.chip', { type: 'button', onclick: () => nav.go('messages', { thread: t.id }) }, t.title, h('b', num(t.count))))), () => nav.go('messages', { tq: p.q })),
        sec('Posts and activity', r.events, rows => h('div.mini-feed', rows.map((e, i) => h('button', { type: 'button', onclick: () => openPost(rows, i) }, icon('dot'), h('span.clamp1', h('b', KIND[e.kind]), ' ', e.title || e.text || '@' + e.username), h('small', date(e.ts))))), () => nav.go('explore', { q: p.q })),
        r.tags?.length > 0 && section('Hashtags', null, h('div.chips', r.tags.map(t => h('button.chip', { type: 'button', onclick: () => nav.go('explore', { tag: t.key }) }, `#${t.key}`, h('b', num(t.n)))))),
        sec('Contacts', r.contacts, rows => h('dl.facts', rows.map(c => [h('dt', c.name || '–'), h('dd', c.info)]))),
      ].filter(Boolean);
      fill(out, cards.length ? h('div.grid2', cards) : empty('Nothing found', 'Try a shorter word or part of a username.'));
    } catch (e) { if (mine === seq) fill(out, empty('Search failed', e.message)); }
    finally { if (mine === seq) out.classList.remove('busy'); }
  };
  run();
  return page('Search', null, h('div.filters', searchBox(p.q, 'Anything in your data', v => { p.q = v; run(); })), out);
}

export async function files(p) {
  p.sort ||= 'size';
  const o = await get('overview');
  const list = table({ api: 'files', params: p, query: () => ({ q: p.q }), onrow: r => nav.go('file', { file: r.id }), cols: [
    { label: 'File', sort: 'path', asc: true, cls: 'wide', cell: r => h('div', h('strong', prettyFile(r.path)), h('div.muted.break', r.path), r.error && h('div.error', r.error)) }, { label: 'Entries', sort: 'records', cls: 'num', cell: r => num(r.records) }, { label: 'Size', sort: 'size', cls: 'num nowrap', cell: r => bytes(r.size) },
    { label: '', cls: 'end', cell: r => btn('Open', () => nav.go('file', { file: r.id }), 'ghost small') }] });
  return page('All files', `${plural(o.files.reduce((s, f) => s + f.files, 0), 'file')}, including those this app has no page for.${o.media?.count ? ` Your archive also holds ${num(o.media.count)} photos, videos and voice messages (${bytes(o.media.bytes)}).` : ''}`,
    h('div.filters', searchBox(p.q, 'File name', v => { p.q = v; list.reload(); })), list,
    patterns('Show size by section', () => card('Size by section', null, ranked(o.files.map(f => ({ key: f.section, label: f.section.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase()), n: f.size })), r => nav.go('files', { q: r.key }), bytes))));
}
// One entry of a file. Long ones show more values on request.
function entry(file, r) {
  const list = h('dl.facts', r.values.map(value));
  let shown = r.values.length;
  const more = r.more && btn('Show more values', async () => {
    more.disabled = true;
    try {
      const next = (await get('raw', { file, offset: r.n, limit: 1, skip: shown })).rows[0];
      add(list, next.values.map(value));
      shown += next.values.length;
      if (!next.more) more.remove();
    } catch (e) { toast(e.message); }
    more.disabled = false;
  }, 'ghost small');
  return card(null, null, h('p.muted', `Entry ${num(r.n + 1)}`), list, more);
}
export async function file(p) {
  const list = table({ api: 'raw', params: p, size: 20, query: () => ({ file: p.file, q: p.rq }), cols: [], emptyText: 'No matching entries.',
    onload: r => { root.querySelector('h1').textContent = prettyFile(r.file.path); root.querySelector('.head p').textContent = `${r.file.path}, ${bytes(r.file.size)}${r.file.error ? `. ${r.file.error}` : ''}${r.file.size > 1e8 ? '. This file is very large, so a search in it can take a minute.' : ''}`; },
    body: rows => h('div.stack.pad', rows.map(r => entry(p.file, r))) });
  const root = page('File', ' ', h('div.filters', searchBox(p.rq, 'Inside this file', v => { p.rq = v; list.reload(); })), list);
  return root;
}
