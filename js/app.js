// NoteSpin for phones: the cards (the spinner), all notes or by category, search, one note open at a time,
// Settings, and backups. The notebook is SQLite in the browser's storage (db.js, db-worker.js), the same notebook
// file as the NoteSpin desktop app's, so backups go both ways.
//
// The cards, the editor, the note format and locking are the desktop app's own modules (cardview.js and the views,
// cardface.js, editor.js, notes.js, crypto.js, ui.js); this file is the phone's shell around them.

import {NS} from './db.js';
import {VIEWS, DEFAULT_VIEW} from './views.js';
import {Editor, askPassword} from './editor.js';
import {LockSession} from './crypto.js';
import {GENERAL_ID, pickColor, analyze, parseHtml, toText, isRtlText} from './notes.js';
import {confirmDlg, dialog, toast, menu, dialogOpen, menuOpen, cancelTopDialog, closeOpenMenu, coarse, letterKey} from './ui.js';
import * as pwa from './pwa.js';
import {exportBackup, importBackup, maybeRemind} from './backup.js';
import {showSettings, manageCategories} from './settings.js';

const $ = id => document.getElementById(id);
const collator = new Intl.Collator(undefined, {sensitivity: 'base', numeric: true});
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const BG = '#15171c';

const state = {
  cats: [],
  catMap: new Map(),
  notes: [],             // {id, cat, title, preview, lines, locked, created, updated} (no bodies)
  view: 'all',           // all | categories | category
  catId: null,           // the category open in view 'category'
  order: 'az',           // az | recent
  query: '',
  terms: [],
  matches: null,         // ids of the notes found by the search (null: no search)
  items: [],
  info: null,            // the notebook: {mode, sqlite, ...}
  open: false,           // the notebook is open (in this tab)
};

let spinner, editor, searchSeq = 0;
let viewStyle = DEFAULT_VIEW;

// What the editor (and Settings, and backups) need from the page
const app = {
  get spinner() { return spinner; },
  get state() { return state; },
  category: id => state.catMap.get(id),
  categoryByName: name => state.cats.find(c => c.name.toLowerCase() === String(name).trim().toLowerCase()),
  categories: () => state.cats,
  async reloadCategories() {
    const d = await NS.call('NotesAll');
    state.cats = d.categories;
    state.catMap = new Map(d.categories.map(c => [c.id, c]));
  },
  noteChanged() { keepStorageSoon(); },
  async editorClosed(id, {emptied, deleted} = {}) {
    themeColor(BG);
    await loadNotes(id);
    noteGone({emptied, deleted});
    layersChanged();
  },
  // the phone's status bar takes on the colour of the note's top strip
  painted: (paper, band) => { if (editor?.isOpen) themeColor(band); },
  textSizeChanged() {},
  loadNotes: id => loadNotes(id),
  setStyle: s => setStyle(s),
  setOrder: o => setOrder(o),
  setSound: on => setSound(on),
  get viewStyle() { return viewStyle; },
  saveOpenNote: () => editor?.isOpen ? editor.save() : Promise.resolve(),
  closeOpenNote: () => editor?.isOpen ? editor.close() : Promise.resolve(),
};

function themeColor(c) {
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', c);
}

// After a note closed with nothing in it (deleted, with Undo), or was deleted
function noteGone({emptied, deleted}) {
  if (emptied) toast('The empty note was deleted.', {action: {label: 'Undo', fn: () => restoreNote(emptied)}, timeout: 7000});
  if (deleted) toast('Note deleted.');
}

// Once there's something worth keeping, the browser is asked not to clear NoteSpin's storage
let askedToKeep = false;
function keepStorageSoon() {
  if (askedToKeep) return;
  askedToKeep = true;
  pwa.keepStorage();
}

/* ---------- loading ---------- */

async function loadNotes(focusId) {
  const d = await NS.call('NotesAll');
  state.cats = d.categories;
  state.catMap = new Map(d.categories.map(c => [c.id, c]));
  state.notes = d.notes;
  if (state.view === 'category' && !state.catMap.has(state.catId)) { state.view = 'categories'; state.catId = null; }
  if (state.query) await runSearch({rebuildAfter: false});
  rebuild(focusId ?? spinner.current()?.id ?? null);
}

