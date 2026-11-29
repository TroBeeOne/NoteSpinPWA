// Settings: one page, from top to bottom: Backup, Cards, Notes, Categories, This phone, About.
// And the categories (rename, recolour, add, delete), as the desktop app's.

import {NS} from './db.js';
import {VIEWS} from './views.js';
import {TEXT_SIZES, textSize, setTextSize} from './editor.js';
import {PALETTE, GENERAL_ID, pickColor} from './notes.js';
import {dialog, confirmDlg, alertDlg, toast, esc} from './ui.js';
import * as pwa from './pwa.js';
import {exportBackup, importBackup, showSafetyCopies, lastBackup, remindersOn, setReminders} from './backup.js';

const collator = new Intl.Collator(undefined, {sensitivity: 'base', numeric: true});
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
// what each style looks like here (the card wheel has no base on a phone)
const HINTS = {
  wheel: 'The cards stand on a turning wheel: the next ones wait behind the front card, and the one before it lies fallen in front.',
  scroll: 'Just the cards, rolling round like a list: the ones before the front card curve away above it, and the next ones below.',
};
const hint = style => HINTS[style] || VIEWS[style].hint;
const kb = n => n == null ? '' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

function backupText() {
  const t = lastBackup();
  if (!t) return 'Not backed up yet.';
  const days = Math.floor((Date.now() - t) / 86400000);
  const ago = days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
  return `Last backup: ${new Date(t).toLocaleDateString(undefined, {dateStyle: 'medium'})} (${ago}).`;
}

function installHtml() {
  if (pwa.isStandalone()) return '<p class="hint">Installed: NoteSpin opens from your home screen, and works offline.</p>';
  if (pwa.isIOS()) return `<p class="hint"><strong>Add it to your Home Screen</strong>: tap Share <svg class="inline-icon"><use href="#i-share"/></svg>
    in Safari, then <strong>Add to Home Screen</strong>. From there it opens full screen and works offline, and its notes are
    kept safely. (Notes written in Safari stay in Safari: export a backup and import it in the Home Screen app to move them.)</p>`;
  if (pwa.canInstall()) return `<p class="hint">Install NoteSpin as an app: it opens from your home screen and works offline.</p>
    <div class="row-btns"><button class="btn" type="button" id="installBtn">Install NoteSpin</button></div>`;
  return '<p class="hint">To install NoteSpin as an app, use your browser\'s menu: <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>';
}

