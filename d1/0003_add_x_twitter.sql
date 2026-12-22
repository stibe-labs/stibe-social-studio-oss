-- Stibe Social Studio D1 Migration 0003
-- Adds 'x_twitter' to channel_configs and publish_jobs platform CHECK constraints

PRAGMA foreign_keys = OFF;

CREATE TABLE IF NOT EXISTS channel_configs_new (
  platform TEXT PRIMARY KEY CHECK (platform IN ('youtube_shorts', 'instagram_reels', 'facebook_pages', 'linkedin', 'x_twitter')),
  display_name TEXT NOT NULL,
  target_id TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'zapier_webhook' CHECK (mode IN ('zapier_webhook', 'direct_oauth')),
  encrypted_config TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT INTO channel_configs_new SELECT * FROM channel_configs;
DROP TABLE channel_configs;
ALTER TABLE channel_configs_new RENAME TO channel_configs;

CREATE TABLE IF NOT EXISTS publish_jobs_new (
  id TEXT PRIMARY KEY,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  platform TEXT NOT NULL CHECK (platform IN ('youtube_shorts', 'instagram_reels', 'facebook_pages', 'linkedin', 'x_twitter')),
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

INSERT INTO publish_jobs_new SELECT * FROM publish_jobs;
DROP TABLE publish_jobs;
ALTER TABLE publish_jobs_new RENAME TO publish_jobs;

CREATE INDEX IF NOT EXISTS idx_publish_jobs_due
  ON publish_jobs(status, scheduled_at_utc);

CREATE INDEX IF NOT EXISTS idx_publish_jobs_campaign
  ON publish_jobs(campaign_id, platform);

PRAGMA foreign_keys = ON;
