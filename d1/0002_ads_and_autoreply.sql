-- Stibe Social Studio D1 Schema Migration 0002
-- Adds Auto-Reply / Comment-to-DM Rules, Unified Lead Inbox, Ad Accounts, and Ad Campaigns

CREATE TABLE IF NOT EXISTS auto_reply_rules (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('instagram', 'facebook', 'youtube', 'all')),
  trigger_keywords TEXT NOT NULL, -- comma-separated lowercase keywords e.g. "system,price,erp,details"
  public_reply_template TEXT NOT NULL,
  dm_reply_template TEXT,
  action_webhook_url_enc TEXT, -- optional AES-GCM encrypted Zapier/Meta webhook to dispatch reply/DM
  is_active INTEGER NOT NULL DEFAULT 1,
  hits_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS leads (
  id TEXT PRIMARY KEY,
  source_platform TEXT NOT NULL CHECK (source_platform IN ('instagram', 'facebook', 'youtube', 'linkedin', 'google_ads', 'meta_ads', 'web')),
  external_user_handle TEXT,
  full_name TEXT,
  contact_info TEXT, -- email or phone/whatsapp if captured
  message_text TEXT NOT NULL,
  matched_rule_id TEXT REFERENCES auto_reply_rules(id) ON DELETE SET NULL,
  auto_reply_sent INTEGER NOT NULL DEFAULT 0,
  dm_sent INTEGER NOT NULL DEFAULT 0,
  temperature TEXT NOT NULL DEFAULT 'warm' CHECK (temperature IN ('hot', 'warm', 'cold')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'qualified', 'won', 'archived')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ad_accounts (
  provider TEXT PRIMARY KEY CHECK (provider IN ('meta_ads', 'google_ads', 'linkedin_ads')),
  account_name TEXT NOT NULL,
  external_account_id TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  mode TEXT NOT NULL DEFAULT 'zapier_webhook' CHECK (mode IN ('zapier_webhook', 'direct_api')),
  encrypted_credentials TEXT NOT NULL, -- AES-GCM encrypted webhook or API tokens
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS ad_campaigns (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK (provider IN ('meta_ads', 'google_ads', 'linkedin_ads')),
  name TEXT NOT NULL,
  objective TEXT NOT NULL CHECK (objective IN ('leads', 'reel_boost', 'traffic', 'youtube_promotion', 'awareness')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'completed', 'failed')),
  daily_budget_inr REAL NOT NULL CHECK (daily_budget_inr >= 100),
  total_spend_inr REAL NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  leads_count INTEGER NOT NULL DEFAULT 0,
  target_url TEXT NOT NULL,
  source_campaign_id TEXT REFERENCES campaigns(id) ON DELETE SET NULL,
  targeting_json TEXT NOT NULL DEFAULT '{}',
  external_campaign_id TEXT,
  auto_pause_cpa_inr REAL, -- auto-pause guard if CPL exceeds threshold
  created_by TEXT NOT NULL DEFAULT 'web-studio',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_leads_status_created
  ON leads(status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_leads_temp_created
  ON leads(temperature, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ad_campaigns_provider_status
  ON ad_campaigns(provider, status);

CREATE INDEX IF NOT EXISTS idx_auto_reply_active
  ON auto_reply_rules(is_active, platform);
