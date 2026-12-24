import { decryptJson, encryptJson } from "../auth/crypto";
import {
  publishToXTwitter,
  publishToXTwitterOAuth2,
  type XTwitterOAuth1Credentials,
  type XTwitterOAuth2Credentials,
} from "../social/xTwitter";
import type { Env, Platform, PublishPayload } from "../types";

interface ChannelConfigRow {
  platform: Platform;
  display_name: string;
  target_id: string;
  mode: "zapier_webhook" | "direct_oauth";
  encrypted_config: string;
  is_active: number;
}

interface DueJobRow {
  id: string;
  campaign_id: string;
  platform: Platform;
  scheduled_at_utc: string;
  idempotency_key: string;
  payload_json: string;
  depends_on_job_id: string | null;
  attempts: number;
}

export interface DispatchSummary {
  checked: number;
  published: number;
  failed: number;
  skippedWaiting: number;
  results: Array<{ jobId: string; platform: Platform; status: string; detail: string }>;
}

async function appendLog(
  db: D1Database,
  jobId: string,
  level: "info" | "warn" | "error",
  message: string,
  responseSnippet?: string
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO publish_logs (id, job_id, level, message, response_snippet) VALUES (?, ?, ?, ?, ?)"
    )
    .bind(crypto.randomUUID(), jobId, level, message, responseSnippet?.slice(0, 1000) ?? null)
    .run();
}

async function syncCampaignStatus(db: D1Database, campaignId: string): Promise<void> {
  const rows = await db
    .prepare("SELECT status FROM publish_jobs WHERE campaign_id = ?")
    .bind(campaignId)
    .all<{ status: string }>();
  const statuses = (rows.results ?? []).map((r) => r.status);
  if (statuses.length === 0) return;

  let nextStatus = "scheduled";
  if (statuses.every((s) => s === "published")) nextStatus = "completed";
  else if (statuses.every((s) => s === "cancelled")) nextStatus = "cancelled";
  else if (statuses.some((s) => s === "processing")) nextStatus = "publishing";
  else if (statuses.some((s) => s === "failed")) nextStatus = "partial_failed";

  await db
    .prepare("UPDATE campaigns SET status = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?")
    .bind(nextStatus, campaignId)
    .run();
}

/**
 * Resolves the Zapier webhook URL for a given platform and post type.
 */
export function resolveTargetWebhook(
  platform: Platform,
  postType: PublishPayload["postType"],
  cfg: { webhookUrl?: string; carouselWebhookUrl?: string }
): string {
  const isCarousel = postType === "carousel";
  if (isCarousel && (platform === "instagram_reels" || platform === "facebook_pages")) {
    if (!cfg.carouselWebhookUrl) {
      throw new Error(`Missing Zapier carousel webhook URL for ${platform}`);
    }
    return cfg.carouselWebhookUrl;
  }
  if (isCarousel && platform === "linkedin" && cfg.carouselWebhookUrl) {
    return cfg.carouselWebhookUrl;
  }
  if (!cfg.webhookUrl) {
    throw new Error(
      isCarousel ? `Missing Zapier carousel webhook URL for ${platform}` : `Missing Zapier webhook URL for ${platform}`
    );
  }
  return cfg.webhookUrl;
}

/**
 * Resolves the chained/submitted URL for Zapier payloads.
 * Native image and carousel posts omit chainedUrl unless explicitly provided so LinkedIn does not
 * convert 4:5 portrait visuals into a 1.91:1 cropped link-preview card.
 */
export function resolveLinkedInChainedUrl(
  platform: Platform,
  payload: PublishPayload,
  chainedUrl: string | null
): string {
  if (chainedUrl) return chainedUrl;
  if (payload.submittedUrl) return payload.submittedUrl;
  if (platform === "linkedin" && (payload.postType ?? "reel") === "reel") {
    return payload.videoUrl || "";
  }
  return "";
}

