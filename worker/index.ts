import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { z } from "zod";
import {
  decryptJson,
  detectMagicMediaType,
  encryptJson,
  signSessionToken,
  timingSafeEqualStr,
  verifyPassword,
  verifySessionToken,
} from "./auth/crypto";
import { createCarouselCampaign, createPlanACampaign, handleMcpRequest } from "./mcp/server";
import { controlAdCampaign, createAdCampaign, saveAdAccount } from "./ads/engine";
import { processInboundEngagement, upsertAutoReplyRule } from "./autoreply/engine";
import { handleMetaWebhookEvent, verifyMetaSignature } from "./autoreply/metaFollowGate";
import { auditSeoForPlatform, PlatformEnum } from "./seo/validators";
import { dispatchDueJobs } from "./scheduler/dispatcher";
import type { Env, Platform } from "./types";

const SESSION_COOKIE = "stibe_social_session";
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB

export const app = new Hono<{ Bindings: Env }>();

// Security headers on every response
app.use("*", async (c, next) => {
  await next();
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; img-src 'self' https: data:; media-src 'self' https:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'"
  );
});

// Origin / CSRF guard on mutating /api/* routes (except login)
app.use("/api/*", async (c, next) => {
  const method = c.req.method;
  if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
    const origin = c.req.header("Origin");
    const allowed = c.env.APP_ORIGIN;
    if (origin && origin !== allowed && !origin.startsWith("http://localhost:") && !origin.startsWith("http://127.0.0.1:")) {
      return c.json({ error: "Forbidden origin" }, 403);
    }
  }
  await next();
});

// Health endpoint (non-sensitive)
app.get("/health", (c) => c.json({ status: "ok", service: "stibe-social-studio", timestamp: new Date().toISOString() }));

// Admin auth endpoints
app.post("/api/auth/login", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ password: z.string().min(4).max(128) }).safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid credentials format" }, 400);

  const ok = await verifyPassword(parsed.data.password, c.env.ADMIN_PASSWORD_HASH);
  if (!ok) return c.json({ error: "Invalid password" }, 401);

  const token = await signSessionToken("stibe-admin", c.env.SESSION_SECRET);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: c.req.url.startsWith("https://"),
    sameSite: "Lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return c.json({ ok: true, user: "stibe-admin" });
});

