import { z } from "zod";
import { decryptJson, encryptJson } from "../auth/crypto";
import type { Env } from "../types";

export const AdProviderEnum = z.enum(["meta_ads", "google_ads", "linkedin_ads"]);

export const AdAccountConfigSchema = z.object({
  provider: AdProviderEnum,
  accountName: z.string().min(2).max(120),
  externalAccountId: z.string().min(2).max(120),
  currency: z.string().default("INR"),
  webhookUrl: z.string().url(),
});

export const CreateAdCampaignSchema = z.object({
  provider: AdProviderEnum,
  name: z.string().min(3).max(160),
  objective: z.enum(["leads", "reel_boost", "traffic", "youtube_promotion", "awareness"]),
  dailyBudgetInr: z.number().min(100).max(500_000),
  targetUrl: z.string().url(),
  sourceCampaignId: z.string().optional().nullable(),
  targeting: z
    .object({
      locations: z.array(z.string()).default(["Kerala, India", "UAE", "Qatar", "Saudi Arabia"]),
      ageRange: z.string().default("24-55"),
      keywords: z.array(z.string()).default(["custom ERP", "business automation", "software company"]),
    })
    .default({}),
  autoPauseCpaInr: z.number().min(50).optional().nullable(),
  launchImmediately: z.boolean().default(false),
});

export const AdControlActionSchema = z.object({
  action: z.enum(["activate", "pause", "resume", "update_budget", "sync_metrics"]),
  dailyBudgetInr: z.number().min(100).max(500_000).optional(),
  totalSpendInr: z.number().min(0).optional(),
  impressions: z.number().int().min(0).optional(),
  clicks: z.number().int().min(0).optional(),
  leadsCount: z.number().int().min(0).optional(),
});

