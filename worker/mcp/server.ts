import { z } from "zod";
import { decryptJson, encryptJson } from "../auth/crypto";
import { upsertAutoReplyRule } from "../autoreply/engine";
import { createAdCampaign, controlAdCampaign } from "../ads/engine";
import {
  auditSeoForPlatform,
  CarouselScheduleSchema,
  extractHashtags,
  PlanAScheduleSchema,
  PlatformEnum,
} from "../seo/validators";
import { dispatchDueJobs } from "../scheduler/dispatcher";
import type { Env, Platform, PublishPayload } from "../types";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const MCP_TOOLS = [
  {
    name: "list_campaigns",
    description: "List scheduled, published, or failed Stibe Social Studio campaigns and their platform jobs.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "number", description: "Max campaigns to return (1-50, default 10)" },
      },
    },
  },
  {
    name: "schedule_plan_a_campaign",
    description:
      "Schedule a 4-platform Plan A reel campaign (YouTube Shorts first, then Instagram Reels + Facebook Pages + LinkedIn with chained YT URL) and return SEO audit scores.",
    inputSchema: {
      type: "object",
      required: [
        "title",
        "videoUrl",
        "youtubeScheduledAtUtc",
        "socialScheduledAtUtc",
        "youtube",
        "instagram",
        "facebook",
        "linkedin",
      ],
      properties: {
        title: { type: "string" },
        videoUrl: { type: "string" },
        thumbUrl: { type: "string" },
        youtubeScheduledAtUtc: { type: "string", description: "ISO-8601 UTC time for YouTube Shorts (e.g. 6:00 PM IST)" },
        socialScheduledAtUtc: { type: "string", description: "ISO-8601 UTC time for IG/FB/LinkedIn (e.g. 7:30 PM IST)" },
        youtube: { type: "object" },
        instagram: { type: "object" },
        facebook: { type: "object" },
        linkedin: { type: "object" },
      },
    },
  },
  {
    name: "schedule_carousel_campaign",
    description:
      "Schedule a multi-image carousel campaign across Instagram, Facebook Pages, and LinkedIn via Cloudflare Cron + Zapier.",
    inputSchema: {
      type: "object",
      required: ["title", "mediaUrls", "scheduledAtUtc", "instagram", "facebook", "linkedin"],
      properties: {
        title: { type: "string" },
        mediaUrls: { type: "array", items: { type: "string" } },
        scheduledAtUtc: { type: "string", description: "ISO-8601 UTC timestamp" },
        instagram: { type: "object" },
        facebook: { type: "object" },
        linkedin: { type: "object" },
      },
    },
  },
  {
    name: "reschedule_or_cancel_job",
    description: "Reschedule a pending publish job to a new UTC timestamp or cancel it before it runs.",
    inputSchema: {
      type: "object",
      required: ["jobId", "action"],
      properties: {
        jobId: { type: "string" },
        action: { type: "string", enum: ["reschedule", "cancel"] },
        scheduledAtUtc: { type: "string", description: "Required when action is reschedule (ISO-8601 UTC)" },
      },
    },
  },
  {
    name: "configure_channel_webhook",
    description: "Save an AES-GCM encrypted Zapier Catch Hook URL for youtube_shorts, instagram_reels, facebook_pages, or linkedin.",
    inputSchema: {
      type: "object",
      required: ["platform", "displayName", "targetId", "webhookUrl"],
      properties: {
        platform: { type: "string", enum: ["youtube_shorts", "instagram_reels", "facebook_pages", "linkedin"] },
        displayName: { type: "string" },
        targetId: { type: "string" },
        webhookUrl: { type: "string" },
      },
    },
  },
  {
    name: "get_publish_logs",
    description: "Retrieve recent publish execution logs and error diagnostics.",
    inputSchema: {
      type: "object",
      properties: {
        jobId: { type: "string" },
        limit: { type: "number" },
      },
    },
  },
  {
    name: "trigger_due_jobs_now",
    description: "Manually run the Cloudflare Cron dispatcher for all currently due scheduled jobs.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "upsert_auto_reply_rule",
    description: "Create or update an auto-reply rule for inbound comments/DMs.",
    inputSchema: {
      type: "object",
      required: ["name", "triggerKeywords", "publicReplyTemplate"],
      properties: {
        id: { type: "string" },
        name: { type: "string" },
        platform: { type: "string" },
        triggerKeywords: { type: "string" },
        publicReplyTemplate: { type: "string" },
        dmReplyTemplate: { type: "string" },
      },
    },
  },
  {
    name: "list_leads",
    description: "List inbound leads captured by the auto-reply & lead qualification engine.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number" } },
    },
  },
  {
    name: "create_ad_campaign",
    description: "Create an ad boost/promotion campaign across Meta, Google, or LinkedIn.",
    inputSchema: {
      type: "object",
      required: ["name", "platform", "objective", "dailyBudgetInr"],
      properties: {
        name: { type: "string" },
        platform: { type: "string" },
        objective: { type: "string" },
        dailyBudgetInr: { type: "number" },
      },
    },
  },
  {
    name: "control_ad_campaign",
    description: "Pause, resume, or update daily budget of an existing ad campaign.",
    inputSchema: {
      type: "object",
      required: ["id", "action"],
      properties: {
        id: { type: "string" },
        action: { type: "string", enum: ["pause", "resume", "update_budget"] },
        dailyBudgetInr: { type: "number" },
      },
    },
  },
  {
    name: "list_ad_campaigns",
    description: "List active, paused, or draft ad campaigns.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "number" } },
    },
  },
];

