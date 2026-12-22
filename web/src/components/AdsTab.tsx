import React, { useState } from "react";
import { Megaphone, Pause, Play, ShieldAlert } from "lucide-react";

export interface AdAccountRow {
  provider: "meta_ads" | "google_ads" | "linkedin_ads";
  account_name: string;
  external_account_id: string;
  currency: string;
  is_active: number;
}

export interface AdCampaignRow {
  id: string;
  provider: "meta_ads" | "google_ads" | "linkedin_ads";
  name: string;
  objective: string;
  status: string;
  daily_budget_inr: number;
  total_spend_inr: number;
  impressions: number;
  clicks: number;
  leads_count: number;
  target_url: string;
  auto_pause_cpa_inr: number | null;
}

const PROVIDER_LABEL: Record<AdAccountRow["provider"], string> = {
  meta_ads: "Meta Ads (IG / FB)",
  google_ads: "Google Ads (Search / YT)",
  linkedin_ads: "LinkedIn Ads (B2B)",
};

export const AdsTab: React.FC<{
  accounts: AdAccountRow[];
  campaigns: AdCampaignRow[];
  onRefresh: () => void;
  onToast: (msg: string) => void;
}> = ({ accounts, campaigns, onRefresh, onToast }) => {
  const [provider, setProvider] = useState<AdAccountRow["provider"]>("meta_ads");
  const [campName, setCampName] = useState("Forward Deployed AI — Reel Boost");
  const [objective, setObjective] = useState<"leads" | "reel_boost" | "traffic" | "youtube_promotion" | "awareness">(
    "reel_boost"
  );
  const [budget, setBudget] = useState(500);
  const [cpaGuard, setCpaGuard] = useState(350);
  const [targetUrl, setTargetUrl] = useState("https://www.stibe.in");
  const [launchNow, setLaunchNow] = useState(false);

  const [accProvider, setAccProvider] = useState<AdAccountRow["provider"]>("google_ads");
  const [accName, setAccName] = useState("Stibe Labs Ads");
  const [accId, setAccId] = useState("");
  const [accWebhook, setAccWebhook] = useState("");

  async function handleCreateAd(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/ads/campaigns", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider,
        name: campName,
        objective,
        dailyBudgetInr: Number(budget),
        targetUrl,
        autoPauseCpaInr: cpaGuard > 0 ? Number(cpaGuard) : null,
        launchImmediately: launchNow,
      }),
    });
    const d = (await res.json()) as { id?: string; error?: string };
    if (res.ok) {
      onToast(`Ad campaign created (${d.id?.slice(0, 8)}).`);
      onRefresh();
    } else {
      onToast(d.error ?? "Failed to create ad campaign");
    }
  }

  async function handleSaveAdAccount(e: React.FormEvent) {
    e.preventDefault();
    const res = await fetch("/api/ads/accounts", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: accProvider,
        accountName: accName,
        externalAccountId: accId,
        currency: "INR",
        webhookUrl: accWebhook,
      }),
    });
    if (res.ok) {
      setAccWebhook("");
      onToast(`Connected ${PROVIDER_LABEL[accProvider]} webhook.`);
      onRefresh();
    } else {
      onToast("Please provide a valid account ID and webhook URL.");
    }
  }

  async function handleAdAction(id: string, action: "activate" | "pause" | "resume") {
    const res = await fetch(`/api/ads/campaigns/${id}/action`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action }),
    });
    if (res.ok) {
      onToast(`Ad campaign ${action}d`);
      onRefresh();
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <form onSubmit={handleCreateAd} className="glass-panel rounded-3xl p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-2xl glass-pill flex items-center justify-center text-white">
              <Megaphone className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-white">Launch / Draft Ad Campaign</h2>
              <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50">
                Meta · Google · LinkedIn
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                Ad Network
              </label>
              <select
                value={provider}
                onChange={(e) => setProvider(e.target.value as AdAccountRow["provider"])}
                className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm bg-[#090909]"
              >
                <option value="meta_ads">Meta Ads (IG/FB Boost)</option>
                <option value="google_ads">Google Ads (Search / YT)</option>
                <option value="linkedin_ads">LinkedIn Ads (B2B)</option>
              </select>
            </div>
            <div>
              <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                Objective
              </label>
              <select
                value={objective}
                onChange={(e) => setObjective(e.target.value as typeof objective)}
                className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm bg-[#090909]"
              >
                <option value="reel_boost">Reel Boost</option>
                <option value="leads">Lead Generation</option>
                <option value="youtube_promotion">YouTube Shorts Promotion</option>
                <option value="traffic">Website Traffic</option>
                <option value="awareness">Brand Awareness</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
              Campaign Name
            </label>
            <input
              value={campName}
              onChange={(e) => setCampName(e.target.value)}
              required
              className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
            />
          </div>

          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                Daily Budget (INR)
              </label>
              <input
                type="number"
                min={100}
                value={budget}
                onChange={(e) => setBudget(Number(e.target.value))}
                required
                className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm tabular-nums"
              />
            </div>
            <div>
              <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                Auto-Pause CPA (INR)
              </label>
              <input
                type="number"
                min={50}
                value={cpaGuard}
                onChange={(e) => setCpaGuard(Number(e.target.value))}
                className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm tabular-nums"
              />
            </div>
          </div>

          <div>
            <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
              Destination URL
            </label>
            <input
              type="url"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              required
              className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
            />
          </div>

          <label className="flex items-center gap-2.5 text-xs text-white/75 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={launchNow}
              onChange={(e) => setLaunchNow(e.target.checked)}
              className="accent-white h-4 w-4"
            />
            Dispatch to Ad Account Webhook immediately (otherwise save as Draft)
          </label>

          <button type="submit" className="btn-primary min-h-[44px] px-6 rounded-full text-sm cursor-pointer">
            {launchNow ? "Launch Ad Campaign" : "Save Ad Draft"}
          </button>
        </form>

        <form onSubmit={handleSaveAdAccount} className="glass-panel rounded-3xl p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="h-9 w-9 rounded-2xl glass-pill flex items-center justify-center text-white">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold tracking-tight text-white">Connect Ad Accounts</h2>
              <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50">
                AES-GCM Encrypted in D1
              </p>
            </div>
          </div>

          <select
            value={accProvider}
            onChange={(e) => setAccProvider(e.target.value as AdAccountRow["provider"])}
            className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm bg-[#090909]"
          >
            <option value="google_ads">Google Ads</option>
            <option value="meta_ads">Meta Ads (Facebook / Instagram)</option>
            <option value="linkedin_ads">LinkedIn Ads</option>
          </select>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              value={accName}
              onChange={(e) => setAccName(e.target.value)}
              placeholder="Account Name"
              required
              className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
            />
            <input
              value={accId}
              onChange={(e) => setAccId(e.target.value)}
              placeholder="Account ID (e.g. act_123)"
              required
              className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
            />
          </div>

          <input
            type="url"
            value={accWebhook}
            onChange={(e) => setAccWebhook(e.target.value)}
            placeholder="https://hooks.zapier.com/hooks/catch/..."
            required
            className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
          />

          <button type="submit" className="btn-ghost min-h-[44px] px-5 rounded-full text-sm font-medium cursor-pointer">
            Connect Encrypted Account
          </button>

          {accounts.length > 0 && (
            <div className="pt-3 border-t border-white/10 space-y-2">
              {accounts.map((a) => (
                <div
                  key={a.provider}
                  className="glass-tile rounded-xl px-3.5 py-2.5 text-xs flex justify-between items-center"
                >
                  <span className="font-medium text-white">{PROVIDER_LABEL[a.provider]}</span>
                  <span className="font-mono-tech text-emerald-400">{a.external_account_id}</span>
                </div>
              ))}
            </div>
          )}
        </form>
      </div>

      <section className="glass-panel rounded-3xl p-6 space-y-4">
        <h2 className="text-base font-semibold tracking-tight text-white">
          Active &amp; Draft Ad Campaigns ({campaigns.length})
        </h2>
        {campaigns.length === 0 ? (
          <p className="text-sm text-white/50">No ad campaigns created yet.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {campaigns.map((c) => (
              <div key={c.id} className="glass-tile rounded-2xl p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-semibold text-white">{c.name}</div>
                    <div className="font-mono-tech text-[11px] text-white/50 mt-0.5">
                      {PROVIDER_LABEL[c.provider]} · ₹{c.daily_budget_inr}/day · CPA Guard:{" "}
                      {c.auto_pause_cpa_inr ? `₹${c.auto_pause_cpa_inr}` : "Off"}
                    </div>
                  </div>
                  <span className="glass-pill px-2.5 py-0.5 rounded-full font-mono-tech text-[10px] uppercase text-white">
                    {c.status}
                  </span>
                </div>
                <div className="font-mono-tech text-xs text-white/70 flex flex-wrap gap-4 tabular-nums">
                  <span>Spend: ₹{c.total_spend_inr}</span>
                  <span>Impr: {c.impressions}</span>
                  <span>Clicks: {c.clicks}</span>
                  <span>Leads: {c.leads_count}</span>
                </div>
                <div className="flex gap-2">
                  {c.status !== "active" ? (
                    <button
                      type="button"
                      onClick={() => void handleAdAction(c.id, c.status === "paused" ? "resume" : "activate")}
                      className="btn-primary min-h-[36px] px-4 rounded-full text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" /> {c.status === "paused" ? "Resume" : "Activate"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleAdAction(c.id, "pause")}
                      className="btn-ghost min-h-[36px] px-4 rounded-full text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <Pause className="w-3.5 h-3.5" /> Pause
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
