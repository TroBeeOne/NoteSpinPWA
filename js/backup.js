// Backups: the notebook as a .notespin file (a SQLite database, the same file the NoteSpin desktop app exports
// and imports), saved out, and brought back in by merging or replacing; the safety copies made before an import;
// and a quiet monthly reminder to make one.

import {NS} from './db.js';
import {dialog, confirmDlg, alertDlg, toast, esc} from './ui.js';
import {isIOS} from './pwa.js';

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const DAY = 24 * 60 * 60 * 1000;
const REMIND_AFTER = 30 * DAY;
const NOTEBOOK = 'My Notes';

const pad = n => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}`;
const when = ms => new Date(ms).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'});
const kb = n => n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

export const lastBackup = () => +NS.prefGet('lastBackup') || 0;
export const remindersOn = () => NS.prefGet('remind') !== '0';
export const setReminders = on => NS.prefSet('remind', on ? '1' : '0');

/* ---------- saving a file out ---------- */

function download(file) {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const canShareFile = file => !!navigator.canShare?.({files: [file]});

/**
 * Hands a file over: on an iPhone or iPad the share sheet (Save to Files, iCloud Drive, AirDrop, Mail…: a
 * download there can leave a Home Screen app stuck); elsewhere it downloads (Android: to Downloads), with Share in
 * the message after. Resolves true once it's gone (false: the share sheet was cancelled).
 */
async function saveFile(file, what) {
  if (isIOS() && canShareFile(file)) {
    try {
      await navigator.share({files: [file], title: file.name});
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
      // the moment of the tap went by while the file was made: a tap of its own now
      if (e.name === 'NotAllowedError') return shareByTap(file, what);
    }
  }
  download(file);
  toast(`${what} saved: ${file.name}`, canShareFile(file)
    ? {action: {label: 'Share…', fn: () => navigator.share({files: [file], title: file.name}).catch(() => {})}, timeout: 8000}
    : {timeout: 6000});
  return true;
}

function shareByTap(file, what) {
  return dialog({
    title: `${what} ready`,
    html: `<p class="lead">${esc(file.name)}</p><p class="hint">${kb(file.size)}. Choose where to keep it: Save to Files,
      iCloud Drive, AirDrop or Mail.</p>`,
    buttons: [{label: 'Cancel', value: false}, {label: 'Save or share…', value: 'share', primary: true}],
    cancelValue: false,
    // the share sheet opens in the tap itself
    submit: async v => {
      if (v !== 'share') return v;
      try { await navigator.share({files: [file], title: file.name}); return true; }
      catch (e) { return e.name === 'AbortError' ? false : (download(file), true); }
    },
  });
}

/** Exports the notebook as a timestamped .notespin file. Resolves true once it's been saved or shared. */
export async function exportBackup() {
  let bytes;
  try { bytes = await NS.call('Export'); }
  catch (e) { alertDlg('The backup wasn\'t made', e.message); return false; }
  const file = new File([bytes], `${NOTEBOOK} ${stamp()}.notespin`, {type: 'application/octet-stream'});
  const done = await saveFile(file, 'Backup');
  if (done) NS.prefSet('lastBackup', String(Date.now()));
  return done;
}

/* ---------- bringing a backup in ---------- */

function pickFile() {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    // no filter: an iPhone greys out files of a kind it doesn't know (.notespin); the file itself is checked instead
    input.addEventListener('change', () => resolve(input.files?.[0] || null), {once: true});
    input.addEventListener('cancel', () => resolve(null), {once: true});
    input.click();
  });
}

/** Imports a backup: merged into the notes here, or in place of them. ctx: the app (app.js). */
export async function importBackup(ctx) {
  const file = await pickFile();
  if (!file) return;
  let bytes, info;
  try {
    bytes = await file.arrayBuffer();
    info = await NS.call('Inspect', bytes);
  } catch (e) { alertDlg('This file can\'t be imported', `“${file.name}”: ${e.message}`); return; }
  await ctx.closeOpenNote();
  const here = ctx.state.notes.length;
  const summary = `${plural(info.notes, 'note')} in ${plural(info.categories, 'category', 'categories')}${info.locked ? `, ${info.locked} locked` : ''}` +
    (info.latest ? `. Last edited ${esc(when(info.latest))}.` : '.');
  // nothing here yet: the backup's notes simply come in
  if (!here) { await replace(ctx, bytes, 'The backup\'s notes are here now.'); return; }
  const choice = await dialog({
    title: 'Import a backup',
    html: `<p class="lead">“${esc(file.name)}”</p><p>${summary}</p>
      <p class="hint"><strong>Merge</strong> adds the backup's notes to the ${plural(here, 'note')} on this phone. A note
      that's in both keeps whichever was edited last. Nothing is deleted.</p>
      <p class="hint"><strong>Replace</strong> swaps the notes on this phone for the backup's.</p>`,
    buttons: [
      {label: 'Cancel', value: null, left: true},
      {label: 'Replace…', value: 'replace', danger: true},
      {label: 'Merge', value: 'merge', primary: true},
    ],
  });
  if (choice === 'merge') await merge(ctx, bytes);
  else if (choice === 'replace' && await confirmReplace(here, info.notes)) await replace(ctx, bytes, 'The notes on this phone now come from the backup.');
}

