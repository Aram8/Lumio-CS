'use strict';
/**
 * Lumio Academy — admin on your own computer (optional; the main admin is online, see README).
 *   npm run admin   →  http://localhost:8000/admin
 * Saves to data/ and media/ in this folder; "Publish" commits and pushes them to GitHub.
 * Listens only on this computer (127.0.0.1).
 */
const http = require('http');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (_) { /* no .env */ }
// A fresh secret per run: signing in again after a restart is fine for a local tool.
if ((process.env.SESSION_SECRET || '').length < 16) process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');

const core = require('../lib/core');
core.setStore(require('../lib/store-fs'));
const { createAdminApi, adminPage } = require('../lib/admin-api');
const adminApi = createAdminApi({ secure: false });
const PORT = Number(process.env.PORT) || 8000;

const server = http.createServer(async (req, res) => {
  const p = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  try {
    // Only accept requests addressed to this computer (blocks DNS-rebinding from web pages).
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    if (!['localhost', '127.0.0.1'].includes(host)) return core.send(res, 403, 'Forbidden', 'text/plain');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return core.json(res, 403, { ok: false, error: 'Forbidden' });
    }
    if (p.startsWith('/api/admin/')) return await adminApi(req, res, p.slice('/api/admin/'.length).replace(/\/+$/, ''));
    if (p === '/admin' || p === '/admin/') { res.setHeader('Cache-Control', 'no-store'); return core.send(res, 200, adminPage(), 'text/html; charset=utf-8'); }
    if (p === '/') { res.writeHead(302, { Location: '/admin' }); return res.end(); }
    const mm = p.match(/^\/media\/([^/]+)$/);
    const buf = mm && await core.readMedia(mm[1]);
    if (buf) return core.send(res, 200, buf, core.MIME[mm[1].split('.').pop()]);
    return core.send(res, 404, 'Not found', 'text/plain; charset=utf-8');
  } catch (e) {
    console.error(e);
    if (!res.headersSent) core.json(res, 500, { ok: false, error: 'Server error' });
  }
});
server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`Port ${PORT} is busy — the admin is probably already running. Open http://localhost:${PORT}/admin`);
  else console.error(e);
  process.exit(1);
});
server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  Lumio admin:  http://localhost:${PORT}/admin`);
  if (!core.adminReady()) console.log('\n  ! No ADMIN_PASSWORD found. Copy .env.example to .env and set it.');
  console.log('\n  Press Ctrl+C to stop.\n');
});
