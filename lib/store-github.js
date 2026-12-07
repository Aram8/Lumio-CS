'use strict';
/**
 * Store for the online admin (Vercel): reads and writes data/ and media/ in the GitHub repo through the GitHub API.
 * Saves go to a draft branch (DRAFT_BRANCH, default "site-draft"), which the hosting does not deploy.
 * Publish fast-forwards the live branch (GITHUB_BRANCH, default "main") to the draft, which triggers a normal deploy.
 *
 * Needs GITHUB_TOKEN: a fine-grained token with "Contents: Read and write" on this one repository.
 */
const env = k => process.env[k] || '';
const REPO = () => env('GITHUB_REPO') || 'Aram8/Lumio-CS';
const LIVE = () => env('GITHUB_BRANCH') || 'main';
const DRAFT = () => env('DRAFT_BRANCH') || 'site-draft';
const MSGS = () => env('MESSAGES_BRANCH') || 'site-messages'; // encrypted form messages (lib/messages.js); never published
const API = () => (env('GITHUB_API_URL') || 'https://api.github.com') + '/repos/' + REPO();
const CONTENT_PATH = 'data/content.json';

class GitHubError extends Error {
  constructor(status, msg) { super(`GitHub ${status}: ${msg}`); this.status = status; }
}
async function gh(method, path, body, accept) {
  const r = await fetch(API() + path, {
    method,
    headers: {
      Authorization: 'Bearer ' + env('GITHUB_TOKEN'),
      Accept: accept || 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'lumio-admin',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (accept === 'application/vnd.github.raw') {
    if (r.status === 404) return null;
    if (!r.ok) throw new GitHubError(r.status, await r.text());
    return Buffer.from(await r.arrayBuffer());
  }
  const text = await r.text();
  let data = null; try { data = text ? JSON.parse(text) : null; } catch (_) { data = text; }
  return { status: r.status, ok: r.ok, data };
}
const must = (res, what) => { if (!res.ok) throw new GitHubError(res.status, `${what}: ${(res.data && res.data.message) || res.data}`); return res; };
const enc = p => p.split('/').map(encodeURIComponent).join('/');

// ---- draft branch: create it from the live branch, and keep it up to date with code changes on the live branch ----
let syncedAt = 0, syncing = null;
// Requests arrive in parallel (the admin loads a page and its status at once): share one sync between them.
function syncDraft(force) {
  if (!force && Date.now() - syncedAt < 60000) return Promise.resolve();
  if (!syncing) syncing = doSync().finally(() => { syncing = null; });
  return syncing;
}
async function doSync() {
  const draft = await gh('GET', `/git/ref/heads/${enc(DRAFT())}`);
  if (draft.status === 404) {
    const live = must(await gh('GET', `/git/ref/heads/${enc(LIVE())}`), 'read live branch');
    const made = await gh('POST', '/git/refs', { ref: `refs/heads/${DRAFT()}`, sha: live.data.object.sha });
    // Another server instance may have created it a moment ago: that is fine.
    if (!(made.status === 422 && /already exists/i.test((made.data && made.data.message) || ''))) must(made, 'create draft branch');
  } else {
    must(draft, 'read draft branch');
    const m = await gh('POST', '/merges', { base: DRAFT(), head: LIVE(), commit_message: `Update ${DRAFT()} with latest ${LIVE()}` });
    if (m.status === 409) throw new GitHubError(409, `The site code on "${LIVE()}" conflicts with unpublished admin changes. Ask a developer to merge "${LIVE()}" into "${DRAFT()}".`);
    must(m, 'update draft branch');
  }
  syncedAt = Date.now();
}

async function readFile(path) { await syncDraft(); return gh('GET', `/contents/${enc(path)}?ref=${encodeURIComponent(DRAFT())}`, null, 'application/vnd.github.raw'); }
async function fileSha(path, branch = DRAFT()) {
  const r = await gh('GET', `/contents/${enc(path)}?ref=${encodeURIComponent(branch)}`);
  if (r.status === 404) return undefined;
  return must(r, 'read ' + path).data.sha;
}
async function writeFile(path, buf, message, branch) {
  if (!branch) { await syncDraft(); branch = DRAFT(); }
  for (let attempt = 0; ; attempt++) {
    const r = await gh('PUT', `/contents/${enc(path)}`, { message, content: Buffer.from(buf).toString('base64'), branch, sha: await fileSha(path, branch) });
    if (r.ok) return;
    if ((r.status === 409 || r.status === 422) && attempt < 2) continue; // file changed meanwhile: retry with the new sha
    must(r, 'save ' + path);
  }
}

// ---- messages branch: created once from the live branch (so it carries vercel.json, which turns off its deploys) ----
let msgsReady = null;
function ensureMsgs() {
  if (!msgsReady) msgsReady = (async () => {
    const r = await gh('GET', `/git/ref/heads/${enc(MSGS())}`);
    if (r.ok) return;
    if (r.status !== 404) must(r, 'read messages branch');
    const live = must(await gh('GET', `/git/ref/heads/${enc(LIVE())}`), 'read live branch');
    const made = await gh('POST', '/git/refs', { ref: `refs/heads/${MSGS()}`, sha: live.data.object.sha });
    if (!(made.status === 422 && /already exists/i.test((made.data && made.data.message) || ''))) must(made, 'create messages branch');
  })().catch(e => { msgsReady = null; throw e; });
  return msgsReady;
}

module.exports = {
  name: 'github',
  ready: () => env('GITHUB_TOKEN').length > 20,
  async readContent() { const b = await readFile(CONTENT_PATH); return b ? JSON.parse(b.toString('utf8')) : null; },
  async writeContent(c) { await writeFile(CONTENT_PATH, JSON.stringify(c, null, 2) + '\n', 'Admin: update site content'); },
  async listMedia() {
    await syncDraft();
    const r = await gh('GET', `/contents/media?ref=${encodeURIComponent(DRAFT())}`);
    if (r.status === 404) return [];
    return must(r, 'list media').data.filter(f => f.type === 'file').map(f => ({ name: f.name, size: f.size, mtime: 0 }));
  },
  async putMedia(name, buf) { await writeFile('media/' + name, buf, 'Admin: upload ' + name); },
  async deleteMedia(name) {
    await syncDraft();
    const sha = await fileSha('media/' + name);
    if (sha) must(await gh('DELETE', `/contents/media/${enc(name)}`, { message: 'Admin: delete ' + name, sha, branch: DRAFT() }), 'delete ' + name);
  },
  readMedia: name => readFile('media/' + name),

  async listMessages() {
    await ensureMsgs();
    const r = await gh('GET', `/contents/messages?ref=${encodeURIComponent(MSGS())}`);
    if (r.status === 404) return [];
    return must(r, 'list messages').data.filter(f => f.type === 'file').map(f => f.name);
  },
  async readMessage(name) { await ensureMsgs(); return gh('GET', `/contents/messages/${enc(name)}?ref=${encodeURIComponent(MSGS())}`, null, 'application/vnd.github.raw'); },
  async writeMessage(name, text, message) { await ensureMsgs(); await writeFile('messages/' + name, text, message, MSGS()); },
  async deleteMessage(name, message) {
    await ensureMsgs();
    const sha = await fileSha('messages/' + name, MSGS());
    if (sha) must(await gh('DELETE', `/contents/messages/${enc(name)}`, { message, sha, branch: MSGS() }), 'delete message');
  },

  async unpublished() {
    await syncDraft();
    const r = must(await gh('GET', `/compare/${encodeURIComponent(LIVE())}...${encodeURIComponent(DRAFT())}`), 'compare branches');
    return (r.data.files || []).length > 0;
  },
  async publish() {
    try {
      await syncDraft(true);
      const cmp = must(await gh('GET', `/compare/${encodeURIComponent(LIVE())}...${encodeURIComponent(DRAFT())}`), 'compare branches');
      if (!(cmp.data.files || []).length) return { ok: true, message: 'Nothing new to publish — the live site is up to date.' };
      const draft = must(await gh('GET', `/git/ref/heads/${enc(DRAFT())}`), 'read draft branch');
      // The draft contains everything on the live branch (synced above), so this is a fast-forward.
      must(await gh('PATCH', `/git/refs/heads/${enc(LIVE())}`, { sha: draft.data.object.sha, force: false }), 'publish');
      return { ok: true, message: 'Published! The live site updates in about a minute.' };
    } catch (e) {
      return { ok: false, error: 'Could not publish: ' + e.message };
    }
  },
  _reset() { syncedAt = 0; msgsReady = null; },
};
