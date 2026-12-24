# Stibe Social Studio (Open-Source Edition)

> **24/7 Self-Hosted Social Scheduler, R2 Media Vault, Auto-Reply Engine & Remote MCP Server** — **Built by [Stibe Labs](https://www.stibe.in)**

Deploy your own private social media automation studio on **Cloudflare Workers + D1 + R2** in under 10 minutes—with zero recurring SaaS fees and full data ownership.

---

## What It Does
- **5-Platform Scheduling (Reels, Native Images & Carousels):**
  - **YouTube Shorts** (`Zapier Catch Hook`)
  - **Instagram Reels, Native Images & Multi-Image Carousels** (`Zapier Catch Hook`)
  - **Facebook Pages Video, Photos & Multi-Photo Carousels** (`Zapier Catch Hook`)
  - **LinkedIn Company Page Updates** (`Zapier Catch Hook` — native `4:5` images without forced link-card cropping, plus optional YouTube URL chaining)
  - **X (Twitter)** (`Zapier Catch Hook → Buffer Free` for \$0, or `Direct X OAuth 2.0 PKCE`)
- **Free ChatGPT / Any Chatbot Assistant:** Built-in **Copy Prompt → Paste JSON → Auto-Fill** workflow in the dashboard so non-technical teams can generate platform-tailored high-SEO copy with free ChatGPT, Gemini, or Claude (zero paid AI APIs required).
- **1-Command Guided Setup (`npm run setup`):** Automatically creates D1 + R2, enables R2 public URLs, generates PBKDF2 + AES-GCM secrets, runs migrations, and deploys to Cloudflare Workers.
- **Cloudflare R2 Media Vault:** Host MP4 reels and 4K carousel posters with zero egress fees.
- **Cloudflare Cron (`*/5 * * * *`):** Automatic 24/7 background dispatching with idempotency locks, retry/cancel, and audit logs.
- **Remote MCP Server (`/mcp`):** Optional AI agent control from Antigravity, Claude Code, or any MCP client.
- **Security Hardened:** PBKDF2-SHA256 admin passphrase, `HttpOnly`/`Secure` HMAC-SHA256 session cookies, CSRF origin protection, magic-byte upload checks, and AES-GCM encrypted channel credentials in D1.

---

## Quick Start (1-Command Setup for Anyone)

### 1. Clone & Run the Guided Installer
```bash
git clone https://github.com/stibe-labs/stibe-social-studio-oss.git
cd stibe-social-studio-oss
npm install
npm run setup
```
The interactive `npm run setup` wizard signs you into Cloudflare, creates your D1 database and R2 bucket, generates all encryption/session secrets, applies database migrations, deploys your Worker, and prints your dashboard URL and password.

<details>
<summary>Manual Setup Steps (if you prefer running Wrangler commands yourself)</summary>

```bash
npx wrangler login
npx wrangler d1 create stibe-social-db
npx wrangler r2 bucket create your-social-studio-media
npx wrangler r2 bucket dev-url enable your-social-studio-media -y
```
1. Copy the printed `database_id` and `r2.dev` URL into `wrangler.jsonc`.
2. Run migrations:
   ```bash
   npx wrangler d1 execute stibe-social-db --remote --file=d1/0001_initial_schema.sql
   npx wrangler d1 execute stibe-social-db --remote --file=d1/0002_ads_and_autoreply.sql
   npx wrangler d1 execute stibe-social-db --remote --file=d1/0003_add_x_twitter.sql
   ```
3. Set secrets (`ADMIN_PASSWORD_HASH`, `SESSION_SECRET`, `MCP_API_KEY`, `ENCRYPTION_KEY`) via `npx wrangler secret put <NAME>`, then run `npm run deploy`.

</details>

### 2. Connect Zapier & Buffer (Free)
1. In **Zapier**, create simple **2-step Zaps** (`Trigger: Webhooks by Zapier → Catch Hook` → `Action: YouTube / Instagram / Facebook / LinkedIn / Buffer for X`).
2. Open your deployed Studio dashboard → **MCP & Hooks** → enter your **Channel Name**, **Page / Channel ID**, and paste each Catch Hook URL (saved AES-GCM encrypted in your own D1).

### 3. Use with Free ChatGPT / Gemini / Claude (No Coding Required)
1. Open your deployed Studio dashboard → **Compose Post**.
2. Type a rough **Topic / Idea**, click **Copy Prompt for ChatGPT**, and paste it into free ChatGPT (or Gemini/Claude).
3. Copy ChatGPT's reply, paste it into **Paste AI Reply**, and click **Auto-Fill Copy**—all platforms fill automatically. Upload your video or poster image and schedule!

---

## Legal & License
- Licensed under the **MIT License** ([LICENSE](LICENSE)) — free to self-host, modify, and use.
- **Copyright © 2026 Stibe Labs Private Limited** ([https://www.stibe.in](https://www.stibe.in)). See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Need a custom AI workflow, Agentic AI system, or Forward Deployed Engineer for your business? Visit **[stibe.in](https://www.stibe.in)**.
