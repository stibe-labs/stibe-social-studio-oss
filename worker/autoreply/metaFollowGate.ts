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
  appSecretOrSecrets: string | string[]
): Promise<boolean> {
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;
  const secrets = (Array.isArray(appSecretOrSecrets) ? appSecretOrSecrets : [appSecretOrSecrets]).filter(
    (s): s is string => typeof s === "string" && s.length > 0
  );
  if (secrets.length === 0) return false;
  const enc = new TextEncoder();
  const bodyBytes = enc.encode(rawBody);
  for (const secret of secrets) {
    const key = await crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sigBuf = await crypto.subtle.sign("HMAC", key, bodyBytes);
    const expected =
      "sha256=" +
      Array.from(new Uint8Array(sigBuf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
    if (await timingSafeEqualStr(signatureHeader, expected)) return true;
  }
  return false;
}

export function resolveMetaGraphBase(accessToken: string): string {
  return accessToken.trim().startsWith("IG")
    ? "https://graph.instagram.com/v21.0"
    : "https://graph.facebook.com/v21.0";
}

export function resolveMetaMessagesUrl(accessToken: string, explicitAccountId?: string | null): string {
  const base = resolveMetaGraphBase(accessToken);
  const target = explicitAccountId?.trim() || "me";
  return `${base}/${encodeURIComponent(target)}/messages`;
}

export type MetaRecipient = string | { id: string } | { comment_id: string };

function normalizeRecipient(recipient: MetaRecipient): { id: string } | { comment_id: string } {
  return typeof recipient === "string" ? { id: recipient } : recipient;
}

export function buildFollowGateButtonPayload(
  recipient: MetaRecipient,
  text: string,
  followUrl: string,
  ruleId: string,
  verifyLabel = "I Followed ✅"
) {
  return {
    recipient: normalizeRecipient(recipient),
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
  recipient: MetaRecipient,
  text: string,
  repoUrl: string | null,
  guideUrl: string | null
) {
  const buttons: Array<{ type: "web_url"; url: string; title: string }> = [];
  if (repoUrl) buttons.push({ type: "web_url", url: repoUrl, title: "Get GitHub Repo ↗" });
  if (guideUrl) buttons.push({ type: "web_url", url: guideUrl, title: "PDF Setup Guide ↗" });

  if (buttons.length === 0) {
    return { recipient: normalizeRecipient(recipient), message: { text: text.slice(0, 1000) } };
  }
  return {
    recipient: normalizeRecipient(recipient),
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
    const graphBase = resolveMetaGraphBase(accessToken);
    const resp = await fetch(
      `${graphBase}/${encodeURIComponent(igUserId)}?fields=is_user_follow_business,username`,
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(5000),
      }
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

async function postGraphJson(
  url: string,
  accessToken: string,
  body: Record<string, unknown>
): Promise<{ ok: boolean; status: number; error?: string }> {
  try {
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
    });
    if (resp.ok) return { ok: true, status: resp.status };
    const errText = (await resp.text().catch(() => "")).slice(0, 240);
    console.warn(JSON.stringify({ event: "meta_graph_error", url, status: resp.status, error: errText }));
    return { ok: false, status: resp.status, error: errText };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "fetch_failed";
    console.warn(JSON.stringify({ event: "meta_graph_exception", url, error: msg }));
    return { ok: false, status: 0, error: msg };
  }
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
  const graphBase = accessToken ? resolveMetaGraphBase(accessToken) : "https://graph.instagram.com/v21.0";
  const isIgLoginToken = Boolean(accessToken?.trim().startsWith("IG"));
  const defaultAccountId = isIgLoginToken ? cfg.metaIgAccountId || "me" : cfg.metaIgAccountId || ch?.target_id || "me";
  const messagesUrl = accessToken ? resolveMetaMessagesUrl(accessToken, defaultAccountId) : "";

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
        const pubRes = await postGraphJson(
          `${graphBase}/${encodeURIComponent(commentId)}/replies`,
          accessToken,
          { message: renderVars(rule.public_reply_template, username) }
        );
        if (pubRes.ok) {
          publicSent = 1;
          actions.push(`public_reply:${commentId}`);
        }

        const sendCommentPrivateReply = async (
          payload: Record<string, unknown>,
          fallbackText: string
        ): Promise<boolean> => {
          const primary = await postGraphJson(messagesUrl, accessToken, payload);
          if (primary.ok) return true;
          const plain = await postGraphJson(messagesUrl, accessToken, {
            recipient: { comment_id: commentId },
            message: { text: fallbackText.slice(0, 1000) },
          });
          if (plain.ok) return true;
          if (!isIgLoginToken) {
            const legacy = await postGraphJson(
              `https://graph.facebook.com/v21.0/${encodeURIComponent(commentId)}/private_replies`,
              accessToken,
              { message: fallbackText.slice(0, 1000) }
            );
            return legacy.ok;
          }
          return false;
        };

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
            const ok = await sendCommentPrivateReply(
              buildGuideDeliveryButtonPayload(
                { comment_id: commentId },
                deliveryMsg,
                rule.repo_url,
                rule.guide_url
              ),
              deliveryMsg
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
                `Hey {{name}}! Follow our account (${rule.follow_account_url}) first, then tap "I Followed ✅" below to unlock the GitHub repo & PDF Setup Guide 👇`,
              username
            );
            const ok = await sendCommentPrivateReply(
              buildFollowGateButtonPayload(
                { comment_id: commentId },
                gateText,
                rule.follow_account_url,
                rule.id
              ),
              gateText
            );
            if (ok) {
              dmStage = "awaiting_follow";
              actions.push(`private_reply_follow_gate:${commentId}`);
            }
          }
        } else if (rule.dm_reply_template) {
          const dmMsg = renderVars(rule.dm_reply_template, username);
          const ok = await sendCommentPrivateReply(
            buildGuideDeliveryButtonPayload({ comment_id: commentId }, dmMsg, rule.repo_url, rule.guide_url),
            dmMsg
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
        const sent = await postGraphJson(
          messagesUrl,
          accessToken,
          buildGuideDeliveryButtonPayload(senderId, deliveryText, rule.repo_url, rule.guide_url)
        );
        if (sent.ok) {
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
        const sent = await postGraphJson(
          messagesUrl,
          accessToken,
          buildFollowGateButtonPayload(senderId, nudgeText, rule.follow_account_url, rule.id, "Check Again ✅")
        );
        if (sent.ok) actions.push(`dm_follow_nudge:${senderId}`);
      }
    }
  }

  return { processed: actions.length, actions };
}
