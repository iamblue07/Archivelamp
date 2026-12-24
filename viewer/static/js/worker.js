// Runs the Python code (Pyodide: Python compiled to WebAssembly) in the background, so the page never freezes.
// Everything it reads stays in this worker's memory. Closing the page or pressing "Erase and close" ends the worker.
import { loadPyodide } from '../pyodide/pyodide.mjs';
import { rawBlob } from './zip.js';

const ready = (async () => {
  const [py, zip] = await Promise.all([
    loadPyodide({ indexURL: new URL('../pyodide/', import.meta.url).href }),
    fetch(new URL('../engine.zip', import.meta.url)).then(r => { if (!r.ok) throw new Error(`engine.zip: ${r.status}`); return r.arrayBuffer(); }),
  ]);
  py.unpackArchive(zip, 'zip');
  const make = py.runPython('from viewer.api import Api\nApi');
  return make(n => postMessage({ progress: n }));
})();
ready.then(() => postMessage({ ready: true }), e => postMessage({ failed: String(e?.message || e) }));

const call = (api, op, ...args) => {
  const r = api.call(op, ...args), [value, error, gone] = r.toJs();
  r.destroy();
  if (error) throw Object.assign(new Error(error), { gone });
  return value;
};
const disk = new FileReaderSync();
// Python asks for the file piece by piece, now and whenever "All files" shows it, so its size does not matter.
async function add(api, entry, onread) {
  const blob = await rawBlob(entry);
  call(api, 'add', entry.path, entry.method, blob.size, (start, length) => { onread?.(start); return new Uint8Array(disk.readAsArrayBuffer(blob.slice(start, start + length))); });
}
const OPS = {
  // Reads every file straight from the zip on the visitor's disk.
  async open(api, entries, media) {
    call(api, 'begin');
    let done = 0, reading = true;
    for (const e of entries) {
      const before = done;
      await add(api, e, start => { if (reading) postMessage({ file: e.path, done: before + start }); });
      done += e.csize;
    }
    reading = false;
    postMessage({ file: '', done });
    return call(api, 'finish', JSON.stringify({ media }));
  },
  async compare(api, entries) {
    call(api, 'begin_compare');
    try { for (const e of entries) await add(api, e); } catch (e) { call(api, 'cancel_compare'); throw e; }
    return call(api, 'finish_compare');
  },
  get: (api, name, params) => call(api, 'get', name, params),
  export: (api, name, params) => call(api, 'export', name, params),
  topic: (api, user, topic) => call(api, 'set_topic', user, topic),
};

// One request at a time: a page asked for during a comparison must not land in the middle of it.
let queue = Promise.resolve();
onmessage = ({ data: { id, op, args } }) => {
  queue = queue.then(async () => {
    try { postMessage({ id, value: await OPS[op](await ready, ...args) }); } catch (e) { postMessage({ id, error: String(e?.message || e), gone: !!e?.gone, fatal: e?.name === 'RuntimeError' || !!e?.pyodide_fatal_error }); }
  });
};
