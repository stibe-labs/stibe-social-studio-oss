import { z } from "zod";
import { decryptJson, encryptJson } from "../auth/crypto";
import type { Env } from "../types";

export const AutoReplyRuleSchema = z.object({
  id: z.string().optional(),
  name: z.string().min(2).max(120),
  platform: z.enum(["instagram", "facebook", "youtube", "all"]),
  triggerKeywords: z.string().min(1).max(500),
  publicReplyTemplate: z.string().min(3).max(1000),
  dmReplyTemplate: z.string().max(2000).optional().nullable(),
  actionWebhookUrl: z.string().url().optional().nullable(),
  requireFollow: z.boolean().optional().default(false),
  followAccountUrl: z.string().url().optional().nullable(),
  followPromptTemplate: z.string().max(1000).optional().nullable(),
  guideUrl: z.string().url().optional().nullable(),
  repoUrl: z.string().url().optional().nullable(),
  isActive: z.boolean().default(true),
});

export const InboundEventSchema = z.object({
  platform: z.enum(["instagram", "facebook", "youtube", "linkedin", "google_ads", "meta_ads", "web"]),
  handle: z.string().max(120).optional().nullable(),
  fullName: z.string().max(120).optional().nullable(),
  contactInfo: z.string().max(200).optional().nullable(),
  messageText: z.string().min(1).max(3000),
  commentId: z.string().max(200).optional().nullable(),
  postId: z.string().max(200).optional().nullable(),
  dryRun: z.boolean().optional().default(false),
});

interface RuleRow {
  id: string;
  name: string;
  platform: "instagram" | "facebook" | "youtube" | "all";
  trigger_keywords: string;
  public_reply_template: string;
  dm_reply_template: string | null;
  action_webhook_url_enc: string | null;
  is_active: number;
  hits_count: number;
}

export function classifyLeadTemperature(text: string): "hot" | "warm" | "cold" {
  const lower = text.toLowerCase();
  if (/(system|erp|crm|price|cost|quote|consult|demo|whatsapp|call|app|website|build|വേണം|സിസ്റ്റം|റേറ്റ്|വില)/i.test(lower)) {
    return "hot";
  }
  if (/(info|details|how|help|more|interested|link|മെസ്സേജ്|ഡീറ്റെയിൽ)/i.test(lower)) {
    return "warm";
  }
  return "cold";
}

function renderTemplate(tpl: string, name?: string | null, handle?: string | null): string {
  const display = name?.trim() || (handle ? `@${handle.replace(/^@/, "")}` : "there");
  return tpl
    .replace(/\{\{name\}\}/gi, display)
    .replace(/\{\{handle\}\}/gi, handle ? `@${handle.replace(/^@/, "")}` : display);
}

export async function upsertAutoReplyRule(env: Env, raw: unknown) {
  const input = AutoReplyRuleSchema.parse(raw);
  const id = input.id || crypto.randomUUID();
  const encWebhook = input.actionWebhookUrl
    ? await encryptJson({ webhookUrl: input.actionWebhookUrl }, env.ENCRYPTION_KEY)
    : null;
  const normalizedKeywords = input.triggerKeywords
    .split(",")
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean)
    .join(",");

  await env.DB.prepare(
    `INSERT INTO auto_reply_rules
       (id, name, platform, trigger_keywords, public_reply_template, dm_reply_template, action_webhook_url_enc, require_follow, follow_account_url, follow_prompt_template, guide_url, repo_url, is_active, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(id) DO UPDATE SET
       name = excluded.name,
       platform = excluded.platform,
       trigger_keywords = excluded.trigger_keywords,
       public_reply_template = excluded.public_reply_template,
       dm_reply_template = excluded.dm_reply_template,
       action_webhook_url_enc = COALESCE(excluded.action_webhook_url_enc, auto_reply_rules.action_webhook_url_enc),
       require_follow = excluded.require_follow,
       follow_account_url = excluded.follow_account_url,
       follow_prompt_template = excluded.follow_prompt_template,
       guide_url = excluded.guide_url,
       repo_url = excluded.repo_url,
       is_active = excluded.is_active,
       updated_at = excluded.updated_at`
  )
    .bind(
      id,
      input.name,
      input.platform,
      normalizedKeywords,
      input.publicReplyTemplate,
      input.dmReplyTemplate ?? null,
      encWebhook,
      input.requireFollow ? 1 : 0,
      input.followAccountUrl ?? null,
      input.followPromptTemplate ?? null,
      input.guideUrl ?? null,
      input.repoUrl ?? null,
      input.isActive ? 1 : 0
    )
    .run();

  return { id, name: input.name, platform: input.platform, triggerKeywords: normalizedKeywords };
}