export async function showSettings(app) {
  const st = app.state;
  const store = await pwa.storageInfo();
  const ver = await pwa.versionInfo();
  const storeText = st.info?.mode === 'memory'
    ? 'Your notes are kept in this browser\'s IndexedDB (its usual storage isn\'t available here). Export backups often.'
    : 'Your notes are kept in this browser\'s private storage on this phone. They don\'t go anywhere else.';
  const keptText = store.persisted === true ? 'The browser keeps them: they\'re not cleared to make room.'
    : store.persisted === false ? 'The browser may clear them if the phone runs very short of space' + (pwa.isStandalone() ? '.' : ': install NoteSpin to keep them.')
    : '';
  const verText = ver ? `NoteSpin ${esc(ver.version)}${ver.build && ver.build !== 'dev' ? ` <span class="build">(${esc(ver.build)})</span>` : ver?.build === 'dev' ? ' <span class="build">(local copy)</span>' : ''}` : 'NoteSpin';

  await dialog({
    title: 'Settings',
    page: true,
    html: `
      <h3>Backup</h3>
      <p id="bkText">${esc(backupText())}</p>
      <div class="row-btns">
        <button class="btn primary" type="button" id="exportBtn"><svg><use href="#i-download"/></svg>Export a backup</button>
        <button class="btn" type="button" id="importBtn"><svg><use href="#i-upload"/></svg>Import a backup…</button>
      </div>
      <p class="hint">A backup is a <strong>.notespin</strong> file with all your notes. Keep it somewhere safe: iCloud
      Drive, Google Drive, or email it to yourself. The NoteSpin desktop app opens it too (<em>Import a backup</em>), and
      makes the same files.</p>
      <label class="check"><input type="checkbox" id="remind"${remindersOn() ? ' checked' : ''}> Remind me once a month if I haven't backed up</label>
      <div class="row-btns"><button class="btn small" type="button" id="safetyBtn">Safety copies…</button></div>

      <h3>Cards</h3>
      <div class="style-row"><span>Style</span>
        <div class="seg" id="styleSeg" role="radiogroup" aria-label="Style of the cards">${Object.entries(VIEWS).map(([k, v]) =>
          `<button type="button" data-style="${k}" role="radio" aria-checked="${k === app.viewStyle}">${esc(v.label)}</button>`).join('')}</div></div>
      <p class="hint" id="styleHint">${esc(hint(app.viewStyle))}</p>
      <div class="style-row"><span>Order</span>
        <div class="seg" id="orderSeg" role="radiogroup" aria-label="Order">
          <button type="button" data-order="az" role="radio" aria-checked="${st.order === 'az'}">A–Z</button>
          <button type="button" data-order="recent" role="radio" aria-checked="${st.order === 'recent'}">Recent</button>
        </div></div>
      <p class="hint">A–Z sorts by title (the first line); Recent puts the last edited first.</p>
      <label class="check"><input type="checkbox" id="sound"${app.spinner.sound.on ? ' checked' : ''}> Sound: the click of the cards going by</label>

      <h3>Notes</h3>
      <div class="range-row size-row"><span>Text size</span>
        <input type="range" id="textSize" min="0" max="${TEXT_SIZES.length - 1}" step="1" value="${TEXT_SIZES.indexOf(textSize())}" aria-label="Text size of notes" aria-valuetext="${textSize()}%">
        <output id="textSizeText">${textSize()}%</output>
        <button class="btn small" type="button" id="textSizeReset"${textSize() === 100 ? ' disabled' : ''}>Reset</button></div>
      <p class="size-sample" style="background:${esc(app.category(GENERAL_ID)?.color || PALETTE[0].hex)}">Groceries: milk, bread and apples</p>
      <p class="hint">How big the text is in every note. The cards stay as they are.</p>

      <h3>Categories</h3>
      <p class="hint">${plural(st.cats.length, 'category', 'categories')}. Every note has one, and its colour shows on the card.</p>
      <div class="row-btns"><button class="btn" type="button" id="catsBtn"><svg><use href="#i-tag"/></svg>Edit categories…</button></div>

      <h3>This phone</h3>
      <p class="hint">${esc(storeText)}${store.usage != null ? ` (${kb(store.usage)} in use.)` : ''} ${esc(keptText)}</p>
      ${installHtml()}
      <div class="row-btns"><button class="btn danger" type="button" id="eraseBtn">Erase everything on this phone…</button></div>

      <h3>About</h3>
      <p>${verText} · SQLite ${esc(st.info?.sqlite || '')}</p>
      <div class="row-btns"><button class="btn small" type="button" id="updateBtn">${pwa.updateReady() ? 'Reload for the new version' : 'Check for updates'}</button>
        <span class="hint" id="updateText"></span></div>
      <p class="hint">Sticky notes on a spinning wheel of cards. Open source (MIT):
      <a href="${esc(pwa.SOURCE_URL)}" target="_blank" rel="noopener">source code</a> ·
      <a href="LICENSES.txt" target="_blank" rel="noopener">licenses</a>.</p>`,
    buttons: [{label: 'Done', value: true, primary: true}],
    cancelValue: true,
    init: (box, finish) => {
      const q = s => box.querySelector(s);
      q('#exportBtn').addEventListener('click', async () => { if (await exportBackup()) q('#bkText').textContent = backupText(); });
      q('#importBtn').addEventListener('click', async () => { await importBackup(app); q('#bkText').textContent = backupText(); });
      q('#remind').addEventListener('change', e => setReminders(e.target.checked));
      q('#safetyBtn').addEventListener('click', () => showSafetyCopies(app));

      const styleState = () => {
        box.querySelectorAll('#styleSeg button').forEach(b => b.setAttribute('aria-checked', String(b.dataset.style === app.viewStyle)));
        q('#styleHint').textContent = hint(app.viewStyle);
      };
      q('#styleSeg').addEventListener('click', async e => {
        const b = e.target.closest('button[data-style]');
        if (!b) return;
        await app.setStyle(b.dataset.style);
        styleState();
      });
      q('#orderSeg').addEventListener('click', e => {
        const b = e.target.closest('button[data-order]');
        if (!b) return;
        app.setOrder(b.dataset.order);
        box.querySelectorAll('#orderSeg button').forEach(x => x.setAttribute('aria-checked', String(x === b)));
      });
      q('#sound').addEventListener('change', e => app.setSound(e.target.checked));

      const sizeIn = q('#textSize'), sizeReset = q('#textSizeReset');
      const sizeTo = pct => {
        setTextSize(pct);
        sizeIn.value = TEXT_SIZES.indexOf(pct);
        sizeIn.setAttribute('aria-valuetext', pct + '%');
        q('#textSizeText').textContent = pct + '%';
        sizeReset.disabled = pct === 100;
      };
      sizeIn.addEventListener('input', () => sizeTo(TEXT_SIZES[+sizeIn.value]));
      sizeReset.addEventListener('click', () => sizeTo(100));

      q('#catsBtn').addEventListener('click', () => manageCategories(app));
      q('#installBtn')?.addEventListener('click', async () => { if (await pwa.install()) finish(true); });
      q('#eraseBtn').addEventListener('click', async () => { if (await eraseAll(app)) finish(true); });

      const upd = q('#updateBtn'), updText = q('#updateText');
      upd.addEventListener('click', async () => {
        if (pwa.updateReady()) { await app.saveOpenNote(); pwa.applyUpdate(); return; }
        upd.disabled = true;
        updText.textContent = 'Checking…';
        const r = await pwa.checkForUpdate();
        upd.disabled = false;
        if (r === 'ready') { upd.textContent = 'Reload for the new version'; updText.textContent = `${await pwa.waitingName()} is ready.`; }
        else updText.textContent = r === 'offline' ? 'No connection: try again later.' : 'This is the latest version.';
      });
    },
  });
}

