// The notebook: one SQLite database, kept in the browser's own storage, run here in a worker of its own.
//
// It's the same notebook as the NoteSpin desktop app's (src\Notebook.cs there), so a backup made here opens there
// and the other way round:
//   categories  every note belongs to one; "General" (id "general") always exists
//   notes       title = the note's first line, body = the note's HTML (or, when locked, the encrypted note)
//   meta        small facts about the notebook
// stamped with PRAGMA application_id 0x4E53504E ("NSPN") and user_version 1, with a rollback journal (not WAL) and
// secure_delete, so text replaced by encryption doesn't linger in the file's free space.
//
// Where it's kept: SQLite's "opfs-sahpool" storage (the browser's Origin Private File System), which needs no
// special server headers, so it works from GitHub Pages. Where the browser has no OPFS (private browsing, older
// browsers), the notebook is held in memory and a copy of it is put in IndexedDB after every change.
//
// The page talks to it with messages {id, op, args}; each gets {id, ok, value} or {id, ok: false, error} back.
// The ops that read and write notes have the names the desktop app's pages use (NotesAll, NoteSave…).

import sqlite3InitModule from './vendor/sqlite/sqlite3.mjs';

const APP_ID = 0x4E53504E;          // "NSPN"
const SCHEMA_VERSION = 1;
const GENERAL_ID = 'general';
const GENERAL_COLOR = '#FFF2A6';
const FILE = '/notebook.notespin';  // the notebook's name inside the storage pool
const SAFETY_KEEP = 5;              // safety copies kept (made before a backup replaces or merges into the notebook)

let sqlite3 = null;
let pool = null;        // the OPFS storage pool (null: in memory, copied to IndexedDB)
let db = null;
let mode = '';          // 'opfs' | 'memory'

const now = () => Date.now();
const newId = () => crypto.randomUUID().replace(/-/g, '');   // 32 hex digits, as the desktop app's Guid "N"
const clip = (s, max) => s.length > max ? s.slice(0, max) : s;
const str = v => typeof v === 'string' ? v : v == null ? null : String(v);
const validColor = c => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c.toUpperCase() : GENERAL_COLOR;

class UserError extends Error {}
const fail = msg => { throw new UserError(msg); };

/* ---------- IndexedDB: safety copies, and the notebook itself where there's no OPFS ---------- */

let idbPromise = null;
function idb() {
  idbPromise ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('notespin', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('safety')) d.createObjectStore('safety', {keyPath: 'id', autoIncrement: true});
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return idbPromise;
}

async function idbDo(store, modeRw, fn) {
  const d = await idb();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, modeRw);
    const req = fn(tx.objectStore(store));
    let value;
    if (req) req.onsuccess = () => { value = req.result; };
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Storage write was cancelled.'));
  });
}

/* ---------- opening ---------- */

const hasOpfs = () => typeof navigator !== 'undefined' && !!navigator.storage?.getDirectory &&
  typeof FileSystemFileHandle !== 'undefined' && 'createSyncAccessHandle' in FileSystemFileHandle.prototype;

async function open({allowMemory = false} = {}) {
  sqlite3 ??= await sqlite3InitModule({print: () => {}, printErr: () => {}});
  if (hasOpfs()) {
    try {
      pool = await sqlite3.installOpfsSAHPoolVfs({
        name: 'notespin', directory: '.notespin', initialCapacity: 6,
        clearOnInit: false,
        preserveOnInitFailure: true,   // never wipe the notebook because the storage failed to start once
        verbosity: 0,
      });
      mode = 'opfs';
    } catch (e) {
      if (!allowMemory) throw new Error('The browser\'s storage didn\'t open (' + (e?.message || e) + ').');
      pool = null;
    }
  } else if (!allowMemory) {
    // No OPFS at all: the page decides whether to go on with the in-memory notebook
    throw Object.assign(new Error('This browser can\'t keep a notebook in its storage.'), {noOpfs: true});
  }
  if (pool) {
    db = new pool.OpfsSAHPoolDb(FILE);
  } else {
    mode = 'memory';
    const saved = await idbDo('kv', 'readonly', s => s.get('notebook')).catch(() => null);
    db = saved ? openBytes(saved) : new sqlite3.oo1.DB(':memory:');
  }
  prepare(db);
  return info();
}