/* ---------- what's on the cards (as the desktop app) ---------- */

const linesOf = n => {
  if (!n.lines) { try { n.lines = n.preview ? JSON.parse(n.preview) : []; } catch { n.lines = []; } }
  return n.lines;
};

/** When something was last edited, kept short: Today, Yesterday, Nov 12, Nov 12, 2025. */
function shortDate(ms) {
  if (!ms) return '';
  const d = new Date(ms), now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  const y = new Date(now);
  y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric'});
}

// The tab on a note's card: its first letter in A–Z order (in Recent order the date on the band says it)
function tabFor(n) {
  if (state.order === 'recent') return '';
  const ch = (n.title || '').trim().charAt(0).toLocaleUpperCase();
  return /[\p{L}\p{N}]/u.test(ch) ? ch : '#';
}

function sortNotes(list) {
  if (state.order === 'recent') return [...list].sort((a, b) => b.updated - a.updated);
  return [...list].sort((a, b) => (!a.title - !b.title) || collator.compare(a.title, b.title) || b.updated - a.updated);
}

function noteItem(n) {
  const c = state.catMap.get(n.cat) || state.catMap.get(GENERAL_ID);
  const tab = tabFor(n), date = shortDate(n.updated);
  return {
    id: n.id, kind: 'note',
    key: `n|${n.id}|${n.updated}|${c.color}|${c.name}|${tab}|${date}|${n.locked}`,
    face: {color: c.color, band: c.name, date, tab, title: n.title || 'Untitled', lines: linesOf(n), locked: n.locked},
  };
}

function categoryItem(c, notes) {
  const titles = sortNotes(notes).slice(0, 14).map(n => ({k: 'ul', d: 0, x: (n.locked ? '🔒 ' : '') + (n.title || 'Untitled'), r: isRtlText(n.title) ? 1 : 0}));
  const label = state.matches ? plural(notes.length, 'match', 'matches') : plural(notes.length, 'note');
  const date = shortDate(Math.max(0, ...notes.map(n => n.updated)));
  return {
    id: c.id, kind: 'category',
    key: `c|${c.id}|${c.color}|${c.name}|${label}|${date}|${titles.map(t => t.x).join('\u0001')}`,
    face: {color: c.color, band: c.name, date, tab: String(notes.length), title: c.name, lines: titles,
      empty: state.matches ? 'No matching notes' : 'No notes yet'},
  };
}

function buildItems() {
  const notes = state.matches ? state.notes.filter(n => state.matches.has(n.id)) : state.notes;
  if (state.view === 'all') return sortNotes(notes).map(noteItem);
  if (state.view === 'category') return sortNotes(notes.filter(n => n.cat === state.catId)).map(noteItem);
  const by = new Map(state.cats.map(c => [c.id, []]));
  for (const n of notes) (by.get(n.cat) || by.get(GENERAL_ID)).push(n);
  const latest = c => Math.max(0, ...by.get(c.id).map(n => n.updated));
  let cats = state.cats.filter(c => !state.matches || by.get(c.id).length);
  cats = state.order === 'recent'
    ? cats.sort((a, b) => latest(b) - latest(a) || collator.compare(a.name, b.name))
    : cats.sort((a, b) => collator.compare(a.name, b.name));
  return cats.map(c => categoryItem(c, by.get(c.id)));
}

// The cards right behind the front one show their titles, except category cards: their band has the name already
const titlesBehind = () => state.view !== 'categories';

function rebuild(focusId) {
  state.items = buildItems();
  spinner.setItems(state.items, focusId, {titlesBehind: titlesBehind()});
  updateTop();
}

/* ---------- the top strip and the bar ---------- */

