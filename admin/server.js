'use strict';
/**
 * Lumio Academy — local admin.
 *   npm run admin   →  http://localhost:8000/admin
 * Edits are saved to data/content.json and media/. "Publish" renders index.html and pushes to GitHub;
 * the hosting then serves the new static site. This server only listens on this computer (127.0.0.1).
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch (_) { /* no .env: defaults below */ }
// A fresh secret per run: signing in again after a restart is fine for a local tool.
if ((process.env.SESSION_SECRET || '').length < 16) process.env.SESSION_SECRET = crypto.randomBytes(32).toString('hex');

const core = require('../lib/core');
const PORT = Number(process.env.PORT) || 8000;
const HOST = '127.0.0.1';
const ADMIN_HTML = path.join(__dirname, 'admin.html');
const INDEX = path.join(ROOT, 'index.html');
const UUID = /^[0-9a-f-]{36}$/i;
const MAX_UPLOAD = 4 * 1048576;

async function readRaw(req, limit) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw Object.assign(new Error('too big'), { code: 'TOO_BIG' }); chunks.push(c); }
  return Buffer.concat(chunks);
}
async function readJson(req) { try { return JSON.parse((await readRaw(req, 2 * 1048576)).toString('utf8') || '{}'); } catch (_) { return {}; } }
const bad = (res, error, extra) => core.json(res, 400, { ok: false, error, ...extra });

