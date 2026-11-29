// The page's way to the notebook (js\db-worker.js, SQLite in a worker) and to NoteSpin's settings.
//
// window.NS is what the desktop app's pages call (there it reaches the app's C#): NS.call(name, ...args) for the
// notebook, NS.prefGet / NS.prefSet for settings. Here the notebook is in a worker and the settings are in this
// browser's localStorage, so the modules shared with the desktop app (the editor, the cards) work unchanged.

const PREFIX = 'notespin:';

let worker = null;
let seq = 0;
const waiting = new Map();
const listeners = new Set();

// what changes the notebook (for the backup reminder: has anything changed since the last backup?)
const WRITES = new Set(['NoteSave', 'NoteDelete', 'CategorySave', 'CategoryDelete', 'Replace', 'Merge', 'SafetyRestore', 'Erase']);

function startWorker() {
  worker = new Worker(new URL('./db-worker.js', import.meta.url), {type: 'module'});
  worker.onmessage = e => {
    const m = e.data;
    const w = waiting.get(m.id);
    if (!w) return;
    waiting.delete(m.id);
    if (m.ok) w.resolve(m.value);
    else w.reject(Object.assign(new Error(m.error), {user: m.user, noOpfs: m.noOpfs}));
  };
  worker.onerror = e => {
    const err = new Error(e.message || 'The notebook stopped working.');
    for (const w of waiting.values()) w.reject(err);
    waiting.clear();
  };
}

/** Sends a request to the notebook; resolves with its answer. (A backup's bytes are copied, so the page keeps them.) */
function call(op, ...args) {
  if (!worker) startWorker();
  return new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, {resolve, reject});
    worker.postMessage({id, op, args});
  }).then(v => {
    if (WRITES.has(op)) {
      prefSet('changed', String(Date.now()));
      for (const fn of listeners) fn(op);
    }
    return v;
  });
}

/** Ends the worker (after Release: the notebook is free for NoteSpin in another tab). */
function stop() {
  worker?.terminate();
  worker = null;
  for (const w of waiting.values()) w.reject(new Error('NoteSpin moved to another window.'));
  waiting.clear();
}

function prefGet(key) {
  try { return localStorage.getItem(PREFIX + key); } catch { return null; }
}

function prefSet(key, value) {
  try { localStorage.setItem(PREFIX + key, String(value)); } catch { /* storage full or blocked: the setting isn't kept */ }
}

function prefDelete(key) {
  try { localStorage.removeItem(PREFIX + key); } catch { /* nothing to do */ }
}

/** All of NoteSpin's settings in this browser go (Erase everything). */
function prefClear() {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k); } catch { /* nothing to do */ }
}

export const NS = {call, stop, prefGet, prefSet, prefDelete, prefClear, onWrite: fn => listeners.add(fn)};
window.NS = NS;