export async function processInboundEngagement(env: Env, raw: unknown) {
  const event = InboundEventSchema.parse(raw);
  const temperature = classifyLeadTemperature(event.messageText);
  const lowerMsg = event.messageText.toLowerCase();

  let matchedRule: RuleRow | null = null;
  if (event.platform === "instagram" || event.platform === "facebook" || event.platform === "youtube") {
    const rulesRes = await env.DB.prepare(
      `SELECT id, name, platform, trigger_keywords, public_reply_template, dm_reply_template, action_webhook_url_enc, is_active, hits_count
       FROM auto_reply_rules
       WHERE is_active = 1 AND (platform = ? OR platform = 'all')`
    )
      .bind(event.platform)
      .all<RuleRow>();

    for (const rule of rulesRes.results ?? []) {
      const keywords = rule.trigger_keywords.split(",").map((k) => k.trim()).filter(Boolean);
      if (keywords.some((kw) => kw === "*" || lowerMsg.includes(kw))) {
        matchedRule = rule;
        break;
      }
    }
  }

  const publicReply = matchedRule
    ? renderTemplate(matchedRule.public_reply_template, event.fullName, event.handle)
    : null;
  const dmReply = matchedRule?.dm_reply_template
    ? renderTemplate(matchedRule.dm_reply_template, event.fullName, event.handle)
    : null;

  let dispatched = false;
  let dispatchError: string | null = null;

  if (!event.dryRun && matchedRule?.action_webhook_url_enc) {
    try {
      const cfg = await decryptJson<{ webhookUrl?: string }>(
        matchedRule.action_webhook_url_enc,
        env.ENCRYPTION_KEY
      );
      if (cfg.webhookUrl) {
        const resp = await fetch(cfg.webhookUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            platform: event.platform,
            commentId: event.commentId ?? "",
            postId: event.postId ?? "",
            handle: event.handle ?? "",
            fullName: event.fullName ?? "",
            incomingMessage: event.messageText,
            publicReply: publicReply ?? "",
            dmReply: dmReply ?? "",
            ruleName: matchedRule.name,
          }),
          signal: AbortSignal.timeout(10_000),
        });
        dispatched = resp.ok;
        if (!resp.ok) dispatchError = `Webhook HTTP ${resp.status}`;
      }
    } catch (err) {
      dispatchError = err instanceof Error ? err.message : String(err);
    }
  }

  if (event.dryRun) {
    return {
      dryRun: true,
      temperature,
      matchedRule: matchedRule ? { id: matchedRule.id, name: matchedRule.name } : null,
      publicReply,
      dmReply,
    };
  }

  const leadId = crypto.randomUUID();
  const batchStmts: D1PreparedStatement[] = [
    env.DB.prepare(
      `INSERT INTO leads
         (id, source_platform, external_user_handle, full_name, contact_info, message_text, matched_rule_id, auto_reply_sent, dm_sent, temperature, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new')`
    ).bind(
      leadId,
      event.platform,
      event.handle ?? null,
      event.fullName ?? null,
      event.contactInfo ?? null,
      event.messageText,
      matchedRule?.id ?? null,
      dispatched && publicReply ? 1 : 0,
      dispatched && dmReply ? 1 : 0,
      temperature
    ),
  ];

  if (matchedRule) {
    batchStmts.push(
      env.DB.prepare(
        "UPDATE auto_reply_rules SET hits_count = hits_count + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
      ).bind(matchedRule.id)
    );
  }

  await env.DB.batch(batchStmts);

  return {
    leadId,
    temperature,
    matchedRule: matchedRule ? { id: matchedRule.id, name: matchedRule.name } : null,
    publicReply,
    dmReply,
    dispatched,
    dispatchError,
  };
}