function updateTop() {
  const inCat = state.view === 'category';
  const c = inCat ? state.catMap.get(state.catId) : null;
  $('backBtn').hidden = !inCat;
  $('whereDot').hidden = !inCat;
  if (c) $('whereDot').style.background = c.color;
  $('whereTitle').textContent = inCat ? (c?.name || '') : state.view === 'categories' ? 'Categories' : 'All notes';
  const n = state.items.length;
  $('whereCount').textContent = state.view === 'categories' ? plural(n, 'category', 'categories') : plural(n, 'note');
  // the search, while the cards are narrowed to it (and its box is put away)
  const chip = !!state.query && $('searchBar').hidden;
  $('searchChip').hidden = !chip;
  $('whereCount').hidden = chip;
  if (state.query) {
    const found = state.matches?.size ?? 0;
    $('chipText').textContent = `“${state.query}” · ${found ? found : 'none'}`;
    $('searchInfo').textContent = found ? plural(found, 'note') : 'Nothing found';
  } else $('searchInfo').textContent = '';
  $('searchClear').hidden = !$('searchInput').value;
  const cats = state.view !== 'all';
  $('viewBtn').classList.toggle('on', cats);
  $('viewBtn').setAttribute('aria-pressed', String(cats));
  $('viewBtn').title = cats ? 'Showing categories (tap for all notes)' : 'Show the categories';
  $('searchBtn').classList.toggle('on', !!state.query);
  updatePosition(spinner.index());
  updateEmpty();
}

function updatePosition(i) {
  const n = state.items.length;
  $('wherePos').textContent = n > 1 && i >= 0 ? `${i + 1} / ${n}` : '';
}

function updateEmpty() {
  const box = $('empty'), btn = $('emptyBtn');
  let text = '', action = null;
  if (!state.items.length && state.open) {
    if (state.query) { text = `Nothing matches “${state.query}”.`; action = ['Clear the search', clearSearch]; }
    else if (state.view === 'category') { text = `No notes in ${state.catMap.get(state.catId)?.name || 'this category'} yet.`; action = ['New note', newNote]; }
    else { text = 'No notes yet.'; action = ['Write your first note', newNote]; }
  }
  box.hidden = !text;
  $('emptyText').textContent = text;
  btn.hidden = !action;
  if (action) { btn.textContent = action[0]; btn.onclick = action[1]; }
}

/* ---------- views: all notes, the categories, one category ---------- */

// All notes ↔ Categories (the bar's button); from one category's notes, to all notes
const toggleView = () => setView(state.view === 'all' ? 'categories' : 'all');

function setView(v) {
  if (v === 'categories' && state.view === 'category') { leaveCategory(); return; }
  if (v === state.view) return;
  const keep = state.view === 'all' && v === 'categories' ? spinner.current() : null;
  state.view = v;
  state.catId = null;
  NS.prefSet('view', v);
  // from a note to the categories: start at that note's category
  const cat = keep ? state.notes.find(n => n.id === keep.id)?.cat : null;
  rebuild(cat ?? null);
  if (!cat) spinner.goTo(0, true);
  layersChanged();
}

function setOrder(o) {
  if (o === state.order) return;
  const cur = spinner.current()?.id;
  state.order = o;
  NS.prefSet('order', o);
  rebuild(cur);
}

function enterCategory(id) {
  state.view = 'category';
  state.catId = id;
  rebuild(null);
  spinner.goTo(0, true);
  updatePosition(spinner.index());
  layersChanged();
}

function leaveCategory() {
  const id = state.catId;
  state.view = 'categories';
  state.catId = null;
  rebuild(id);
  layersChanged();
}

/* ---------- the cards: a view of them (Settings → Cards → Style) ---------- */

const styleOn = () => VIEWS[NS.prefGet('spinStyle')] ? NS.prefGet('spinStyle') : DEFAULT_VIEW;

function makeView(style) {
  viewStyle = style;
  const view = new VIEWS[style].View($('stage'), {onOpen: item => openItem(item), onChange: i => updatePosition(i), onMenu: cardMenu});
  // the card wheel without its base here: just the cards, framed close for a phone's narrow screen
  if (VIEWS[style].hasBase) view.setBaseHidden(true);
  const el = view.renderer.domElement;
  el.tabIndex = 0;
  el.setAttribute('aria-label', 'Note cards: swipe up or down to turn them, tap the front card to open it, press and hold a card for more');
  return view;
}

async function setStyle(style) {
  if (style === viewStyle || !VIEWS[style]) return;
  const keep = spinner.current()?.id, sound = spinner.sound.on;
  spinner.dispose();
  spinner = makeView(style);
  spinner.setSound(sound);
  spinner.setItems(state.items, keep, {titlesBehind: titlesBehind()});
  NS.prefSet('spinStyle', style);
  updatePosition(spinner.index());
}

