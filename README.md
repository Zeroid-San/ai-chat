# NovaAI

A full-stack AI chat app: real accounts, server sessions, streamed replies, a
private admin console, and 150 providers behind one shared API key.

- **Frontend** — plain HTML, CSS and vanilla ES modules. No build step.
- **Backend** — Node.js + Express 5, JWT session cookies, bcrypt passwords.
- **Database** — Postgres in production, SQLite (sql.js) locally.

```
server/     Express app, auth, OAuth, chat streaming, admin, DB layer
public/     Pages, styles, browser modules
```

## Run locally

```bash
npm install
cp .env.example .env      # then edit it
npm run dev               # http://localhost:3000
```

`npm run dev` creates `data/nova.db` on first boot and seeds one admin account
(`ADMIN_EMAIL` / `ADMIN_PASSWORD`, or the built-in fallback). Every account is
separate; the AI provider and API key are configured once in **/admin**.

## Environment

| Variable | Purpose |
| - | - |
| `PORT` | Port to listen on. Default `3000`. |
| `NODE_ENV` | `production` in production. Required there. |
| `SESSION_SECRET` | Long random string that signs login cookies. |
| `SETTINGS_SECRET` | 32-byte hex secret that encrypts the stored API key. |
| `DATABASE_URL` | `file:data/nova.db` locally, `postgres://…` in production. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Optional seed for the first admin account. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Enables "Continue with Google". |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Enables "Continue with GitHub". |

Without OAuth credentials the buttons still appear and explain that social
sign-in is not configured, rather than failing silently.

## Deploy on Antideploy

Antideploy reads the project, detects Node, builds it and gives you an HTTPS
URL. No Dockerfile is needed.

1. **New project → Upload**, drop this folder, and name the project `nova`
   (the free plan publishes at `<name>.antideploy.app`).
2. Open the project's environment variables and set:

   ```
   NODE_ENV=production
   SESSION_SECRET=<48+ random bytes as hex>
   SETTINGS_SECRET=<32 random bytes as hex>
   ADMIN_EMAIL=you@example.com
   ADMIN_PASSWORD=<a strong password>
   ```

   Do **not** set `DATABASE_URL`. Antideploy provisions Postgres because the
   app depends on `pg`, and injects the connection string automatically.
3. Deploy. The app refuses to start in production without a Postgres URL, so a
   misconfigured release fails loudly instead of quietly losing data.
4. Open the live URL, sign in with the admin account, then go to **/admin → AI
   provider** and paste your provider API key.

Generate the two secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Social sign-in

Register an OAuth app with each provider and use these redirect URLs:

```
https://nova.antideploy.app/api/auth/oauth/google/callback
https://nova.antideploy.app/api/auth/oauth/github/callback
```

Paste the credentials into the environment variables and redeploy.

---

Built by **SHEKHAR GNAWALI** — Greatest of all.
