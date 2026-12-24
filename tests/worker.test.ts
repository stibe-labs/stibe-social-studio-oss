import { describe, expect, it } from "vitest";
import { app } from "../worker/index";
import {
  detectMagicMediaType,
  encryptJson,
  decryptJson,
  hashPasswordPbkdf2,
  verifyPassword,
} from "../worker/auth/crypto";
import { auditSeoForPlatform, CarouselScheduleSchema } from "../worker/seo/validators";
import { classifyLeadTemperature } from "../worker/autoreply/engine";
import { resolveLinkedInChainedUrl, resolveTargetWebhook } from "../worker/scheduler/dispatcher";
import { buildChatGptPrompt, localDateTimeToUtcIso, parseAiCopyResponse } from "../web/src/lib/aiCopyHelper";
import {
  buildFollowGateButtonPayload,
  buildGuideDeliveryButtonPayload,
  resolveMetaGraphBase,
  resolveMetaMessagesUrl,
  verifyMetaSignature,
} from "../worker/autoreply/metaFollowGate";
import type { Env } from "../worker/types";

function makeTestEnv(): Env {
  return {
    DB: {} as D1Database,
    MEDIA: {} as R2Bucket,
    R2_PUBLIC_BASE_URL: "https://pub-test.r2.dev",
    APP_ORIGIN: "https://studio.example.com",
    ADMIN_PASSWORD_HASH: "test-pass-1234",
    SESSION_SECRET: "session-secret-test-value-32chars!!",
    MCP_API_KEY: "mcp-secret-token-for-tests-only",
    ENCRYPTION_KEY: "encryption-secret-key-for-tests!!",
  };
}