export async function dispatchDueJobs(env: Env, nowIso = new Date().toISOString()): Promise<DispatchSummary> {
  const dueRes = await env.DB.prepare(
    `SELECT id, campaign_id, platform, scheduled_at_utc, idempotency_key, payload_json, depends_on_job_id, attempts
     FROM publish_jobs
     WHERE status = 'scheduled' AND scheduled_at_utc <= ?
     ORDER BY scheduled_at_utc ASC
     LIMIT 20`
  )
    .bind(nowIso)
    .all<DueJobRow>();

  const jobs = dueRes.results ?? [];
  const summary: DispatchSummary = {
    checked: jobs.length,
    published: 0,
    failed: 0,
    skippedWaiting: 0,
    results: [],
  };

  for (const job of jobs) {
    let chainedUrl: string | null = null;
    if (job.depends_on_job_id) {
      const dep = await env.DB.prepare(
        "SELECT status, external_post_url FROM publish_jobs WHERE id = ?"
      )
        .bind(job.depends_on_job_id)
        .first<{ status: string; external_post_url: string | null }>();

      if (dep && dep.status === "scheduled") {
        summary.skippedWaiting += 1;
        summary.results.push({
          jobId: job.id,
          platform: job.platform,
          status: "waiting_dependency",
          detail: `Waiting for job ${job.depends_on_job_id}`,
        });
        continue;
      }
      chainedUrl = dep?.external_post_url ?? null;
    }

    // Atomic idempotency lock: only one Cron worker invocation can transition scheduled -> processing
    const lock = await env.DB.prepare(
      `UPDATE publish_jobs
       SET status = 'processing', attempts = attempts + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ? AND status = 'scheduled'`
    )
      .bind(job.id)
      .run();

    if (!lock.meta.changes) continue;

    try {
      const channel = await env.DB.prepare(
        "SELECT platform, display_name, target_id, mode, encrypted_config, is_active FROM channel_configs WHERE platform = ?"
      )
        .bind(job.platform)
        .first<ChannelConfigRow>();

      if (!channel || !channel.is_active) {
        throw new Error(`Channel ${job.platform} is not configured or inactive.`);
      }

      const payload = JSON.parse(job.payload_json) as PublishPayload;
      const finalCaption = chainedUrl
        ? payload.caption.replace(/\[YouTube Short Link\]/gi, chainedUrl)
        : payload.caption;

      const cfg = await decryptJson<{
        webhookUrl?: string;
        carouselWebhookUrl?: string;
        clientId?: string;
        clientSecret?: string;
        accessToken?: string;
        refreshToken?: string;
        expiresAt?: number;
        apiKey?: string;
        apiSecret?: string;
        accessTokenSecret?: string;
      }>(
        channel.encrypted_config,
        env.ENCRYPTION_KEY
      );

      if (channel.mode === "zapier_webhook") {
        const targetWebhook = resolveTargetWebhook(job.platform, payload.postType, cfg);
        const resolvedChainedUrl = resolveLinkedInChainedUrl(job.platform, payload, chainedUrl);
        const resp = await fetch(targetWebhook, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Idempotency-Key": job.idempotency_key,
          },
          body: JSON.stringify({
            jobId: job.id,
            campaignId: job.campaign_id,
            postType: payload.postType ?? "reel",
            platform: job.platform,
            targetId: channel.target_id,
            idempotencyKey: job.idempotency_key,
            title: payload.title ?? "",
            caption: finalCaption,
            hashtags: payload.hashtags ?? [],
            tags: payload.tags ?? [],
            audioLanguage: payload.audioLanguage ?? "ml",
            defaultLanguage: payload.defaultLanguage ?? "en",
            privacyStatus: payload.privacyStatus ?? "public",
            videoUrl: payload.videoUrl,
            mediaUrls: payload.mediaUrls ?? [],
            thumbUrl: payload.thumbUrl ?? "",
            submittedUrl: payload.submittedUrl ?? "",
            chainedUrl: resolvedChainedUrl,
          }),
          signal: AbortSignal.timeout(15_000),
        });

        const text = await resp.text();
        if (!resp.ok) {
          throw new Error(`Webhook HTTP ${resp.status}: ${text.slice(0, 300)}`);
        }

        let externalId: string | null = null;
        let externalUrl: string | null = null;
        try {
          const parsed = JSON.parse(text) as { id?: string; url?: string; request_id?: string };
          externalId = parsed.id ?? parsed.request_id ?? null;
          externalUrl = parsed.url ?? null;
        } catch {
          // non-JSON webhook response is still valid
        }

        await env.DB.prepare(
          `UPDATE publish_jobs
           SET status = 'published', external_post_id = ?, external_post_url = ?, error_message = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`
        )
          .bind(externalId, externalUrl, job.id)
          .run();

        await appendLog(env.DB, job.id, "info", `Dispatched to ${channel.display_name} via Zapier webhook`, text);
        summary.published += 1;
        summary.results.push({ jobId: job.id, platform: job.platform, status: "published", detail: "OK" });
      } else if (job.platform === "x_twitter" && channel.mode === "direct_oauth") {
        const images =
          payload.mediaUrls && payload.mediaUrls.length > 0
            ? payload.mediaUrls
            : payload.thumbUrl
            ? [payload.thumbUrl]
            : [];
        let posted: { id: string; url: string };
        if (cfg.clientId && cfg.clientSecret) {
          const oauth2Creds: XTwitterOAuth2Credentials = {
            clientId: cfg.clientId,
            clientSecret: cfg.clientSecret,
            accessToken: cfg.accessToken,
            refreshToken: cfg.refreshToken,
            expiresAt: cfg.expiresAt,
          };
          const res2 = await publishToXTwitterOAuth2(oauth2Creds, finalCaption, images);
          posted = { id: res2.id, url: res2.url };
          if (res2.updatedCreds.accessToken !== cfg.accessToken) {
            const reEnc = await encryptJson({ ...cfg, ...res2.updatedCreds }, env.ENCRYPTION_KEY);
            await env.DB.prepare("UPDATE channel_configs SET encrypted_config = ? WHERE platform = 'x_twitter'")
              .bind(reEnc)
              .run();
          }
        } else if (cfg.apiKey && cfg.apiSecret && cfg.accessToken && cfg.accessTokenSecret) {
          const xCreds: XTwitterOAuth1Credentials = {
            apiKey: cfg.apiKey,
            apiSecret: cfg.apiSecret,
            accessToken: cfg.accessToken,
            accessTokenSecret: cfg.accessTokenSecret,
          };
          posted = await publishToXTwitter(xCreds, finalCaption);
        } else {
          throw new Error("X (Twitter) OAuth 2.0 not connected yet. Authorize in MCP & Hooks.");
        }
        await env.DB.prepare(
          `UPDATE publish_jobs
           SET status = 'published', external_post_id = ?, external_post_url = ?, error_message = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?`
        )
          .bind(posted.id, posted.url, job.id)
          .run();
        await appendLog(env.DB, job.id, "info", `Published directly to X (Twitter): ${posted.url}`);
        summary.published += 1;
        summary.results.push({ jobId: job.id, platform: job.platform, status: "published", detail: posted.url });
      } else {
        throw new Error(`Direct OAuth mode for ${job.platform} requires native token setup.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await env.DB.prepare(
        `UPDATE publish_jobs
         SET status = 'failed', error_message = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`
      )
        .bind(msg.slice(0, 500), job.id)
        .run();
      await appendLog(env.DB, job.id, "error", msg);
      summary.failed += 1;
      summary.results.push({ jobId: job.id, platform: job.platform, status: "failed", detail: msg });
    }

    await syncCampaignStatus(env.DB, job.campaign_id);
  }

  return summary;
}