/* ---------- erase everything ---------- */

async function eraseAll(app) {
  const n = app.state.notes.length;
  const ok = await confirmDlg({
    title: 'Erase everything on this phone?',
    html: `<p>All ${plural(n, 'note')}, the categories and the safety copies are deleted from this phone, and NoteSpin's
      settings go back to how they started.</p><p class="hint"><strong>This can't be undone.</strong> Export a backup first
      if you might want them again.</p>`,
    ok: 'Erase everything', danger: true,
  });
  if (!ok) return false;
  try {
    await app.closeOpenNote();
    await NS.call('Erase');
    NS.prefClear();
    NS.prefSet('seeded', '1');   // no examples again
    NS.prefSet('firstUse', String(Date.now()));
    await app.loadNotes();
    toast('Everything on this phone was erased.');
    return true;
  } catch (e) { alertDlg('Couldn\'t erase', e.message); return false; }
}

/* ---------- categories ---------- */

function pickPaletteColor(anchor, current) {
  return new Promise(resolve => {
    const pop = document.createElement('div');
    pop.className = 'palette';
    pop.innerHTML = PALETTE.map(p => `<button type="button" data-hex="${p.hex}" title="${p.name}" aria-label="${p.name}" style="background:${p.hex}" class="${p.hex === current ? 'on' : ''}"></button>`).join('');
    document.body.append(pop);
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
    pop.style.top = (r.bottom + 6 + pop.offsetHeight > innerHeight ? r.top - pop.offsetHeight - 6 : r.bottom + 6) + 'px';
    const done = v => { pop.remove(); document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', key, true); resolve(v); };
    const away = e => { if (!pop.contains(e.target)) { e.stopPropagation(); done(null); } };
    const key = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(null); } };
    pop.addEventListener('click', e => { const b = e.target.closest('button'); if (b) done(b.dataset.hex); });
    setTimeout(() => document.addEventListener('pointerdown', away, true));
    document.addEventListener('keydown', key, true);
  });
}

