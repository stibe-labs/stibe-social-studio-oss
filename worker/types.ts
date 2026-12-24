export type Platform =
  | "youtube_shorts"
  | "instagram_reels"
  | "facebook_pages"
  | "linkedin"
  | "x_twitter";

export type JobStatus =
  | "scheduled"
  | "processing"
  | "published"
  | "failed"
  | "cancelled";

export type CampaignStatus =
  | "draft"
  | "scheduled"
  | "publishing"
  | "completed"
  | "partial_failed"
  | "cancelled";

export interface Env {
  DB: D1Database;
  MEDIA: R2Bucket;
  ASSETS?: Fetcher;
  R2_PUBLIC_BASE_URL: string;
  APP_ORIGIN: string;
  ADMIN_PASSWORD_HASH: string;
  SESSION_SECRET: string;
  MCP_API_KEY: string;
  ENCRYPTION_KEY: string;
}

export interface PublishPayload {
  postType?: "reel" | "carousel" | "image";
  title?: string;
  caption: string;
  hashtags: string[];
  tags?: string[];
  audioLanguage?: string;
  defaultLanguage?: string;
  privacyStatus?: "public" | "unlisted" | "private";
  videoUrl: string;
  mediaUrls?: string[];
  thumbUrl?: string | null;
  submittedUrl?: string | null;
}
