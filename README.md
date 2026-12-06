# Lumio Academy website

The website is a plain static page (`index.html` + `media/`). You edit it with a **local admin** on your own
computer and click **Publish**: that pushes to GitHub, and the hosting serves the new version within a minute.
There is no admin page online and no hosting settings to manage.

## First time on a computer
1. Install Node.js 20.12 or newer (https://nodejs.org).
2. In this folder run `npm install`.
3. Copy `.env.example` to `.env` and set your login (`ADMIN_USERNAME`, `ADMIN_PASSWORD`, 8+ characters).
   `.env` stays on your computer — it is never uploaded.
4. Make sure this computer can push to GitHub (`git push` works in this folder).

## Every time
```
npm run admin
```
Open http://localhost:8000/admin, sign in, make your changes and click **Save** on each tab.
Check them in **Preview**, then click **Publish to website**. Stop the admin with Ctrl+C.

## Where things live
- `data/content.json` — everything you edited in the admin (texts, links, slides, sections, banner)
- `media/` — uploaded photos and videos (max 4 MB each; big photos are shrunk automatically)
- `lib/index.template.html` — the page design; `index.html` is generated from it on Publish, don't edit it by hand
- `admin/` — the local admin (server + page)

## Contact & booking form
Form submissions are emailed by [Web3Forms](https://web3forms.com). The access key is set in the admin
under **Links & contacts**; the emails go to the address that key was created with.