export async function createPlanACampaign(
  env: Env,
  rawInput: unknown,
  createdBy: string
) {
  const input = PlanAScheduleSchema.parse(rawInput);
  const campaignId = crypto.randomUUID();
  const ytJobId = crypto.randomUUID();
  const igJobId = crypto.randomUUID();
  const fbJobId = crypto.randomUUID();
  const liJobId = crypto.randomUUID();

  const ytPayload: PublishPayload = {
    title: input.youtube.title,
    caption: input.youtube.description,
    hashtags: extractHashtags(input.youtube.description),
    tags: input.youtube.tags,
    audioLanguage: input.youtube.audioLanguage,
    defaultLanguage: input.youtube.defaultLanguage,
    privacyStatus: input.youtube.privacyStatus,
    videoUrl: input.videoUrl,
    thumbUrl: input.thumbUrl ?? null,
  };
  const igPayload: PublishPayload = {
    caption: input.instagram.caption,
    hashtags: extractHashtags(input.instagram.caption),
    videoUrl: input.videoUrl,
    thumbUrl: input.thumbUrl ?? null,
  };
  const fbPayload: PublishPayload = {
    title: input.facebook.title,
    caption: input.facebook.description,
    hashtags: extractHashtags(input.facebook.description),
    videoUrl: input.videoUrl,
    thumbUrl: input.thumbUrl ?? null,
  };
  const liPayload: PublishPayload = {
    title: input.linkedin.previewTitle,
    caption: input.linkedin.comment,
    hashtags: extractHashtags(input.linkedin.comment),
    videoUrl: input.videoUrl,
    thumbUrl: input.thumbUrl ?? null,
  };

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO campaigns (id, title, video_asset_id, thumb_asset_id, video_url, thumb_url, status, created_by)
       VALUES (?, ?, ?, ?, ?, ?, 'scheduled', ?)`
    ).bind(
      campaignId,
      input.title,
      input.videoAssetId ?? null,
      input.thumbAssetId ?? null,
      input.videoUrl,
      input.thumbUrl ?? null,
      createdBy
    ),
    env.DB.prepare(
      `INSERT INTO publish_jobs (id, campaign_id, platform, scheduled_at_utc, status, idempotency_key, payload_json, depends_on_job_id)
       VALUES (?, ?, 'youtube_shorts', ?, 'scheduled', ?, ?, NULL)`
    ).bind(ytJobId, campaignId, input.youtubeScheduledAtUtc, `${campaignId}:youtube_shorts`, JSON.stringify(ytPayload)),
    env.DB.prepare(
      `INSERT INTO publish_jobs (id, campaign_id, platform, scheduled_at_utc, status, idempotency_key, payload_json, depends_on_job_id)
       VALUES (?, ?, 'instagram_reels', ?, 'scheduled', ?, ?, NULL)`
    ).bind(igJobId, campaignId, input.socialScheduledAtUtc, `${campaignId}:instagram_reels`, JSON.stringify(igPayload)),
    env.DB.prepare(
      `INSERT INTO publish_jobs (id, campaign_id, platform, scheduled_at_utc, status, idempotency_key, payload_json, depends_on_job_id)
       VALUES (?, ?, 'facebook_pages', ?, 'scheduled', ?, ?, NULL)`
    ).bind(fbJobId, campaignId, input.socialScheduledAtUtc, `${campaignId}:facebook_pages`, JSON.stringify(fbPayload)),
    env.DB.prepare(
      `INSERT INTO publish_jobs (id, campaign_id, platform, scheduled_at_utc, status, idempotency_key, payload_json, depends_on_job_id)
       VALUES (?, ?, 'linkedin', ?, 'scheduled', ?, ?, ?)`
    ).bind(liJobId, campaignId, input.socialScheduledAtUtc, `${campaignId}:linkedin`, JSON.stringify(liPayload), ytJobId),
  ]);

  return {
    campaignId,
    jobs: { youtube_shorts: ytJobId, instagram_reels: igJobId, facebook_pages: fbJobId, linkedin: liJobId },
    seoAudit: {
      youtube_shorts: auditSeoForPlatform("youtube_shorts", input.youtube.description, input.youtube.title),
      instagram_reels: auditSeoForPlatform("instagram_reels", input.instagram.caption),
      facebook_pages: auditSeoForPlatform("facebook_pages", input.facebook.description, input.facebook.title),
      linkedin: auditSeoForPlatform("linkedin", input.linkedin.comment, input.linkedin.previewTitle),
    },
  };
}

export async function createCarouselCampaign(
  env: Env,
  rawInput: unknown,
  createdBy: string
) {
  const input = CarouselScheduleSchema.parse(rawInput);
  const campaignId = crypto.randomUUID();
  const igJobId = crypto.randomUUID();
  const fbJobId = crypto.randomUUID();
  const liJobId = crypto.randomUUID();
  const leadImage = input.mediaUrls[0];

  const igPayload: PublishPayload = {
    postType: "carousel",
    caption: input.instagram.caption,
    hashtags: extractHashtags(input.instagram.caption),
    videoUrl: leadImage,
    mediaUrls: input.mediaUrls,
    thumbUrl: leadImage,
  };
  const fbPayload: PublishPayload = {
    postType: "carousel",
    title: input.title,
    caption: input.facebook.description,
    hashtags: extractHashtags(input.facebook.description),
    videoUrl: leadImage,
    mediaUrls: input.mediaUrls,
    thumbUrl: leadImage,
  };
  const liPayload: PublishPayload = {
    postType: "carousel",
    title: input.linkedin.previewTitle,
    caption: input.linkedin.comment,
    hashtags: extractHashtags(input.linkedin.comment),
    videoUrl: leadImage,
    mediaUrls: input.mediaUrls,
    thumbUrl: leadImage,
    submittedUrl: input.linkedin.submittedUrl ?? null,
  };

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO campaigns (id, title, video_asset_id, thumb_asset_id, video_url, thumb_url, status, created_by)
       VALUES (?, ?, NULL, NULL, ?, ?, 'scheduled', ?)`
    ).bind(campaignId, input.title, leadImage, leadImage, createdBy),
    env.DB.prepare(
      `INSERT INTO publish_jobs (id, campaign_id, platform, scheduled_at_utc, status, idempotency_key, payload_json, depends_on_job_id)
       VALUES (?, ?, 'instagram_reels', ?, 'scheduled', ?, ?, NULL)`
    ).bind(igJobId, campaignId, input.scheduledAtUtc, `${campaignId}:instagram_carousel`, JSON.stringify(igPayload)),
    env.DB.prepare(
      `INSERT INTO publish_jobs (id, campaign_id, platform, scheduled_at_utc, status, idempotency_key, payload_json, depends_on_job_id)
       VALUES (?, ?, 'facebook_pages', ?, 'scheduled', ?, ?, NULL)`
    ).bind(fbJobId, campaignId, input.scheduledAtUtc, `${campaignId}:facebook_carousel`, JSON.stringify(fbPayload)),
    env.DB.prepare(
      `INSERT INTO publish_jobs (id, campaign_id, platform, scheduled_at_utc, status, idempotency_key, payload_json, depends_on_job_id)
       VALUES (?, ?, 'linkedin', ?, 'scheduled', ?, ?, NULL)`
    ).bind(liJobId, campaignId, input.scheduledAtUtc, `${campaignId}:linkedin_carousel`, JSON.stringify(liPayload)),
  ]);

  return {
    campaignId,
    jobs: { instagram_reels: igJobId, facebook_pages: fbJobId, linkedin: liJobId },
    seoAudit: {
      instagram_reels: auditSeoForPlatform("instagram_reels", input.instagram.caption),
      facebook_pages: auditSeoForPlatform("facebook_pages", input.facebook.description, input.title),
      linkedin: auditSeoForPlatform("linkedin", input.linkedin.comment, input.linkedin.previewTitle),
    },
  };
}