function setSound(on) {
  spinner.setSound(on);
  NS.prefSet('sound', on ? '1' : '0');
}

/* ---------- search ---------- */

async function runSearch({rebuildAfter = true} = {}) {
  const q = $('searchInput').value.trim();
  const seq = ++searchSeq;
  state.query = q;
  if (!q) {
    state.matches = null;
    state.terms = [];
  } else {
    const terms = q.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    let ids;
    try { ids = await NS.call('NotesSearch', JSON.stringify(terms)); }
    catch (e) { toast('Search failed: ' + e.message, {kind: 'error'}); return; }
    if (seq !== searchSeq) return;   // a newer search has started
    const found = new Set(ids);
    // a category's name counts too
    const ql = q.toLocaleLowerCase();
    for (const c of state.cats) if (c.name.toLocaleLowerCase().includes(ql)) for (const n of state.notes) if (n.cat === c.id) found.add(n.id);
    state.terms = terms;
    state.matches = found;
  }
  if (rebuildAfter) {
    state.items = buildItems();
    spinner.setItems(state.items, state.items[0]?.id ?? null, {titlesBehind: titlesBehind()});
    updateTop();
  }
}

let searchTimer = 0;
function onSearchInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 160);
  $('searchClear').hidden = !$('searchInput').value;
}

function openSearch() {
  if (editor.isOpen) return;
  $('searchBar').hidden = false;
  document.body.classList.add('searching');
  updateTop();
  const input = $('searchInput');
  input.focus();   // in the tap itself, so a phone brings up its keyboard
  input.select();
  layersChanged();
}

/** Puts the search box away; the cards stay narrowed to what was found (the chip at the top says so). */
function closeSearch() {
  clearTimeout(searchTimer);
  if ($('searchInput').value.trim() !== state.query) runSearch();
  $('searchInput').blur();
  $('searchBar').hidden = true;
  document.body.classList.remove('searching');
  updateTop();
  layersChanged();
}

function clearSearch() {
  clearTimeout(searchTimer);
  $('searchInput').value = '';
  const cur = spinner.current()?.id;
  state.query = '';
  state.matches = null;
  state.terms = [];
  rebuild(cur);
  layersChanged();
}

const searchOpen = () => !$('searchBar').hidden;

/* ---------- notes ---------- */

/** Opens a card: a category shows its notes; a note opens over the cards (asking for its password if it's locked). */
async function openItem(item) {
  if (!item || editor.isOpen) return;
  if (item.kind === 'category') { enterCategory(item.id); return; }
  if (searchOpen()) closeSearch();
  const from = spinner.frontRect();
  let note;
  try { note = await NS.call('NoteGet', item.id); }
  catch (e) { toast('Couldn\'t open the note: ' + e.message, {kind: 'error'}); return; }
  if (!note) { toast('That note isn\'t there any more.'); await loadNotes(); return; }
  const cat = state.catMap.get(note.cat);
  const stored = state.notes.find(n => n.id === note.id);
  const original = {
    title: note.title, body: note.body, locked: note.locked,
    preview: stored?.preview || '', search: note.locked ? note.title.toLocaleLowerCase() : null,
    category: cat && cat.id !== GENERAL_ID ? cat.name : '', categoryColor: cat?.color,
  };
  let html = note.body, session = null;
  if (note.locked) {
    let r;
    for (;;) {   // backing out of "Delete?" returns to the password
      r = await askPassword(note.title, pw => LockSession.open(note.body, pw));
      if (r !== 'delete') break;
      if (await deleteLockedNote(note, original)) return;
    }
    if (!r) return;
    html = r.text;
    session = r.session;
  }
  if (editor.isOpen) return;   // another note opened while the password was asked for
  // on a phone a note opens to be read: the keyboard comes up when you tap into it
  editor.open(note, {html, session, from, highlight: state.terms, original, focus: !coarse()});
  layersChanged();
}

function newNote() {
  if (editor.isOpen || dialogOpen()) return;
  if (searchOpen()) closeSearch();
  const categoryId = state.view === 'category' ? state.catId : GENERAL_ID;
  editor.open(null, {categoryId, from: spinner.frontRect()});   // in the tap: the keyboard comes up to type
  layersChanged();
}

/* ---------- a card's menu (press and hold it) ---------- */