app.post("/api/auth/logout", (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

app.get("/api/auth/me", async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json({ authenticated: false }, 401);
  const session = await verifySessionToken(token, c.env.SESSION_SECRET);
  if (!session) return c.json({ authenticated: false }, 401);
  return c.json({ authenticated: true, user: session.sub });
});

// Protect all other /api/* routes with signed session cookie OR Bearer MCP token
app.use("/api/*", async (c, next) => {
  if (c.req.path.startsWith("/api/auth/") || c.req.path === "/api/webhooks/meta") return next();

  const authHeader = c.req.header("Authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const provided = authHeader.slice(7).trim();
    if (await timingSafeEqualStr(provided, c.env.MCP_API_KEY)) {
      return next();
    }
    return c.json({ error: "Invalid API token" }, 401);
  }

  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return c.json({ error: "Unauthorized" }, 401);
  const session = await verifySessionToken(token, c.env.SESSION_SECRET);
  if (!session) return c.json({ error: "Session expired" }, 401);
  return next();
});

// Upload MP4 / PNG / JPEG directly to Cloudflare R2 (stibe-media) with magic-byte check
app.post("/api/media/upload", async (c) => {
  const filename = (c.req.header("X-File-Name") ?? "reel.mp4").replace(/[^A-Za-z0-9._-]/g, "_");
  const kindHeader = c.req.header("X-Media-Kind") ?? "video";
  const kindParsed = z.enum(["video", "thumb_9x16", "thumb_1x1"]).safeParse(kindHeader);
  if (!kindParsed.success) return c.json({ error: "Invalid X-Media-Kind" }, 400);

  const contentLength = Number(c.req.header("Content-Length") ?? "0");
  if (contentLength > MAX_UPLOAD_BYTES) return c.json({ error: "File exceeds 100MB limit" }, 413);

  const buf = new Uint8Array(await c.req.arrayBuffer());
  if (buf.byteLength === 0 || buf.byteLength > MAX_UPLOAD_BYTES) {
    return c.json({ error: "Invalid file size" }, 400);
  }

  const detectedMime = detectMagicMediaType(buf.subarray(0, 16));
  if (!detectedMime) {
    return c.json({ error: "Unsupported file format. Only MP4, PNG, and JPEG are allowed." }, 415);
  }

  const id = crypto.randomUUID();
  const r2Key = `social-studio/${new Date().toISOString().slice(0, 10)}/${id}-${filename}`;
  await c.env.MEDIA.put(r2Key, buf, {
    httpMetadata: {
      contentType: detectedMime,
      cacheControl: "public, max-age=31536000, immutable",
    },
  });

  const publicUrl = `${c.env.R2_PUBLIC_BASE_URL.replace(/\/$/, "")}/${r2Key}`;
  await c.env.DB.prepare(
    "INSERT INTO media_assets (id, filename, r2_key, public_url, mime_type, size_bytes, kind) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(id, filename, r2Key, publicUrl, detectedMime, buf.byteLength, kindParsed.data)
    .run();

  return c.json({ id, filename, r2Key, publicUrl, mimeType: detectedMime, sizeBytes: buf.byteLength, kind: kindParsed.data }, 201);
});

app.get("/api/media", async (c) => {
  const res = await c.env.DB.prepare(
    "SELECT id, filename, public_url, mime_type, size_bytes, kind, created_at FROM media_assets ORDER BY created_at DESC LIMIT 40"
  ).all();
  return c.json({ assets: res.results ?? [] });
});

app.post("/api/seo/audit", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({ platform: PlatformEnum, caption: z.string(), title: z.string().optional() })
    .safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid payload" }, 400);
  return c.json(auditSeoForPlatform(parsed.data.platform, parsed.data.caption, parsed.data.title));
});

app.get("/api/campaigns", async (c) => {
  const [campaignsRes, jobsRes] = await Promise.all([
    c.env.DB.prepare(
      "SELECT id, title, video_url, thumb_url, status, created_by, created_at FROM campaigns ORDER BY created_at DESC LIMIT 30"
    ).all(),
    c.env.DB.prepare(
      "SELECT id, campaign_id, platform, scheduled_at_utc, status, payload_json, external_post_url, error_message, attempts, updated_at FROM publish_jobs ORDER BY scheduled_at_utc ASC LIMIT 120"
    ).all(),
  ]);
  return c.json({ campaigns: campaignsRes.results ?? [], jobs: jobsRes.results ?? [] });
});

app.post("/api/campaigns/plan-a", async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    const created = await createPlanACampaign(c.env, body, "web-studio");
    return c.json(created, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Validation failed" }, 400);
  }
});

app.post("/api/campaigns/carousel", async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    const created = await createCarouselCampaign(c.env, body, "web-studio");
    return c.json(created, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Validation failed" }, 400);
  }
});

