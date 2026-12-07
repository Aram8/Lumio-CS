'use strict';
/**
 * Online admin (Vercel function). Routes (see vercel.json):
 *   /<ADMIN_PATH>        → the admin page (ADMIN_PATH: 16 hex chars, default below)
 *   /api/admin/<path>    → the admin API (lib/admin-api.js)
 *   /media/<name>        → uploaded files that are not published yet
 * Settings (Vercel → Environment Variables): ADMIN_PASSWORD, SESSION_SECRET, GITHUB_TOKEN; optional ADMIN_USERNAME, ADMIN_PATH.
 */
const crypto = require('crypto');
const core = require('../lib/core');
core.setStore(require('../lib/store-github'));
const { createAdminApi, adminPage } = require('../lib/admin-api');
const adminApi = createAdminApi({ secure: true });

const KEY_RE = /^[a-f0-9]{16}$/;
const DEFAULT_ADMIN_PATH = '4304c3629afbaf3d';
const adminKey = () => (KEY_RE.test(core.env('ADMIN_PATH')) ? core.env('ADMIN_PATH') : DEFAULT_ADMIN_PATH);
const keyOk = k => KEY_RE.test(String(k || '')) && crypto.timingSafeEqual(Buffer.from(String(k)), Buffer.from(adminKey()));

module.exports = async (req, res) => {
  const p = core.route(req);
  try {
    // Setup check: says which settings exist (never their values) and which code is running.
    if (p === 'health' && req.method === 'GET') {
      res.setHeader('Cache-Control', 'no-store');
      return core.json(res, 200, {
        ok: true,
        commit: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || null,
        branch: process.env.VERCEL_GIT_COMMIT_REF || null,
        environment: process.env.VERCEL_ENV || null,
        settings: {
          ADMIN_PASSWORD: core.env('ADMIN_PASSWORD').length >= 8,
          SESSION_SECRET: core.env('SESSION_SECRET').length >= 16,
          GITHUB_TOKEN: core.env('GITHUB_TOKEN').length > 20,
          ADMIN_PATH_custom: KEY_RE.test(core.env('ADMIN_PATH')),
        },
      });
    }
    if (p === 'page' && req.method === 'GET') {
      const k = (req.query && req.query.k) || new URL(req.url, 'http://x').searchParams.get('k');
      if (!keyOk(k)) return core.send(res, 404, 'Not found', 'text/plain; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('Referrer-Policy', 'no-referrer');
      return core.send(res, 200, adminPage(), 'text/html; charset=utf-8');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { // only the admin page itself may send changes
      const origin = req.headers.origin;
      if (origin) { let host = ''; try { host = new URL(origin).host; } catch (_) {} if (host !== req.headers.host) return core.json(res, 403, { ok: false, error: 'Forbidden' }); }
    }
    return await adminApi(req, res, p);
  } catch (e) {
    console.error(e);
    return core.json(res, 500, { ok: false, error: e.status ? e.message : 'Server error' });
  }
};