function cardMenu(item, at) {
  if (!item || editor.isOpen || dialogOpen()) return;
  const canvas = spinner.renderer.domElement;
  const opts = {at, bounds: $('stage').getBoundingClientRect()};
  if (item.kind === 'category') {
    menu(canvas, [
      {label: 'Open', onClick: () => openItem(item)},
      {label: 'Edit categories…', onClick: () => manageCategories(app)},
    ], opts);
    return;
  }
  const n = state.notes.find(x => x.id === item.id);
  if (!n) return;
  // the note's text is read now, so copying or sharing it can happen in the tap itself (as phones require)
  let text = null;
  if (!n.locked) NS.call('NoteGet', n.id).then(note => { if (note && !note.locked) text = toText(parseHtml(note.body)); }).catch(() => {});
  const withText = fn => () => { if (text != null) fn(text); else toast('One moment… try again.'); };
  menu(canvas, [
    {label: 'Open', onClick: () => openItem(item)},
    '-',
    {label: 'Copy text', disabled: n.locked, hint: n.locked ? 'Locked' : '', onClick: withText(copyText)},
    ...(navigator.share ? [{label: 'Share…', disabled: n.locked, hint: n.locked ? 'Locked' : '', onClick: withText(t => shareText(n, t))}] : []),
    '-',
    {label: 'Delete…', danger: true, onClick: () => deleteFromCard(n)},
  ], opts);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Text copied.');
  } catch (e) { toast('Couldn\'t copy the text: ' + e.message, {kind: 'error'}); }
}

async function shareText(n, text) {
  try { await navigator.share({title: n.title || 'Note', text}); }
  catch (e) { if (e.name !== 'AbortError') toast('Couldn\'t share the note: ' + e.message, {kind: 'error'}); }
}

// Deletes a note from its card, with Undo
async function deleteFromCard(n) {
  const ok = await confirmDlg({title: 'Delete this note?', message: `“${n.title || 'Untitled'}” will be deleted.`, ok: 'Delete', danger: true});
  if (!ok) return;
  try {
    const note = await NS.call('NoteGet', n.id);
    if (!note) { await loadNotes(); return; }
    const cat = state.catMap.get(note.cat);
    const doc = note.locked ? null : analyze(parseHtml(note.body));
    const original = {
      title: note.title, body: note.body, locked: note.locked,
      preview: doc ? JSON.stringify(doc.lines) : '', search: doc ? doc.search : note.title.toLocaleLowerCase(),
      category: cat && cat.id !== GENERAL_ID ? cat.name : '', categoryColor: cat?.color,
    };
    await NS.call('NoteDelete', note.id);
    await loadNotes();
    toast('Note deleted.', {action: {label: 'Undo', fn: () => restoreNote(original)}, timeout: 8000});
  } catch (e) {
    toast('Couldn\'t delete the note: ' + e.message, {kind: 'error'});
    await loadNotes().catch(() => {});
  }
}

// A locked note whose password is forgotten can still be deleted (with Undo, in case it was the wrong one).
// True when it was deleted.
async function deleteLockedNote(note, original) {
  const ok = await confirmDlg({
    title: `Delete “${note.title || 'Untitled'}”?`,
    message: 'It\'s locked, so it can\'t be opened without its password. Deleting it removes it from this notebook.',
    ok: 'Delete note', danger: true,
  });
  if (!ok) return false;
  try { await NS.call('NoteDelete', note.id); }
  catch (e) { toast('Couldn\'t delete the note: ' + e.message, {kind: 'error'}); return true; }
  await loadNotes();
  toast('Locked note deleted.', {action: {label: 'Undo', fn: () => restoreNote(original)}, timeout: 8000});
  return true;
}

// Puts back a note that was deleted (still locked if it was locked: its stored text is put back as it was)
async function restoreNote(o) {
  try {
    const search = o.search ?? analyze(parseHtml(o.body)).search;
    const r = await NS.call('NoteSave', JSON.stringify({...o, id: '', search}));
    await loadNotes(r.id);
  } catch (e) { toast('Couldn\'t put the note back: ' + e.message, {kind: 'error'}); }
}

/* ---------- the back button (Android's, and the back gesture) ----------
   While anything is open over the cards (a note, a dialog, Settings, the search, a category), there's one step in
   the browser's history for it, so Back closes the topmost one instead of leaving NoteSpin. */