// The connection's settings, and the tables for a new notebook (or a check that it's one of ours)
function prepare(d) {
  const ver = d.selectValue('PRAGMA user_version');
  const appId = d.selectValue('PRAGMA application_id');
  const tables = d.selectValue("SELECT count(*) FROM sqlite_master WHERE type='table'");
  if (tables > 0 && appId !== APP_ID) fail('The stored notebook isn\'t a NoteSpin notebook.');
  if (ver > SCHEMA_VERSION) fail('The stored notebook was made by a newer version of NoteSpin.');
  if (tables === 0) d.exec('PRAGMA page_size=4096');   // as the desktop app's notebooks (before anything's written)
  if (mode === 'opfs') d.exec('PRAGMA journal_mode=DELETE');
  d.exec('PRAGMA secure_delete=ON');
  d.exec('PRAGMA foreign_keys=ON');
  d.exec('PRAGMA temp_store=MEMORY');
  if (ver === 0) createSchema(d);
  // later schema versions migrate here
}

// The same tables as the desktop app makes, written the same way (so even sqlite_master reads the same)
function createSchema(d) {
  const t = now();
  d.transaction(() => {
    d.exec('CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    d.exec(`CREATE TABLE categories(
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL UNIQUE COLLATE NOCASE,
                    color TEXT NOT NULL,
                    created INTEGER NOT NULL)`);
    d.exec(`CREATE TABLE notes(
                    id TEXT PRIMARY KEY,
                    category_id TEXT NOT NULL REFERENCES categories(id),
                    title TEXT NOT NULL,
                    body TEXT NOT NULL,
                    preview TEXT NOT NULL,
                    search TEXT NOT NULL,
                    locked INTEGER NOT NULL DEFAULT 0,
                    created INTEGER NOT NULL,
                    updated INTEGER NOT NULL)`);
    d.exec('CREATE INDEX notes_category ON notes(category_id)');
    d.exec({sql: 'INSERT INTO categories(id,name,color,created) VALUES(?,?,?,?)', bind: [GENERAL_ID, 'General', GENERAL_COLOR, t]});
    d.exec({sql: "INSERT INTO meta(key,value) VALUES('created',?)", bind: [String(t)]});
    d.exec(`PRAGMA application_id=${APP_ID}`);
    d.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
  });
}

function info() {
  return {
    mode,
    sqlite: sqlite3.version.libVersion,
    notes: db.selectValue('SELECT COUNT(*) FROM notes'),
    categories: db.selectValue('SELECT COUNT(*) FROM categories'),
    created: +(db.selectValue("SELECT value FROM meta WHERE key='created'") || 0),
    pageSize: db.selectValue('PRAGMA page_size'),
  };
}

// After a change, in memory: the notebook's copy in IndexedDB is brought up to date
async function persist() {
  if (mode !== 'memory') return;
  const bytes = sqlite3.capi.sqlite3_js_db_export(db);
  await idbDo('kv', 'readwrite', s => s.put(bytes, 'notebook'));
}

/* ---------- a database file's bytes (a backup) ---------- */

const HEADER = 'SQLite format 3\0';

/** Opens bytes of a SQLite file as a database in memory (the bytes themselves are left as they are). */
function openBytes(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.byteLength < 512 || new TextDecoder().decode(u8.subarray(0, 16)) !== HEADER) fail('It isn\'t a NoteSpin notebook (not a SQLite database).');
  const copy = u8.slice();
  copy[18] = 1; copy[19] = 1;   // a WAL database is read as an ordinary one
  const d = new sqlite3.oo1.DB(':memory:');
  const capi = sqlite3.capi;
  const p = sqlite3.wasm.allocFromTypedArray(copy);
  const flags = (capi.SQLITE_DESERIALIZE_FREEONCLOSE ?? 1) | (capi.SQLITE_DESERIALIZE_RESIZEABLE ?? 2);
  const rc = capi.sqlite3_deserialize(d.pointer, 'main', p, copy.byteLength, copy.byteLength, flags);
  if (rc) { d.close(); fail('The file couldn\'t be read (' + capi.sqlite3_js_rc_str(rc) + ').'); }
  return d;
}

/** Checks a backup, as the desktop app does: a NoteSpin notebook this version can read, and undamaged. */
function check(d) {
  let appId, ver;
  try {
    appId = d.selectValue('PRAGMA application_id');
    ver = d.selectValue('PRAGMA user_version');
  } catch (e) { fail('It isn\'t a NoteSpin notebook (' + e.message + ').'); }
  if (appId !== APP_ID) fail('It isn\'t a NoteSpin notebook.');
  if (ver > SCHEMA_VERSION) fail('It was made by a newer version of NoteSpin.');
  if (ver < 1) fail('It isn\'t a NoteSpin notebook (it has no notes table).');
  const ok = d.selectValue('PRAGMA quick_check');
  if (ok !== 'ok') fail('The file is damaged (' + ok + ').');
}

function inspect(bytes) {
  const d = openBytes(bytes);
  try {
    check(d);
    return {
      notes: d.selectValue('SELECT COUNT(*) FROM notes'),
      locked: d.selectValue('SELECT COUNT(*) FROM notes WHERE locked<>0'),
      categories: d.selectValue('SELECT COUNT(*) FROM categories'),
      latest: d.selectValue('SELECT MAX(updated) FROM notes') || 0,
      created: +(d.selectValue("SELECT value FROM meta WHERE key='created'") || 0),
    };
  } finally { d.close(); }
}

/** A compact, complete copy of the notebook as a .notespin file's bytes (as the desktop app's VACUUM INTO). */
function exportBytes() {
  const raw = sqlite3.capi.sqlite3_js_db_export(db);
  const d = openBytes(raw);
  try {
    d.exec('VACUUM');
    return sqlite3.capi.sqlite3_js_db_export(d);
  } finally { d.close(); }
}

async function addSafety(reason) {
  const bytes = exportBytes();
  const notes = db.selectValue('SELECT COUNT(*) FROM notes');
  await idbDo('safety', 'readwrite', s => s.add({ts: now(), reason, notes, size: bytes.byteLength, bytes}));
  // the newest few stay
  const all = await listSafety();
  for (const old of all.slice(SAFETY_KEEP)) await idbDo('safety', 'readwrite', s => s.delete(old.id));
}

async function listSafety() {
  const rows = await idbDo('safety', 'readonly', s => s.getAll());
  return (rows || []).map(({bytes, ...r}) => r).sort((a, b) => b.ts - a.ts);
}

async function getSafety(id) {
  const r = await idbDo('safety', 'readonly', s => s.get(id));
  if (!r) fail('That safety copy isn\'t there any more.');
  return r.bytes;
}

/** Replaces the notebook with a backup's (checked first); a safety copy of it as it was is kept. */
async function replace(bytes, reason = 'replace') {
  inspect(bytes);
  await addSafety(reason);
  if (pool) {
    db.close();
    db = null;
    try { pool.importDb(FILE, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)); }
    finally { db = new pool.OpfsSAHPoolDb(FILE); }
  } else {
    db.close();
    db = openBytes(bytes);
  }
  prepare(db);
  await persist();
  return info();
}

/**
 * Adds a backup's notes to this notebook: a note that isn't here is added; one that's here too (the same note,
 * by its id) takes the backup's version if that was edited later. Nothing is deleted. Categories are matched by
 * id, then by name; new ones are added. A safety copy of the notebook as it was is kept first.
 */
async function merge(bytes) {
  const src = openBytes(bytes);
  try {
    check(src);
    await addSafety('merge');
    const r = {added: 0, updated: 0, kept: 0, categories: 0};
    db.transaction(() => {
      const catMap = new Map([[GENERAL_ID, GENERAL_ID]]);
      for (const c of src.selectObjects('SELECT id, name, color, created FROM categories')) {
        if (c.id === GENERAL_ID) continue;
        if (db.selectValue('SELECT 1 FROM categories WHERE id=?', [c.id])) { catMap.set(c.id, c.id); continue; }
        const same = db.selectValue('SELECT id FROM categories WHERE name=?', [c.name]);
        if (same) { catMap.set(c.id, same); continue; }
        db.exec({sql: 'INSERT INTO categories(id,name,color,created) VALUES(?,?,?,?)', bind: [c.id, clip(String(c.name), 60), validColor(c.color), c.created || now()]});
        catMap.set(c.id, c.id);
        r.categories++;
      }
      for (const n of src.selectObjects('SELECT id, category_id, title, body, preview, search, locked, created, updated FROM notes')) {
        const cat = catMap.get(n.category_id) || GENERAL_ID;
        const here = db.selectValue('SELECT updated FROM notes WHERE id=?', [n.id]);
        const vals = [cat, n.title ?? '', n.body ?? '', n.preview ?? '', n.search ?? '', n.locked ? 1 : 0];
        if (here === undefined) {
          db.exec({sql: 'INSERT INTO notes(id,category_id,title,body,preview,search,locked,created,updated) VALUES(?,?,?,?,?,?,?,?,?)',
            bind: [n.id, ...vals, n.created, n.updated]});
          r.added++;
        } else if (n.updated > here) {
          db.exec({sql: 'UPDATE notes SET category_id=?, title=?, body=?, preview=?, search=?, locked=?, created=?, updated=? WHERE id=?',
            bind: [...vals, n.created, n.updated, n.id]});
          r.updated++;
        } else r.kept++;
      }
      for (const m of src.selectObjects("SELECT key, value FROM meta WHERE substr(key,1,7)='copied:'"))
        db.exec({sql: 'INSERT OR IGNORE INTO meta(key,value) VALUES(?,?)', bind: [m.key, m.value]});
    });
    await persist();
    return r;
  } finally { src.close(); }
}

/** Takes everything away: the notebook, its safety copies; a new, empty notebook takes its place. */
async function erase() {
  db?.close();
  db = null;
  if (pool) {
    pool.unlink(FILE);
    db = new pool.OpfsSAHPoolDb(FILE);
  } else {
    await idbDo('kv', 'readwrite', s => s.delete('notebook'));
    db = new sqlite3.oo1.DB(':memory:');
  }
  await idbDo('safety', 'readwrite', s => s.clear());
  prepare(db);
  await persist();
  return info();
}

/** Lets go of the storage, so NoteSpin in another tab or window can open it. */
function release() {
  db?.close();
  db = null;
  try { pool?.pauseVfs(); } catch { /* the worker is ended next anyway */ }
  return true;
}

/* ---------- notes (as the desktop app's Notebook.cs) ---------- */

function listCategories() {
  return db.selectObjects('SELECT id, name, color, created FROM categories ORDER BY name COLLATE NOCASE');
}

/** Everything the page needs to draw the cards: all categories and every note without its body. */
function notesAll() {
  const notes = db.selectObjects('SELECT id, category_id AS cat, title, preview, locked, created, updated FROM notes');
  for (const n of notes) n.locked = !!n.locked;
  return {categories: listCategories(), notes};
}

function noteGet(id) {
  const n = db.selectObject('SELECT id, category_id AS cat, title, body, locked, created, updated FROM notes WHERE id=?', [id]);
  if (!n) return null;
  n.locked = !!n.locked;
  return n;
}

/** Ids of the notes whose search text holds every term (the page sends them lower-cased). */
function notesSearch(termsJson) {
  const t = (JSON.parse(termsJson) || []).filter(s => typeof s === 'string' && s.trim()).slice(0, 12);
  if (!t.length) return [];
  const where = t.map(() => 'instr(search, ?) > 0').join(' AND ');
  return db.selectValues('SELECT id FROM notes WHERE ' + where, t);
}

// The category with this name (blank: General), made with the colour given if there isn't one yet
function categoryFor(name, color) {
  name = (name ?? '').trim();
  if (!name) return {id: GENERAL_ID, made: false};
  const found = db.selectValue('SELECT id FROM categories WHERE name=?', [clip(name, 60)]);
  if (found) return {id: found, made: false};
  const id = newId();
  db.exec({sql: 'INSERT INTO categories(id,name,color,created) VALUES(?,?,?,?)', bind: [id, clip(name, 60), validColor(color), now()]});
  return {id, made: true};
}

/**
 * Creates or updates a note. The page sends it already prepared: title (first line), body (the note, or the
 * encrypted note when locked), preview (what the card shows; empty when locked) and search (lower-cased text to
 * search; just the title when locked). The category is given by name, made if it's new; blank means General.
 */
function noteSave(json) {
  const n = JSON.parse(json);
  let id = str(n.id);
  let title = str(n.title) ?? '';
  const body = str(n.body) ?? '', preview = str(n.preview) ?? '', search = str(n.search) ?? '';
  const locked = n.locked === true;
  const catName = (str(n.category) ?? '').trim();
  if (title.length > 500) title = title.slice(0, 500);
  const res = {};
  db.transaction(() => {
    const cat = categoryFor(catName, str(n.categoryColor));
    if (cat.made) res.newCategory = cat.id;
    const t = now();
    const old = id ? db.selectArray('SELECT category_id, title, body, locked, created, updated FROM notes WHERE id=?', [id]) : undefined;
    if (!old) {
      if (!id) id = newId();
      db.exec({sql: 'INSERT INTO notes(id,category_id,title,body,preview,search,locked,created,updated) VALUES(?,?,?,?,?,?,?,?,?)',
        bind: [id, cat.id, title, body, preview, search, locked ? 1 : 0, t, t]});
      res.created = res.updated = t;
    } else {
      const changed = old[0] !== cat.id || old[1] !== title || old[2] !== body || !!old[3] !== locked;
      const updated = changed ? t : old[5];
      db.exec({sql: 'UPDATE notes SET category_id=?, title=?, body=?, preview=?, search=?, locked=?, updated=? WHERE id=?',
        bind: [cat.id, title, body, preview, search, locked ? 1 : 0, updated, id]});
      res.created = old[4];
      res.updated = updated;
    }
    res.id = id;
    res.cat = cat.id;
  });
  return res;
}

function noteDelete(id) { db.exec({sql: 'DELETE FROM notes WHERE id=?', bind: [id]}); return null; }

function categorySave(id, name, color) {
  name = clip((name ?? '').trim(), 60);
  if (id === GENERAL_ID) name = 'General';   // General can change colour, not name
  if (!name) fail('A category needs a name.');
  if (db.selectValue('SELECT id FROM categories WHERE name=? AND id<>?', [name, id || ''])) fail(`There's already a category called “${name}”.`);
  if (!id || !db.selectValue('SELECT 1 FROM categories WHERE id=?', [id])) {
    if (!id) id = newId();
    db.exec({sql: 'INSERT INTO categories(id,name,color,created) VALUES(?,?,?,?)', bind: [id, name, validColor(color), now()]});
  } else db.exec({sql: 'UPDATE categories SET name=?, color=? WHERE id=?', bind: [name, validColor(color), id]});
  return {id, name, color: validColor(color)};
}

/** Removes a category; its notes move to General. */
function categoryDelete(id) {
  if (id === GENERAL_ID) fail('General can\'t be deleted.');
  db.transaction(() => {
    db.exec({sql: 'UPDATE notes SET category_id=? WHERE category_id=?', bind: [GENERAL_ID, id]});
    db.exec({sql: 'DELETE FROM categories WHERE id=?', bind: [id]});
  });
  return null;
}

/* ---------- messages from the page ---------- */

const needsDb = () => { if (!db) fail('The notebook isn\'t open.'); };

// the ops that change the notebook (in memory, each is followed by a copy to IndexedDB)
const WRITES = {
  NoteSave: noteSave, NoteDelete: noteDelete, CategorySave: categorySave, CategoryDelete: categoryDelete,
};
const READS = {
  NotesAll: notesAll, NoteGet: noteGet, NotesSearch: notesSearch, CategoriesAll: listCategories,
  Info: info, Export: exportBytes, Inspect: inspect, SafetyList: listSafety, SafetyGet: getSafety,
};

async function handle(op, args) {
  if (op === 'Open') return open(args[0] || {});
  if (op === 'Release') return release();
  needsDb();
  if (WRITES[op]) { const v = WRITES[op](...args); await persist(); return v; }
  if (READS[op]) return READS[op](...args);
  if (op === 'Replace') return replace(args[0]);
  if (op === 'Merge') return merge(args[0]);
  if (op === 'SafetyRestore') return replace(await getSafety(args[0]), 'restore');
  if (op === 'Erase') return erase();
  throw new Error('Unknown request: ' + op);
}

// One request at a time, in the order they came (a save is never overtaken by a later read)
let queue = Promise.resolve();
self.onmessage = e => {
  const {id, op, args = []} = e.data || {};
  queue = queue.then(async () => {
    try {
      const value = await handle(op, args);
      const transfer = value instanceof Uint8Array ? [value.buffer] : [];
      self.postMessage({id, ok: true, value}, transfer);
    } catch (err) {
      self.postMessage({id, ok: false, error: err?.message || String(err), user: err instanceof UserError, noOpfs: !!err?.noOpfs});
    }
  });
};
