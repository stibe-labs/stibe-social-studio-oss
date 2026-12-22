-- Stibe Social Studio D1 Schema (SQLite)
-- Migration 0001: Media assets, Campaigns, Publish jobs, Channel configs, Publish logs

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL,
  r2_key TEXT NOT NULL UNIQUE,
  public_url TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('video', 'thumb_9x16', 'thumb_1x1')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  video_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
  thumb_asset_id TEXT REFERENCES media_assets(id) ON DELETE SET NULL,
  video_url TEXT NOT NULL,
  thumb_url TEXT,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('draft', 'scheduled', 'publishing', 'completed', 'partial_failed', 'cancelled')),
  created_by TEXT NOT NULL DEFAULT 'admin',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS publish_jobs (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('youtube_shorts', 'instagram_reels', 'facebook_pages', 'linkedin')),
  scheduled_at_utc TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'processing', 'published', 'failed', 'cancelled')),
  idempotency_key TEXT NOT NULL UNIQUE,
  payload_json TEXT NOT NULL,
  depends_on_job_id TEXT REFERENCES publish_jobs(id) ON DELETE SET NULL,
  external_post_id TEXT,
  external_post_url TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS channel_configs (
  platform TEXT PRIMARY KEY CHECK (platform IN ('youtube_shorts', 'instagram_reels', 'facebook_pages', 'linkedin')),
  display_name TEXT NOT NULL,
  target_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'zapier_webhook' CHECK (mode IN ('zapier_webhook', 'direct_oauth')),
  encrypted_config TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS publish_logs (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES publish_jobs(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('info', 'warn', 'error')),
  message TEXT NOT NULL,
  response_snippet TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_publish_jobs_due
  ON publish_jobs(status, scheduled_at_utc);

CREATE INDEX IF NOT EXISTS idx_publish_jobs_campaign
  ON publish_jobs(campaign_id, platform);

CREATE INDEX IF NOT EXISTS idx_publish_logs_job
  ON publish_logs(job_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_media_assets_created
  ON media_assets(created_at DESC);
