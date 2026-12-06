# Lumio Academy — Vercel version (site + admin)

This repo root is the site (no subfolder).

## One-time setup in Vercel (no other accounts needed)
1. Project -> **Storage** -> **Create** -> **Blob** -> choose **Public** -> Connect to the project (all environments).
   This adds `BLOB_READ_WRITE_TOKEN` automatically.
2. Project -> **Settings -> Environment Variables**, add:
   - `ADMIN_USERNAME` (optional, defaults to `admin`)
   - `ADMIN_PASSWORD` (8+ characters)
   - `ADMIN_PATH` (optional; default `4304c3629afbaf3d`) — admin URL key: 16 hex characters (Terminal: `openssl rand -hex 32 | shasum -a 256 | cut -c1-16`)
   - `SESSION_SECRET` (any random string, 32+ characters; Terminal: `openssl rand -hex 32`)
   - optional email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `NOTIFY_TO`
3. Project -> **Settings -> General**: Root Directory left empty (repo root), then **Deployments -> Redeploy**.
4. Admin: `https://your-domain/<ADMIN_PATH>` (there is no `/admin` URL; any other key returns 404).
   Keep the password only in Vercel — this repo is public, never commit it.

Notes: uploaded photos over ~4 MB are shrunk automatically in the admin; videos must be under 4 MB.
Requests are stored as small files in the Blob store (unguessable names) and shown in Admin -> Requests.
