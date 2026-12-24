// Reads a zip in place with File.slice(). The archive is never copied: the JSON parts are read once, by the
// background worker, and photos or videos are pulled out one at a time when shown.

const dv = async blob => new DataView(await blob.arrayBuffer());
const ROOTS = /(?:^|\/)((?:ads_information|ads_and_businesses|ads_and_topics|apps_and_websites[^/]*|connections|contacts|content|followers_and_following|likes|comments|saved|logged_information|media|messages|personal_information|preferences|security_and_login_information|your_[a-z_]+|recent_searches|login_and_account_creation|past_instagram_insights|story_sticker_interactions|monetization|device_information|your_topics|shopping)\/.*)$/;
// Some exports wrap everything in "instagram-name-date/".
const normalise = p => (ROOTS.exec(p) || [, p])[1];

export async function readZip(file) {
  const bad = why => new Error(`"${file.name}" ${why}`);
  if (file.size < 22) throw bad('is empty.');
  const tailLen = Math.min(file.size, 65557);
  const tail = await dv(file.slice(file.size - tailLen));
  let e = tailLen - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw bad('is not a complete zip file. Try downloading the export again.');
  let count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), start = tail.getUint32(e + 16, true);
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) {
    // Zip64: archives over 4 GB or 65,535 entries.
    const eocd = file.size - tailLen + e;
    const loc = await dv(file.slice(eocd - 20, eocd));
    if (loc.byteLength < 20 || loc.getUint32(0, true) !== 0x07064b50) throw bad('has a damaged file list.');
    const at = Number(loc.getBigUint64(8, true));
    const z = await dv(file.slice(at, at + 56));
    count = Number(z.getBigUint64(32, true)); size = Number(z.getBigUint64(40, true)); start = Number(z.getBigUint64(48, true));
  }
  if (start + size > file.size) throw bad('is incomplete. Try downloading the export again.');
  const dir = await dv(file.slice(start, start + size));
  const utf8 = new TextDecoder();
  const out = [];
  for (let p = 0, i = 0; i < count && p + 46 <= dir.byteLength; i++) {
    if (dir.getUint32(p, true) !== 0x02014b50) throw bad('has a damaged file list.');
    const flags = dir.getUint16(p + 8, true), n = dir.getUint16(p + 28, true), x = dir.getUint16(p + 30, true), c = dir.getUint16(p + 32, true);
    let csize = dir.getUint32(p + 20, true), usize = dir.getUint32(p + 24, true), offset = dir.getUint32(p + 42, true);
    for (let q = p + 46 + n, end = q + x; q + 4 <= end;) {
      const id = dir.getUint16(q, true), len = dir.getUint16(q + 2, true);
      if (id === 1) {
        let r = q + 4;
        if (usize === 0xffffffff) { usize = Number(dir.getBigUint64(r, true)); r += 8; }
        if (csize === 0xffffffff) { csize = Number(dir.getBigUint64(r, true)); r += 8; }
        if (offset === 0xffffffff) offset = Number(dir.getBigUint64(r, true));
      }
      q += 4 + len;
    }
    const name = utf8.decode(new Uint8Array(dir.buffer, dir.byteOffset + p + 46, n)).replaceAll('\\', '/');
    if (flags & 1) throw bad('is password protected.');
    if (!name.endsWith('/')) out.push({ file, path: normalise(name), method: dir.getUint16(p + 10, true), csize, size: usize, offset });
    p += 46 + n + x + c;
  }
  return out;
}

// The entry's stored bytes, still compressed if it was compressed.
export async function rawBlob(e) {
  const head = await dv(e.file.slice(e.offset, e.offset + 30));
  if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) throw new Error(`${e.path} could not be read from the archive.`);
  const at = e.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  return e.file.slice(at, at + e.csize);
}

const TYPES = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', heic: 'image/heic', mp4: 'video/mp4', mov: 'video/mp4', aac: 'audio/aac', m4a: 'audio/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg' };
async function sniff(blob, path) {
  const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  const s = String.fromCharCode(...b);
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (s.startsWith('\x89PNG')) return 'image/png';
  if (s.startsWith('GIF8')) return 'image/gif';
  if (s.startsWith('RIFF') && s.slice(8, 12) === 'WEBP') return 'image/webp';
  if (s.slice(4, 8) === 'ftyp') {
    if (/heic|heix|mif1|msf1/.test(s.slice(8, 12))) return 'image/heic';
    if (/avif/.test(s.slice(8, 12))) return 'image/avif';
    return s.slice(8, 11) === 'M4A' || /\.(aac|m4a)$/i.test(path) ? 'audio/mp4' : 'video/mp4';
  }
  return TYPES[path.split('.').pop().toLowerCase()] || '';
}
const MAX_MEDIA = 2 ** 31;
export async function mediaBlob(e) {
  let blob = await rawBlob(e), n = 0;
  // A tiny file can be made to unpack to an endless one, so count what comes out.
  const limit = new TransformStream({ transform(chunk, out) { if ((n += chunk.length) > MAX_MEDIA) throw new Error('too large'); out.enqueue(chunk); } });
  if (e.method === 8) blob = await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw')).pipeThrough(limit)).blob();
  return blob.slice(0, blob.size, await sniff(blob, e.path));
}
