// Checks that sw.js lists every file NoteSpin is made of (FILES), and nothing that isn't there: a file left out
// wouldn't be kept for offline use, and NoteSpin would break without a connection. The publish workflow runs it
// before publishing; run it yourself after adding or renaming a file:  node tools/check-files.mjs

import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// what the site is made of: these files and folders (README, tools and the rest aren't part of the app)
const SITE = ['index.html', 'manifest.webmanifest', 'favicon.ico', 'LICENSES.txt', 'css', 'icons', 'js'];

const walk = rel => {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) return [];
  if (fs.statSync(full).isFile()) return [rel];
  return fs.readdirSync(full).flatMap(n => walk(path.posix.join(rel, n)));
};
const onDisk = new Set(SITE.flatMap(walk).map(f => f.split(path.sep).join('/')));

const sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const list = sw.match(/const FILES = \[([\s\S]*?)\];/);
if (!list) { console.error('sw.js: no FILES list found'); process.exit(1); }
const listed = new Set([...list[1].matchAll(/'([^']+)'/g)].map(m => m[1]));

const missing = [...onDisk].filter(f => !listed.has(f));
const extra = [...listed].filter(f => !onDisk.has(f));
if (missing.length) console.error('Not in sw.js FILES (add them):\n  ' + missing.join('\n  '));
if (extra.length) console.error('In sw.js FILES but not found (remove them):\n  ' + extra.join('\n  '));
if (missing.length || extra.length) process.exit(1);
console.log(`sw.js lists all ${listed.size} files.`);