// Replacing overwrites what's here: the person is offered an export of it first
async function confirmReplace(here, coming) {
  let exported = false;
  for (;;) {
    const v = await dialog({
      title: 'Replace the notes on this phone?',
      html: `<p>The ${plural(here, 'note')} on this phone will be replaced by the ${plural(coming, 'note')} in the backup.</p>
        ${exported ? '<p class="ok">Exported. Keep that file safe.</p>'
          : `<p class="hint"><strong>Export the notes on this phone first</strong> if you haven't, or any that aren't in the
            backup will be overwritten and lost.</p>`}
        <p class="hint">(A safety copy is also kept on this phone: Settings → Backup → Safety copies.)</p>`,
      buttons: [
        {label: 'Cancel', value: false, left: true},
        ...(exported ? [] : [{label: 'Export first', value: 'export'}]),
        {label: 'Replace', value: true, primary: true, danger: true},
      ],
      cancelValue: false,
    });
    if (v !== 'export') return v === true;
    exported = await exportBackup();
  }
}

async function replace(ctx, bytes, message) {
  try {
    await NS.call('Replace', bytes);
    await ctx.loadNotes();
    toast(message, {action: undoLast(ctx), timeout: 9000});
  } catch (e) { alertDlg('The backup wasn\'t imported', e.message); }
}

async function merge(ctx, bytes) {
  try {
    const r = await NS.call('Merge', bytes);
    await ctx.loadNotes();
    const parts = [r.added && `${plural(r.added, 'new note')}`, r.updated && `${r.updated} updated`].filter(Boolean);
    toast(parts.length ? `Merged: ${parts.join(', ')}.` : 'Merged: every note in the backup was here already.', {action: undoLast(ctx), timeout: 9000});
  } catch (e) { alertDlg('The backup wasn\'t merged', e.message); }
}

// Undo, after an import: the safety copy made just before it goes back
function undoLast(ctx) {
  return {label: 'Undo', fn: async () => {
    try {
      const [latest] = await NS.call('SafetyList');
      if (!latest) return;
      await ctx.closeOpenNote();
      // the copy put back is the newest now; the one this makes of the import goes after it
      await NS.call('SafetyRestore', latest.id);
      await ctx.loadNotes();
      toast('The notes are as they were before the import.');
    } catch (e) { alertDlg('Couldn\'t undo the import', e.message); }
  }};
}

/* ---------- safety copies ---------- */

const REASONS = {merge: 'before a merge', replace: 'before an import', restore: 'before a safety copy was put back'};

export async function showSafetyCopies(ctx) {
  const list = await NS.call('SafetyList').catch(() => []);
  const wrap = document.createElement('div');
  wrap.innerHTML = list.length
    ? `<p class="hint">A copy of the notes is kept on this phone before an import merges into them or replaces them (the
      newest five). Put one back, or export it.</p>
      <div class="safety-list">${list.map(s => `<div class="safety-row" data-id="${s.id}">
        <div class="safety-text"><strong>${esc(when(s.ts))}</strong><span>${esc(REASONS[s.reason] || '')} · ${plural(s.notes, 'note')} · ${kb(s.size)}</span></div>
        <button class="btn small" type="button" data-act="export">Export</button>
        <button class="btn small" type="button" data-act="restore">Put back</button></div>`).join('')}</div>`
    : '<p class="hint">None yet. A copy of the notes is kept on this phone before an import merges into them or replaces them.</p>';
  let close;
  wrap.addEventListener('click', async e => {
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    const s = list.find(x => String(x.id) === b.closest('.safety-row').dataset.id);
    if (b.dataset.act === 'export') {
      const bytes = await NS.call('SafetyGet', s.id);
      await saveFile(new File([bytes], `${NOTEBOOK} safety copy ${stamp(new Date(s.ts))}.notespin`, {type: 'application/octet-stream'}), 'Safety copy');
      return;
    }
    const ok = await confirmDlg({
      title: 'Put this copy back?',
      message: `The notes on this phone will be replaced by the ${plural(s.notes, 'note')} in the copy from ${when(s.ts)}. (A safety copy of them as they are now is kept first.)`,
      ok: 'Put back', danger: true,
    });
    if (!ok) return;
    try {
      await ctx.closeOpenNote();
      await NS.call('SafetyRestore', s.id);
      await ctx.loadNotes();
      close?.(true);
      toast('The safety copy is back.');
    } catch (err) { alertDlg('Couldn\'t put the copy back', err.message); }
  });
  await dialog({title: 'Safety copies', node: wrap, wide: true, buttons: [{label: 'Done', value: true, primary: true}], cancelValue: true,
    init: (box, finish) => { close = finish; }});
}

/* ---------- the monthly reminder ---------- */

/**
 * A short message when NoteSpin opens, if the notes haven't been backed up for a month and have changed since
 * (never more than once a month, and never when there's nothing new to keep).
 */
export function maybeRemind(ctx) {
  if (!remindersOn() || !ctx.state.notes.length) return;
  const t = Date.now();
  const last = lastBackup();
  const since = last || +NS.prefGet('firstUse') || t;
  const changed = +NS.prefGet('changed') || 0;
  const reminded = +NS.prefGet('lastReminder') || 0;
  if (changed <= last || t - since < REMIND_AFTER || t - reminded < REMIND_AFTER) return;
  NS.prefSet('lastReminder', String(t));
  toast(last ? 'It\'s been a month since your last backup.' : 'Your notes haven\'t been backed up yet.', {
    action: {label: 'Back up', fn: () => exportBackup()},
    timeout: 9000,
  });
}