async function dispatchAdWebhook(
  env: Env,
  provider: "meta_ads" | "google_ads" | "linkedin_ads",
  eventType: string,
  payload: Record<string, unknown>
): Promise<{ dispatched: boolean; detail: string }> {
  const acct = await env.DB.prepare(
    "SELECT account_name, external_account_id, encrypted_credentials, is_active FROM ad_accounts WHERE provider = ?"
  )
    .bind(provider)
    .first<{ account_name: string; external_account_id: string; encrypted_credentials: string; is_active: number }>();

  if (!acct || !acct.is_active) {
    return { dispatched: false, detail: `No active ${provider} ad account webhook configured (saved in D1).` };
  }

  try {
    const creds = await decryptJson<{ webhookUrl?: string }>(acct.encrypted_credentials, env.ENCRYPTION_KEY);
    if (!creds.webhookUrl) return { dispatched: false, detail: "Missing ad webhook URL" };
    const resp = await fetch(creds.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        accountName: acct.account_name,
        externalAccountId: acct.external_account_id,
        eventType,
        ...payload,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    const text = await resp.text();
    return { dispatched: resp.ok, detail: resp.ok ? "Dispatched to ad platform webhook" : `HTTP ${resp.status}: ${text.slice(0, 200)}` };
  } catch (err) {
    return { dispatched: false, detail: err instanceof Error ? err.message : String(err) };
  }
}

export async function saveAdAccount(env: Env, raw: unknown) {
  const input = AdAccountConfigSchema.parse(raw);
  const enc = await encryptJson({ webhookUrl: input.webhookUrl }, env.ENCRYPTION_KEY);
  await env.DB.prepare(
    `INSERT INTO ad_accounts (provider, account_name, external_account_id, currency, mode, encrypted_credentials, is_active, updated_at)
     VALUES (?, ?, ?, ?, 'zapier_webhook', ?, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(provider) DO UPDATE SET
       account_name = excluded.account_name,
       external_account_id = excluded.external_account_id,
       currency = excluded.currency,
       encrypted_credentials = excluded.encrypted_credentials,
       is_active = 1,
       updated_at = excluded.updated_at`
  )
    .bind(input.provider, input.accountName, input.externalAccountId, input.currency, enc)
    .run();
  return { ok: true, provider: input.provider, accountName: input.accountName };
}

export async function createAdCampaign(env: Env, raw: unknown, createdBy: string) {
  const input = CreateAdCampaignSchema.parse(raw);
  const id = crypto.randomUUID();
  const initialStatus = input.launchImmediately ? "active" : "draft";

  await env.DB.prepare(
    `INSERT INTO ad_campaigns
       (id, provider, name, objective, status, daily_budget_inr, target_url, source_campaign_id, targeting_json, auto_pause_cpa_inr, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      input.provider,
      input.name,
      input.objective,
      initialStatus,
      input.dailyBudgetInr,
      input.targetUrl,
      input.sourceCampaignId ?? null,
      JSON.stringify(input.targeting),
      input.autoPauseCpaInr ?? null,
      createdBy
    )
    .run();

  let webhookStatus = { dispatched: false, detail: "Created as draft" };
  if (input.launchImmediately) {
    webhookStatus = await dispatchAdWebhook(env, input.provider, "create_and_launch", {
      adCampaignId: id,
      name: input.name,
      objective: input.objective,
      dailyBudgetInr: input.dailyBudgetInr,
      targetUrl: input.targetUrl,
      targeting: input.targeting,
    });
  }

  return { id, status: initialStatus, provider: input.provider, webhookStatus };
}

export async function controlAdCampaign(env: Env, id: string, raw: unknown) {
  const input = AdControlActionSchema.parse(raw);
  const camp = await env.DB.prepare(
    "SELECT id, provider, name, status, daily_budget_inr, total_spend_inr, leads_count, auto_pause_cpa_inr FROM ad_campaigns WHERE id = ?"
  )
    .bind(id)
    .first<{
      id: string;
      provider: "meta_ads" | "google_ads" | "linkedin_ads";
      name: string;
      status: string;
      daily_budget_inr: number;
      total_spend_inr: number;
      leads_count: number;
      auto_pause_cpa_inr: number | null;
    }>();

  if (!camp) throw new Error("Ad campaign not found");

  if (input.action === "activate" || input.action === "resume") {
    await env.DB.prepare(
      "UPDATE ad_campaigns SET status = 'active', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
    )
      .bind(id)
      .run();
    const webhookStatus = await dispatchAdWebhook(env, camp.provider, input.action, { adCampaignId: id, name: camp.name });
    return { id, status: "active", webhookStatus };
  }

  if (input.action === "pause") {
    await env.DB.prepare(
      "UPDATE ad_campaigns SET status = 'paused', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
    )
      .bind(id)
      .run();
    const webhookStatus = await dispatchAdWebhook(env, camp.provider, "pause", { adCampaignId: id, name: camp.name });
    return { id, status: "paused", webhookStatus };
  }

  if (input.action === "update_budget") {
    if (!input.dailyBudgetInr) throw new Error("dailyBudgetInr is required");
    await env.DB.prepare(
      "UPDATE ad_campaigns SET daily_budget_inr = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
    )
      .bind(input.dailyBudgetInr, id)
      .run();
    const webhookStatus = await dispatchAdWebhook(env, camp.provider, "update_budget", {
      adCampaignId: id,
      dailyBudgetInr: input.dailyBudgetInr,
    });
    return { id, dailyBudgetInr: input.dailyBudgetInr, webhookStatus };
  }

  // sync_metrics + Auto-Pause CPA Guard
  const spend = input.totalSpendInr ?? camp.total_spend_inr;
  const leads = input.leadsCount ?? camp.leads_count;
  const cpa = leads > 0 ? spend / leads : 0;
  const shouldAutoPause = Boolean(camp.auto_pause_cpa_inr && leads > 0 && cpa > camp.auto_pause_cpa_inr && camp.status === "active");
  const nextStatus = shouldAutoPause ? "paused" : camp.status;

  await env.DB.prepare(
    `UPDATE ad_campaigns
     SET total_spend_inr = ?, impressions = COALESCE(?, impressions), clicks = COALESCE(?, clicks), leads_count = ?, status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`
  )
    .bind(spend, input.impressions ?? null, input.clicks ?? null, leads, nextStatus, id)
    .run();

  if (shouldAutoPause) {
    await dispatchAdWebhook(env, camp.provider, "auto_pause_cpa_guard", {
      adCampaignId: id,
      cpaInr: Math.round(cpa),
      thresholdInr: camp.auto_pause_cpa_inr,
    });
  }

  return { id, status: nextStatus, cpaInr: Math.round(cpa), autoPaused: shouldAutoPause };
}