let guarded = false;     // that step is there
let ignorePop = 0;       // pops of our own making (taking the step away once everything closed) to ignore

const layersOpen = () => menuOpen() || dialogOpen() || editor?.isOpen || searchOpen() || !!state.query || state.view !== 'all';

function syncHistory() {
  const open = layersOpen();
  if (open && !guarded) {
    history.pushState({notespin: true}, '');
    guarded = true;
  } else if (!open && guarded) {
    guarded = false;
    ignorePop++;
    history.back();
  }
}

let syncQueued = false;
function layersChanged() {
  if (syncQueued) return;
  syncQueued = true;
  setTimeout(() => { syncQueued = false; syncHistory(); }, 0);
}

async function closeTop() {
  if (menuOpen()) closeOpenMenu();
  else if (dialogOpen()) cancelTopDialog();
  else if (editor.isOpen) await editor.close();
  else if (searchOpen()) closeSearch();
  else if (state.query) clearSearch();
  else if (state.view === 'category') leaveCategory();
  else if (state.view === 'categories') setView('all');
}

addEventListener('popstate', () => {
  if (ignorePop > 0) { ignorePop--; return; }
  guarded = false;
  closeTop().finally(layersChanged);
});
document.addEventListener('ns-layers', layersChanged);

/* ---------- the keyboard (a tablet's or a computer's) ---------- */

function onKey(e) {
  if (dialogOpen() || menuOpen() || editor.isOpen || !state.open) return;
  const el = document.activeElement;
  const inSearch = el === $('searchInput');
  if (inSearch && (e.key === 'Escape' || e.key === 'Enter')) {
    e.preventDefault();
    if (e.key === 'Escape' && el.value) { $('searchInput').value = ''; clearSearch(); }
    else closeSearch();
    return;
  }
  const typing = !inSearch && el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
  const k = letterKey(e);
  if (e.ctrlKey && !e.altKey && k === 'n') { e.preventDefault(); newNote(); return; }
  if (e.ctrlKey && !e.altKey && k === 'f') { e.preventDefault(); openSearch(); return; }
  if (e.ctrlKey && !e.altKey && !e.shiftKey && k === 'g') { e.preventDefault(); toggleView(); return; }
  if (typing || inSearch || e.ctrlKey || e.altKey || e.metaKey) return;
  const nav = {ArrowDown: 1, PageDown: 1, ArrowRight: 1, ArrowUp: -1, PageUp: -1, ArrowLeft: -1};
  if (nav[e.key]) { e.preventDefault(); spinner.step(nav[e.key]); return; }
  if (e.key === 'Home') { e.preventDefault(); spinner.goTo(0); return; }
  if (e.key === 'End') { e.preventDefault(); spinner.goTo(state.items.length - 1); return; }
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openItem(spinner.current()); return; }
  if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); closeTop().finally(layersChanged); }
}

/* ---------- the phone's keyboard: the note (and dialogs) fit in the space above it ---------- */

function fitToKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const root = document.documentElement.style;
  root.setProperty('--vvh', vv.height + 'px');
  root.setProperty('--vvt', vv.offsetTop + 'px');
  document.body.classList.toggle('keyboard', innerHeight - vv.height > 120);
}

/* ---------- the first notes ---------- */

const SAMPLES = [
  {cat: '', html: `<p>Welcome to NoteSpin</p><p>Your notes stand on a wheel of cards. The first line of a note is its title.</p>
    <ul><li>Swipe up or down to turn the wheel; flick it to spin.</li>
    <li>Tap the front card to open it. Tap a card behind it to bring that one forward.</li>
    <li>Press and hold a card to copy, share or delete it.</li>
    <li>Notes save as you type. Tap ✓ to close one.</li></ul>
    <p>Every note has a category, shown by its colour. Leave it blank for General. The Categories button shows a card for each.</p>`},
  {cat: '', html: `<p>Backing up your notes</p><ol><li>Open Settings and choose Export a backup.</li>
    <li>Keep the .notespin file somewhere safe: iCloud Drive, Google Drive, or email it to yourself.</li>
    <li>To bring it back, choose Import a backup. The NoteSpin desktop app opens the same file.</li></ol>
    <p>Locked notes stay locked in a backup, and open anywhere with their password.</p>`},
  {cat: 'Home', html: `<p>Groceries</p><ul class="check"><li class="done">Milk</li><li>Bread</li><li>Apples</li><li>Coffee beans</li></ul>`},
  {cat: 'Personal', html: `<p>Weekend ideas</p><ul><li>Try the new bakery</li><li>Bike ride if it's sunny<ul><li>Pump up the tyres first</li></ul></li><li>Finish the jigsaw puzzle</li></ul>`},
];

