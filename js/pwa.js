// NoteSpin as an installed app: the service worker (working offline, and noticing a new version), installing it,
// keeping its storage, and one tab or window at a time with the notebook.

/** Where NoteSpin's source is (Settings → About). */
export const SOURCE_URL = 'https://github.com/TroBeeOne/NoteSpinPWA';

/* ---------- where it's running ---------- */

export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = () => /Android/i.test(navigator.userAgent);
/** Opened as an installed app (from the Home Screen), not in a browser tab. */
export const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

/* ---------- the service worker ---------- */

let reg = null;
let waitingWorker = null;
let reloading = false;
let lastCheck = 0;
const readyListeners = new Set();

/**
 * Starts the service worker (it keeps every file of NoteSpin, so it opens without a connection). When a newer
 * version has been fetched and is waiting, onUpdate() is called: the page offers to reload into it.
 */
export async function startServiceWorker(onUpdate) {
  if (!('serviceWorker' in navigator)) return;
  readyListeners.add(onUpdate);
  // only when asked to (Reload): the first time NoteSpin is opened, the new worker takes over without a reload
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading) location.reload();
  });
  try {
    reg = await navigator.serviceWorker.register('./sw.js', {updateViaCache: 'none'});
  } catch (e) {
    console.warn('service worker', e);
    return;
  }
  lastCheck = Date.now();
  const found = w => {
    if (!w) return;
    const ready = () => {
      if (w.state === 'installed' && navigator.serviceWorker.controller) {
        waitingWorker = w;
        for (const fn of readyListeners) fn();
      }
    };
    w.addEventListener('statechange', ready);
    ready();
  };
  found(reg.waiting);
  reg.addEventListener('updatefound', () => found(reg.installing));
  // coming back to NoteSpin (on a phone it's rarely closed): has a new version been published? At most hourly.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - lastCheck > 60 * 60 * 1000) checkForUpdate().catch(() => {});
  });
}

/** Looks for a new version now. Resolves 'ready' (one is waiting), 'latest', or 'offline'. */
export async function checkForUpdate() {
  if (!reg) return 'latest';
  lastCheck = Date.now();
  try { await reg.update(); } catch { return 'offline'; }
  // a new worker installs in the background: give it a moment
  for (let i = 0; i < 40 && reg.installing; i++) await new Promise(r => setTimeout(r, 250));
  return waitingWorker || reg.waiting ? 'ready' : 'latest';
}

export const updateReady = () => !!(waitingWorker || (reg?.waiting && navigator.serviceWorker.controller));

/** Moves to the waiting version: the page reloads once it has taken over. */
export function applyUpdate() {
  const w = waitingWorker || reg?.waiting;
  if (!w) { location.reload(); return; }
  reloading = true;
  w.postMessage({type: 'skipWaiting'});
  setTimeout(() => location.reload(), 4000);   // in case the change of worker isn't reported
}

// A service worker's version ({version, build}), asked of it; null if it doesn't answer
function askVersion(worker) {
  if (!worker) return Promise.resolve(null);
  return new Promise(resolve => {
    const ch = new MessageChannel();
    const t = setTimeout(() => resolve(null), 1500);
    ch.port1.onmessage = e => { clearTimeout(t); resolve(e.data); };
    worker.postMessage({type: 'version'}, [ch.port2]);
  });
}

/** The version running ({version, build}), or null before the service worker is. */
export const versionInfo = () => askVersion(navigator.serviceWorker?.controller);

/** The version waiting to be reloaded into, or null. */
export const waitingVersion = () => askVersion(waitingWorker || reg?.waiting);

/** What to call the waiting version: "NoteSpin 1.0.2" when its number is new, else "A new version of NoteSpin". */
export async function waitingName() {
  const [now, next] = await Promise.all([versionInfo(), waitingVersion()]);
  return next?.version && next.version !== now?.version ? `NoteSpin ${next.version}` : 'A new version of NoteSpin';
}

/* ---------- installing ---------- */

let installEvent = null;
const installListeners = new Set();
addEventListener('beforeinstallprompt', e => {
  e.preventDefault();   // offered in Settings (and once in a message), not in the browser's own banner
  installEvent = e;
  for (const fn of installListeners) fn();
});
addEventListener('appinstalled', () => { installEvent = null; });

export const canInstall = () => !!installEvent;
export const onInstallable = fn => installListeners.add(fn);

/** Shows the browser's install prompt (Android, desktop Chrome and Edge). Resolves true if it was installed. */
export async function install() {
  if (!installEvent) return false;
  const e = installEvent;
  installEvent = null;
  await e.prompt();
  const choice = await e.userChoice.catch(() => null);
  return choice?.outcome === 'accepted';
}

/* ---------- storage ---------- */

/** Asks the browser to keep NoteSpin's storage instead of clearing it when space runs short. */
export async function keepStorage() {
  try {
    if (!navigator.storage?.persist) return false;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return false; }
}

export async function storageInfo() {
  const out = {persisted: null, usage: null};
  try { out.persisted = await navigator.storage?.persisted?.() ?? null; } catch { /* unknown */ }
  try { const e = await navigator.storage?.estimate?.(); out.usage = e?.usage ?? null; } catch { /* unknown */ }
  return out;
}

/* ---------- one tab or window at a time ----------
   The notebook's storage can be open in one place at once. A Web Lock says who has it; another tab that wants
   it asks (on a BroadcastChannel) for it to be let go. */

const LOCK = 'notespin-notebook';
const channel = 'BroadcastChannel' in window ? new BroadcastChannel('notespin') : null;
let letGoLock = null;

function hold(resolve) {
  return lock => {
    if (!lock) { resolve(false); return undefined; }
    resolve(true);
    return new Promise(r => { letGoLock = r; });   // held until letGo()
  };
}

/** Takes the notebook if no other tab has it. Resolves true when it's this page's. */
export function takeNotebook() {
  if (!navigator.locks) return Promise.resolve(true);
  return new Promise(resolve => navigator.locks.request(LOCK, {ifAvailable: true}, hold(resolve)));
}

/** Asks the tab that has the notebook to let it go, and resolves once it's this page's. */
export function claimNotebook() {
  if (!navigator.locks) return Promise.resolve(true);
  channel?.postMessage({type: 'let-go'});
  return new Promise(resolve => navigator.locks.request(LOCK, hold(resolve)));
}

/** fn runs when another tab asks for the notebook. */
export function onClaimed(fn) {
  channel?.addEventListener('message', e => { if (e.data?.type === 'let-go') fn(); });
}

export function letGo() {
  letGoLock?.();
  letGoLock = null;
}
