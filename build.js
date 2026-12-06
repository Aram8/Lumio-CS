'use strict';
/** Builds the static site into public/: index.html (from data/content.json + lib/index.template.html), media/, logo. */
const fs = require('fs');
const path = require('path');
const core = require('./lib/core');
core.setStore(require('./lib/store-fs'));

(async () => {
  const OUT = path.join(__dirname, 'public');
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'media'), { recursive: true });
  fs.writeFileSync(path.join(OUT, 'index.html'), core.renderPage(await core.getContent()));
  const media = path.join(__dirname, 'media');
  if (fs.existsSync(media)) for (const f of fs.readdirSync(media)) if (core.NAME_RE.test(f)) fs.copyFileSync(path.join(media, f), path.join(OUT, 'media', f));
  fs.copyFileSync(path.join(__dirname, 'Lumio Logo.png'), path.join(OUT, 'Lumio Logo.png'));
  console.log('Built public/ (' + fs.readdirSync(path.join(OUT, 'media')).length + ' media files)');
})().catch(e => { console.error(e); process.exit(1); });