async function addSamples() {
  if (NS.prefGet('seeded')) return;
  NS.prefSet('seeded', '1');
  if (state.notes.length) return;
  let welcome = null;
  for (const s of SAMPLES) {
    const doc = analyze(parseHtml(s.html.replace(/>\s+</g, '><')));
    const color = s.cat ? (app.categoryByName(s.cat)?.color || pickColor(state.cats)) : undefined;
    const r = await NS.call('NoteSave', JSON.stringify({
      id: '', title: doc.title, body: doc.html, preview: JSON.stringify(doc.lines), search: doc.search,
      locked: false, category: s.cat, categoryColor: color,
    }));
    if (r.newCategory) await app.reloadCategories();
    welcome ??= r.id;
  }
  NS.prefDelete('changed');   // the examples alone aren't anything to back up
  await loadNotes(welcome);   // the first time starts at the welcome note
}

/* ---------- opening the notebook ---------- */

function cover(text, buttons = []) {
  $('cover').hidden = false;
  $('coverText').textContent = text;
  const box = $('coverBtns');
  box.innerHTML = '';
  for (const b of buttons) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'btn' + (b.primary ? ' primary' : '');
    el.textContent = b.label;
    el.addEventListener('click', b.fn);
    box.append(el);
  }
}

const uncover = () => { $('cover').hidden = true; };

/** Opens the notebook in this tab (the tab has it: see pwa.takeNotebook). */
async function openNotebook({allowMemory = NS.prefGet('memoryOk') === '1'} = {}) {
  cover('Opening your notes…');
  let info = null, err = null;
  // the storage can still be held for a moment by a tab that just let it go: a few tries
  for (let i = 0; i < 6 && !info; i++) {
    try { info = await NS.call('Open', {allowMemory}); }
    catch (e) {
      err = e;
      NS.stop();
      if (e.noOpfs || e.user) break;
      await new Promise(r => setTimeout(r, 250 * (i + 1)));
    }
  }
  if (!info) {
    if (err?.noOpfs) {
      cover('This browser can\'t keep NoteSpin\'s notebook in its usual storage (in private browsing, or an older browser). ' +
        'NoteSpin can keep it another way here, but it may not last: export backups often.', [
        {label: 'Continue', primary: true, fn: () => { NS.prefSet('memoryOk', '1'); openNotebook({allowMemory: true}); }},
      ]);
    } else {
      cover('Your notes couldn\'t be opened: ' + (err?.message || 'something went wrong') + '.', [
        {label: 'Try again', primary: true, fn: () => openNotebook({allowMemory})},
      ]);
    }
    return false;
  }
  state.info = info;
  state.open = true;
  await loadNotes();
  await addSamples();
  uncover();
  updateTop();
  if (info.mode === 'memory') toast('This browser keeps your notes in a simpler way: export a backup now and then (Settings).', {timeout: 9000});
  return true;
}

// Another tab or window wants the notebook: this one saves, lets go, and says where it went
pwa.onClaimed(async () => {
  if (!state.open) return;
  state.open = false;
  try { await app.closeOpenNote(); } catch { /* it's saved as it's typed anyway */ }
  try { await NS.call('Release'); } catch { /* the worker ends next */ }
  NS.stop();
  pwa.letGo();
  cover('NoteSpin is open in another tab or window now.', [{label: 'Use it here', primary: true, fn: useHere}]);
});

async function useHere() {
  cover('Asking the other tab or window to let go…');
  await pwa.claimNotebook();
  await openNotebook();
}

/* ---------- start ---------- */

