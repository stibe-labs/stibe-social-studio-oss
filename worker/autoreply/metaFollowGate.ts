import { decryptJson, timingSafeEqualStr } from "../auth/crypto";
import type { Env } from "../types";

export interface FollowGateRuleRow {
  id: string;
  name: string;
  platform: string;
  trigger_keywords: string;
  public_reply_template: string;
  dm_reply_template: string | null;
  require_follow: number;
  follow_account_url: string | null;
  follow_prompt_template: string | null;
  guide_url: string | null;
  repo_url: string | null;
  is_active: number;
}

interface MetaWebhookBody {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        id?: string;
        text?: string;
        from?: { id?: string; username?: string };
        media?: { id?: string };
      };
    }>;
    messaging?: Array<{
      sender?: { id?: string };
      recipient?: { id?: string };
      message?: { text?: string; is_echo?: boolean };
      postback?: { title?: string; payload?: string };
    }>;
  }>;
}

export async function verifyMetaSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  appSecret: string
): Promise<boolean> {
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(appSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, enc.encode(rawBody));
  const expected =
    "sha256=" +
    Array.from(new Uint8Array(sigBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  return timingSafeEqualStr(signatureHeader, expected);
}

export function buildFollowGateButtonPayload(
  recipientId: string,
  text: string,
  followUrl: string,
  ruleId: string,
  verifyLabel = "I Followed ✅ Send Guide"
) {
  return {
    recipient: { id: recipientId },
    message: {
      attachment: {
        type: "template",
        payload: {
          template_type: "button",
          text: text.slice(0, 640),
          buttons: [
            { type: "web_url", url: followUrl, title: "Follow Account ↗" },
            { type: "postback", title: verifyLabel.slice(0, 20), payload: `FOLLOW_VERIFY:${ruleId}` },
          ],
        },
      },
    },
  };
}

export function buildGuideDeliveryButtonPayload(
  recipientId: string,
  text: string,
  repoUrl: string | null,
  guideUrl: string | null
) {
  const buttons: Array<{ type: "web_url"; url: string; title: string }> = [];
  if (repoUrl) buttons.push({ type: "web_url", url: repoUrl, title: "Get GitHub Repo ↗" });
  if (guideUrl) buttons.push({ type: "web_url", url: guideUrl, title: "PDF Setup Guide ↗" });

  if (buttons.length === 0) {
    return { recipient: { id: recipientId }, message: { text: text.slice(0, 1000) } };
  }
  return {
    recipient: { id: recipientId },
    message: {
      attachment: {
        type: "template",
        payload: {
          template_type: "button",
          text: text.slice(0, 640),
          buttons,
        },
      },
    },
  };
}

export async function checkInstagramFollower(
  igUserId: string,
  accessToken: string
): Promise<{ followed: boolean; consentRequired: boolean; username?: string }> {
  try {
    const resp = await fetch(
      `https://graph.instagram.com/v21.0/${encodeURIComponent(igUserId)}?fields=is_user_follow_business,username&access_token=${encodeURIComponent(accessToken)}`,
      { signal: AbortSignal.timeout(5000) }
    );
    const data = (await resp.json().catch(() => ({}))) as {
      is_user_follow_business?: boolean;
      username?: string;
      error?: { message?: string };
    };
    if (!resp.ok) {
      const msg = data.error?.message?.toLowerCase() ?? "";
      return { followed: false, consentRequired: msg.includes("consent") || resp.status === 400 };
    }
    return { followed: Boolean(data.is_user_follow_business), consentRequired: false, username: data.username };
  } catch {
    return { followed: false, consentRequired: true };
  }
}

async function postGraphJson(url: string, accessToken: string, body: Record<string, unknown>): Promise<boolean> {
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  return resp.ok;
}

function renderVars(tpl: string, handle?: string | null): string {
  const name = handle ? `@${handle.replace(/^@/, "")}` : "there";
  return tpl.replace(/\{\{name\}\}/gi, name).replace(/\{\{handle\}\}/gi, name);
}

export async function handleMetaWebhookEvent(
  env: Env,
  body: MetaWebhookBody
): Promise<{ processed: number; actions: string[] }> {
  const actions: string[] = [];
  const ch = await env.DB.prepare(
    "SELECT target_id, encrypted_config FROM channel_configs WHERE platform = 'instagram_reels'"
  ).first<{ target_id: string; encrypted_config: string }>();

  const cfg = ch
    ? await decryptJson<{ metaAccessToken?: string; metaIgAccountId?: string }>(
        ch.encrypted_config,
        env.ENCRYPTION_KEY
      ).catch(() => ({} as { metaAccessToken?: string; metaIgAccountId?: string }))
    : {};

  const accessToken = cfg.metaAccessToken;
  const igAccountId = cfg.metaIgAccountId || ch?.target_id || "me";

  const rulesRes = await env.DB.prepare(
    `SELECT id, name, platform, trigger_keywords, public_reply_template, dm_reply_template,
            require_follow, follow_account_url, follow_prompt_template, guide_url, repo_url, is_active
     FROM auto_reply_rules
     WHERE is_active = 1 AND (platform = 'instagram' OR platform = 'all')
     ORDER BY updated_at DESC`
  ).all<FollowGateRuleRow>();
  const rules = rulesRes.results ?? [];

  for (const entry of body.entry ?? []) {
    for (const change of entry.changes ?? []) {
      if (change.field !== "comments" || !change.value?.id) continue;
      const commentId = change.value.id;
      const text = (change.value.text ?? "").trim();
      const username = change.value.from?.username ?? "";
      const igUserId = change.value.from?.id ?? null;

      const lower = text.toLowerCase();
      const rule = rules.find((r) =>
        r.trigger_keywords
          .split(",")
          .map((k) => k.trim().toLowerCase())
          .some((kw) => kw === "*" || (kw.length > 0 && lower.includes(kw)))
      );
      if (!rule) continue;

      const leadId = `ig_cm_${commentId}`;
      const seen = await env.DB.prepare("SELECT id FROM leads WHERE id = ? LIMIT 1").bind(leadId).first();
      if (seen) continue;

      let publicSent = 0;
      let dmSent = 0;
      let followVerified = 0;
      let dmStage: "none" | "awaiting_follow" | "delivered" = "none";

      if (accessToken) {
        const pubOk = await postGraphJson(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(commentId)}/replies`,
          accessToken,
          { message: renderVars(rule.public_reply_template, username) }
        );
        if (pubOk) {
          publicSent = 1;
          actions.push(`public_reply:${commentId}`);
        }

        if (rule.require_follow === 1 && rule.follow_account_url) {
          const check = igUserId
            ? await checkInstagramFollower(igUserId, accessToken)
            : { followed: false, consentRequired: true };

          if (check.followed) {
            const deliveryMsg = renderVars(
              rule.dm_reply_template ||
                `Here is your free GitHub Repo (${rule.repo_url ?? ""}) & PDF Setup Guide (${rule.guide_url ?? ""}) 🚀`,
              username
            );
            const ok = await postGraphJson(
              `https://graph.facebook.com/v21.0/${encodeURIComponent(commentId)}/private_replies`,
              accessToken,
              { message: deliveryMsg }
            );
            if (ok) {
              dmSent = 1;
              followVerified = 1;
              dmStage = "delivered";
              actions.push(`private_reply_delivered:${commentId}`);
            }
          } else {
            const gateText = renderVars(
              rule.follow_prompt_template ||
                `Hey {{name}}! Follow our account (${rule.follow_account_url}) first, then reply "FOLLOWED" here to unlock the GitHub repo & PDF Setup Guide 👇`,
              username
            );
            const ok = await postGraphJson(
              `https://graph.facebook.com/v21.0/${encodeURIComponent(commentId)}/private_replies`,
              accessToken,
              { message: gateText }
            );
            if (ok) {
              dmStage = "awaiting_follow";
              actions.push(`private_reply_follow_gate:${commentId}`);
            }
            if (igUserId) {
              await postGraphJson(
                `https://graph.facebook.com/v21.0/${encodeURIComponent(igAccountId)}/messages`,
                accessToken,
                buildFollowGateButtonPayload(igUserId, gateText, rule.follow_account_url, rule.id)
              ).catch(() => false);
            }
          }
        } else if (rule.dm_reply_template) {
          const ok = await postGraphJson(
            `https://graph.facebook.com/v21.0/${encodeURIComponent(commentId)}/private_replies`,
            accessToken,
            { message: renderVars(rule.dm_reply_template, username) }
          );
          if (ok) {
            dmSent = 1;
            dmStage = "delivered";
            actions.push(`private_reply_direct:${commentId}`);
          }
        }
      }

      await env.DB.batch([
        env.DB.prepare(
          `INSERT OR IGNORE INTO leads
             (id, source_platform, external_user_handle, ig_user_id, message_text, matched_rule_id, auto_reply_sent, dm_sent, follow_verified, dm_stage, temperature, status)
           VALUES (?, 'instagram', ?, ?, ?, ?, ?, ?, ?, ?, 'warm', 'new')`
        ).bind(leadId, username, igUserId, text.slice(0, 500), rule.id, publicSent, dmSent, followVerified, dmStage),
        env.DB.prepare(
          "UPDATE auto_reply_rules SET hits_count = hits_count + 1, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?"
        ).bind(rule.id),
      ]);
    }

    for (const msgEvent of entry.messaging ?? []) {
      if (msgEvent.message?.is_echo) continue;
      const senderId = msgEvent.sender?.id;
      if (!senderId || !accessToken) continue;

      const postbackPayload = msgEvent.postback?.payload ?? "";
      const incomingText = (msgEvent.message?.text ?? "").trim().toLowerCase();
      const isVerifyPostback = postbackPayload.startsWith("FOLLOW_VERIFY:");
      const isVerifyText = /(followed|done|check|guide|repo|studio|link|send)/i.test(incomingText);
      if (!isVerifyPostback && !isVerifyText) continue;

      const ruleId = isVerifyPostback ? postbackPayload.slice("FOLLOW_VERIFY:".length) : null;
      const rule =
        (ruleId ? rules.find((r) => r.id === ruleId) : null) ??
        rules.find((r) => r.require_follow === 1) ??
        rules[0];
      if (!rule) continue;

      const check = await checkInstagramFollower(senderId, accessToken);
      if (check.followed) {
        const deliveryText = renderVars(
          rule.dm_reply_template ||
            "Awesome—thanks for following! Tap below to grab the free 1-command GitHub repo & PDF Setup Guide 🚀",
          check.username
        );
        const ok = await postGraphJson(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(igAccountId)}/messages`,
          accessToken,
          buildGuideDeliveryButtonPayload(senderId, deliveryText, rule.repo_url, rule.guide_url)
        );
        if (ok) {
          actions.push(`dm_verified_delivered:${senderId}`);
          await env.DB.prepare(
            `UPDATE leads
             SET follow_verified = 1, dm_sent = 1, dm_stage = 'delivered', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
             WHERE ig_user_id = ?`
          )
            .bind(senderId)
            .run();
        }
      } else if (rule.follow_account_url) {
        const nudgeText =
          "Almost there! Looks like you haven't followed yet—tap Follow below, then tap Check Again ✅ to unlock the repo & PDF guide 👇";
        const ok = await postGraphJson(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(igAccountId)}/messages`,
          accessToken,
          buildFollowGateButtonPayload(senderId, nudgeText, rule.follow_account_url, rule.id, "Check Again ✅")
        );
        if (ok) actions.push(`dm_follow_nudge:${senderId}`);
      }
    }
  }

  return { processed: actions.length, actions };
}
