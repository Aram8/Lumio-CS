'use strict';
/**
 * Messages sent through the website's contact & booking form, shown in the admin (Messages tab).
 * Each message is one file, encrypted with AES-256-GCM using a key derived from SESSION_SECRET,
 * so it can be kept in the public GitHub repo (branch "site-messages") without anyone being able to read it.
 * Changing SESSION_SECRET makes older messages unreadable.
 */
const crypto = require('crypto');
const core = require('./core');

const FILE_RE = /^\d{13}-[a-f0-9]{8}\.enc$/;
const SHOW_MAX = 300;

const key = () => Buffer.from(crypto.hkdfSync('sha256', core.env('SESSION_SECRET'), 'lumio-academy', 'contact-messages-v1', 32));
function encrypt(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return 'v1.' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64') + '\n';
}
function decrypt(buf) {
  try {
    const s = buf.toString('utf8').trim();
    if (!s.startsWith('v1.')) return null;
    const raw = Buffer.from(s.slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
  } catch (_) { return null; }
}

/** Checks a form submission (same rules as the form on the page). Returns { errors } or { msg }. */
function validate(b) {
  b = b && typeof b === 'object' ? b : {};
  const type = b.type === 'booking' ? 'booking' : 'contact';
  const msg = {
    type,
    name: core.clean(b.name, 100),
    phone: core.clean(b.phone, 40),
    email: core.clean(b.email, 200),
    subject: core.clean(b.subject, 200),
    message: String(b.message == null ? '' : b.message).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, 5000),
    date: type === 'booking' ? core.clean(b.date, 10) : '',
    time: type === 'booking' ? core.clean(b.time, 5) : '',
    lang: ['en', 'hy', 'ru'].includes(b.lang) ? b.lang : 'en',
  };
  const errors = [];
  if (msg.name.length < 2) errors.push('name');
  const digits = msg.phone.replace(/\D/g, '').length;
  if (!/^[+\d][\d\s()\-]+$/.test(msg.phone) || digits < 7 || digits > 15) errors.push('phone');
  if (msg.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(msg.email)) errors.push('email');
  if (type === 'contact' && msg.message.length < 3) errors.push('message');
  if (type === 'booking') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(msg.date)) errors.push('date');
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(msg.time)) errors.push('time');
  }
  return errors.length ? { errors } : { msg };
}

async function add(msg) {
  const at = Date.now();
  const file = String(at).padStart(13, '0') + '-' + crypto.randomBytes(4).toString('hex') + '.enc';
  await core.getStore().writeMessage(file, encrypt({ ...msg, at, read: false }), 'New website message');
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
/** Newest first. */
async function list() {
  const store = core.getStore();
  const files = (await store.listMessages()).filter(f => FILE_RE.test(f)).sort().reverse();
  const shown = files.slice(0, SHOW_MAX);
  const opened = await pool(shown, 8, async f => { const buf = await store.readMessage(f); const m = buf && decrypt(buf); return m ? { id: f, ...m } : null; });
  return { messages: opened.filter(Boolean), unreadable: opened.filter(m => !m).length, total: files.length };
}
async function setRead(id, read) {
  if (!FILE_RE.test(id)) return false;
  const store = core.getStore();
  const buf = await store.readMessage(id);
  const m = buf && decrypt(buf);
  if (!m) return false;
  if (m.read !== !!read) await store.writeMessage(id, encrypt({ ...m, read: !!read }), 'Update website message');
  return true;
}
async function remove(id) { if (FILE_RE.test(id)) await core.getStore().deleteMessage(id, 'Delete website message'); }

module.exports = { FILE_RE, validate, add, list, setRead, remove, encrypt, decrypt };
