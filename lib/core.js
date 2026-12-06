'use strict';
/**
 * Shared logic for the Lumio Academy site on Vercel.
 * Data: Vercel Blob (one public store) — JSON files for content and requests, plus uploaded images.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const vm = require('vm');
const { parse: parseHtml } = require('node-html-parser');

const env = k => process.env[k] || '';
const TEMPLATE = path.join(__dirname, 'index.template.html');
const LANG3 = ['en', 'hy', 'ru'];

// ---------- small helpers ----------
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
function send(res, status, body, type) {
  res.statusCode = status;
  if (type) res.setHeader('Content-Type', type);
  else if (typeof body === 'object') res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(typeof body === 'object' && !Buffer.isBuffer(body) ? JSON.stringify(body) : body);
}
const json = (res, status, obj) => { res.setHeader('Cache-Control', 'no-store'); send(res, status, obj); };
function route(req) {
  const u = new URL(req.url, 'http://x');
  return ((req.query && req.query.p) || u.searchParams.get('p') || '').replace(/^\/+|\/+$/g, '');
}
function clientIp(req) {
  const ip = String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
  return crypto.createHmac('sha256', env('SESSION_SECRET') || 'x').update(ip).digest('hex').slice(0, 24);
}

// ---------- storage: Vercel Blob (one public store; created in the Vercel dashboard) ----------
const blob = () => require('@vercel/blob');
const storeReady = () => !!process.env.BLOB_READ_WRITE_TOKEN;
async function readJsonBlob(pathname) {
  const r = await blob().get(pathname, { access: 'public', useCache: false });
  if (!r || r.statusCode !== 200) return null;
  return JSON.parse(await new Response(r.stream).text());
}
const writeJsonBlob = (pathname, obj, randomSuffix) => blob().put(pathname, JSON.stringify(obj), { access: 'public', contentType: 'application/json', addRandomSuffix: !!randomSuffix, allowOverwrite: !randomSuffix, cacheControlMaxAge: 60 });
async function listAll(prefix) {
  const out = []; let cursor;
  do { const r = await blob().list({ prefix, limit: 1000, cursor }); out.push(...r.blobs); cursor = r.hasMore ? r.cursor : undefined; } while (cursor);
  return out;
}

// ---------- content (texts, links, slides, announcement, sections) ----------
const DEFAULT_CONTENT = () => ({ texts: { en: {}, hy: {}, ru: {} }, links: {}, slides: null, announcement: null, sections: [] });
async function getContent() {
  let c = {};
  try { c = (await readJsonBlob('data/content.json')) || {}; } catch (e) { if (storeReady()) throw e; }
  return { ...DEFAULT_CONTENT(), ...c, texts: { en: {}, hy: {}, ru: {}, ...(c.texts || {}) }, links: c.links || {}, slides: Array.isArray(c.slides) ? c.slides : null, sections: Array.isArray(c.sections) ? c.sections : [] };
}
const saveContent = c => writeJsonBlob('data/content.json', c, false);

// ---------- requests: one small file per request ----------
async function addRequest(rec) { await writeJsonBlob(`requests/${rec.id}.json`, rec, true); }
async function listRequests() {
  const items = await listAll('requests/');
  const rows = await Promise.all(items.map(async b => { try { return await (await fetch(b.url + '?t=' + Date.parse(b.uploadedAt))).json(); } catch (_) { return null; } }));
  return rows.filter(Boolean).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}
async function findRequestBlob(id) { return (await listAll('requests/' + id)).find(b => b.pathname.startsWith(`requests/${id}`)); }
async function updateRequest(id, patch) {
  const b = await findRequestBlob(id); if (!b) return false;
  const cur = await (await fetch(b.url + '?t=' + Date.parse(b.uploadedAt))).json();
  await blob().put(b.pathname, JSON.stringify({ ...cur, ...patch }), { access: 'public', contentType: 'application/json', addRandomSuffix: false, allowOverwrite: true, cacheControlMaxAge: 60 });
  return true;
}
async function deleteRequest(id) { const b = await findRequestBlob(id); if (!b) return false; await blob().del(b.url); return true; }

// ---------- rate limit (functions are stateless, so hits are tiny marker files) ----------
async function tooMany(kind, ip, max, minutes) {
  const since = Date.now() - minutes * 60000;
  const mine = await listAll(`hits/${kind}-${ip}-`);
  if (mine.filter(b => Date.parse(b.uploadedAt) >= since).length >= max) return true;
  await blob().put(`hits/${kind}-${ip}-${Date.now()}.txt`, '1', { access: 'public', contentType: 'text/plain', addRandomSuffix: true });
  const old = mine.filter(b => Date.parse(b.uploadedAt) < Date.now() - 86400000);
  if (old.length) blob().del(old.map(b => b.url)).catch(() => {});
  return false;
}

// ---------- admin auth (signed cookie) ----------
const secret = () => env('SESSION_SECRET') || '';
const sign = v => crypto.createHmac('sha256', secret()).update(v).digest('hex');
const adminReady = () => env('ADMIN_PASSWORD').length >= 8 && secret().length >= 16;
function makeToken() { const exp = Date.now() + 12 * 3600 * 1000; return `${exp}.${sign(String(exp))}`; }
function validToken(t) {
  if (!t || !adminReady()) return false;
  const [exp, sig] = String(t).split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
function getCookie(req, name) {
  const m = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : '';
}
const isAdmin = req => validToken(getCookie(req, 'lumio_admin'));
// Compare via SHA-256 digests so the check is constant-time regardless of input length.
const sameSecret = (given, expected) => {
  const a = crypto.createHash('sha256').update(String(given || '')).digest();
  const b = crypto.createHash('sha256').update(String(expected || '')).digest();
  return expected.length > 0 && crypto.timingSafeEqual(a, b);
};
const adminUsername = () => env('ADMIN_USERNAME') || 'admin';
const passwordOk = given => sameSecret(given, env('ADMIN_PASSWORD'));
const loginOk = (user, pass) => { const u = sameSecret(user, adminUsername()), p = passwordOk(pass); return u && p; };

// ---------- secret admin URL ----------
// ADMIN_PATH is a 16-hex-char key (first 16 chars of a SHA-256). The admin page is served only at /<ADMIN_PATH>.
const ADMIN_KEY_RE = /^[a-f0-9]{16}$/;
// Default key (first 16 chars of a SHA-256); set ADMIN_PATH in Vercel to override it.
const DEFAULT_ADMIN_PATH = '4304c3629afbaf3d';
const adminPathKey = () => (ADMIN_KEY_RE.test(env('ADMIN_PATH')) ? env('ADMIN_PATH') : DEFAULT_ADMIN_PATH);
const adminPathOk = key => ADMIN_KEY_RE.test(String(key || '')) && sameSecret(key, adminPathKey());
const ADMIN_PAGE = path.join(__dirname, 'admin.html');
let adminPageCache;
const adminPage = () => (adminPageCache = adminPageCache || fs.readFileSync(ADMIN_PAGE, 'utf8'));

// ---------- email ----------
async function sendMail(opts) {
  if (!env('SMTP_HOST') || !env('SMTP_USER') || !env('SMTP_PASS')) return;
  const nodemailer = require('nodemailer');
  const port = Number(env('SMTP_PORT')) || 465;
  const t = nodemailer.createTransport({ host: env('SMTP_HOST'), port, secure: port === 465, auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') } });
  await t.sendMail({ from: `"Lumio Academy website" <${env('SMTP_USER')}>`, ...opts });
}
async function notify(r) {
  const to = env('NOTIFY_TO') || env('SMTP_USER');
  if (!to) return;
  const title = r.type === 'booking' ? 'New consultation booking' : 'New contact message';
  const rows = [['Name', r.name], ['Phone', r.phone], ['Email', r.email || '—'], ['Subject', r.subject || '—'],
    ...(r.type === 'booking' ? [['Preferred date', r.date || '—'], ['Preferred time', r.time || '—']] : []),
    ['Message', r.message || '—'], ['Language', r.lang], ['Received', r.createdAt]];
  await sendMail({ to, replyTo: r.email || undefined, subject: `${title}: ${r.name}`, text: rows.map(([k, v]) => `${k}: ${v}`).join('\n'),
    html: `<h2>${esc(title)}</h2><table cellpadding="6">${rows.map(([k, v]) => `<tr><td><b>${esc(k)}</b></td><td>${esc(v)}</td></tr>`).join('')}</table>` });
  if (r.type === 'booking' && r.email) {
    await sendMail({ to: r.email, subject: 'Lumio Academy — we received your consultation request',
      text: `Hello ${r.name},\n\nThank you! We received your request${r.subject ? ' for ' + r.subject : ''}. Our team will contact you at ${r.phone} to confirm the time.\n\nLumio Academy\nKomitas 49/12\n+374 (43) 611112\nlumioacademy@gmail.com` });
  }
}

// ---------- form validation ----------
function validateForm(body, type) {
  const errors = {};
  const out = { type, name: clean(body.name, 100), phone: clean(body.phone, 30), email: clean(body.email, 120), subject: clean(body.subject, 120), message: clean(body.message, 2000), lang: ['en', 'hy', 'ru'].includes(body.lang) ? body.lang : 'en' };
  if (out.name.length < 2) errors.name = 'Please enter your name';
  if (!/^[+\d][\d\s()\-]{5,}$/.test(out.phone)) errors.phone = 'Please enter a valid phone number';
  if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(out.email)) errors.email = 'Please enter a valid email';
  if (type === 'contact' && out.message.length < 3) errors.message = 'Please write a short message';
  if (type === 'booking') {
    out.date = clean(body.date, 10); out.time = clean(body.time, 5);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(out.date) || isNaN(Date.parse(out.date))) errors.date = 'Please choose a date';
    else if (Date.parse(out.date + 'T23:59:59') < Date.now()) errors.date = 'Please choose a future date';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(out.time)) errors.time = 'Please choose a time';
  }
  return { out, errors };
}

// ---------- links ----------
const LINK_FIELDS = [
  { key: 'email', label: 'Email', hint: 'e.g. lumioacademy@gmail.com', def: 'lumioacademy@gmail.com' },
  { key: 'phone', label: 'Phone', hint: 'e.g. +374 (43) 611112', def: '+374 (43) 611112' },
  { key: 'whatsapp', label: 'WhatsApp number', hint: 'digits with country code, e.g. +37443611112', def: '+37443611112' },
  { key: 'instagram', label: 'Instagram page URL', hint: 'e.g. https://instagram.com/yourpage  (leave empty to hide)', def: '' },
  { key: 'facebook', label: 'Facebook page URL', hint: 'e.g. https://facebook.com/yourpage  (leave empty to hide)', def: '' },
  { key: 'telegram', label: 'Telegram', hint: 'username like @lumioacademy, or a https://t.me/... link  (leave empty to hide)', def: '' },
];
const currentLinks = c => Object.fromEntries(LINK_FIELDS.map(f => [f.key, Object.prototype.hasOwnProperty.call(c.links, f.key) ? c.links[f.key] : f.def]));
function cleanLinks(src) {
  const links = {}, errors = {};
  for (const f of LINK_FIELDS) {
    const v = clean((src || {})[f.key], 300);
    if (v === '') { links[f.key] = ''; continue; }
    if (f.key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) errors[f.key] = 'Enter a valid email';
    else if (f.key === 'phone' && !/^[+\d][\d\s()\-]{5,}$/.test(v)) errors[f.key] = 'Enter a valid phone number';
    else if (f.key === 'whatsapp' && !/^\+?\d[\d\s()\-]{6,18}$/.test(v)) errors[f.key] = 'Enter digits with country code';
    else if ((f.key === 'instagram' || f.key === 'facebook') && !/^https?:\/\/[^\s"'<>]+$/i.test(v)) errors[f.key] = 'Must start with https://';
    else if (f.key === 'telegram' && !/^@?[A-Za-z0-9_]{4,32}$/.test(v) && !/^https?:\/\/[^\s"'<>]+$/i.test(v)) errors[f.key] = 'Enter a username like @lumioacademy or a https:// link';
    links[f.key] = f.key === 'telegram' && /^@?[A-Za-z0-9_]{4,32}$/.test(v) ? 'https://t.me/' + v.replace(/^@/, '') : v;
  }
  return { links, errors };
}

// ---------- schema of editable texts (read from the page template) ----------
const SECTION_LABELS = { header: 'Header / menu', hero: 'Home — top banner', about: 'About Us', gallery: 'Gallery slider (original slides — once you customize slides, use the Slides tab)', programs: 'Subjects slider', start: 'How learning begins', results: 'Testimonial & stats', 'cta-band': 'Call-to-action band', enroll: 'Contact & booking form', contact: 'Footer' };
function extractObject(src, marker) {
  const start = src.indexOf(marker);
  if (start < 0) return {};
  let i = src.indexOf('{', start), depth = 0, q = null;
  const begin = i;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (q) { if (ch === '\\') i++; else if (ch === q) q = null; continue; }
    if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) break; }
  }
  return vm.runInNewContext('(' + src.slice(begin, i + 1) + ')', {}, { timeout: 1000 });
}
let templateCache = null;
const template = () => (templateCache = templateCache || fs.readFileSync(TEMPLATE, 'utf8'));
let schemaCache = null;
function buildSchema() {
  if (schemaCache) return schemaCache;
  const html = template();
  const dict = extractObject(html, 'const I18N');
  const root = parseHtml(html, { blockTextElements: { script: false, style: false } });
  root.querySelectorAll('script,style').forEach(n => n.remove());
  const sections = [], byId = new Map(), seen = new Set();
  const sectionOf = el => {
    let p = el;
    while (p) {
      const tag = (p.tagName || '').toLowerCase();
      if (['section', 'header', 'footer'].includes(tag)) {
        const id = p.getAttribute('id') || '', cls = (p.getAttribute('class') || '').split(/\s+/)[0] || '';
        const k = tag === 'header' ? 'header' : (id === 'contact' && tag === 'footer' ? 'contact' : (id || cls || tag));
        return { id: k, label: SECTION_LABELS[k] || SECTION_LABELS[cls] || (k[0].toUpperCase() + k.slice(1)) };
      }
      p = p.parentNode;
    }
    return { id: 'other', label: 'Other' };
  };
  root.querySelectorAll('[data-i18n],[data-i18n-html]').forEach(el => {
    const isHtml = el.hasAttribute('data-i18n-html');
    const key = el.getAttribute(isHtml ? 'data-i18n-html' : 'data-i18n');
    if (seen.has(key)) return;
    seen.add(key);
    const en = (isHtml ? el.innerHTML : el.textContent).trim();
    const sec = sectionOf(el);
    if (!byId.has(sec.id)) { const o = { id: sec.id, label: sec.label, items: [] }; byId.set(sec.id, o); sections.push(o); }
    byId.get(sec.id).items.push({ key, html: isHtml, en, hy: (dict.hy || {})[key] ?? en, ru: (dict.ru || {})[key] ?? en });
  });
  return (schemaCache = sections);
}
const schemaMap = () => { const m = {}; buildSchema().forEach(s => s.items.forEach(i => { m[i.key] = i; })); return m; };
const stripTags = v => v.replace(/<(?!\/?(?:br|em|strong|b|i)\s*\/?>)[^>]*>/gi, '');
function cleanTexts(src) {
  const keys = new Set(), htmlKeys = new Set();
  buildSchema().forEach(s => s.items.forEach(i => { keys.add(i.key); if (i.html) htmlKeys.add(i.key); }));
  const texts = { en: {}, hy: {}, ru: {} };
  for (const lang of LANG3) {
    for (const [k, v] of Object.entries((src || {})[lang] || {})) {
      if (!keys.has(k) || typeof v !== 'string') continue;
      let val = v.replace(/\u0000/g, '').slice(0, 3000);
      if (htmlKeys.has(k)) val = stripTags(val);
      texts[lang][k] = val;
    }
  }
  return texts;
}

// ---------- media ----------
const NAME_RE = /^[a-f0-9]{16}\.(?:jpg|png|webp|gif|mp4)$/;
const okMedia = v => { if (v === '') return true; try { const u = new URL(v); return u.protocol === 'https:' && /\.public\.blob\.vercel-storage\.com$/.test(u.hostname) && /^\/media\/[a-f0-9]{16}\.(?:jpg|png|webp|gif|mp4)$/.test(u.pathname); } catch (_) { return false; } };
const mediaKind = f => (f.endsWith('.mp4') ? 'video' : 'image');
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
  if (buf.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47]))) return 'png';
  if (buf.slice(0, 4).toString('latin1') === 'GIF8') return 'gif';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf.slice(4, 8).toString('latin1') === 'ftyp') return 'mp4';
  return null;
}
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', mp4: 'video/mp4' };
async function listMedia() {
  return (await listAll('media/')).map(b => ({ b, name: b.pathname.slice(6) })).filter(x => NAME_RE.test(x.name))
    .map(({ b, name }) => ({ url: b.url, name, kind: mediaKind(name), size: b.size, mtime: Date.parse(b.uploadedAt) })).sort((a, b) => b.mtime - a.mtime);
}
async function putMedia(buf, ext) {
  const name = crypto.randomBytes(8).toString('hex') + '.' + ext;
  const r = await blob().put('media/' + name, buf, { access: 'public', contentType: MIME[ext], addRandomSuffix: false, cacheControlMaxAge: 31536000 });
  return { url: r.url, name, kind: mediaKind(name) };
}
async function deleteMedia(name) { const b = (await listAll('media/' + name))[0]; if (b) await blob().del(b.url); }

// ---------- slides / sections / announcement ----------
const BG_PRESETS = { navy: 'linear-gradient(135deg,#0F1F38,#25406b)', slate: 'linear-gradient(135deg,#1B2E4D,#3a5578)', brass: 'linear-gradient(135deg,#0F1F38,#8a6a34)', steel: 'linear-gradient(135deg,#1B2E4D,#4d6182)', gold: 'linear-gradient(135deg,#0F1F38,#a8823d)' };
const AFTER_POINTS = [['top', 'Top of the page (below the menu)'], ['hero', 'After the top banner'], ['about', 'After About Us'], ['gallery', 'After the gallery slider'], ['programs', 'After Subjects'], ['start', 'After "How learning begins"'], ['results', 'After the testimonial'], ['cta', 'After the call-to-action band'], ['enroll', 'After the contact form (before footer)']];
const OK_URL = /^(?:https?:\/\/|#|mailto:|tel:)[^\s"'<>]*$/i;
const L3 = obj => { const o = {}; for (const l of LANG3) o[l] = clean((obj || {})[l], 3000); return o; };
const DEFAULT_SLIDES_DEF = [{ id: 'brand', kind: 'brand' }, { id: 'g2', kind: 'text', bg: 'navy', gal: 2 }, { id: 'g3', kind: 'text', bg: 'slate', gal: 3 }, { id: 'g4', kind: 'text', bg: 'brass', gal: 4 }, { id: 'g5', kind: 'text', bg: 'steel', gal: 5 }, { id: 'g6', kind: 'text', bg: 'gold', gal: 6 }];
function defaultSlides(content) {
  const m = schemaMap();
  const eff = (l, key) => { const o = content.texts[l] && content.texts[l][key]; return o !== undefined ? o : (m[key] ? m[key][l] : ''); };
  return DEFAULT_SLIDES_DEF.map(d => {
    if (d.kind === 'brand') return { id: d.id, kind: 'brand', eyebrow: L3(), title: L3(), text: L3() };
    const f = part => Object.fromEntries(LANG3.map(l => [l, eff(l, `gal.${d.gal}.${part}`)]));
    return { id: d.id, kind: d.kind, src: '', bg: d.bg, eyebrow: f('eye'), title: f('title'), text: f('text') };
  });
}
function cleanSlides(arr) {
  if (arr === null) return null;
  if (!Array.isArray(arr) || arr.length > 30) return undefined;
  const ids = new Set();
  return arr.map(x => {
    let id = /^[a-z0-9]{2,12}$/.test(x.id || '') ? x.id : 's' + crypto.randomBytes(4).toString('hex');
    while (ids.has(id)) id = 's' + crypto.randomBytes(4).toString('hex');
    ids.add(id);
    const src = clean(x.src, 300);
    return { id, kind: ['brand', 'video', 'image', 'text'].includes(x.kind) ? x.kind : 'text', src: okMedia(src) ? src : '', bg: BG_PRESETS[x.bg] ? x.bg : 'navy', eyebrow: L3(x.eyebrow), title: L3(x.title), text: L3(x.text) };
  });
}
function cleanSections(arr) {
  if (!Array.isArray(arr) || arr.length > 30) return undefined;
  const ids = new Set();
  return arr.map(x => {
    let id = /^[a-z0-9]{4,12}$/.test(x.id || '') ? x.id : 'c' + crypto.randomBytes(4).toString('hex');
    while (ids.has(id)) id = 'c' + crypto.randomBytes(4).toString('hex');
    ids.add(id);
    const url = clean(x.buttonUrl, 300), image = clean(x.image, 300);
    return { id, type: ['text', 'banner', 'gallery'].includes(x.type) ? x.type : 'text', visible: x.visible !== false, after: AFTER_POINTS.some(a => a[0] === x.after) ? x.after : 'enroll', layout: x.layout === 'right' ? 'right' : 'left',
      image: okMedia(image) ? image : '', images: (Array.isArray(x.images) ? x.images : []).slice(0, 12).map(v => clean(v, 300)).filter(v => v && okMedia(v)),
      title: L3(x.title), body: L3(x.body), buttonText: L3(x.buttonText), buttonUrl: OK_URL.test(url) ? url : '' };
  });
}
function cleanAnnouncement(a) {
  if (!a) return null;
  const url = clean(a.url, 300);
  return { on: !!a.on, theme: a.theme === 'navy' ? 'navy' : 'brass', closable: a.closable !== false, text: L3(a.text), linkText: L3(a.linkText), url: OK_URL.test(url) ? url : '' };
}

// ---------- page rendering ----------
function slideHtml(sl, brandHtml) {
  if (sl.kind === 'brand') return brandHtml;
  const inner = (sl.eyebrow.en || sl.title.en || sl.text.en)
    ? `<div class="slide-content">${sl.eyebrow.en ? `<span class="slide-eyebrow" data-i18n="sl.${sl.id}.eye">${esc(sl.eyebrow.en)}</span>` : ''}${sl.title.en ? `<h3 data-i18n="sl.${sl.id}.title">${esc(sl.title.en)}</h3>` : ''}${sl.text.en ? `<p data-i18n="sl.${sl.id}.text">${esc(sl.text.en)}</p>` : ''}</div>` : '';
  if (sl.kind === 'video' && sl.src) return `<div class="slide slide-video"><video class="bg-video" autoplay muted loop playsinline><source src="${esc(sl.src)}" type="video/mp4"></video>${inner}</div>`;
  if (sl.kind === 'image' && sl.src) return `<div class="slide slide-video"><img class="bg-video" src="${esc(sl.src)}" alt="${esc(sl.title.en || '')}" loading="lazy">${inner}</div>`;
  return `<div class="slide" style="background:${BG_PRESETS[sl.bg]}">${inner}</div>`;
}
function sectionHtml(c) {
  const t = (part, tag, cls) => c[part].en ? `<${tag}${cls ? ` class="${cls}"` : ''} data-i18n="cs.${c.id}.${part}">${esc(c[part].en)}</${tag}>` : '';
  const btn = c.buttonUrl && c.buttonText.en ? `<a class="btn btn-brass" href="${esc(c.buttonUrl)}"${/^https?:/i.test(c.buttonUrl) ? ' target="_blank" rel="noopener"' : ''} data-i18n="cs.${c.id}.buttonText">${esc(c.buttonText.en)}</a>` : '';
  if (c.type === 'banner') {
    const bg = c.image && !c.image.endsWith('.mp4') ? ` style="background-image:url('${esc(c.image)}')"` : '';
    return `<section class="cs cs-banner" id="cs-${c.id}"${bg}><div class="wrap">${t('title', 'h2')}${t('body', 'p', 'cs-body')}${btn}</div></section>`;
  }
  if (c.type === 'gallery') {
    const imgs = c.images.filter(u => !u.endsWith('.mp4')).map(u => `<img src="${esc(u)}" alt="" loading="lazy">`).join('');
    return `<section class="cs cs-gallery" id="cs-${c.id}"><div class="wrap">${t('title', 'h2')}${t('body', 'p', 'cs-body')}<div class="cs-grid">${imgs}</div>${btn}</div></section>`;
  }
  const img = c.image && !c.image.endsWith('.mp4') ? `<div class="cs-img"><img src="${esc(c.image)}" alt="${esc(c.title.en || '')}" loading="lazy"></div>` : '';
  return `<section class="cs cs-text ${c.layout === 'right' ? 'right' : ''} ${img ? '' : 'no-img'}" id="cs-${c.id}"><div class="wrap"><div class="cs-grid">${img}<div>${t('title', 'h2')}${t('body', 'p', 'cs-body')}${btn}</div></div></div></section>`;
}
function announceHtml(a) {
  if (!a || !a.on || !a.text.en) return '';
  const link = a.url && a.linkText.en ? `<a href="${esc(a.url)}"${/^https?:/i.test(a.url) ? ' target="_blank" rel="noopener"' : ''} data-i18n="ann.linkText">${esc(a.linkText.en)}</a>` : '';
  return `<div class="announce ${a.theme}"><span data-i18n="ann.text">${esc(a.text.en)}</span>${link}${a.closable ? '<button type="button" aria-label="Close">×</button>' : ''}</div>`;
}
function generatedTexts(c) {
  const T = { en: {}, hy: {}, ru: {} };
  const add = (key, obj) => { for (const l of LANG3) if (obj && obj[l]) T[l][key] = obj[l]; };
  (c.slides || []).forEach(sl => { add(`sl.${sl.id}.eye`, sl.eyebrow); add(`sl.${sl.id}.title`, sl.title); add(`sl.${sl.id}.text`, sl.text); });
  c.sections.forEach(s => { add(`cs.${s.id}.title`, s.title); add(`cs.${s.id}.body`, s.body); add(`cs.${s.id}.buttonText`, s.buttonText); });
  if (c.announcement) { add('ann.text', c.announcement.text); add('ann.linkText', c.announcement.linkText); }
  return T;
}
function publicContent(c) {
  const g = generatedTexts(c), texts = {};
  for (const l of LANG3) texts[l] = { ...(c.texts[l] || {}), ...g[l] };
  return { texts, links: currentLinks(c) };
}
function renderPage(c) {
  let html = template();
  if (c.slides) {
    const brand = (html.match(/<div class="slide slide-brand"[\s\S]*?<\/div>\s*<\/div>\s*(?=<div class="slide")/) || [''])[0];
    html = html.replace(/<!--LUMIO:slides-->[\s\S]*?<!--\/LUMIO:slides-->/, () => c.slides.map(sl => slideHtml(sl, brand)).join('\n'));
  }
  html = html.replace(/<!--LUMIO:announce-->[\s\S]*?<!--\/LUMIO:announce-->/, () => announceHtml(c.announcement));
  html = html.replace(/<!--LUMIO:after:([a-z]+)-->/g, (m, name) => c.sections.filter(s => s.visible && s.after === name).map(sectionHtml).join('\n') + m);
  const data = JSON.stringify(publicContent(c)).replace(/</g, '\\u003c');
  return html.replace('<body>', () => `<body>\n<script>window.__LUMIO__=${data};</script>`);
}

module.exports = {
  env, esc, clean, send, json, route, clientIp, getContent, saveContent, tooMany, adminReady, makeToken, isAdmin, passwordOk, loginOk, adminPathOk, adminPage, notify,
  addRequest, listRequests, updateRequest, deleteRequest, storeReady,
  validateForm, LINK_FIELDS, currentLinks, cleanLinks, buildSchema, cleanTexts, okMedia, mediaKind, sniff, MIME, listMedia, putMedia, deleteMedia,
  BG_PRESETS, AFTER_POINTS, defaultSlides, cleanSlides, cleanSections, cleanAnnouncement, publicContent, renderPage,
};