app.post("/api/campaigns/single", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      platform: PlatformEnum,
      postType: z.enum(["reel", "carousel", "image"]).default("reel"),
      title: z.string().min(3).max(200),
      caption: z.string().min(10).max(4000),
      videoUrl: z.string().url().optional().nullable(),
      thumbUrl: z.string().url().optional().nullable(),
      mediaUrls: z.array(z.string().url()).optional(),
      submittedUrl: z.string().url().optional().nullable(),
      scheduledAtUtc: z.string().datetime(),
    })
    .refine(
      (d) => Boolean(d.videoUrl || d.thumbUrl || (d.mediaUrls && d.mediaUrls.length > 0)),
      { message: "Provide videoUrl, thumbUrl, or at least one mediaUrls item." }
    )
    .safeParse(body);
  if (!parsed.success) {
    return c.json({ error: parsed.error.message }, 400);
  }
  const d = parsed.data;
  const campaignId = crypto.randomUUID();
  const jobId = crypto.randomUUID();
  const primaryMediaUrl = d.videoUrl ?? d.thumbUrl ?? d.mediaUrls?.[0] ?? "";
  const payload = {
    postType: d.postType,
    title: d.title,
    caption: d.caption,
    hashtags: Array.from(new Set(d.caption.match(/#[A-Za-z0-9_]+/g) ?? [])),
    videoUrl: primaryMediaUrl,
    mediaUrls: d.mediaUrls ?? [],
    thumbUrl: d.thumbUrl ?? (d.postType === "image" ? primaryMediaUrl : null),
    submittedUrl: d.submittedUrl ?? null,
  };
  await c.env.DB.batch([
    c.env.DB.prepare(
      `INSERT INTO campaigns (id, title, video_asset_id, thumb_asset_id, video_url, thumb_url, status, created_by)
       VALUES (?, ?, NULL, NULL, ?, ?, 'scheduled', 'web-studio')`
    ).bind(campaignId, d.title, primaryMediaUrl, payload.thumbUrl),
    c.env.DB.prepare(
      `INSERT INTO publish_jobs (id, campaign_id, platform, scheduled_at_utc, status, idempotency_key, payload_json, depends_on_job_id)
       VALUES (?, ?, ?, ?, 'scheduled', ?, ?, NULL)`
    ).bind(jobId, campaignId, d.platform, d.scheduledAtUtc, `${campaignId}:${d.platform}`, JSON.stringify(payload)),
  ]);
  return c.json({
    campaignId,
    jobId,
    platform: d.platform,
    scheduledAtUtc: d.scheduledAtUtc,
    seoAudit: auditSeoForPlatform(d.platform, d.caption, d.title),
  }, 201);
});

app.post("/api/jobs/:id/cancel", async (c) => {
  const id = c.req.param("id");
  const res = await c.env.DB.prepare(
    "UPDATE publish_jobs SET status = 'cancelled', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'scheduled'"
  )
    .bind(id)
    .run();
  return c.json({ updated: res.meta.changes ?? 0 });
});

app.post("/api/jobs/:id/retry", async (c) => {
  const id = c.req.param("id");
  const res = await c.env.DB.prepare(
    "UPDATE publish_jobs SET status = 'scheduled', error_message = NULL, scheduled_at_utc = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'failed'"
  )
    .bind(id)
    .run();
  return c.json({ updated: res.meta.changes ?? 0 });
});

app.post("/api/dispatch/run", async (c) => {
  const summary = await dispatchDueJobs(c.env);
  return c.json(summary);
});

app.get("/api/channels", async (c) => {
  const res = await c.env.DB.prepare(
    "SELECT platform, display_name, target_id, mode, is_active, updated_at FROM channel_configs ORDER BY platform ASC"
  ).all();
  return c.json({ channels: res.results ?? [] });
});

app.post("/api/channels", async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = z
    .object({
      platform: PlatformEnum,
      displayName: z.string().min(2).max(120),
      targetId: z.string().min(1).max(120),
      webhookUrl: z.string().url().optional(),
      carouselWebhookUrl: z.string().url().optional(),
      clientId: z.string().min(8).optional(),
      clientSecret: z.string().min(8).optional(),
      apiKey: z.string().min(8).optional(),
      apiSecret: z.string().min(8).optional(),
      accessToken: z.string().min(8).optional(),
      accessTokenSecret: z.string().min(8).optional(),
      metaAccessToken: z.string().min(16).optional(),
      metaAppSecret: z.string().min(8).optional(),
      metaIgAppSecret: z.string().min(8).optional(),
      metaVerifyToken: z.string().min(4).optional(),
      metaIgAccountId: z.string().min(1).max(64).optional(),
    })
    .safeParse(body);
  const isXOAuth2 =
    parsed.success &&
    parsed.data.platform === "x_twitter" &&
    Boolean(parsed.data.clientId && parsed.data.clientSecret);
  const isXOAuth1 =
    parsed.success &&
    parsed.data.platform === "x_twitter" &&
    Boolean(parsed.data.apiKey && parsed.data.apiSecret && parsed.data.accessToken && parsed.data.accessTokenSecret);
  const hasMetaDirect =
    parsed.success &&
    Boolean(
      parsed.data.metaAccessToken ||
        parsed.data.metaAppSecret ||
        parsed.data.metaIgAppSecret ||
        parsed.data.metaVerifyToken ||
        parsed.data.metaIgAccountId
    );
  if (!parsed.success || (!parsed.data.webhookUrl && !parsed.data.carouselWebhookUrl && !isXOAuth2 && !isXOAuth1 && !hasMetaDirect)) {
    return c.json({ error: "Invalid channel configuration" }, 400);
  }

  const existing = await c.env.DB.prepare(
    "SELECT encrypted_config FROM channel_configs WHERE platform = ?"
  )
    .bind(parsed.data.platform as Platform)
    .first<{ encrypted_config: string }>();
  const prev = existing
    ? await decryptJson<Record<string, unknown>>(existing.encrypted_config, c.env.ENCRYPTION_KEY).catch(
        () => ({} as Record<string, unknown>)
      )
    : {};

  const enc = await encryptJson(
    {
      ...prev,
      webhookUrl: parsed.data.webhookUrl ?? prev.webhookUrl,
      carouselWebhookUrl: parsed.data.carouselWebhookUrl ?? prev.carouselWebhookUrl,
      clientId: parsed.data.clientId ?? prev.clientId,
      clientSecret: parsed.data.clientSecret ?? prev.clientSecret,
      apiKey: parsed.data.apiKey ?? prev.apiKey,
      apiSecret: parsed.data.apiSecret ?? prev.apiSecret,
      accessToken: parsed.data.accessToken ?? prev.accessToken,
      accessTokenSecret: parsed.data.accessTokenSecret ?? prev.accessTokenSecret,
      metaAccessToken: parsed.data.metaAccessToken ?? prev.metaAccessToken,
      metaAppSecret: parsed.data.metaAppSecret ?? prev.metaAppSecret,
      metaIgAppSecret: parsed.data.metaIgAppSecret ?? prev.metaIgAppSecret,
      metaVerifyToken: parsed.data.metaVerifyToken ?? prev.metaVerifyToken,
      metaIgAccountId: parsed.data.metaIgAccountId ?? prev.metaIgAccountId,
    },
    c.env.ENCRYPTION_KEY
  );
  const mode = isXOAuth2 || isXOAuth1 ? "direct_oauth" : "zapier_webhook";
  await c.env.DB.prepare(
    `INSERT INTO channel_configs (platform, display_name, target_id, mode, encrypted_config, is_active, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(platform) DO UPDATE SET
       display_name = excluded.display_name,
       target_id = excluded.target_id,
       mode = excluded.mode,
       encrypted_config = excluded.encrypted_config,
       is_active = 1,
       updated_at = excluded.updated_at`
  )
    .bind(parsed.data.platform as Platform, parsed.data.displayName, parsed.data.targetId, mode, enc)
    .run();
  return c.json({ ok: true, platform: parsed.data.platform, mode });
});

