'use strict';
const core = require('../lib/core');

async function readRaw(req) {
  if (Buffer.isBuffer(req.body)) return req.body;
  const chunks = []; for await (const c of req) chunks.push(c); return Buffer.concat(chunks);
}
async function readJson(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  try { return JSON.parse((await readRaw(req)).toString('utf8') || '{}'); } catch (_) { return {}; }
}
const bad = (res, error, extra) => core.json(res, 400, { ok: false, error, ...extra });
const UUID = /^[0-9a-f-]{36}$/i;

module.exports = async (req, res) => {
  const p = core.route(req), m = req.method;
  try {
    // ---- auth ----
    if (p === 'login' && m === 'POST') {
      if (!core.adminReady()) return core.json(res, 503, { ok: false, error: 'Admin is not configured' });
      if (await core.tooMany('login', core.clientIp(req), 10, 15)) return core.json(res, 429, { ok: false, error: 'Too many attempts, try again later.' });
      const body = await readJson(req);
      if (!core.loginOk(body.username, body.password)) return core.json(res, 401, { ok: false, error: 'Wrong username or password' });
      res.setHeader('Set-Cookie', `lumio_admin=${core.makeToken()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${12 * 3600}; Secure`);
      return core.json(res, 200, { ok: true });
    }
    if (p === 'logout' && m === 'POST') {
      res.setHeader('Set-Cookie', 'lumio_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0; Secure');
      return core.json(res, 200, { ok: true });
    }
    if (!core.isAdmin(req)) return core.json(res, 401, { ok: false, error: 'Not signed in' });
    if (p === 'session' && m === 'GET') return core.json(res, 200, { ok: true });

    // ---- requests ----
    if (p === 'requests' && m === 'GET') return core.json(res, 200, { ok: true, requests: await core.listRequests() });
    let mm = p.match(/^requests\/(.+)$/);
    if (mm) {
      const id = mm[1];
      if (!UUID.test(id)) return core.json(res, 404, { ok: false, error: 'Not found' });
      if (m === 'PATCH') {
        const b = await readJson(req);
        if (!['new', 'contacted', 'done'].includes(b.status)) return bad(res, 'Bad status');
        return core.json(res, (await core.updateRequest(id, { status: b.status })) ? 200 : 404, { ok: true });
      }
      if (m === 'DELETE') return core.json(res, 200, { ok: await core.deleteRequest(id) });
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
    mm = p.match(/^media\/([a-f0-9]{16}\.(?:jpg|png|webp|gif|mp4))$/);
    if (mm && m === 'DELETE') { await core.deleteMedia(mm[1]); return core.json(res, 200, { ok: true }); }
    if (p === 'upload' && m === 'POST') { // up to ~4 MB (Vercel request limit); the admin page shrinks big photos first
      const buf = await readRaw(req);
      const ext = core.sniff(buf);
      if (!ext) return bad(res, 'Unsupported file. Use JPG, PNG, WebP, GIF or MP4.');
      return core.json(res, 200, { ok: true, ...(await core.putMedia(buf, ext)) });
    }
    return core.json(res, 404, { ok: false, error: 'Not found' });
  } catch (e) {
    console.error(e);
    return core.json(res, 500, { ok: false, error: 'Server error' });
  }
};
