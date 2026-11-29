// Serves NoteSpin from this folder the way GitHub Pages does: under a path of its own (/NoteSpinPWA/), so a path
// that isn't relative shows up as broken here too. No packages needed (Node 18 or later).
//
//   node tools/serve.mjs            http://localhost:8080/NoteSpinPWA/
//   node tools/serve.mjs 9000       on another port
//
// A service worker runs on localhost too (it counts as a secure origin), so installing and working offline can be
// tried here. While sw.js says BUILD = 'dev' it fetches files fresh each time, so a change shows on reload.
// To try it on a phone on the same Wi-Fi, the phone needs https: publish it (see README.md), or use a tunnel.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const port = +process.argv[2] || 8080;
const BASE = '/NoteSpinPWA/';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
};
// not part of the site
const HIDDEN = /^(context|tools|\.git|\.github|node_modules)(\/|$)/;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/' || url.pathname === BASE.slice(0, -1)) { res.writeHead(302, {Location: BASE}); res.end(); return; }
  if (!url.pathname.startsWith(BASE)) { res.writeHead(404); res.end('Not found'); return; }
  let rel = decodeURIComponent(url.pathname.slice(BASE.length)) || 'index.html';
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.resolve(root, rel);
  if (!file.startsWith(root + path.sep) || HIDDEN.test(rel)) { res.writeHead(404); res.end('Not found'); return; }
  try {
    const body = await fs.readFile(file);
    // as GitHub Pages: browsers may keep a file for 10 minutes
    res.writeHead(200, {'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'max-age=600'});
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}).listen(port, () => console.log(`NoteSpin: http://localhost:${port}${BASE}`));