export async function handleMcpRequest(env: Env, body: JsonRpcRequest): Promise<Record<string, unknown>> {
  const id = body.id ?? null;

  if (body.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "stibe-social-studio", version: "1.0.0" },
      },
    };
  }

  if (body.method === "notifications/initialized" || body.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (body.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
  }

  if (body.method === "tools/call") {
    const params = body.params ?? {};
    const name = String(params.name ?? "");
    const args = (params.arguments ?? {}) as Record<string, unknown>;

    try {
      let data: unknown;

      if (name === "list_campaigns") {
        const limit = Math.min(50, Math.max(1, Number(args.limit ?? 10)));
        const campaigns = await env.DB.prepare(
          "SELECT id, title, video_url, thumb_url, status, created_by, created_at FROM campaigns ORDER BY created_at DESC LIMIT ?"
        )
          .bind(limit)
          .all();
        const jobs = await env.DB.prepare(
          "SELECT id, campaign_id, platform, scheduled_at_utc, status, external_post_url, error_message FROM publish_jobs ORDER BY scheduled_at_utc ASC LIMIT 100"
        ).all();
        data = { campaigns: campaigns.results ?? [], jobs: jobs.results ?? [] };
      } else if (name === "schedule_plan_a_campaign") {
        data = await createPlanACampaign(env, args, "antigravity-mcp");
      } else if (name === "schedule_carousel_campaign") {
        data = await createCarouselCampaign(env, args, "antigravity-mcp");
      } else if (name === "reschedule_or_cancel_job") {
        const schema = z.object({
          jobId: z.string().min(1),
          action: z.enum(["reschedule", "cancel"]),
          scheduledAtUtc: z.string().datetime().optional(),
        });
        const parsed = schema.parse(args);
        if (parsed.action === "cancel") {
          const res = await env.DB.prepare(
            "UPDATE publish_jobs SET status = 'cancelled', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status = 'scheduled'"
          )
            .bind(parsed.jobId)
            .run();
          data = { updated: res.meta.changes ?? 0, status: "cancelled" };
        } else {
          if (!parsed.scheduledAtUtc) throw new Error("scheduledAtUtc is required for reschedule");
          const res = await env.DB.prepare(
            "UPDATE publish_jobs SET scheduled_at_utc = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ? AND status IN ('scheduled', 'failed')"
          )
            .bind(parsed.scheduledAtUtc, parsed.jobId)
            .run();
          data = { updated: res.meta.changes ?? 0, scheduledAtUtc: parsed.scheduledAtUtc };
        }
      } else if (name === "configure_channel_webhook") {
        const schema = z.object({
          platform: PlatformEnum,
          displayName: z.string().min(2).max(120),
          targetId: z.string().min(1).max(120),
          webhookUrl: z.string().url().optional(),
          carouselWebhookUrl: z.string().url().optional(),
        });
        const parsed = schema.parse(args);
        const existing = await env.DB.prepare(
          "SELECT encrypted_config FROM channel_configs WHERE platform = ?"
        )
          .bind(parsed.platform as Platform)
          .first<{ encrypted_config: string }>();
        const prev = existing
          ? await decryptJson<{ webhookUrl?: string; carouselWebhookUrl?: string }>(
              existing.encrypted_config,
              env.ENCRYPTION_KEY
            ).catch(() => ({} as { webhookUrl?: string; carouselWebhookUrl?: string }))
          : {};
        const enc = await encryptJson(
          {
            webhookUrl: parsed.webhookUrl ?? prev.webhookUrl,
            carouselWebhookUrl: parsed.carouselWebhookUrl ?? prev.carouselWebhookUrl,
          },
          env.ENCRYPTION_KEY
        );
        await env.DB.prepare(
          `INSERT INTO channel_configs (platform, display_name, target_id, mode, encrypted_config, is_active, updated_at)
           VALUES (?, ?, ?, 'zapier_webhook', ?, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
           ON CONFLICT(platform) DO UPDATE SET
             display_name = excluded.display_name,
             target_id = excluded.target_id,
             encrypted_config = excluded.encrypted_config,
             is_active = 1,
             updated_at = excluded.updated_at`
        )
          .bind(parsed.platform as Platform, parsed.displayName, parsed.targetId, enc)
          .run();
        data = { ok: true, platform: parsed.platform, displayName: parsed.displayName };
      } else if (name === "get_publish_logs") {
        const limit = Math.min(100, Math.max(1, Number(args.limit ?? 20)));
        const logs = args.jobId
          ? await env.DB.prepare(
              "SELECT id, job_id, level, message, response_snippet, created_at FROM publish_logs WHERE job_id = ? ORDER BY created_at DESC LIMIT ?"
            )
              .bind(String(args.jobId), limit)
              .all()
          : await env.DB.prepare(
              "SELECT id, job_id, level, message, response_snippet, created_at FROM publish_logs ORDER BY created_at DESC LIMIT ?"
            )
              .bind(limit)
              .all();
        data = { logs: logs.results ?? [] };
      } else if (name === "trigger_due_jobs_now") {
        data = await dispatchDueJobs(env);
      } else if (name === "upsert_auto_reply_rule") {
        data = await upsertAutoReplyRule(env, args);
      } else if (name === "list_leads") {
        const limit = Math.min(100, Math.max(1, Number(args.limit ?? 30)));
        const res = await env.DB.prepare(
          "SELECT id, platform, sender_handle, message_text, temperature, status, created_at FROM inbound_leads ORDER BY created_at DESC LIMIT ?"
        )
          .bind(limit)
          .all();
        data = { leads: res.results ?? [] };
      } else if (name === "create_ad_campaign") {
        data = await createAdCampaign(env, args, "antigravity-mcp");
      } else if (name === "control_ad_campaign") {
        data = await controlAdCampaign(env, String(args.id ?? ""), args);
      } else if (name === "list_ad_campaigns") {
        const limit = Math.min(50, Math.max(1, Number(args.limit ?? 20)));
        const res = await env.DB.prepare(
          "SELECT id, name, platform, objective, daily_budget_inr, status, created_at FROM ad_campaigns ORDER BY created_at DESC LIMIT ?"
        )
          .bind(limit)
          .all();
        data = { campaigns: res.results ?? [] };
      } else {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Unknown tool: ${name}` },
        };
      }

      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        },
      };
    }
  }

  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${body.method}` } };
}