function wire() {
  $('viewBtn').addEventListener('click', () => { if (!editor.isOpen) toggleView(); });
  $('backBtn').addEventListener('click', leaveCategory);
  $('searchBtn').addEventListener('click', () => { if (searchOpen()) closeSearch(); else openSearch(); });
  $('newBtn').addEventListener('click', newNote);
  $('settingsBtn').addEventListener('click', () => { if (!editor.isOpen && !dialogOpen()) showSettings(app); });
  $('searchInput').addEventListener('input', onSearchInput);
  $('searchInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); closeSearch(); } });
  $('searchClear').addEventListener('click', () => { $('searchInput').value = ''; clearSearch(); $('searchInput').focus(); });
  $('searchDone').addEventListener('click', closeSearch);
  $('chipOpen').addEventListener('click', openSearch);
  $('chipClear').addEventListener('click', () => { $('searchInput').value = ''; clearSearch(); });
  document.addEventListener('keydown', onKey);
  // going to another app (where a phone may close NoteSpin without asking): what's typed is saved first
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') app.saveOpenNote().catch(() => {}); });
  addEventListener('pagehide', () => { app.saveOpenNote().catch(() => {}); });
  if (window.visualViewport) {
    visualViewport.addEventListener('resize', fitToKeyboard);
    visualViewport.addEventListener('scroll', fitToKeyboard);
    fitToKeyboard();
  }
}

// A new version has been fetched: offered once, quietly (it's used anyway next time NoteSpin starts)
async function updateReady() {
  toast(`${await pwa.waitingName()} is ready.`, {
    action: {label: 'Reload', fn: async () => { try { await app.saveOpenNote(); } finally { pwa.applyUpdate(); } }},
    timeout: 60000,
  });
}

// On an iPhone or iPad, in Safari: NoteSpin belongs on the Home Screen (said once)
function iosInstallHint() {
  if (!pwa.isIOS() || pwa.isStandalone() || NS.prefGet('iosHint')) return;
  NS.prefSet('iosHint', '1');
  dialog({
    title: 'Add NoteSpin to your Home Screen',
    html: `<p>NoteSpin works best from your Home Screen: it opens full screen, works offline, and your notes are kept
      safely.</p>
      <ol class="steps"><li>Tap <strong>Share</strong> <svg class="inline-icon"><use href="#i-share"/></svg> in Safari.</li>
      <li>Choose <strong>Add to Home Screen</strong>.</li><li>Open NoteSpin from there.</li></ol>
      <p class="hint">Notes written here in Safari stay in Safari: the Home Screen app has its own (to move them, export a
      backup in Settings and import it there). Safari may also clear a website's notes after a week without a visit.</p>`,
    buttons: [{label: 'OK', value: true, primary: true}],
    cancelValue: true,
  });
}

// On Android (and desktop Chrome or Edge): offered once in a message, and always in Settings
function installOffer() {
  if (pwa.isStandalone() || NS.prefGet('installOffered')) return;
  NS.prefSet('installOffered', '1');
  toast('Add NoteSpin to your home screen?', {
    action: {label: 'Install', fn: () => pwa.install()}, timeout: 12000,
  });
}

async function start() {
  state.view = NS.prefGet('view') === 'categories' ? 'categories' : 'all';
  state.order = NS.prefGet('order') === 'recent' ? 'recent' : 'az';
  spinner = makeView(styleOn());
  spinner.setSound(NS.prefGet('sound') !== '0');
  editor = new Editor(app);
  wire();
  if (!NS.prefGet('firstUse')) NS.prefSet('firstUse', String(Date.now()));
  pwa.startServiceWorker(updateReady);
  if (pwa.isStandalone()) pwa.keepStorage();
  window.__ns = {state, get spinner() { return spinner; }, editor, app, openItem, newNote, openSearch, closeSearch, setView, exportBackup, importBackup};   // for testing

  if (!await pwa.takeNotebook()) {
    cover('NoteSpin is open in another tab or window.', [{label: 'Use it here', primary: true, fn: useHere}]);
    return;
  }
  if (!await openNotebook()) return;
  iosInstallHint();
  if (pwa.canInstall()) installOffer();
  else pwa.onInstallable(() => { if (state.open && !editor.isOpen && !dialogOpen()) installOffer(); });
  setTimeout(() => { if (state.open && !editor.isOpen && !dialogOpen()) maybeRemind(app); }, 2500);
}

start();
