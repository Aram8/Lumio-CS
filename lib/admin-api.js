'use strict';
/**
 * The admin API, shared by the online admin (api/admin.js on Vercel) and the computer admin (admin/server.js).
 * Paths are relative to /api/admin/ (e.g. "login", "content", "media/abc.jpg").
 */
const fs = require('fs');
const path = require('path');
const core = require('./core');
const messages = require('./messages');

const ADMIN_HTML = path.join(__dirname, 'admin.html');
const MAX_UPLOAD = 4 * 1048576; // also the Vercel request limit; the admin page shrinks big photos first

async function readRaw(req, limit) {
  if (Buffer.isBuffer(req.body)) { if (req.body.length > limit) throw Object.assign(new Error('too big'), { code: 'TOO_BIG' }); return req.body; }
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw Object.assign(new Error('too big'), { code: 'TOO_BIG' }); chunks.push(c); }
  return Buffer.concat(chunks);
}
async function readJson(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  try { return JSON.parse((await readRaw(req, 2 * 1048576)).toString('utf8') || '{}'); } catch (_) { return {}; }
}
const bad = (res, error, extra) => core.json(res, 400, { ok: false, error, ...extra });

// Slow down password guessing: failed logins per client (per server instance) + a fixed delay.
const fails = new Map();
const failKey = req => String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '?').split(',')[0].trim();
function tooManyFails(req) {
  const now = Date.now(), list = (fails.get(failKey(req)) || []).filter(t => now - t < 15 * 60000);
  fails.set(failKey(req), list);
  return list.length >= 10;
}
const noteFail = req => fails.get(failKey(req)).push(Date.now());

// Form messages per client (per server instance): at most 5 in 10 minutes.
const sent = new Map();
function tooManyMessages(req) {
  const now = Date.now(), list = (sent.get(failKey(req)) || []).filter(t => now - t < 10 * 60000);
  if (sent.size > 5000) sent.clear();
  sent.set(failKey(req), list);
  if (list.length >= 5) return true;
  list.push(now);
  return false;
}

const adminPage = () => fs.readFileSync(ADMIN_HTML, 'utf8');

function sendMedia(res, buf, name) {
  res.setHeader('Cache-Control', 'public, max-age=300');
  return core.send(res, 200, buf, core.MIME[name.split('.').pop()]);
}

/** opts.secure: add the Secure flag to the cookie (HTTPS). */
function createAdminApi(opts = {}) {
  const cookie = (v, age) => `lumio_admin=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${opts.secure ? '; Secure' : ''}`;
  let publishing = false;

  return async function adminApi(req, res, p) {
    const m = req.method;
    const store = core.getStore();

    // Uploaded files that are not published yet (the live site serves published ones itself).
    const fm = p.match(/^file\/([a-f0-9]{16}\.(?:jpg|png|webp|gif|mp4))$/);
    if (fm && m === 'GET') {
      const buf = await core.readMedia(fm[1]);
      return buf ? sendMedia(res, buf, fm[1]) : core.send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    }

    // ---- the website's contact & booking form (public) ----
    if (p === 'message' && m === 'POST') {
      if (!core.adminReady() || (store.ready && !store.ready())) return core.json(res, 503, { ok: false, error: 'Messages are not set up' });
      const b = await readJson(req);
      if (b.website) return core.json(res, 200, { ok: true }); // hidden field that only robots fill in
      const v = messages.validate(b);
      if (v.errors) return core.json(res, 400, { ok: false, errors: v.errors });
      if (tooManyMessages(req)) return core.json(res, 429, { ok: false, error: 'Too many messages, try again later.' });
      await messages.add(v.msg);
      return core.json(res, 200, { ok: true });
    }

    if (p === 'login' && m === 'POST') {
      if (!core.adminReady()) return core.json(res, 503, { ok: false, error: 'Admin is not configured: ADMIN_PASSWORD (8+ characters) and SESSION_SECRET are missing.' });
      if (tooManyFails(req)) return core.json(res, 429, { ok: false, error: 'Too many attempts, try again in 15 minutes.' });
      const body = await readJson(req);
      if (!core.loginOk(body.username, body.password)) {
        noteFail(req);
        await new Promise(r => setTimeout(r, 1000));
        return core.json(res, 401, { ok: false, error: 'Wrong username or password' });
      }
      res.setHeader('Set-Cookie', cookie(core.makeToken(), 12 * 3600));
      return core.json(res, 200, { ok: true });
    }
    if (p === 'logout' && m === 'POST') {
      res.setHeader('Set-Cookie', cookie('', 0));
      return core.json(res, 200, { ok: true });
    }
    if (!core.isAdmin(req)) return core.json(res, 401, { ok: false, error: 'Not signed in' });
    if (p === 'session' && m === 'GET') return core.json(res, 200, { ok: true });
    if (store.ready && !store.ready()) return core.json(res, 503, { ok: false, error: 'Saving is not configured: GITHUB_TOKEN is missing.' });

    // ---- preview of the saved (unpublished) site ----
    if (p === 'preview' && m === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex');
      const html = core.renderPage(await core.getContent()).replace(/(["'(])\/media\/([a-f0-9]{16}\.\w+)/g, '$1/api/admin/file/$2');
      return core.send(res, 200, html, 'text/html; charset=utf-8');
    }

    // ---- publish ----
    if (p === 'status' && m === 'GET') return core.json(res, 200, { ok: true, unpublished: await store.unpublished() });
    if (p === 'publish' && m === 'POST') {
      if (publishing) return core.json(res, 409, { ok: false, error: 'Already publishing, please wait.' });
      publishing = true;
      try { const r = await store.publish(); return core.json(res, r.ok ? 200 : 500, r); } finally { publishing = false; }
    }

    // ---- messages from the website form ----
    if (p === 'messages' && m === 'GET') return core.json(res, 200, { ok: true, ...(await messages.list()) });
    const msgM = p.match(/^messages\/([^/]+)$/);
    if (msgM && messages.FILE_RE.test(msgM[1])) {
      if (m === 'PATCH') return (await messages.setRead(msgM[1], (await readJson(req)).read)) ? core.json(res, 200, { ok: true }) : core.json(res, 404, { ok: false, error: 'Message not found' });
      if (m === 'DELETE') { await messages.remove(msgM[1]); return core.json(res, 200, { ok: true }); }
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
    if (p === 'media' && m === 'GET') {
      const media = (await core.listMedia()).map(x => ({ ...x, preview: '/api/admin/file/' + x.name }));
      return core.json(res, 200, { ok: true, media });
    }
    const mm = p.match(/^media\/([a-f0-9]{16}\.(?:jpg|png|webp|gif|mp4))$/);
    if (mm && m === 'DELETE') { await core.deleteMedia(mm[1]); return core.json(res, 200, { ok: true }); }
    if (p === 'upload' && m === 'POST') {
      let buf;
      try { buf = await readRaw(req, MAX_UPLOAD); } catch (e) { if (e.code === 'TOO_BIG') return bad(res, 'This file is larger than 4 MB.'); throw e; }
      const ext = core.sniff(buf);
      if (!ext) return bad(res, 'Unsupported file. Use JPG, PNG, WebP, GIF or MP4.');
      const info = await core.putMedia(buf, ext);
      return core.json(res, 200, { ok: true, ...info, preview: '/api/admin/file/' + info.name });
    }
    return core.json(res, 404, { ok: false, error: 'Not found' });
  };
}

module.exports = { createAdminApi, adminPage };
