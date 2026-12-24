import React, { useState } from "react";
import { Bot, MessageSquareReply, Power, Send } from "lucide-react";

export interface AutoReplyRule {
  id: string;
  name: string;
  platform: "instagram" | "facebook" | "youtube" | "all";
  trigger_keywords: string;
  public_reply_template: string;
  dm_reply_template: string | null;
  require_follow?: number;
  follow_account_url?: string | null;
  follow_prompt_template?: string | null;
  guide_url?: string | null;
  repo_url?: string | null;
  is_active: number;
  hits_count: number;
}

export const AutoReplyTab: React.FC<{
  rules: AutoReplyRule[];
  onRefresh: () => void;
  onToast: (msg: string) => void;
}> = ({ rules, onRefresh, onToast }) => {
  const [name, setName] = useState("AI Comment-to-DM Funnel");
  const [platform, setPlatform] = useState<"instagram" | "facebook" | "youtube" | "all">("all");
  const [keywords, setKeywords] = useState("ai,system,studio,price,details");
  const [pubReply, setPubReply] = useState("Thanks {{name}}! Sent you the details in DM ❤️🙌");
  const [dmReply, setDmReply] = useState(
    "You're all set! Grab the free 1-command GitHub repo & step-by-step PDF Setup Guide below 🚀"
  );
  const [requireFollow, setRequireFollow] = useState(true);
  const [followAccountUrl, setFollowAccountUrl] = useState("https://instagram.com/yourhandle");
  const [followPrompt, setFollowPrompt] = useState(
    "Hey {{name}}! Follow our account first to unlock the free 1-command GitHub repo + PDF Setup Guide 👇"
  );
  const [repoUrl, setRepoUrl] = useState("https://github.com/stibe-labs/stibe-social-studio-oss");
  const [guideUrl, setGuideUrl] = useState("");
  const [webhookUrl, setWebhookUrl] = useState("");
  const [testMsg, setTestMsg] = useState("AI system venam, details please");
  const [simResult, setSimResult] = useState<string | null>(null);

  async function handleCreateRule(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/autoreply/rules", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        platform,
        triggerKeywords: keywords,
        publicReplyTemplate: pubReply,
        dmReplyTemplate: dmReply || undefined,
        actionWebhookUrl: webhookUrl || undefined,
        requireFollow,
        followAccountUrl: requireFollow && followAccountUrl ? followAccountUrl : undefined,
        followPromptTemplate: requireFollow && followPrompt ? followPrompt : undefined,
        repoUrl: repoUrl || undefined,
        guideUrl: guideUrl || undefined,
        isActive: true,
      }),
    });
    if (res.ok) {
      setWebhookUrl("");
      onToast("Auto-Reply rule saved to Cloudflare D1.");
      onRefresh();
    } else {
      const d = (await res.json().catch(() => ({}))) as { error?: string };
      onToast(d.error ?? "Failed to save rule");
    }
  }

  async function handleToggle(id: string) {
    await fetch(`/api/autoreply/rules/${id}/toggle`, { method: "POST", credentials: "include" });
    onRefresh();
  }

  async function handleSimulate() {
    const res = await fetch("/api/autoreply/simulate", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        platform: "instagram",
        handle: "@founder",
        fullName: "Arun",
        messageText: testMsg,
      }),
    });
    const d = await res.json();
    setSimResult(JSON.stringify(d, null, 2));
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <form onSubmit={handleCreateRule} className="glass-panel rounded-3xl p-6 space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-2xl glass-pill flex items-center justify-center text-white">
              <MessageSquareReply className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-white">Auto-Reply &amp; Comment-to-DM</h2>
              <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50">
                Keyword &amp; Wildcard Rules
              </p>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
              Rule Name
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
            />
          </div>
          <div>
            <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
              Platform
            </label>
            <select
              value={platform}
              onChange={(e) => setPlatform(e.target.value as AutoReplyRule["platform"])}
              className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm bg-[#090909]"
            >
              <option value="all">All (IG + FB + YouTube)</option>
              <option value="instagram">Instagram</option>
              <option value="facebook">Facebook Pages</option>
              <option value="youtube">YouTube Shorts</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
            Trigger Keywords (comma-separated, or * for all)
          </label>
          <input
            value={keywords}
            onChange={(e) => setKeywords(e.target.value)}
            required
            className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
          />
        </div>

        <div>
          <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
            Public Comment Reply (supports {"{{name}}"})
          </label>
          <textarea
            rows={2}
            value={pubReply}
            onChange={(e) => setPubReply(e.target.value)}
            required
            className="glass-input w-full rounded-2xl p-3.5 text-sm"
          />
        </div>

        <div>
          <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
            Auto-DM Message (Optional)
          </label>
          <textarea
            rows={3}
            value={dmReply}
            onChange={(e) => setDmReply(e.target.value)}
            className="glass-input w-full rounded-2xl p-3.5 text-sm"
          />
        </div>

        <div className="glass-tile rounded-2xl p-4 space-y-3">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <div className="text-xs font-semibold text-white">Follow-Gated DM (Instagram Meta Webhook)</div>
              <div className="text-[11px] text-white/55">
                Send a Follow button first if user doesn&apos;t follow; deliver Repo &amp; PDF Guide after verification.
              </div>
            </div>
            <input
              type="checkbox"
              checked={requireFollow}
              onChange={(e) => setRequireFollow(e.target.checked)}
              className="h-4 w-4 accent-white"
            />
          </label>
          {requireFollow && (
            <div className="space-y-2.5 pt-2 border-t border-white/10">
              <input
                type="url"
                value={followAccountUrl}
                onChange={(e) => setFollowAccountUrl(e.target.value)}
                placeholder="https://instagram.com/yourhandle"
                className="glass-input w-full min-h-[40px] rounded-xl px-3 text-xs"
              />
              <textarea
                rows={2}
                value={followPrompt}
                onChange={(e) => setFollowPrompt(e.target.value)}
                placeholder="Follow-first DM prompt..."
                className="glass-input w-full rounded-xl p-2.5 text-xs"
              />
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <input
              type="url"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              placeholder="GitHub Repo URL (optional)"
              className="glass-input w-full min-h-[40px] rounded-xl px-3 text-xs"
            />
            <input
              type="url"
              value={guideUrl}
              onChange={(e) => setGuideUrl(e.target.value)}
              placeholder="PDF Setup Guide URL (optional)"
              className="glass-input w-full min-h-[40px] rounded-xl px-3 text-xs"
            />
          </div>
        </div>

        <div>
          <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
            Reply Dispatch Webhook URL (Optional)
          </label>
          <input
            type="url"
            value={webhookUrl}
            onChange={(e) => setWebhookUrl(e.target.value)}
            placeholder="https://hooks.zapier.com/hooks/catch/..."
            className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
          />
        </div>

        <button type="submit" className="btn-primary min-h-[44px] px-6 rounded-full text-sm cursor-pointer">
          Save Auto-Reply Rule
        </button>
      </form>

      <div className="space-y-6">
        <div className="glass-panel rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="h-9 w-9 rounded-2xl glass-pill flex items-center justify-center text-white">
                <Bot className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base font-semibold tracking-tight text-white">Active Rules ({rules.length})</h2>
                <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50">
                  Live D1 Ruleset
                </p>
              </div>
            </div>
          </div>

          {rules.length === 0 ? (
            <p className="text-sm text-white/50 py-4">No auto-reply rules configured yet.</p>
          ) : (
            <div className="space-y-3">
              {rules.map((r) => (
                <div key={r.id} className="glass-tile rounded-2xl p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-white">{r.name}</div>
                      <div className="font-mono-tech text-[11px] text-white/50 mt-0.5">
                        {r.platform.toUpperCase()} · {r.trigger_keywords} · {r.hits_count} hits
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggle(r.id)}
                      className={`min-h-[36px] px-3.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                        r.is_active
                          ? "bg-white text-black"
                          : "bg-white/10 text-white/60 border border-white/15"
                      }`}
                    >
                      <Power className="w-3.5 h-3.5" />
                      {r.is_active ? "LIVE" : "OFF"}
                    </button>
                  </div>
                  <p className="text-xs text-white/75 leading-relaxed">Reply: {r.public_reply_template}</p>
                  {r.require_follow === 1 && (
                    <div className="font-mono-tech text-[10px] uppercase tracking-[0.12em] text-emerald-300">
                      FOLLOW-GATE DM ENABLED · {r.follow_account_url}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="glass-panel rounded-3xl p-6 space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-white">Auto-Reply Simulator</h3>
            <p className="text-xs text-white/55 mt-1">
              Inbound endpoint: <code className="text-white/90">POST /api/webhooks/inbound</code>
            </p>
          </div>
          <div className="flex gap-2">
            <input
              value={testMsg}
              onChange={(e) => setTestMsg(e.target.value)}
              className="glass-input flex-1 min-h-[44px] rounded-2xl px-3.5 text-sm"
            />
            <button
              type="button"
              onClick={() => void handleSimulate()}
              className="btn-ghost min-h-[44px] px-4 rounded-2xl text-sm font-medium flex items-center gap-1.5 cursor-pointer"
            >
              <Send className="w-4 h-4" /> Test
            </button>
          </div>
          {simResult && (
            <pre className="glass-tile rounded-2xl p-3.5 text-xs text-white/85 overflow-x-auto">{simResult}</pre>
          )}
        </div>
      </div>
    </div>
  );
};