export async function manageCategories(app) {
  const wrap = document.createElement('div');
  const st = app.state;
  const counts = () => {
    const m = new Map();
    for (const n of st.notes) m.set(n.cat, (m.get(n.cat) || 0) + 1);
    return m;
  };
  const changed = async () => {
    await app.loadNotes(app.spinner.current()?.id);
    render();
  };
  const render = () => {
    const cnt = counts();
    const cats = [...st.cats].sort((a, b) => (b.id === GENERAL_ID) - (a.id === GENERAL_ID) || collator.compare(a.name, b.name));
    wrap.innerHTML = `<p class="hint">Every note belongs to a category, and its colour shows on the card. General is used when a note's category is left blank. Tap a colour to change it.</p>
      <div class="cat-list">${cats.map(c => `
        <div class="cat-row" data-id="${c.id}">
          <button class="swatch" type="button" style="background:${c.color}" title="Change the colour" aria-label="Change the colour of ${esc(c.name)}"></button>
          <input type="text" maxlength="60" value="${esc(c.name)}" ${c.id === GENERAL_ID ? 'disabled title="General can\'t be renamed"' : ''} spellcheck="false" enterkeyhint="done" aria-label="Name">
          <span class="count">${plural(cnt.get(c.id) || 0, 'note')}</span>
          <button class="icon-btn small del" type="button" title="Delete category" aria-label="Delete ${esc(c.name)}" ${c.id === GENERAL_ID ? 'disabled' : ''}><svg><use href="#i-trash"/></svg></button>
        </div>`).join('')}</div>
      <div class="add-row"><input type="text" id="newCat" maxlength="60" placeholder="New category" spellcheck="false" enterkeyhint="done"><button class="btn" type="button" id="addCat">Add</button></div>`;

    wrap.querySelectorAll('.cat-row').forEach(row => {
      const c = st.catMap.get(row.dataset.id);
      const input = row.querySelector('input');
      row.querySelector('.swatch').addEventListener('click', async e => {
        const hex = await pickPaletteColor(e.currentTarget, c.color);
        if (!hex || hex === c.color) return;
        try { await NS.call('CategorySave', c.id, c.name, hex); await changed(); }
        catch (err) { alertDlg('Couldn\'t change the colour', err.message); }
      });
      const rename = async () => {
        const name = input.value.trim();
        if (!name || name === c.name) { input.value = c.name; return; }
        try { await NS.call('CategorySave', c.id, name, c.color); await changed(); }
        catch (err) { input.value = c.name; alertDlg('Couldn\'t rename the category', err.message); }
      };
      input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); input.blur(); } });
      input.addEventListener('change', rename);
      row.querySelector('.del').addEventListener('click', async () => {
        const n = counts().get(c.id) || 0;
        const ok = await confirmDlg({
          title: `Delete “${c.name}”?`,
          message: n ? `Its ${plural(n, 'note')} move to General.` : 'It has no notes.',
          ok: 'Delete category', danger: true,
        });
        if (!ok) return;
        try { await NS.call('CategoryDelete', c.id); await changed(); }
        catch (err) { alertDlg('Couldn\'t delete the category', err.message); }
      });
    });
    const add = async () => {
      const input = wrap.querySelector('#newCat');
      const name = input.value.trim();
      if (!name) { input.focus(); return; }
      try { await NS.call('CategorySave', '', name, pickColor(st.cats)); await changed(); }
      catch (err) { alertDlg('Couldn\'t add the category', err.message); }
    };
    wrap.querySelector('#addCat').addEventListener('click', add);
    wrap.querySelector('#newCat').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add(); } });
  };
  render();
  await dialog({title: 'Categories', node: wrap, wide: true, buttons: [{label: 'Done', value: true, primary: true}], cancelValue: true});
}
