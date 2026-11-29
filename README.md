# NoteSpin for phones

Sticky notes on a spinning wheel of cards, as a web app you install on your phone. Each note is a pastel card in
the colour of its category; swipe the wheel to flip through them, tap the front card to open it.

It's the phone version of the [NoteSpin desktop app](https://github.com/TroBeeOne/NoteSpin) for Windows and Linux,
and its backups are the same `.notespin` files: export on the phone, import on the PC, and the other way round.

- Works offline once installed. Nothing is sent anywhere: the notes are kept in the phone's browser storage.
- The notebook is a real SQLite database (SQLite compiled to WebAssembly), the same format as the desktop app's.
- Notes can be locked with a password (AES-256-GCM), exactly as on the desktop, and open there with the same password.
- Static files only: it runs from GitHub Pages (or any web server) with no server code.

![NoteSpin on a phone](docs/screenshot.png)

- [Using it](#using-it)
- [Backups, and the desktop app](#backups-and-the-desktop-app)
- [Publishing it on GitHub Pages](#publishing-it-on-github-pages)
- [Changing it: how phones get the new version](#changing-it-how-phones-get-the-new-version)
- [Working on it](#working-on-it)
- [How it fits together](#how-it-fits-together)

---

## Using it

**Install it first.** Open the site on the phone, then:

- **iPhone or iPad (Safari):** tap **Share**, then **Add to Home Screen**, and open NoteSpin from there. Do this
  before writing notes: a Home Screen app keeps its own storage, so notes written in a Safari tab stay in Safari
  (and Safari may clear a website's data after a week without a visit; Home Screen apps are exempt). NoteSpin says
  this the first time it's opened in Safari.
- **Android (Chrome, Edge, Samsung Internet):** choose **Install** when NoteSpin offers it, or the browser menu's
  **Install app** / **Add to Home screen**. *Settings → This phone* has an Install button too.

Then:

| | |
|---|---|
| **The wheel** | Swipe up or down to turn it; flick to spin it, touch to stop it. Tap a card behind the front one to bring it forward; tap the front card to open it. |
| **Press and hold a card** | Open, Copy text, Share, Delete (with Undo). |
| **Categories** (bottom left) | One card per category, each listing its notes; tap one to see only its notes. The button lights up while categories are shown; tap it again for all notes. |
| **Search** | Narrows the wheel to notes with every word you type, in their title, text or category. *Done* puts the box away and keeps the search (shown at the top; its × clears it). Matches are highlighted in a note you open. |
| **＋ New note** | A blank note. The first line is its title. |
| **Settings** | Backups, the cards' style and order, sound, text size, categories, storage, updates. |
| **Back** (Android) | Closes the note, the search, the category, or Settings: whatever is on top. |

**Notes** open full screen, one at a time, and save as you type (the strip at the top says *Saved*). Bold, italic,
underline, strikethrough, bulleted, numbered and checkbox lists are in the toolbar (or type `- `, `1. ` or `[] ` at
the start of a line). The category box at the top picks or makes a category; blank is General. ✓ closes the note.
A note closed with nothing in it is deleted (with Undo).

**Locking a note:** the lock button in a note. The title (first line) and category stay readable; the rest is
encrypted with the password, and the note locks again each time it's closed. There's no way back in without the
password (a locked note can still be deleted from its password prompt). Same method and format as the desktop app:
PBKDF2-SHA-256 (150,000 rounds) and AES-256-GCM.

**Cards:** *Settings → Cards → Style* switches between the **Card wheel** (the cards stand on a wheel; the one before
lies fallen in front) and the **Scroll** (the cards roll round like a list). Order is A–Z by title, or Recent.

**One tab at a time.** The notebook can be open in one tab or window at once. Another one says so, with **Use it
here** to move NoteSpin to it.

## Backups, and the desktop app

*Settings → Backup:*

- **Export a backup** saves the whole notebook as `My Notes 2026-11-29 1430.notespin` (the date and time). On an
  iPhone the share sheet opens (Save to Files, iCloud Drive, AirDrop, Mail); on Android it goes to Downloads (with
  Share in the message after).
- **Import a backup…** opens a `.notespin` file (from this app or the desktop app) and offers:
  - **Merge**: the backup's notes are added to the phone's. A note that's in both (the same note, by its id) keeps
    whichever was edited last. Nothing is deleted, so a note deleted on one side comes back from the other.
  - **Replace**: the phone's notes are swapped for the backup's. It asks first, and offers **Export first** so the
    notes on the phone are kept somewhere before they're overwritten.

  Either way a **safety copy** of the notes as they were is kept on the phone first (*Safety copies…*, the newest
  five: put one back or export it), and the message after the import has **Undo**.
- **A monthly reminder:** when NoteSpin opens, if there are notes that have changed since the last backup and it's
  been a month, a short message says so (with *Back up*). Once a month at most; *Settings → Backup* turns it off.

**With the desktop app:** its *Import a backup* takes the phone's file (as a new notebook, or replacing the open
one), and its *Export a backup* makes a file the phone imports. Locked notes stay locked both ways and open with
their password. Moving notes back and forth: export on one, then **Merge** on the other.

## Publishing it on GitHub Pages

This one is published at **https://trobeeone.github.io/NoteSpinPWA/** from
[github.com/TroBeeOne/NoteSpinPWA](https://github.com/TroBeeOne/NoteSpinPWA). To publish your own copy (free for a
public repository: GitHub Pages and GitHub Actions both are):

1. **Make the repository** on GitHub (public, and empty: no README or license), and push this folder to it:
   ```bash
   git remote add origin https://github.com/<you>/NoteSpinPWA.git
   git push -u origin main
   ```
2. **Turn on Pages:** in the repository, *Settings → Pages → Build and deployment → Source:* **GitHub Actions**.
3. **Publish:** the **Publish** workflow (`.github/workflows/pages.yml`) runs on every push to `main`. The first push
   happened before Pages was on, so run it once by hand: *Actions → Publish → Run workflow*. It takes about a
   minute.
4. **Open it** at `https://<you>.github.io/NoteSpinPWA/` (shown on the workflow run and in *Settings → Pages*), on
   the phone, and install it as above.

Everything in NoteSpin uses relative paths, so it works under `/NoteSpinPWA/`, under another repository name, at
the root of a custom domain (*Settings → Pages → Custom domain*), or on any static web server over **https**
(a service worker, the storage it uses and encryption all need https; `localhost` counts as secure for testing).

> **One origin for all your project sites.** Every project published as `<you>.github.io/<repository>/` shares one
> web origin, and browsers keep storage per origin: another of your sites there could read NoteSpin's notes in a
> visitor's browser. Your own sites, so normally fine; a custom domain (or subdomain) for NoteSpin gives it an origin
> of its own. (A change of address is a new origin, with an empty notebook: export first, then import there.)

> Without the workflow: *Source: Deploy from a branch* (`main`, `/ (root)`) also serves it (`.nojekyll` is there for
> that). But then `sw.js` isn't stamped, so phones would fetch every file fresh while online instead of noticing
> versions (see below). The workflow is the way to publish it.

## Changing it: how phones get the new version

Push a change to `main`. The workflow publishes the files as they are and writes the date and commit into `BUILD` in
`sw.js` (`const BUILD = '20261129-abc1234';`), so every publish is a new version:

- A phone checks for a new version when NoteSpin opens, and hourly while it stays open. The new files download in the
  background; then **"A new version of NoteSpin is ready · Reload"** appears. Reload saves the open note and
  switches over. Ignored, the new version starts the next time NoteSpin is opened from scratch.
- *Settings → About* shows the version and build running, and has **Check for updates**.
- Until then, and offline, the version already on the phone is used, so NoteSpin always opens (and never mixes
  files from two versions).

**When you add, rename or remove a file** the app uses, update the `FILES` list in `sw.js` (it's what's kept for
offline use). `node tools/check-files.mjs` checks it, and the workflow runs it and stops if the list is wrong.
**Raise `VERSION` in `sw.js`** with each change too (1.0.1, 1.0.2… for fixes; 1.1.0 for new features): it's what
Settings → About shows, and the message offering the new version names it (*"NoteSpin 1.0.2 is ready"*). The
update reaches phones either way (that's the build), but the number tells you which one you have. `CHANGELOG.md`
says what each version changed.

## Working on it

Needs only Node 18 or later, to serve the files (nothing to install or build):

```bash
node tools/serve.mjs          # http://localhost:8080/NoteSpinPWA/
node tools/check-files.mjs    # sw.js lists every file
```

`serve.mjs` serves the folder under `/NoteSpinPWA/`, the way GitHub Pages does, so a path that isn't relative breaks
here too. Locally `sw.js` says `BUILD = 'dev'`, and the service worker then fetches every file fresh (using its copy
only when offline), so a change shows on reload. To try it on a phone, publish it (phones need https), or use a
tunnel to the local server. In a desktop browser, the developer tools' device toolbar shows it at phone size;
*Application → Storage → Clear site data* starts it from scratch.

The icons in `icons/` are drawn by `tools/make-icons.ps1` (Windows PowerShell; the desktop app's icon, drawn the same
way).

**Third-party code**, in `js/vendor`, used as released (see `LICENSES.txt`):

- **SQLite 3.54.1**, the WebAssembly build: `sqlite3.mjs` and `sqlite3.wasm` from the `jswasm` folder of
  `sqlite-wasm-3540100.zip` on [sqlite.org/download.html](https://sqlite.org/download.html). To update it, replace
  the two files with a newer release's.
- **three.js r187**: `three.module.js` and `three.core.js` are the minified copies of the release (the same version
  the desktop app uses).

## How it fits together

| File | |
|---|---|
| `index.html` | the page: the top strip, the cards, the bar of four buttons |
| `css/app.css` | the phone's layout, with the desktop app's look |
| `js/app.js` | the phone's shell: the views of the cards, search, opening notes, the card's menu, the back button, starting up |
| `js/settings.js` | the Settings page, and the categories |
| `js/backup.js` | export, import (merge or replace), safety copies, the monthly reminder |
| `js/pwa.js` | the service worker's updates, installing, keeping the storage, one tab at a time |
| `js/db.js` | the page's way to the notebook (`window.NS`, as the desktop app's pages have it) and the settings (localStorage) |
| `js/db-worker.js` | the notebook: SQLite in a worker, a JavaScript port of the desktop app's `Notebook.cs` |
| `sw.js` | the service worker: every file kept for offline use, and new versions let in when you reload |
| `manifest.webmanifest`, `icons/` | what makes it installable |
| `js/editor.js`, `js/notes.js`, `js/crypto.js`, `js/cardview.js`, `js/wheelview.js`, `js/scrollview.js`, `js/views.js`, `js/cardface.js`, `js/ui.js`, `js/icons.js` | from the desktop app (`web/js`): the note editor (less its note windows), the note format, locking, the 3D cards, dialogs. `notes.js`, `crypto.js`, `cardface.js`, `scrollview.js` and `views.js` are unchanged, so fixes there can be copied straight across; `cardview.js` and `wheelview.js` add the press-and-hold menu for iPhones and letting go on the card that shows (worth taking back to the desktop app). |

**Where the notebook is kept:** SQLite's `opfs-sahpool` storage, in the browser's Origin Private File System. It's
the one SQLite recommends where the server can't send the COOP/COEP headers its other OPFS storage needs (GitHub Pages
can't), and it's available in Safari and iOS 16.4+, Chrome 108+ and Firefox 111+. Where there's no OPFS (private
browsing, older browsers) NoteSpin says so, and can keep the notebook in memory with a copy in IndexedDB after every
change. It asks the browser to keep its storage (`navigator.storage.persist()`), which installed apps are normally
granted; *Settings → This phone* shows whether it was.

**The notebook** is the desktop app's, exactly: tables `notes`, `categories` and `meta`, `PRAGMA application_id`
`0x4E53504E`, `user_version` 1, a rollback journal and `secure_delete`, ids of 32 hex digits, times in milliseconds.
The notes' `preview` and `search` columns are filled in by the same `notes.js`. A change to the format has to be made
in both apps, with a new `user_version` (each refuses a notebook made by a newer version).

## License

MIT (see `LICENSE`). three.js is MIT; SQLite is in the public domain.
