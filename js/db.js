// Notes live here first. GitHub is only ever a copy that catches up.
//
// note: { path, text, base, baseSha, clashes }
//   text  what this device shows (null: deleted here, not yet on GitHub)
//   base  the version last known to be on GitHub (null: never uploaded)
import { merge3 } from './merge.js';

const wrap = req => new Promise((ok, no) => { req.onsuccess = () => ok(req.result); req.onerror = () => no(req.error); });

export async function openDb(name = 'jot') {
  const open = indexedDB.open(name, 1);
  open.onupgradeneeded = () => {
    open.result.createObjectStore('notes', { keyPath: 'path' });
    open.result.createObjectStore('meta');
  };
  const idb = await wrap(open);
  idb.onversionchange = () => idb.close();

  // Runs fn on one or more notes in a single transaction, so nothing can slip in between.
  const change = (paths, fn) => new Promise((ok, no) => {
    const tx = idb.transaction('notes', 'readwrite', { durability: 'strict' });
    const store = tx.objectStore('notes');
    let result;
    Promise.all(paths.map(p => wrap(store.get(p)))).then(recs => {
      result = fn(...recs) || [];
      result.forEach((rec, i) => {
        if (rec === undefined) return;
        if (rec === null) store.delete(paths[i]); else store.put(rec);
      });
    }).catch(e => { no(e); try { tx.abort(); } catch {} });
    tx.oncomplete = () => ok(result);
    tx.onerror = tx.onabort = () => no(tx.error || new Error('Could not save on this device'));
  });

  const db = {
    all: () => wrap(idb.transaction('notes').objectStore('notes').getAll()),
    get: path => wrap(idb.transaction('notes').objectStore('notes').get(path)),
    meta: key => wrap(idb.transaction('meta').objectStore('meta').get(key)),
    setMeta: (key, value) => new Promise((ok, no) => {
      const tx = idb.transaction('meta', 'readwrite');
      tx.objectStore('meta').put(value, key);
      tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error);
    }),
    change,

    // The editor says "it was prev, now it is next". If sync or another tab
    // changed the note in between, the edit is merged in instead of winning.
    // Several edits given together are saved together or not at all.
    editAll: edits => change(edits.map(e => e.path), (...recs) => recs.map((r, i) => {
      const { path, prev, next } = edits[i];
      r ??= { path, text: null, base: null, baseSha: null, clashes: [] };
      if (r.text === null || r.text === prev) return { ...r, text: next };
      const m = merge3(prev, next, r.text);
      return { ...r, text: m.text, clashes: [...r.clashes, ...m.clashes] };
    })),
    edit: async (path, prev, next) => (await db.editAll([{ path, prev, next }]))[0].text,
    remove: path => change([path], r => [!r || r.base === null ? null : { ...r, text: null, clashes: [] }]),
    rename: (from, to) => change([from, to], (a, b) => {
      if (!a || a.text === null || (b && b.text !== null)) throw new Error('That name is already taken');
      return [
        a.base === null ? null : { ...a, text: null, clashes: [] },
        { path: to, base: null, baseSha: null, ...b, text: a.text, clashes: a.clashes },
      ];
    }),
    dismiss: path => change([path], r => [r && { ...r, clashes: [] }]),
    wipe: () => new Promise((ok, no) => {
      const tx = idb.transaction(['notes', 'meta'], 'readwrite');
      tx.objectStore('notes').clear(); tx.objectStore('meta').clear();
      tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error);
    }),
    close: () => idb.close(),
  };
  return db;
}

export const isDirty = n => n.text !== n.base;
