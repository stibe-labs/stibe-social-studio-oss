# Stibe Social Studio (Open-Source Edition)

> **24/7 Self-Hosted Social Scheduler, R2 Media Vault, Auto-Reply Engine & Remote MCP Server** — **Built by [Stibe Labs](https://www.stibe.in)**

Deploy your own private social media automation studio on **Cloudflare Workers + D1 + R2** in under 10 minutes—with zero recurring SaaS fees and full data ownership.

---

## What It Does
- **5-Platform Scheduling (Reels, Carousels & Posts):**
  - **YouTube Shorts** (`Zapier Catch Hook`)
  - **Instagram Reels & Multi-Image Carousels** (`Zapier Catch Hook`)
  - **Facebook Pages Video & Multi-Photo Carousels** (`Zapier Catch Hook`)
  - **LinkedIn Company Page Updates** (`Zapier Catch Hook` + optional YouTube URL chaining)
  - **X (Twitter)** (`Zapier Catch Hook → Buffer Free` for \$0, or `Direct X OAuth 2.0 PKCE`)
- **Cloudflare R2 Media Vault:** Host MP4 reels and 4K carousel posters with zero egress fees.
- **Cloudflare Cron (`*/5 * * * *`):** Automatic 24/7 background dispatching with idempotency locks, retry/cancel, and audit logs.
- **Remote MCP Server (`/mcp`):** Control campaigns, schedules, leads, and ad drafts directly from Antigravity, Claude Code, or any MCP client.
- **Security Hardened:** PBKDF2-SHA256 admin passphrase, `HttpOnly`/`Secure` HMAC-SHA256 session cookies, CSRF origin protection, magic-byte upload checks, and AES-GCM encrypted channel credentials in D1.

---

## Quick Start (10-Minute Self-Hosted Setup)

### 1. Clone & Install
```bash
git clone https://github.com/stibe-labs/stibe-social-studio-oss.git
cd stibe-social-studio-oss
npm install
```

### 2. Create Your Own Cloudflare D1 & R2
```bash
npx wrangler login
npx wrangler d1 create stibe-social-db
npx wrangler r2 bucket create your-social-studio-media
```
1. Copy the `database_id` from `d1 create` into `wrangler.jsonc`.
2. In the Cloudflare Dashboard → **R2 → your-social-studio-media → Settings**, enable **Public Development URL** (`r2.dev`) and paste it into `wrangler.jsonc` (`R2_PUBLIC_BASE_URL`).
3. Set `APP_ORIGIN` in `wrangler.jsonc` to your `*.workers.dev` URL or custom domain.

### 3. Run D1 Migrations
```bash
npx wrangler d1 execute stibe-social-db --remote --file=d1/0001_initial_schema.sql
npx wrangler d1 execute stibe-social-db --remote --file=d1/0002_ads_and_autoreply.sql
npx wrangler d1 execute stibe-social-db --remote --file=d1/0003_add_x_twitter.sql
```

### 4. Generate & Set Worker Secrets
Generate 3 random 64-char hex keys + a PBKDF2 passphrase hash (see `.env.example`), then set them on Cloudflare:
```bash
npx wrangler secret put ADMIN_PASSWORD_HASH
npx wrangler secret put SESSION_SECRET
npx wrangler secret put MCP_API_KEY
npx wrangler secret put ENCRYPTION_KEY
```

### 5. Build & Deploy
```bash
npm run build
npx wrangler deploy
```

### 6. Connect Zapier & Buffer (Free)
1. In **Zapier**, create simple **2-step Zaps** (`Trigger: Webhooks by Zapier → Catch Hook` → `Action: YouTube / Instagram / Facebook / LinkedIn / Buffer for X`).
2. Open your deployed Studio dashboard → **MCP & Hooks** → paste each Catch Hook URL (saved AES-GCM encrypted in your own D1).

---

## Legal & License
- Licensed under the **MIT License** ([LICENSE](LICENSE)) — free to self-host, modify, and use.
- **Copyright © 2026 Stibe Labs Private Limited** ([https://www.stibe.in](https://www.stibe.in)). See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Need a custom AI workflow, Agentic AI system, or Forward Deployed Engineer for your business? Visit **[stibe.in](https://www.stibe.in)**.