// X (Twitter) OAuth 2.0 PKCE start & callback
app.get("/api/x/oauth/start", async (c) => {
  const ch = await c.env.DB.prepare("SELECT encrypted_config FROM channel_configs WHERE platform = 'x_twitter'")
    .first<{ encrypted_config: string }>();
  if (!ch) return c.text("Save X OAuth 2.0 Client ID & Secret in Channels first.", 400);
  const cfg = await decryptJson<{ clientId?: string }>(ch.encrypted_config, c.env.ENCRYPTION_KEY);
  if (!cfg.clientId) return c.text("Missing X OAuth 2.0 Client ID.", 400);

  const verifierBytes = crypto.getRandomValues(new Uint8Array(32));
  const codeVerifier = btoa(String.fromCharCode(...verifierBytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  const state = crypto.randomUUID();
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));
  const codeChallenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  const pkceToken = await encryptJson({ codeVerifier, state }, c.env.ENCRYPTION_KEY);
  setCookie(c, "stibe_x_pkce", pkceToken, {
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge: 600,
  });

  const redirectUri = `${c.env.APP_ORIGIN.replace(/\/$/, "")}/api/x/oauth/callback`;
  const params = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    scope: "tweet.read tweet.write users.read media.write offline.access",
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
  });
  return c.redirect(`https://x.com/i/oauth2/authorize?${params.toString()}`);
});

