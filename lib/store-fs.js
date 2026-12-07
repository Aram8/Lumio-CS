'use strict';
/**
 * Store for the admin running on a computer (admin/server.js): plain files in this folder + git.
 * Publish commits data/ and media/ and pushes to GitHub; the hosting rebuilds the site from them.
 */
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DATA_FILE = path.join(ROOT, 'data', 'content.json');
const MEDIA_DIR = path.join(ROOT, 'media');
const MSG_DIR = path.join(ROOT, '.messages'); // not in git (see .gitignore)
const writeFileAtomic = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); const tmp = file + '.tmp'; fs.writeFileSync(tmp, data); fs.renameSync(tmp, file); };

function git(args) {
  return new Promise(resolve => execFile('git', args, { cwd: ROOT, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
    (err, stdout, stderr) => resolve({ ok: !err, out: (stdout + stderr).trim() })));
}
const PUBLISHED = ['data', 'media'];

module.exports = {
  name: 'files',
  async readContent() {
    try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
  },
  async writeContent(c) { writeFileAtomic(DATA_FILE, JSON.stringify(c, null, 2) + '\n'); },
  async listMedia() {
    let names = [];
    try { names = fs.readdirSync(MEDIA_DIR); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return names.map(name => { const st = fs.statSync(path.join(MEDIA_DIR, name)); return { name, size: st.size, mtime: st.mtimeMs }; });
  },
  async putMedia(name, buf) { writeFileAtomic(path.join(MEDIA_DIR, name), buf); },
  async deleteMedia(name) { fs.rmSync(path.join(MEDIA_DIR, name), { force: true }); },
  async readMedia(name) { try { return fs.readFileSync(path.join(MEDIA_DIR, name)); } catch (_) { return null; } },

  async listMessages() { try { return fs.readdirSync(MSG_DIR); } catch (_) { return []; } },
  async readMessage(name) { try { return fs.readFileSync(path.join(MSG_DIR, name)); } catch (_) { return null; } },
  async writeMessage(name, text) { writeFileAtomic(path.join(MSG_DIR, name), text); },
  async deleteMessage(name) { fs.rmSync(path.join(MSG_DIR, name), { force: true }); },

  async unpublished() {
    const st = await git(['status', '--porcelain', '--', ...PUBLISHED]);
    if (st.out) return true;
    const ahead = await git(['rev-list', '--count', '@{u}..HEAD']);
    return ahead.ok && Number(ahead.out) > 0;
  },
  async publish() {
    const br = await git(['rev-parse', '--abbrev-ref', 'HEAD']);
    if (br.out !== 'main') return { ok: false, error: `Publishing works from the "main" branch, but this folder is on "${br.out}".` };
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
      const pull = await git(['pull', '--rebase']);
      if (!pull.ok) { await git(['rebase', '--abort']); return { ok: false, error: 'GitHub has changes that conflict with yours:\n' + pull.out }; }
      p = await git(['push']);
    }
    if (!p.ok) return { ok: false, error: 'Could not push to GitHub (are you online and signed in to GitHub on this computer?):\n' + p.out };
    return { ok: true, message: 'Published! The live site updates in about a minute.' };
  },
};
