'use strict';
const core = require('../lib/core');
const crypto = require('crypto');

async function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  let raw = Buffer.isBuffer(req.body) ? req.body : null;
  if (!raw) { const chunks = []; for await (const c of req) chunks.push(c); raw = Buffer.concat(chunks); }
  try { return JSON.parse(raw.toString('utf8') || '{}'); } catch (_) { return {}; }
}

module.exports = async (req, res) => {
  const p = core.route(req);
  try {
    if (p === 'page' && req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-cache');
      let c;
      try { c = await core.getContent(); } catch (e) { console.error('content:', e.message); c = { texts: { en: {}, hy: {}, ru: {} }, links: {}, slides: null, announcement: null, sections: [] }; }
      return core.send(res, 200, core.renderPage(c), 'text/html; charset=utf-8');
    }
    if (p === 'admin-page' && req.method === 'GET') {
      const key = (req.query && req.query.k) || new URL(req.url, 'http://x').searchParams.get('k');
      if (!core.adminPathOk(key)) return core.send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('Referrer-Policy', 'no-referrer');
      return core.send(res, 200, core.adminPage(), 'text/html; charset=utf-8');
    }
    if (p === 'content' && req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      return core.json(res, 200, core.publicContent(await core.getContent()));
    }
    if ((p === 'contact' || p === 'booking') && req.method === 'POST') {
      const body = await readBody(req);
      if (body.website) return core.json(res, 200, { ok: true });
      const { out, errors } = core.validateForm(body, p);
      if (Object.keys(errors).length) return core.json(res, 400, { ok: false, errors });
      if (await core.tooMany('submit', core.clientIp(req), 8, 15)) return core.json(res, 429, { ok: false, error: 'Too many requests, please try again later.' });
      const id = crypto.randomUUID(), createdAt = new Date().toISOString();
      await core.addRequest({ id, ...out, status: 'new', createdAt });
      try { await core.notify({ ...out, createdAt }); } catch (e) { console.error('email failed:', e.message); }
      return core.json(res, 200, { ok: true });
    }
    return core.json(res, 404, { ok: false, error: 'Not found' });
  } catch (e) {
    console.error(e);
    return core.json(res, 500, { ok: false, error: 'Server error' });
  }
};
