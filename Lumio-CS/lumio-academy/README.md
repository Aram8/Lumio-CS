# Lumio Academy — Vercel version (site + admin)

Put the contents of this folder in the `lumio-academy/` folder of your repo branch.

## One-time setup in Vercel (no other accounts needed)
1. Project -> **Storage** -> **Create** -> **Blob** -> choose **Public** -> Connect to the project (all environments).
   This adds `BLOB_READ_WRITE_TOKEN` automatically.
2. Project -> **Settings -> Environment Variables**, add:
   - `ADMIN_PASSWORD` (8+ characters)
   - `SESSION_SECRET` (any random string, 32+ characters; Terminal: `openssl rand -hex 32`)
   - optional email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `NOTIFY_TO`
3. Project -> **Settings -> General**: Root Directory `lumio-academy`, then **Deployments -> Redeploy**.
4. Admin: `https://your-domain/admin`

Notes: uploaded photos over ~4 MB are shrunk automatically in the admin; videos must be under 4 MB.
Requests are stored as small files in the Blob store (unguessable names) and shown in Admin -> Requests.
