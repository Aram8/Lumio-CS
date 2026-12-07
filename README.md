# Lumio Academy website

A static website with an **online admin**. The site is built from `data/content.json` + `media/` on every deploy.
The admin saves your edits to a draft branch on GitHub (`site-draft`); **Publish** puts them live.

## Online admin
Open `https://www.lumioacademy.am/<ADMIN_PATH>` (the default key is in `api/admin.js`), sign in, edit, **Save**,
check **Preview**, then **Publish to website**. The live site updates about a minute later.

### One-time setup (Vercel → Project → Settings → Environment Variables, Production)
| Name | Value |
|---|---|
| `ADMIN_PASSWORD` | your admin password (8+ characters) |
| `SESSION_SECRET` | random text, 32+ characters (`openssl rand -hex 32`) |
| `GITHUB_TOKEN` | a GitHub fine-grained token: repository **Aram8/Lumio-CS** only, permission **Contents: Read and write** |
| `ADMIN_USERNAME` | optional, default `admin` |
| `ADMIN_PATH` | optional, 16 hex characters, changes the admin URL |

Then **Deployments → ⋯ → Redeploy**. Keep these values only in Vercel — this repo is public.

## Admin on your own computer (optional)
`npm install`, copy `.env.example` to `.env` and set `ADMIN_PASSWORD`, then `npm run admin` and open
http://localhost:8000/admin. Publish commits `data/` and `media/` from this folder and pushes to GitHub.

## Where things live
- `data/content.json` — everything edited in the admin (texts, links, slides, sections, banner)
- `media/` — uploaded photos and videos (max 4 MB each; big photos are shrunk automatically)
- `lib/index.template.html` — the page design; `build.js` renders it into `public/index.html`
- `lib/admin.html`, `lib/admin-api.js` — the admin page and API; `lib/store-github.js` / `lib/store-fs.js` — where it saves
- `api/admin.js` — the online admin (Vercel function); `admin/server.js` — the computer admin

## Contact & booking form
Every form submission is saved to the admin's **Messages** tab and also emailed by [Web3Forms](https://web3forms.com)
(the access key is set under **Links & contacts**; emails go to the address that key was created with).

Messages are stored on the GitHub branch `site-messages`, one encrypted file each (AES-256-GCM, key derived from
`SESSION_SECRET`), so nobody can read them in the public repo. If you change `SESSION_SECRET`, older messages can no
longer be opened. The branch is never deployed or published. The computer admin keeps them in `.messages/` (not in git).
