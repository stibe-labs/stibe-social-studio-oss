-- Stibe Social Studio D1 Schema Migration 0004
-- Adds Follow-Gated Comment-to-DM funnel fields to auto_reply_rules and leads

ALTER TABLE auto_reply_rules ADD COLUMN require_follow INTEGER NOT NULL DEFAULT 0;
ALTER TABLE auto_reply_rules ADD COLUMN follow_account_url TEXT;
ALTER TABLE auto_reply_rules ADD COLUMN follow_prompt_template TEXT;
ALTER TABLE auto_reply_rules ADD COLUMN guide_url TEXT;
ALTER TABLE auto_reply_rules ADD COLUMN repo_url TEXT;

ALTER TABLE leads ADD COLUMN ig_user_id TEXT;
ALTER TABLE leads ADD COLUMN follow_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE leads ADD COLUMN dm_stage TEXT NOT NULL DEFAULT 'none';