app.get("/api/x/oauth/callback", async (c) => {
  const code = c.req.query("code");
  const state = c.req.query("state");
  const pkceCookie = getCookie(c, "stibe_x_pkce");
  if (!code || !state || !pkceCookie) return c.text("Missing OAuth callback state or code.", 400);

  const pkce = await decryptJson<{ codeVerifier: string; state: string }>(pkceCookie, c.env.ENCRYPTION_KEY).catch(
    () => null
  );
  if (!pkce || pkce.state !== state) return c.text("Invalid OAuth state.", 403);
  deleteCookie(c, "stibe_x_pkce", { path: "/" });

  const ch = await c.env.DB.prepare("SELECT encrypted_config FROM channel_configs WHERE platform = 'x_twitter'")
    .first<{ encrypted_config: string }>();
  if (!ch) return c.text("X channel config not found.", 404);
  const cfg = await decryptJson<{ clientId?: string; clientSecret?: string }>(ch.encrypted_config, c.env.ENCRYPTION_KEY);
  if (!cfg.clientId || !cfg.clientSecret) return c.text("Missing X Client ID/Secret.", 400);

  const redirectUri = `${c.env.APP_ORIGIN.replace(/\/$/, "")}/api/x/oauth/callback`;
  const tokenResp = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${btoa(`${cfg.clientId}:${cfg.clientSecret}`)}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      code,
      grant_type: "authorization_code",
      client_id: cfg.clientId,
      redirect_uri: redirectUri,
      code_verifier: pkce.codeVerifier,
    }).toString(),
  });
  const tokenText = await tokenResp.text();
  if (!tokenResp.ok) return c.text(`X Token Exchange failed: ${tokenText.slice(0, 300)}`, 502);

  const tok = JSON.parse(tokenText) as { access_token: string; refresh_token?: string; expires_in?: number };
  const enc = await encryptJson(
    {
      ...cfg,
      accessToken: tok.access_token,
      refreshToken: tok.refresh_token,
      expiresAt: Date.now() + (tok.expires_in ?? 7200) * 1000,
    },
    c.env.ENCRYPTION_KEY
  );
  await c.env.DB.prepare(
    "UPDATE channel_configs SET encrypted_config = ?, is_active = 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE platform = 'x_twitter'"
  )
    .bind(enc)
    .run();

  return c.redirect(`${c.env.APP_ORIGIN.replace(/\/$/, "")}/?x_connected=1`);
});

app.get("/api/logs", async (c) => {
  const res = await c.env.DB.prepare(
    "SELECT id, job_id, level, message, response_snippet, created_at FROM publish_logs ORDER BY created_at DESC LIMIT 50"
  ).all();
  return c.json({ logs: res.results ?? [] });
});

// ================= PHASE 2: AUTO-REPLY, LEADS & ADS CONTROL =================

app.get("/api/autoreply/rules", async (c) => {
  const res = await c.env.DB.prepare(
    "SELECT id, name, platform, trigger_keywords, public_reply_template, dm_reply_template, require_follow, follow_account_url, follow_prompt_template, guide_url, repo_url, is_active, hits_count, updated_at FROM auto_reply_rules ORDER BY created_at DESC LIMIT 50"
  ).all();
  return c.json({ rules: res.results ?? [] });
});

app.post("/api/autoreply/rules", async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    const saved = await upsertAutoReplyRule(c.env, body);
    return c.json(saved, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Invalid rule" }, 400);
  }
});

app.post("/api/autoreply/rules/:id/toggle", async (c) => {
  const id = c.req.param("id");
  const res = await c.env.DB.prepare(
    "UPDATE auto_reply_rules SET is_active = CASE WHEN is_active = 1 THEN 0 ELSE 1 END, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
  )
    .bind(id)
    .run();
  return c.json({ updated: res.meta.changes ?? 0 });
});

app.post("/api/autoreply/simulate", async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    const result = await processInboundEngagement(c.env, { ...(body ?? {}), dryRun: true });
    return c.json(result);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Simulation failed" }, 400);
  }
});

// Direct Meta / Instagram Graph API Webhook (Comments + Follow-Gated DM Postbacks)
app.get("/api/webhooks/meta", async (c) => {
  const mode = c.req.query("hub.mode");
  const token = c.req.query("hub.verify_token") ?? "";
  const challenge = c.req.query("hub.challenge") ?? "";
  const ch = await c.env.DB.prepare("SELECT encrypted_config FROM channel_configs WHERE platform = 'instagram_reels'")
    .first<{ encrypted_config: string }>()
    .catch(() => null);
  const cfg = ch
    ? await decryptJson<{ metaVerifyToken?: string }>(ch.encrypted_config, c.env.ENCRYPTION_KEY).catch(
        () => ({} as { metaVerifyToken?: string })
      )
    : {};
  const expectedToken = cfg.metaVerifyToken || c.env.MCP_API_KEY;
  if (mode === "subscribe" && (await timingSafeEqualStr(token, expectedToken))) {
    return c.text(challenge, 200);
  }
  return c.text("Forbidden", 403);
});