describe("Stibe Social Studio — Security, SEO & MCP Tests", () => {
  it("PBKDF2 password hashing and AES-GCM channel encryption round-trip", async () => {
    const hash = await hashPasswordPbkdf2("Stibe@2026!");
    expect(hash.startsWith("pbkdf2$")).toBe(true);
    expect(await verifyPassword("Stibe@2026!", hash)).toBe(true);
    expect(await verifyPassword("wrong", hash)).toBe(false);

    const enc = await encryptJson({ webhookUrl: "https://hooks.zapier.com/hooks/catch/1/abc/" }, "secret-key");
    const dec = await decryptJson<{ webhookUrl: string }>(enc, "secret-key");
    expect(dec.webhookUrl).toBe("https://hooks.zapier.com/hooks/catch/1/abc/");
  });

  it("detects MP4, PNG, JPEG magic bytes and rejects unknown payloads", () => {
    const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const bad = new Uint8Array([0x3c, 0x73, 0x63, 0x72, 0x69, 0x70, 0x74, 0x3e]);
    expect(detectMagicMediaType(mp4)).toBe("video/mp4");
    expect(detectMagicMediaType(png)).toBe("image/png");
    expect(detectMagicMediaType(bad)).toBeNull();
  });

  it("audits YouTube Shorts & Instagram Reels High-SEO rules accurately", () => {
    const goodYt = auditSeoForPlatform(
      "youtube_shorts",
      "How Airbus fixed delays with custom systems. #Shorts #StibeLabs #CustomERP #BusinessAutomation",
      "How Airbus Lost ₹43,000 Cr on Excel — Custom System Fix"
    );
    expect(goodYt.score).toBe(100);
    expect(goodYt.warnings).toHaveLength(0);

    const badIg = auditSeoForPlatform(
      "instagram_reels",
      "Short #a #b #c #d #e #f #g"
    );
    expect(badIg.score).toBeLessThan(60);
    expect(badIg.hashtagCount).toBe(7);
  });

  it("rejects unauthenticated /api/campaigns and /mcp requests with 401", async () => {
    const env = makeTestEnv();
    const apiRes = await app.fetch(new Request("https://studio.example.com/api/campaigns"), env);
    expect(apiRes.status).toBe(401);

    const mcpNoAuth = await app.fetch(
      new Request("https://studio.example.com/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      env
    );
    expect(mcpNoAuth.status).toBe(401);
  });

  it("blocks cross-origin CSRF mutations on /api/*", async () => {
    const env = makeTestEnv();
    const res = await app.fetch(
      new Request("https://studio.example.com/api/campaigns/plan-a", {
        method: "POST",
        headers: { Origin: "https://evil.example", "Content-Type": "application/json" },
        body: "{}",
      }),
      env
    );
    expect(res.status).toBe(403);
  });

  it("serves MCP initialize and tools/list when valid Bearer token is provided", async () => {
    const env = makeTestEnv();
    const initRes = await app.fetch(
      new Request("https://studio.example.com/mcp", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.MCP_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      env
    );
    expect(initRes.status).toBe(200);
    const body = (await initRes.json()) as { result: { tools: Array<{ name: string }> } };
    const names = body.result.tools.map((t) => t.name);
    expect(names).toContain("schedule_plan_a_campaign");
    expect(names).toContain("list_campaigns");
    expect(names).toContain("configure_channel_webhook");
    expect(names).toContain("upsert_auto_reply_rule");
    expect(names).toContain("list_leads");
    expect(names).toContain("create_ad_campaign");
    expect(names).toContain("control_ad_campaign");
    expect(names.length).toBeGreaterThanOrEqual(12);
  });

  it("classifies English and Malayalam inbound lead temperature accurately", () => {
    expect(classifyLeadTemperature("SYSTEM venam, custom ERP price ethra?")).toBe("hot");
    expect(classifyLeadTemperature("എനിക്ക് ഒരു സിസ്റ്റം വേണം")).toBe("hot");
    expect(classifyLeadTemperature("Please send more details")).toBe("warm");
    expect(classifyLeadTemperature("Nice video!")).toBe("cold");
  });

  it("omits chainedUrl on LinkedIn image and carousel posts unless explicitly submitted", () => {
    const basePayload = {
      caption: "Native poster caption #StibeLabs",
      hashtags: ["#StibeLabs"],
      videoUrl: "https://stibe.in",
      thumbUrl: "https://pub-test.r2.dev/poster.png",
    };

    expect(
      resolveLinkedInChainedUrl("linkedin", { ...basePayload, postType: "carousel" }, null)
    ).toBe("");
    expect(
      resolveLinkedInChainedUrl("linkedin", { ...basePayload, postType: "image" }, null)
    ).toBe("");
    expect(
      resolveLinkedInChainedUrl(
        "linkedin",
        { ...basePayload, postType: "carousel", submittedUrl: "https://stibe.in/work" },
        null
      )
    ).toBe("https://stibe.in/work");
    expect(
      resolveLinkedInChainedUrl(
        "linkedin",
        { ...basePayload, postType: "reel", videoUrl: "https://pub-test.r2.dev/reel.mp4" },
        "https://youtube.com/shorts/abc123"
      )
    ).toBe("https://youtube.com/shorts/abc123");

    const parsedCarousel = CarouselScheduleSchema.parse({
      title: "FDE Carousel",
      mediaUrls: ["https://pub-test.r2.dev/slide-1.png"],
      scheduledAtUtc: "2026-12-25T10:00:00.000Z",
      instagram: { caption: "Instagram carousel caption #StibeLabs" },
      facebook: { description: "Facebook carousel description #StibeLabs" },
      linkedin: { comment: "LinkedIn carousel comment #StibeLabs", previewTitle: "FDE Carousel" },
    });
    expect(parsedCarousel.linkedin.submittedUrl).toBeUndefined();
  });

  it("resolves LinkedIn carousel webhook with fallback and enforces IG/FB carousel webhook", () => {
    expect(
      resolveTargetWebhook("linkedin", "carousel", { webhookUrl: "https://hooks.zapier.com/li" })
    ).toBe("https://hooks.zapier.com/li");
    expect(
      resolveTargetWebhook("linkedin", "carousel", {
        webhookUrl: "https://hooks.zapier.com/li",
        carouselWebhookUrl: "https://hooks.zapier.com/li-carousel",
      })
    ).toBe("https://hooks.zapier.com/li-carousel");
    expect(() =>
      resolveTargetWebhook("instagram_reels", "carousel", { webhookUrl: "https://hooks.zapier.com/ig" })
    ).toThrow(/carousel webhook/i);
  });

  it("builds a free ChatGPT prompt and parses fenced or prose-wrapped AI JSON responses", () => {
    const prompt = buildChatGptPrompt("Invoice automation", "https://example.com", "image");
    expect(prompt).toContain("Invoice automation");
    expect(prompt).toContain("https://example.com");
    expect(prompt).toContain("youtubeTitle");

    const parsed = parseAiCopyResponse(`Sure! Here is your copy:
\`\`\`json
{
  "title": "Invoice Automation",
  "youtubeTitle": "Cut Invoice Delays by 80%",
  "instagramCaption": "Automate billing in weeks. #Automation #Operations #Growth"
}
\`\`\`
Hope this helps!`);
    expect(parsed.title).toBe("Invoice Automation");
    expect(parsed.youtubeTitle).toBe("Cut Invoice Delays by 80%");
    expect(parsed.instagramCaption).toContain("#Automation");

    expect(() => parseAiCopyResponse("No JSON here")).toThrow(/JSON/i);
    expect(localDateTimeToUtcIso("2026-12-25", "10:00")).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("builds Instagram Follow-Gate & Guide DM templates and verifies Meta HMAC-SHA256 signatures", async () => {
    expect(resolveMetaGraphBase("IGAAtesttoken123")).toBe("https://graph.instagram.com/v21.0");
    expect(resolveMetaGraphBase("EAAtesttoken123")).toBe("https://graph.facebook.com/v21.0");
    expect(resolveMetaMessagesUrl("IGAAtesttoken123")).toBe("https://graph.instagram.com/v21.0/me/messages");
    expect(resolveMetaMessagesUrl("EAAtesttoken123", "17841475678767076")).toBe(
      "https://graph.facebook.com/v21.0/17841475678767076/messages"
    );

    const gate = buildFollowGateButtonPayload(
      { comment_id: "cm_99" },
      "Follow first!",
      "https://instagram.com/stibe.india",
      "rule-1"
    );
    expect("comment_id" in gate.recipient && gate.recipient.comment_id).toBe("cm_99");
    expect(gate.message.attachment.payload.buttons).toHaveLength(2);
    expect(gate.message.attachment.payload.buttons[1].title.length).toBeLessThanOrEqual(20);
    expect(gate.message.attachment.payload.buttons[1].payload).toBe("FOLLOW_VERIFY:rule-1");

    const guide = buildGuideDeliveryButtonPayload(
      "igsid-123",
      "Here is your guide!",
      "https://github.com/stibe-labs/stibe-social-studio-oss",
      "https://pub-test.r2.dev/guide.pdf"
    );
    expect("attachment" in guide.message ? guide.message.attachment?.payload.buttons : []).toHaveLength(2);

    const secret = "meta-test-secret";
    const body = '{"object":"instagram"}';
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
    const header =
      "sha256=" + Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(await verifyMetaSignature(body, header, secret)).toBe(true);
    expect(await verifyMetaSignature(body, header, ["other-secret", secret])).toBe(true);
    expect(await verifyMetaSignature(body, "sha256=deadbeef", [secret])).toBe(false);
  });
});
