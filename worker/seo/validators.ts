import { z } from "zod";
import type { Platform } from "../types";

export const PlatformEnum = z.enum([
  "youtube_shorts",
  "instagram_reels",
  "facebook_pages",
  "linkedin",
  "x_twitter",
]);

export interface SeoAuditResult {
  score: number;
  warnings: string[];
  hashtagCount: number;
  titleLength: number;
}

export function extractHashtags(text: string): string[] {
  const matches = text.match(/#[A-Za-z0-9_]+/g) ?? [];
  return Array.from(new Set(matches));
}

export function auditSeoForPlatform(
  platform: Platform,
  caption: string,
  title?: string
): SeoAuditResult {
  const warnings: string[] = [];
  let score = 100;
  const hashtags = extractHashtags(caption);
  const titleLength = (title ?? "").trim().length;

  if (hashtags.length > 5) {
    warnings.push(`Too many hashtags (${hashtags.length}). Keep to max 5 niche tags to avoid spam throttling.`);
    score -= 25;
  } else if (hashtags.length < 3) {
    warnings.push(`Add 3–5 niche topic hashtags for better discovery (currently ${hashtags.length}).`);
    score -= 10;
  }

  if (platform === "youtube_shorts") {
    if (titleLength === 0) {
      warnings.push("YouTube Shorts requires a curiosity-driven English title.");
      score -= 30;
    } else if (titleLength > 55) {
      warnings.push(`YouTube Shorts title is ${titleLength} chars — keep under 55 chars so mobile feeds don't truncate.`);
      score -= 15;
    }
    if (/#shorts/i.test(title ?? "")) {
      warnings.push("Move #Shorts from the title into the description to save title hook space.");
      score -= 10;
    }
  }

  if (platform === "instagram_reels") {
    const hasShareOrSave = /(send this|share this|save this|dm|tag a)/i.test(caption);
    if (!hasShareOrSave) {
      warnings.push("Include a DM-Share or Save CTA (top non-follower reach signal on IG Reels).");
      score -= 15;
    }
  }

  if (caption.trim().length < 40) {
    warnings.push("Caption is very short; include 2–3 natural English search keywords.");
    score -= 15;
  }

  return {
    score: Math.max(0, score),
    warnings,
    hashtagCount: hashtags.length,
    titleLength,
  };
}

export const PlanAScheduleSchema = z.object({
  title: z.string().min(3).max(160),
  videoUrl: z.string().url(),
  thumbUrl: z.string().url().optional().nullable(),
  videoAssetId: z.string().optional().nullable(),
  thumbAssetId: z.string().optional().nullable(),
  /** ISO-8601 UTC timestamp for Step 1 (YouTube Shorts, e.g. 6:00 PM IST -> 12:30:00Z) */
  youtubeScheduledAtUtc: z.string().datetime(),
  /** ISO-8601 UTC timestamp for Step 2 (IG/FB/LinkedIn, e.g. 7:30 PM IST -> 14:00:00Z) */
  socialScheduledAtUtc: z.string().datetime(),
  youtube: z.object({
    title: z.string().min(3).max(100),
    description: z.string().min(10).max(4500),
    tags: z.array(z.string()).max(20).default([]),
    audioLanguage: z.string().default("ml"),
    defaultLanguage: z.string().default("en"),
    privacyStatus: z.enum(["public", "unlisted", "private"]).default("public"),
  }),
  instagram: z.object({
    caption: z.string().min(10).max(2200),
  }),
  facebook: z.object({
    title: z.string().min(3).max(200),
    description: z.string().min(10).max(4000),
  }),
  linkedin: z.object({
    comment: z.string().min(10).max(2900),
    previewTitle: z.string().min(3).max(200),
  }),
});

export const CarouselScheduleSchema = z.object({
  title: z.string().min(3).max(160),
  mediaUrls: z.array(z.string().url()).min(1).max(10),
  /** ISO-8601 UTC timestamp for IG/FB/LinkedIn carousel publish */
  scheduledAtUtc: z.string().datetime(),
  instagram: z.object({
    caption: z.string().min(10).max(2200),
  }),
  facebook: z.object({
    description: z.string().min(10).max(4000),
  }),
  linkedin: z.object({
    comment: z.string().min(10).max(2900),
    previewTitle: z.string().min(3).max(200),
    /** Optional explicit URL; omit for native image/carousel posts so LinkedIn does not force a cropped 1.91:1 link card */
    submittedUrl: z.string().url().optional(),
  }),
});