app.post("/api/webhooks/meta", async (c) => {
  const rawBody = await c.req.text();
  const ch = await c.env.DB.prepare("SELECT encrypted_config FROM channel_configs WHERE platform = 'instagram_reels'")
    .first<{ encrypted_config: string }>()
    .catch(() => null);
  const cfg = ch
    ? await decryptJson<{ metaAppSecret?: string; metaIgAppSecret?: string }>(
        ch.encrypted_config,
        c.env.ENCRYPTION_KEY
      ).catch(() => ({} as { metaAppSecret?: string; metaIgAppSecret?: string }))
    : {};
  const secrets = [cfg.metaIgAppSecret, cfg.metaAppSecret].filter((s): s is string => Boolean(s));
  if (secrets.length > 0) {
    const valid = await verifyMetaSignature(rawBody, c.req.header("X-Hub-Signature-256"), secrets);
    if (!valid) {
      console.warn(JSON.stringify({ event: "meta_webhook_invalid_signature" }));
      return c.json({ error: "Invalid Meta signature" }, 403);
    }
  }
  const parsed = JSON.parse(rawBody || "{}") as Parameters<typeof handleMetaWebhookEvent>[1];
  const result = await handleMetaWebhookEvent(c.env, parsed);
  console.log(
    JSON.stringify({
      event: "meta_webhook_processed",
      object: parsed.object ?? "unknown",
      entries: parsed.entry?.length ?? 0,
      processed: result.processed,
      actions: result.actions,
    })
  );
  return c.json({ ok: true, ...result }, 200);
});

// Inbound webhook for Zapier New Comment / Lead Ads (authenticated via Bearer MCP_API_KEY)
app.post("/api/webhooks/inbound", async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    const result = await processInboundEngagement(c.env, { ...(body ?? {}), dryRun: false });
    return c.json(result, 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Inbound processing failed" }, 400);
  }
});

// Polled by Zapier Schedule + Instagram API Request: finds next unreplied comment across latest 5 posts
app.post("/api/autoreply/instagram-poll", async (c) => {
  const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!raw) return c.json({ hasReply: false, reason: "empty_body" }, 200);

  let mediaList: Array<{
    id?: string;
    comments?: {
      data?: Array<{
        id?: string;
        text?: string;
        username?: string;
        replies?: { data?: Array<{ username?: string }> };
      }>;
    };
  }> = [];

  try {
    let parsed: unknown = raw.rawBody ?? raw.body ?? raw;
    if (typeof parsed === "string") parsed = JSON.parse(parsed);
    if (Array.isArray(parsed)) {
      mediaList = parsed as typeof mediaList;
    } else if (parsed && typeof parsed === "object" && Array.isArray((parsed as { data?: unknown }).data)) {
      mediaList = (parsed as { data: typeof mediaList }).data;
    }
  } catch {
    return c.json({ hasReply: false, reason: "parse_error" }, 200);
  }

  const rule = await c.env.DB.prepare(
    "SELECT id, public_reply_template FROM auto_reply_rules WHERE is_active = 1 AND (platform = 'all' OR platform = 'instagram') ORDER BY updated_at DESC LIMIT 1"
  ).first<{ id: string; public_reply_template: string }>();
  if (!rule) return c.json({ hasReply: false, reason: "no_active_rule" }, 200);

  const ownUser = String(raw.ownUsername ?? "").trim().toLowerCase();
  for (const media of mediaList) {
    const comments = media.comments?.data ?? [];
    for (const cm of comments) {
      if (!cm.id || !cm.username) continue;
      if (ownUser && cm.username.toLowerCase() === ownUser) continue;
      const alreadyRepliedOnIg = ownUser
        ? (cm.replies?.data ?? []).some((r) => (r.username ?? "").toLowerCase() === ownUser)
        : (cm.replies?.data ?? []).length > 0;
      if (alreadyRepliedOnIg) continue;

      const leadId = `ig_cm_${cm.id}`;
      const seen = await c.env.DB.prepare("SELECT id FROM leads WHERE id = ? LIMIT 1")
        .bind(leadId)
        .first<{ id: string }>();
      if (seen) continue;

      await c.env.DB.batch([
        c.env.DB.prepare(
          `INSERT OR IGNORE INTO leads (id, source_platform, external_user_handle, message_text, matched_rule_id, auto_reply_sent, temperature, status)
           VALUES (?, 'instagram', ?, ?, ?, 1, 'warm', 'new')`
        ).bind(leadId, cm.username, (cm.text ?? "").slice(0, 500), rule.id),
        c.env.DB.prepare(
          "UPDATE auto_reply_rules SET hits_count = hits_count + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
        ).bind(rule.id),
      ]);

      return c.json({
        hasReply: true,
        commentId: cm.id,
        username: cm.username,
        replyText: rule.public_reply_template,
      });
    }
  }

  return c.json({ hasReply: false, reason: "all_replied" }, 200);
});