function git(args) {
  return new Promise(resolve => execFile('git', args, { cwd: ROOT, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
    (err, stdout, stderr) => resolve({ ok: !err, out: (stdout + stderr).trim() })));
}
const PUBLISHED = ['index.html', 'data', 'media'];
async function unpublished() {
  const html = core.renderPage(await core.getContent());
  let onDisk = ''; try { onDisk = fs.readFileSync(INDEX, 'utf8'); } catch (_) {}
  if (html !== onDisk) return true;
  const st = await git(['status', '--porcelain', '--', ...PUBLISHED]);
  if (st.out) return true;
  const ahead = await git(['rev-list', '--count', '@{u}..HEAD']);
  return ahead.ok && Number(ahead.out) > 0;
}
let publishing = false;
async function publish() {
  const br = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
  if (br.out !== 'main') return { ok: false, error: `Publishing works from the "main" branch, but this folder is on "${br.out}". Ask for help to switch back to main.` };
  core.writeFileAtomic(INDEX, core.renderPage(await core.getContent()));
  await git(['add', '--', ...PUBLISHED]);
  const staged = await git(['diff', '--cached', '--quiet']);
  if (!staged.ok) {
    const c = await git(['commit', '-m', `Publish site content (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`]);
    if (!c.ok) return { ok: false, error: 'Could not save the changes in git:\n' + c.out };
  }
  const ahead = await git(['rev-list', '--count', '@{u}..HEAD']);
  if (ahead.ok && Number(ahead.out) === 0) return { ok: true, message: 'Nothing new to publish — the live site is up to date.' };
  let p = await git(['push']);
  if (!p.ok && /rejected|fetch first|non-fast-forward/i.test(p.out)) {
    // Someone else pushed in the meantime: take their commits, then push again.
    const pull = await git(['pull', '--rebase']);
    if (!pull.ok) { await git(['rebase', '--abort']); return { ok: false, error: 'GitHub has changes that conflict with yours. Ask for help to merge them:\n' + pull.out }; }
    p = await git(['push']);
  }
  if (!p.ok) return { ok: false, error: 'Could not push to GitHub (are you online and signed in to GitHub on this Mac?):\n' + p.out };
  return { ok: true, message: 'Published! The live site updates in about a minute.' };
}

async function adminApi(req, res, p) {
  const m = req.method;
  if (p === 'login' && m === 'POST') {
    if (!core.adminReady()) return core.json(res, 503, { ok: false, error: 'Set ADMIN_PASSWORD (8+ characters) in the .env file, then restart.' });
    const body = await readJson(req);
    if (!core.loginOk(body.username, body.password)) { await new Promise(r => setTimeout(r, 800)); return core.json(res, 401, { ok: false, error: 'Wrong username or password' }); }
    res.setHeader('Set-Cookie', `lumio_admin=${core.makeToken()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${12 * 3600}`);
    return core.json(res, 200, { ok: true });
  }
  if (p === 'logout' && m === 'POST') {
    res.setHeader('Set-Cookie', 'lumio_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return core.json(res, 200, { ok: true });
  }
  if (!core.isAdmin(req)) return core.json(res, 401, { ok: false, error: 'Not signed in' });
  if (p === 'session' && m === 'GET') return core.json(res, 200, { ok: true });

  // ---- publish ----
  if (p === 'status' && m === 'GET') return core.json(res, 200, { ok: true, unpublished: await unpublished() });
  if (p === 'publish' && m === 'POST') {
    if (publishing) return core.json(res, 409, { ok: false, error: 'Already publishing, please wait.' });
    publishing = true;
    try { const r = await publish(); return core.json(res, r.ok ? 200 : 500, r); } finally { publishing = false; }
  }

  // ---- texts + links ----
  if (p === 'content' && m === 'GET') {
    const c = await core.getContent();
    return core.json(res, 200, { ok: true, sections: core.buildSchema(), overrides: c.texts, links: core.currentLinks(c), linkFields: core.LINK_FIELDS });
  }
  if (p === 'content' && m === 'PUT') {
    const b = await readJson(req);
    const { links, errors } = core.cleanLinks(b.links);
    if (Object.keys(errors).length) return core.json(res, 400, { ok: false, errors });
    const c = await core.getContent();
    await core.saveContent({ ...c, texts: core.cleanTexts(b.texts), links });
    return core.json(res, 200, { ok: true });
  }

  // ---- slides ----
  if (p === 'slides' && m === 'GET') {
    const c = await core.getContent();
    return core.json(res, 200, { ok: true, slides: c.slides, defaults: core.defaultSlides(c), backgrounds: Object.keys(core.BG_PRESETS) });
  }
  if (p === 'slides' && m === 'PUT') {
    const v = core.cleanSlides((await readJson(req)).slides);
    if (v === undefined) return bad(res, 'Invalid slides');
    const c = await core.getContent();
    await core.saveContent({ ...c, slides: v });
    return core.json(res, 200, { ok: true });
  }

  // ---- banner + sections ----
  if (p === 'layout' && m === 'GET') {
    const c = await core.getContent();
    return core.json(res, 200, { ok: true, announcement: c.announcement, sections: c.sections, afterPoints: core.AFTER_POINTS });
  }
  if (p === 'layout' && m === 'PUT') {
    const b = await readJson(req);
    const secs = core.cleanSections(b.sections);
    if (secs === undefined) return bad(res, 'Invalid sections');
    const c = await core.getContent();
    await core.saveContent({ ...c, sections: secs, announcement: core.cleanAnnouncement(b.announcement) });
    return core.json(res, 200, { ok: true });
  }

  // ---- media ----
  if (p === 'media' && m === 'GET') return core.json(res, 200, { ok: true, media: await core.listMedia() });
  const mm = p.match(/^media\/([a-f0-9]{16}\.(?:jpg|png|webp|gif|mp4))$/);
  if (mm && m === 'DELETE') { await core.deleteMedia(mm[1]); return core.json(res, 200, { ok: true }); }
  if (p === 'upload' && m === 'POST') { // up to 4 MB: keeps the site fast and the repo small; the admin shrinks big photos first
    let buf;
    try { buf = await readRaw(req, MAX_UPLOAD); } catch (e) { if (e.code === 'TOO_BIG') return bad(res, 'This file is larger than 4 MB.'); throw e; }
    const ext = core.sniff(buf);
    if (!ext) return bad(res, 'Unsupported file. Use JPG, PNG, WebP, GIF or MP4.');
    return core.json(res, 200, { ok: true, ...(await core.putMedia(buf, ext)) });
  }
  return core.json(res, 404, { ok: false, error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = decodeURIComponent(url.pathname);
  try {
    // Only accept requests addressed to this computer (blocks DNS-rebinding from web pages).
    const host = (req.headers.host || '').replace(/:\d+$/, '');
    if (!['localhost', '127.0.0.1'].includes(host)) return core.send(res, 403, 'Forbidden', 'text/plain');
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const origin = req.headers.origin;
      if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return core.json(res, 403, { ok: false, error: 'Forbidden' });
    }
    if (p.startsWith('/api/admin/')) return await adminApi(req, res, p.slice('/api/admin/'.length).replace(/\/+$/, ''));
    if (p === '/admin' || p === '/admin/') {
      res.setHeader('Cache-Control', 'no-store');
      return core.send(res, 200, fs.readFileSync(ADMIN_HTML), 'text/html; charset=utf-8');
    }
    if (p === '/' || p === '/index.html') { // live preview of the saved (not yet published) content
      res.setHeader('Cache-Control', 'no-store');
      return core.send(res, 200, core.renderPage(await core.getContent()), 'text/html; charset=utf-8');
    }
    const mm = p.match(/^\/media\/([^/]+)$/);
    const file = mm && core.mediaPath(mm[1]);
    if (file && fs.existsSync(file)) return core.send(res, 200, fs.readFileSync(file), core.MIME[file.split('.').pop()]);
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
server.listen(PORT, HOST, () => {
  console.log(`\n  Lumio admin:   http://localhost:${PORT}/admin`);
  console.log(`  Site preview:  http://localhost:${PORT}/`);
  if (!core.adminReady()) console.log('\n  ! No ADMIN_PASSWORD found. Copy .env.example to .env and set it.');
  console.log('\n  Press Ctrl+C to stop.\n');
});