app.get("/api/leads", async (c) => {
  const res = await c.env.DB.prepare(
    "SELECT id, source_platform, external_user_handle, full_name, contact_info, message_text, matched_rule_id, auto_reply_sent, dm_sent, follow_verified, dm_stage, temperature, status, created_at FROM leads ORDER BY created_at DESC LIMIT 80"
  ).all();
  return c.json({ leads: res.results ?? [] });
});

app.patch("/api/leads/:id", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  const parsed = z.object({ status: z.enum(["new", "contacted", "qualified", "won", "archived"]) }).safeParse(body);
  if (!parsed.success) return c.json({ error: "Invalid lead status" }, 400);
  const res = await c.env.DB.prepare(
    "UPDATE leads SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
  )
    .bind(parsed.data.status, id)
    .run();
  return c.json({ updated: res.meta.changes ?? 0, status: parsed.data.status });
});

app.get("/api/ads/accounts", async (c) => {
  const res = await c.env.DB.prepare(
    "SELECT provider, account_name, external_account_id, currency, mode, is_active, updated_at FROM ad_accounts ORDER BY provider ASC"
  ).all();
  return c.json({ accounts: res.results ?? [] });
});

app.post("/api/ads/accounts", async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    return c.json(await saveAdAccount(c.env, body), 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Invalid ad account" }, 400);
  }
});

app.get("/api/ads/campaigns", async (c) => {
  const res = await c.env.DB.prepare(
    "SELECT id, provider, name, objective, status, daily_budget_inr, total_spend_inr, impressions, clicks, leads_count, target_url, auto_pause_cpa_inr, created_at, updated_at FROM ad_campaigns ORDER BY created_at DESC LIMIT 50"
  ).all();
  return c.json({ campaigns: res.results ?? [] });
});

app.post("/api/ads/campaigns", async (c) => {
  const body = await c.req.json().catch(() => null);
  try {
    return c.json(await createAdCampaign(c.env, body, "web-studio"), 201);
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Invalid ad campaign" }, 400);
  }
});

app.post("/api/ads/campaigns/:id/action", async (c) => {
  const id = c.req.param("id");
  const body = await c.req.json().catch(() => null);
  try {
    return c.json(await controlAdCampaign(c.env, id, body));
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : "Ad control failed" }, 400);
  }
});

// Remote MCP Server Endpoint (Streamable HTTP JSON-RPC 2.0) for Antigravity
app.post("/mcp", async (c) => {
  const auth = c.req.header("Authorization");
  if (!auth?.startsWith("Bearer ")) {
    return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Missing Bearer token" } }, 401);
  }
  const token = auth.slice(7).trim();
  if (!(await timingSafeEqualStr(token, c.env.MCP_API_KEY))) {
    return c.json({ jsonrpc: "2.0", id: null, error: { code: -32001, message: "Invalid Bearer token" } }, 401);
  }

  const body = await c.req.json().catch(() => null);
  if (!body || body.jsonrpc !== "2.0") {
    return c.json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" } }, 400);
  }

  const response = await handleMcpRequest(c.env, body);
  return c.json(response);
});

// Static assets fallback for SPA
app.all("*", async (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text("Not Found", 404);
});

export default {
  fetch: app.fetch,
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(
      dispatchDueJobs(env).then((summary) => {
        console.log(JSON.stringify({ event: "cron_dispatch", ...summary }));
      })
    );
  },
};
