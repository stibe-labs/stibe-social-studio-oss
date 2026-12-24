import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  CalendarClock,
  CheckCircle2,
  CloudUpload,
  Copy,
  Cpu,
  ExternalLink,
  Image as ImageIcon,
  Images,
  Inbox,
  Link2,
  LogOut,
  Megaphone,
  MessageSquareReply,
  Play,
  RefreshCw,
  ScrollText,
  Sparkles,
  Trash2,
  Video,
  XCircle,
} from "lucide-react";
import { AutoReplyTab, type AutoReplyRule } from "./components/AutoReplyTab";
import { LeadsTab, type LeadRow } from "./components/LeadsTab";
import { AdsTab, type AdAccountRow, type AdCampaignRow } from "./components/AdsTab";
import {
  buildChatGptPrompt,
  formatLocalDateTime,
  localDateTimeToUtcIso,
  parseAiCopyResponse,
} from "./lib/aiCopyHelper";

type Platform = "youtube_shorts" | "instagram_reels" | "facebook_pages" | "linkedin" | "x_twitter";

interface Campaign {
  id: string;
  title: string;
  video_url: string;
  thumb_url: string | null;
  status: string;
  created_by: string;
  created_at: string;
}

interface PublishJob {
  id: string;
  campaign_id: string;
  platform: Platform;
  scheduled_at_utc: string;
  status: string;
  external_post_url: string | null;
  error_message: string | null;
  attempts: number;
}

interface ChannelRow {
  platform: Platform;
  display_name: string;
  target_id: string;
  mode: string;
  is_active: number;
  updated_at: string;
}

interface LogRow {
  id: string;
  job_id: string;
  level: string;
  message: string;
  response_snippet: string | null;
  created_at: string;
}

const PLATFORM_LABELS: Record<Platform, string> = {
  youtube_shorts: "YouTube Shorts",
  instagram_reels: "Instagram",
  facebook_pages: "Facebook Pages",
  linkedin: "LinkedIn Company",
  x_twitter: "X (Twitter)",
};

const DEFAULT_TARGETS: Record<Platform, { displayName: string; targetId: string }> = {
  youtube_shorts: { displayName: "Your YouTube Channel", targetId: "YOUR_YOUTUBE_CHANNEL_ID" },
  instagram_reels: { displayName: "Your Instagram Business", targetId: "YOUR_IG_BUSINESS_ID" },
  facebook_pages: { displayName: "Your Facebook Page", targetId: "YOUR_FB_PAGE_ID" },
  linkedin: { displayName: "Your LinkedIn Page", targetId: "YOUR_LINKEDIN_ORG_ID" },
  x_twitter: { displayName: "Your X Account", targetId: "YOUR_X_HANDLE" },
};

const IMAGE_PLATFORMS: Platform[] = ["linkedin", "instagram_reels", "facebook_pages", "x_twitter"];

function countHashtags(text: string): number {
  return new Set(text.match(/#[A-Za-z0-9_]+/g) ?? []).size;
}

export const App: React.FC = () => {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [tab, setTab] = useState<"compose" | "queue" | "autoreply" | "leads" | "ads" | "channels" | "logs">("queue");

  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [jobs, setJobs] = useState<PublishJob[]>([]);
  const [channels, setChannels] = useState<ChannelRow[]>([]);
  const [logs, setLogs] = useState<LogRow[]>([]);
  const [rules, setRules] = useState<AutoReplyRule[]>([]);
  const [leads, setLeads] = useState<LeadRow[]>([]);
  const [adAccounts, setAdAccounts] = useState<AdAccountRow[]>([]);
  const [adCampaigns, setAdCampaigns] = useState<AdCampaignRow[]>([]);
  const [loadingData, setLoadingData] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const todayLocal = useMemo(() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }, []);
  const localTzLabel = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Local",
    []
  );

  const [composeMode, setComposeMode] = useState<"reel" | "image" | "carousel">("reel");
  const [title, setTitle] = useState("Product Launch & Operations Walkthrough");
  const [videoUrl, setVideoUrl] = useState("");
  const [thumbUrl, setThumbUrl] = useState("");
  const [carouselUrls, setCarouselUrls] = useState<string[]>([]);
  const [imagePlatforms, setImagePlatforms] = useState<Platform[]>(["linkedin", "instagram_reels", "facebook_pages"]);
  const [uploading, setUploading] = useState<string | null>(null);
  const [scheduleDate, setScheduleDate] = useState(todayLocal);
  const [ytTimeLocal, setYtTimeLocal] = useState("18:00");
  const [socialTimeLocal, setSocialTimeLocal] = useState("19:30");

  // Free ChatGPT / Any Chatbot prompt + JSON auto-fill
  const [aiTopic, setAiTopic] = useState("");
  const [aiLink, setAiLink] = useState("");
  const [aiPasteJson, setAiPasteJson] = useState("");

  const [ytTitle, setYtTitle] = useState("Why 90% of Business AI Projects Never Go Live");
  const [ytDesc, setYtDesc] = useState(
    "Most AI demos fail when they meet real operations. Here is how our team ships practical automation in weeks.\n\nLearn more: https://stibe.in\n\n#Shorts #AIAutomation #BusinessSystems #WorkflowAutomation"
  );
  const [igCaption, setIgCaption] = useState(
    "90% of business AI projects look impressive in a demo—and stall before reaching real operations.\n\nSave this post and DM \"DETAILS\" for our workflow breakdown.\n\n#AIAutomation #BusinessSystems #WorkflowAutomation #Growth"
  );
  const [fbTitle, setFbTitle] = useState("Why 90% of Business AI Projects Never Go Live");
  const [fbDesc, setFbDesc] = useState(
    "Replace rigid templates and manual spreadsheets with workflows tailored to how your team operates.\n\n#BusinessAutomation #AIAutomation #Operations"
  );
  const [liComment, setLiComment] = useState(
    "Why do 90% of enterprise AI pilots stall in demo mode?\n\nBecause real operations are never as clean as pitch decks. Focus on measurable workflow bottlenecks first.\n\n#WorkflowAutomation #BusinessSystems #AI #Operations"
  );

  // Channel webhook / X OAuth 2.0 / Meta Instagram DM form
  const [chPlatform, setChPlatform] = useState<Platform>("youtube_shorts");
  const [chDisplayName, setChDisplayName] = useState(DEFAULT_TARGETS.youtube_shorts.displayName);
  const [chTargetId, setChTargetId] = useState("");
  const [chWebhook, setChWebhook] = useState("");
  const [chCarouselWebhook, setChCarouselWebhook] = useState("");
  const [xClientId, setXClientId] = useState("");
  const [xClientSecret, setXClientSecret] = useState("");
  const [metaAccessToken, setMetaAccessToken] = useState("");
  const [metaIgAppSecret, setMetaIgAppSecret] = useState("");
  const [metaVerifyToken, setMetaVerifyToken] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 5000);
  }, []);

  const loadAll = useCallback(async () => {
    setLoadingData(true);
    try {
      const [campRes, chRes, logRes, rulesRes, leadsRes, adAccRes, adCampRes] = await Promise.all([
        fetch("/api/campaigns", { credentials: "include" }),
        fetch("/api/channels", { credentials: "include" }),
        fetch("/api/logs", { credentials: "include" }),
        fetch("/api/autoreply/rules", { credentials: "include" }),
        fetch("/api/leads", { credentials: "include" }),
        fetch("/api/ads/accounts", { credentials: "include" }),
        fetch("/api/ads/campaigns", { credentials: "include" }),
      ]);
      if (campRes.ok) {
        const d = (await campRes.json()) as { campaigns: Campaign[]; jobs: PublishJob[] };
        setCampaigns(d.campaigns);
        setJobs(d.jobs);
      }
      if (chRes.ok) {
        const d = (await chRes.json()) as { channels: ChannelRow[] };
        setChannels(d.channels);
      }
      if (logRes.ok) {
        const d = (await logRes.json()) as { logs: LogRow[] };
        setLogs(d.logs);
      }
      if (rulesRes.ok) {
        const d = (await rulesRes.json()) as { rules: AutoReplyRule[] };
        setRules(d.rules);
      }
      if (leadsRes.ok) {
        const d = (await leadsRes.json()) as { leads: LeadRow[] };
        setLeads(d.leads);
      }
      if (adAccRes.ok) {
        const d = (await adAccRes.json()) as { accounts: AdAccountRow[] };
        setAdAccounts(d.accounts);
      }
      if (adCampRes.ok) {
        const d = (await adCampRes.json()) as { campaigns: AdCampaignRow[] };
        setAdCampaigns(d.campaigns);
      }
    } finally {
      setLoadingData(false);
    }
  }, []);

  useEffect(() => {
    fetch("/api/auth/me", { credentials: "include" })
      .then((r) => {
        setAuthenticated(r.ok);
        setAuthChecked(true);
        if (r.ok) void loadAll();
      })
      .catch(() => setAuthChecked(true));
  }, [loadAll]);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) {
      setAuthenticated(true);
      setPassword("");
      void loadAll();
    } else {
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      setAuthError(data.error ?? "Login failed");
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
    setAuthenticated(false);
  }

  useEffect(() => {
    const saved = channels.find((c) => c.platform === chPlatform);
    setChDisplayName(saved?.display_name ?? DEFAULT_TARGETS[chPlatform].displayName);
    setChTargetId(saved?.target_id ?? "");
  }, [chPlatform, channels]);

  async function handleUpload(file: File, kind: "video" | "thumb_9x16" | "carousel") {
    setUploading(kind);
    try {
      const res = await fetch("/api/media/upload", {
        method: "POST",
        credentials: "include",
        headers: {
          "X-File-Name": file.name,
          "X-Media-Kind": kind === "carousel" ? "thumb_1x1" : kind,
        },
        body: file,
      });
      const data = (await res.json()) as { publicUrl?: string; error?: string };
      if (!res.ok || !data.publicUrl) {
        showToast(data.error ?? "Upload failed");
        return;
      }
      if (kind === "video") setVideoUrl(data.publicUrl);
      else if (kind === "carousel") setCarouselUrls((prev) => [...prev, data.publicUrl!].slice(0, 10));
      else setThumbUrl(data.publicUrl);
      showToast(`Uploaded ${file.name} to Cloudflare R2.`);
    } finally {
      setUploading(null);
    }
  }

  async function handleCopyChatGptPrompt() {
    const prompt = buildChatGptPrompt(aiTopic || title, aiLink, composeMode);
    try {
      await navigator.clipboard.writeText(prompt);
      showToast("Prompt copied! Paste it into free ChatGPT, Gemini, or Claude.");
    } catch {
      showToast("Could not access clipboard. Please allow clipboard access.");
    }
  }

  function handleApplyAiJson() {
    try {
      const parsed = parseAiCopyResponse(aiPasteJson);
      if (parsed.title) setTitle(parsed.title);
      if (parsed.youtubeTitle) setYtTitle(parsed.youtubeTitle);
      if (parsed.youtubeDescription) setYtDesc(parsed.youtubeDescription);
      if (parsed.instagramCaption) setIgCaption(parsed.instagramCaption);
      if (parsed.facebookTitle) setFbTitle(parsed.facebookTitle);
      if (parsed.facebookDescription) setFbDesc(parsed.facebookDescription);
      if (parsed.linkedinComment) setLiComment(parsed.linkedinComment);
      setAiPasteJson("");
      showToast("Auto-filled platform copy from AI reply!");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not parse AI reply");
    }
  }

  function toggleImagePlatform(platform: Platform) {
    setImagePlatforms((prev) =>
      prev.includes(platform) ? prev.filter((p) => p !== platform) : [...prev, platform]
    );
  }

  async function handleScheduleCompose(e: React.FormEvent) {
    e.preventDefault();

    if (composeMode === "reel") {
      if (!videoUrl) {
        showToast("Upload a video to R2 or paste a public MP4 URL first.");
        return;
      }
      const res = await fetch("/api/campaigns/plan-a", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          videoUrl,
          thumbUrl: thumbUrl || undefined,
          youtubeScheduledAtUtc: localDateTimeToUtcIso(scheduleDate, ytTimeLocal),
          socialScheduledAtUtc: localDateTimeToUtcIso(scheduleDate, socialTimeLocal),
          youtube: {
            title: ytTitle,
            description: ytDesc,
            tags: [],
            audioLanguage: "en",
            defaultLanguage: "en",
            privacyStatus: "public",
          },
          instagram: { caption: igCaption },
          facebook: { title: fbTitle, description: fbDesc },
          linkedin: { comment: liComment, previewTitle: ytTitle },
        }),
      });
      const data = (await res.json()) as { campaignId?: string; error?: string };
      if (!res.ok) {
        showToast(data.error ?? "Failed to schedule campaign");
        return;
      }
      showToast(`Reel campaign scheduled (${data.campaignId?.slice(0, 8)}) on Cloudflare Cron.`);
      setTab("queue");
      void loadAll();
      return;
    }

    if (composeMode === "carousel") {
      if (carouselUrls.length === 0) {
        showToast("Upload at least 1 slide image to R2 first.");
        return;
      }
      const res = await fetch("/api/campaigns/carousel", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          mediaUrls: carouselUrls,
          scheduledAtUtc: localDateTimeToUtcIso(scheduleDate, socialTimeLocal),
          instagram: { caption: igCaption },
          facebook: { description: fbDesc },
          linkedin: { comment: liComment, previewTitle: fbTitle || title },
        }),
      });
      const data = (await res.json()) as { campaignId?: string; error?: string };
      if (!res.ok) {
        showToast(data.error ?? "Failed to schedule carousel");
        return;
      }
      showToast(`Carousel scheduled (${data.campaignId?.slice(0, 8)}) on Cloudflare Cron.`);
      setTab("queue");
      void loadAll();
      return;
    }

    if (!thumbUrl) {
      showToast("Upload a poster PNG/JPEG to R2 or paste a public image URL first.");
      return;
    }
    if (imagePlatforms.length === 0) {
      showToast("Select at least one platform for the image post.");
      return;
    }
    const scheduledAtUtc = localDateTimeToUtcIso(scheduleDate, socialTimeLocal);
    const captionFor = (p: Platform) =>
      p === "instagram_reels" ? igCaption : p === "facebook_pages" ? fbDesc : liComment;
    const titleFor = (p: Platform) => (p === "facebook_pages" ? fbTitle : title);

    const results = await Promise.all(
      imagePlatforms.map((platform) =>
        fetch("/api/campaigns/single", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            platform,
            postType: "image",
            title: titleFor(platform),
            caption: captionFor(platform),
            thumbUrl,
            scheduledAtUtc,
          }),
        })
      )
    );
    const failed = results.find((r) => !r.ok);
    if (failed) {
      const errData = (await failed.json().catch(() => ({}))) as { error?: string };
      showToast(errData.error ?? "Failed to schedule one or more image posts");
      return;
    }
    showToast(`Scheduled native image post to ${imagePlatforms.length} platform(s).`);
    setTab("queue");
    void loadAll();
  }

  async function handleSaveChannel(e: React.FormEvent) {
    e.preventDefault();
    const def = DEFAULT_TARGETS[chPlatform];
    const cleanName = chDisplayName.trim() || def.displayName;
    const cleanTargetId = chTargetId.trim() || def.targetId;
    const res = await fetch("/api/channels", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        chPlatform === "x_twitter"
          ? {
              platform: chPlatform,
              displayName: cleanName,
              targetId: cleanTargetId,
              clientId: xClientId,
              clientSecret: xClientSecret,
            }
          : {
              platform: chPlatform,
              displayName: cleanName,
              targetId: cleanTargetId,
              webhookUrl: chWebhook || undefined,
              carouselWebhookUrl: chCarouselWebhook || undefined,
              ...(chPlatform === "instagram_reels"
                ? {
                    metaAccessToken: metaAccessToken || undefined,
                    metaIgAppSecret: metaIgAppSecret || undefined,
                    metaVerifyToken: metaVerifyToken || undefined,
                  }
                : {}),
            }
      ),
    });
    if (res.ok) {
      if (chPlatform === "x_twitter") {
        window.location.href = "/api/x/oauth/start";
        return;
      }
      setChWebhook("");
      setChCarouselWebhook("");
      setMetaAccessToken("");
      setMetaIgAppSecret("");
      setMetaVerifyToken("");
      showToast(`Saved AES-GCM encrypted channel for ${cleanName}.`);
      void loadAll();
    } else {
      showToast("Provide a valid Webhook URL, OAuth 2.0 credentials, or Meta Instagram DM token/secret.");
    }
  }

  async function handleJobAction(jobId: string, action: "cancel" | "retry") {
    await fetch(`/api/jobs/${jobId}/${action}`, { method: "POST", credentials: "include" });
    showToast(`Job ${action === "cancel" ? "cancelled" : "re-queued"}.`);
    void loadAll();
  }

  async function handleRunDueNow() {
    const res = await fetch("/api/dispatch/run", { method: "POST", credentials: "include" });
    const data = (await res.json()) as { checked: number; published: number; failed: number };
    showToast(`Dispatcher ran: ${data.checked} due · ${data.published} published · ${data.failed} failed`);
    void loadAll();
  }

  const scheduledCount = useMemo(() => jobs.filter((j) => j.status === "scheduled").length, [jobs]);
  const publishedCount = useMemo(() => jobs.filter((j) => j.status === "published").length, [jobs]);
  const activeRuleCount = useMemo(() => rules.filter((r) => r.is_active === 1).length, [rules]);

  if (!authChecked) {
    return (
      <main className="min-h-dvh flex items-center justify-center stibe-ambient-bg">
        <div className="h-9 w-9 rounded-full border-2 border-white/80 border-t-transparent animate-spin" />
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main className="min-h-dvh flex flex-col items-center justify-center p-5 stibe-ambient-bg">
        <form onSubmit={handleLogin} className="glass-panel w-full max-w-[440px] rounded-[32px] p-8 sm:p-9 space-y-6">
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <img
                src="/brand/stibe-logo.png"
                alt="Stibe Labs"
                className="h-11 -ml-1.5 object-contain invert brightness-200"
              />
              <span className="glass-pill px-3 py-1 rounded-full font-mono-tech text-[10px] uppercase tracking-[0.16em] text-white/85 flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-white shadow-[0_0_8px_#fff]" />
                SOCIAL STUDIO
              </span>
            </div>
            <div>
              <h1 className="text-2xl font-semibold tracking-[-0.03em] text-white">
                Autonomous Social &amp; AI Command.
              </h1>
              <p className="text-sm text-white/60 mt-1.5 leading-relaxed">
                24/7 Cloudflare Workers scheduler, R2 media vault, and Remote MCP server.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <label
              htmlFor="admin-password"
              className="block font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/60"
            >
              Admin Passphrase
            </label>
            <input
              id="admin-password"
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter Studio passphrase"
              className="glass-input w-full min-h-[48px] rounded-2xl px-4 text-base"
            />
            {authError && <p className="text-xs text-red-400 pt-1">{authError}</p>}
          </div>

          <button
            type="submit"
            className="btn-primary w-full min-h-[48px] rounded-full text-sm flex items-center justify-center gap-2 cursor-pointer"
          >
            <span>Sign In to Studio</span>
            <ArrowUpRight className="w-4 h-4" />
          </button>

          <div className="pt-3 border-t border-white/10 flex items-center justify-between font-mono-tech text-[10px] uppercase tracking-[0.14em] text-white/45">
            <span>CLOUDFLARE EDGE · D1 · R2</span>
            <a href="https://stibe.in" target="_blank" rel="noreferrer" className="hover:text-white">
              STIBE.IN ↗
            </a>
          </div>
        </form>
      </main>
    );
  }

  return (
    <div className="min-h-dvh flex flex-col stibe-ambient-bg text-white">
      {/* Floating Space Black Liquid Glass Header */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#010101]/75 backdrop-blur-2xl">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <img
              src="/brand/stibe-logo.png"
              alt="Stibe Labs"
              className="h-9 sm:h-10 -ml-1 object-contain invert brightness-200"
            />
            <span className="hidden md:inline-flex glass-pill px-3 py-1 rounded-full font-mono-tech text-[10px] uppercase tracking-[0.16em] text-white/80 items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.9)]" />
              SOCIAL STUDIO · EDGE CRON
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              className="btn-ghost min-h-[42px] min-w-[42px] px-3.5 rounded-full flex items-center justify-center gap-2 text-xs font-medium cursor-pointer"
              aria-label="Refresh data"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Sync</span>
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="btn-ghost min-h-[42px] min-w-[42px] px-3.5 rounded-full flex items-center justify-center gap-2 text-xs font-medium cursor-pointer"
              aria-label="Sign out"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Executive Telemetry Bento Strip (2x2 mobile, 4-col desktop) */}
      <section className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 pt-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            ["CHANNELS ONLINE", `${channels.length} / 5`, "Zapier + Direct X API"],
            ["SCHEDULED QUEUE", `${scheduledCount}`, `${publishedCount} published via Cron`],
            ["AUTO-REPLY ENGINE", `${activeRuleCount} LIVE`, `${leads.length} captured leads`],
            ["EDGE SCHEDULER", "*/5 MIN", "Cloudflare Workers · R2"],
          ].map(([label, metric, sub]) => (
            <div key={label} className="glass-tile rounded-2xl p-4 sm:p-5">
              <div className="font-mono-tech text-[10px] uppercase tracking-[0.16em] text-white/50">{label}</div>
              <div className="text-2xl sm:text-3xl font-semibold tracking-[-0.035em] text-white mt-1.5 tabular-nums">
                {metric}
              </div>
              <div className="text-xs text-white/55 mt-1">{sub}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Liquid Glass Segmented Navigation */}
      <nav aria-label="Studio sections" className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 pt-5">
        <div className="glass-panel rounded-2xl p-1.5 flex flex-wrap gap-1.5">
          {(
            [
              ["queue", `Queue (${jobs.length})`, CalendarClock],
              ["compose", "Compose Post", CloudUpload],
              ["autoreply", `Auto-Reply (${rules.length})`, MessageSquareReply],
              ["leads", `Leads (${leads.length})`, Inbox],
              ["ads", `Ads (${adCampaigns.length})`, Megaphone],
              ["channels", "MCP & Hooks", Cpu],
              ["logs", `Logs (${logs.length})`, ScrollText],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex-1 min-w-[120px] min-h-[42px] px-3.5 rounded-xl text-xs sm:text-sm font-medium flex items-center justify-center gap-2 transition-all cursor-pointer ${
                tab === id
                  ? "bg-white text-[#010101] font-semibold shadow-[0_6px_20px_rgba(255,255,255,0.18)]"
                  : "text-white/70 hover:text-white hover:bg-white/[0.06]"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>
      </nav>

      {toast && (
        <div className="max-w-[1280px] w-full mx-auto px-4 sm:px-6 mt-4">
          <div className="glass-pill rounded-2xl px-4 py-3 text-sm text-white flex items-center justify-between">
            <span>{toast}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/65 hover:text-white ml-4 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-4 sm:px-6 py-6">
        {tab === "compose" && (
          <form onSubmit={handleScheduleCompose} className="space-y-6">
            {/* Free ChatGPT / Any AI Chatbot Helper */}
            <section className="glass-panel rounded-3xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="h-9 w-9 rounded-2xl glass-pill flex items-center justify-center text-white">
                    <Sparkles className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-base font-semibold tracking-[-0.02em] text-white">
                      Free ChatGPT / Any Chatbot Copy Assistant
                    </h2>
                    <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50">
                      Works with Free ChatGPT, Gemini, or Claude — No Paid AI API Needed
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyChatGptPrompt()}
                  className="btn-primary min-h-[40px] px-4 rounded-full text-xs flex items-center gap-2 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy Prompt for ChatGPT
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder="Topic or rough idea (e.g. How we cut invoice delays by 80%)"
                  className="glass-input w-full min-h-[44px] rounded-2xl px-4 text-sm"
                />
                <input
                  value={aiLink}
                  onChange={(e) => setAiLink(e.target.value)}
                  placeholder="Optional website / CTA link (e.g. https://yourdomain.com)"
                  className="glass-input w-full min-h-[44px] rounded-2xl px-4 text-sm"
                />
              </div>

              <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-end">
                <textarea
                  rows={2}
                  value={aiPasteJson}
                  onChange={(e) => setAiPasteJson(e.target.value)}
                  placeholder='Paste ChatGPT JSON reply here, then click "Auto-Fill Copy"...'
                  className="glass-input flex-1 rounded-2xl p-3 text-xs leading-relaxed"
                />
                <button
                  type="button"
                  onClick={handleApplyAiJson}
                  className="btn-ghost min-h-[44px] px-5 rounded-full text-xs font-medium shrink-0 cursor-pointer"
                >
                  Auto-Fill Copy
                </button>
              </div>
            </section>

            <section className="glass-panel rounded-3xl p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold tracking-[-0.02em] text-white">
                    01 · Format, Media Vault (R2) &amp; Schedule ({localTzLabel})
                  </h2>
                  <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50 mt-0.5">
                    {composeMode === "reel"
                      ? "YouTube Shorts First → Instagram, Facebook & LinkedIn Chained"
                      : composeMode === "image"
                      ? "Native 4:5 / 1:1 Image Post (No Cropped Link Card)"
                      : "Multi-Image Carousel (IG, FB & LinkedIn)"}
                  </p>
                </div>

                <div className="glass-pill rounded-full p-1 flex gap-1">
                  {(
                    [
                      ["reel", "Video Reel", Video],
                      ["image", "Image Poster", ImageIcon],
                      ["carousel", "Carousel", Images],
                    ] as const
                  ).map(([mode, label, Icon]) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setComposeMode(mode)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer ${
                        composeMode === mode
                          ? "bg-white text-black font-semibold"
                          : "text-white/75 hover:text-white"
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                    Campaign Title
                  </label>
                  <input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    required
                    className="glass-input w-full min-h-[46px] rounded-2xl px-4 text-sm"
                  />
                </div>
                <div className={`grid gap-2.5 ${composeMode === "reel" ? "grid-cols-3" : "grid-cols-2"}`}>
                  <div>
                    <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                      Date (Local)
                    </label>
                    <input
                      type="date"
                      value={scheduleDate}
                      onChange={(e) => setScheduleDate(e.target.value)}
                      required
                      className="glass-input w-full min-h-[46px] rounded-2xl px-3 text-xs"
                    />
                  </div>
                  {composeMode === "reel" && (
                    <div>
                      <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                        YT Shorts
                      </label>
                      <input
                        type="time"
                        value={ytTimeLocal}
                        onChange={(e) => setYtTimeLocal(e.target.value)}
                        required
                        className="glass-input w-full min-h-[46px] rounded-2xl px-3 text-xs"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                      {composeMode === "reel" ? "IG/FB/LI" : "Publish Time"}
                    </label>
                    <input
                      type="time"
                      value={socialTimeLocal}
                      onChange={(e) => setSocialTimeLocal(e.target.value)}
                      required
                      className="glass-input w-full min-h-[46px] rounded-2xl px-3 text-xs"
                    />
                  </div>
                </div>
              </div>

              {composeMode === "reel" && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="glass-tile rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-white">Reel MP4 Video</span>
                      <label className="btn-ghost min-h-[36px] px-3.5 rounded-full text-xs font-medium flex items-center cursor-pointer">
                        {uploading === "video" ? "Uploading..." : "Upload MP4"}
                        <input
                          type="file"
                          accept="video/mp4"
                          className="hidden"
                          onChange={(e) => e.target.files?.[0] && void handleUpload(e.target.files[0], "video")}
                        />
                      </label>
                    </div>
                    <input
                      value={videoUrl}
                      onChange={(e) => setVideoUrl(e.target.value)}
                      placeholder="https://pub-...r2.dev/..."
                      required
                      className="glass-input w-full min-h-[44px] rounded-xl px-3.5 text-xs"
                    />
                  </div>

                  <div className="glass-tile rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-white">Cover Poster (Optional)</span>
                      <label className="btn-ghost min-h-[36px] px-3.5 rounded-full text-xs font-medium flex items-center cursor-pointer">
                        {uploading === "thumb_9x16" ? "Uploading..." : "Upload PNG/JPG"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          className="hidden"
                          onChange={(e) => e.target.files?.[0] && void handleUpload(e.target.files[0], "thumb_9x16")}
                        />
                      </label>
                    </div>
                    <input
                      value={thumbUrl}
                      onChange={(e) => setThumbUrl(e.target.value)}
                      placeholder="https://pub-...r2.dev/..."
                      className="glass-input w-full min-h-[44px] rounded-xl px-3.5 text-xs"
                    />
                  </div>
                </div>
              )}

              {composeMode === "image" && (
                <div className="space-y-4">
                  <div className="glass-tile rounded-2xl p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-white">Poster Image (PNG / JPEG)</span>
                      <label className="btn-ghost min-h-[36px] px-3.5 rounded-full text-xs font-medium flex items-center cursor-pointer">
                        {uploading === "thumb_9x16" ? "Uploading..." : "Upload Poster"}
                        <input
                          type="file"
                          accept="image/png,image/jpeg"
                          className="hidden"
                          onChange={(e) => e.target.files?.[0] && void handleUpload(e.target.files[0], "thumb_9x16")}
                        />
                      </label>
                    </div>
                    <input
                      value={thumbUrl}
                      onChange={(e) => setThumbUrl(e.target.value)}
                      placeholder="https://pub-...r2.dev/..."
                      required
                      className="glass-input w-full min-h-[44px] rounded-xl px-3.5 text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    {IMAGE_PLATFORMS.map((p) => {
                      const active = imagePlatforms.includes(p);
                      return (
                        <button
                          key={p}
                          type="button"
                          onClick={() => toggleImagePlatform(p)}
                          className={`min-h-[40px] px-4 rounded-full text-xs font-medium transition-all cursor-pointer ${
                            active
                              ? "bg-white text-black font-semibold"
                              : "glass-pill text-white/75 hover:text-white"
                          }`}
                        >
                          {PLATFORM_LABELS[p]}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {composeMode === "carousel" && (
                <div className="glass-tile rounded-2xl p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="text-sm font-medium text-white">
                        Carousel Slides ({carouselUrls.length}/10)
                      </span>
                      <p className="text-xs text-white/55">
                        IG &amp; FB publish all slides; LinkedIn uses Slide 1 unless a multi-image LinkedIn hook is set.
                      </p>
                    </div>
                    <label className="btn-ghost min-h-[36px] px-3.5 rounded-full text-xs font-medium flex items-center cursor-pointer">
                      {uploading === "carousel" ? "Uploading..." : "Add Slide (PNG/JPG)"}
                      <input
                        type="file"
                        accept="image/png,image/jpeg"
                        className="hidden"
                        onChange={(e) => e.target.files?.[0] && void handleUpload(e.target.files[0], "carousel")}
                      />
                    </label>
                  </div>
                  {carouselUrls.length > 0 && (
                    <div className="space-y-2">
                      {carouselUrls.map((url, idx) => (
                        <div key={`${url}-${idx}`} className="flex items-center gap-2">
                          <span className="font-mono-tech text-[11px] text-white/50 w-7">#{idx + 1}</span>
                          <input
                            value={url}
                            onChange={(e) =>
                              setCarouselUrls((prev) => prev.map((u, i) => (i === idx ? e.target.value : u)))
                            }
                            className="glass-input flex-1 min-h-[40px] rounded-xl px-3 text-xs"
                          />
                          <button
                            type="button"
                            onClick={() => setCarouselUrls((prev) => prev.filter((_, i) => i !== idx))}
                            className="p-2 rounded-full bg-white/5 hover:bg-red-500/20 text-white/60 hover:text-red-300 cursor-pointer"
                            aria-label={`Remove slide ${idx + 1}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>

            <section className="glass-panel rounded-3xl p-6 space-y-5">
              <div>
                <h2 className="text-lg font-semibold tracking-[-0.02em] text-white">
                  02 · Platform-Specific High-SEO Copy
                </h2>
                <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50 mt-0.5">
                  Max 5 Niche Hashtags · Tailored Per Platform
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {composeMode === "reel" && (
                  <div className="glass-tile rounded-2xl p-4 space-y-2.5">
                    <div className="flex items-center justify-between font-mono-tech text-[11px] uppercase tracking-[0.12em]">
                      <span className="text-white">YouTube Shorts</span>
                      <span className={ytTitle.length <= 55 ? "text-emerald-400" : "text-white/60"}>
                        {ytTitle.length}/55 chars
                      </span>
                    </div>
                    <input
                      value={ytTitle}
                      onChange={(e) => setYtTitle(e.target.value)}
                      className="glass-input w-full min-h-[42px] rounded-xl px-3 text-sm"
                    />
                    <textarea
                      rows={4}
                      value={ytDesc}
                      onChange={(e) => setYtDesc(e.target.value)}
                      className="glass-input w-full rounded-xl p-3 text-xs leading-relaxed"
                    />
                  </div>
                )}

                <div className="glass-tile rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between font-mono-tech text-[11px] uppercase tracking-[0.12em]">
                    <span className="text-white">Instagram</span>
                    <span className={countHashtags(igCaption) <= 5 ? "text-emerald-400" : "text-red-400"}>
                      {countHashtags(igCaption)}/5 tags
                    </span>
                  </div>
                  <textarea
                    rows={6}
                    value={igCaption}
                    onChange={(e) => setIgCaption(e.target.value)}
                    className="glass-input w-full rounded-xl p-3 text-xs leading-relaxed"
                  />
                </div>

                <div className="glass-tile rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between font-mono-tech text-[11px] uppercase tracking-[0.12em]">
                    <span className="text-white">Facebook Pages</span>
                    <span className="text-white/60">{countHashtags(fbDesc)}/5 tags</span>
                  </div>
                  <input
                    value={fbTitle}
                    onChange={(e) => setFbTitle(e.target.value)}
                    className="glass-input w-full min-h-[42px] rounded-xl px-3 text-sm"
                  />
                  <textarea
                    rows={4}
                    value={fbDesc}
                    onChange={(e) => setFbDesc(e.target.value)}
                    className="glass-input w-full rounded-xl p-3 text-xs leading-relaxed"
                  />
                </div>

                <div className="glass-tile rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between font-mono-tech text-[11px] uppercase tracking-[0.12em]">
                    <span className="text-white">LinkedIn Company</span>
                    <span className="text-white/60">{countHashtags(liComment)}/5 tags</span>
                  </div>
                  <textarea
                    rows={6}
                    value={liComment}
                    onChange={(e) => setLiComment(e.target.value)}
                    className="glass-input w-full rounded-xl p-3 text-xs leading-relaxed"
                  />
                </div>
              </div>

              <button
                type="submit"
                className="btn-primary w-full sm:w-auto min-h-[48px] px-7 rounded-full text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <span>
                  {composeMode === "reel"
                    ? "Schedule 4-Platform Reel Campaign"
                    : composeMode === "carousel"
                    ? "Schedule Multi-Slide Carousel"
                    : "Schedule Native Image Post"}
                </span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            </section>
          </form>
        )}

        {tab === "queue" && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold tracking-[-0.02em] text-white">
                  Scheduled Campaigns &amp; Platform Jobs
                </h2>
                <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50">
                  Cloudflare Workers Cron · Auto-Dispatch Every 5 Minutes
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleRunDueNow()}
                className="btn-primary min-h-[42px] px-5 rounded-full text-xs flex items-center gap-2 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Run Due Jobs Now
              </button>
            </div>

            {campaigns.length === 0 ? (
              <div className="glass-panel rounded-3xl p-10 text-center text-white/55 text-sm">
                No campaigns scheduled yet. Create one in Compose or via Remote MCP.
              </div>
            ) : (
              campaigns.map((camp) => (
                <div key={camp.id} className="glass-panel rounded-3xl p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold tracking-tight text-white">{camp.title}</h3>
                      <p className="font-mono-tech text-[11px] text-white/50 mt-0.5">
                        {camp.created_by} · {formatLocalDateTime(camp.created_at)}
                      </p>
                    </div>
                    <span
                      className={`px-3.5 py-1 rounded-full font-mono-tech text-[10px] uppercase tracking-[0.14em] ${
                        camp.status === "completed"
                          ? "bg-white text-black font-semibold"
                          : "glass-pill text-white/90"
                      }`}
                    >
                      {camp.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {jobs
                      .filter((j) => j.campaign_id === camp.id)
                      .map((j) => (
                        <div
                          key={j.id}
                          className="glass-tile rounded-2xl p-4 flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-white">{PLATFORM_LABELS[j.platform]}</div>
                            <div className="font-mono-tech text-[11px] text-white/50 mt-0.5">
                              {formatLocalDateTime(j.scheduled_at_utc)}
                            </div>
                            {j.error_message && (
                              <div className="text-xs text-red-400 mt-1 truncate">{j.error_message}</div>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`px-2.5 py-1 rounded-full font-mono-tech text-[10px] uppercase tracking-[0.1em] ${
                                j.status === "published"
                                  ? "bg-emerald-400/15 text-emerald-300 border border-emerald-400/25"
                                  : j.status === "failed"
                                  ? "bg-red-500/15 text-red-300 border border-red-500/25"
                                  : "bg-white/10 text-white/80 border border-white/15"
                              }`}
                            >
                              {j.status}
                            </span>
                            {j.external_post_url && (
                              <a
                                href={j.external_post_url}
                                target="_blank"
                                rel="noreferrer"
                                className="btn-ghost p-2 rounded-full"
                                aria-label="Open published post"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                              </a>
                            )}
                            {j.status === "scheduled" && (
                              <button
                                type="button"
                                onClick={() => void handleJobAction(j.id, "cancel")}
                                className="p-2 rounded-full bg-white/5 hover:bg-red-500/20 text-white/60 hover:text-red-300 transition-colors cursor-pointer"
                                aria-label="Cancel job"
                              >
                                <XCircle className="w-4 h-4" />
                              </button>
                            )}
                            {j.status === "failed" && (
                              <button
                                type="button"
                                onClick={() => void handleJobAction(j.id, "retry")}
                                className="btn-primary px-3 py-1 rounded-full text-xs cursor-pointer"
                              >
                                Retry
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              ))
            )}
          </section>
        )}

        {tab === "autoreply" && (
          <AutoReplyTab rules={rules} onRefresh={() => void loadAll()} onToast={showToast} />
        )}

        {tab === "leads" && <LeadsTab leads={leads} onRefresh={() => void loadAll()} onToast={showToast} />}

        {tab === "ads" && (
          <AdsTab accounts={adAccounts} campaigns={adCampaigns} onRefresh={() => void loadAll()} onToast={showToast} />
        )}

        {tab === "channels" && (
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form onSubmit={handleSaveChannel} className="glass-panel rounded-3xl p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-2xl glass-pill flex items-center justify-center text-white">
                  <Link2 className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base font-semibold tracking-tight text-white">Channel Webhooks (Zapier)</h2>
                  <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50">
                    AES-GCM Encrypted in Cloudflare D1
                  </p>
                </div>
              </div>

              <div>
                <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                  Platform
                </label>
                <select
                  value={chPlatform}
                  onChange={(e) => setChPlatform(e.target.value as Platform)}
                  className="glass-input w-full min-h-[46px] rounded-2xl px-3.5 text-sm bg-[#090909]"
                >
                  {(Object.keys(PLATFORM_LABELS) as Platform[]).map((p) => (
                    <option key={p} value={p}>
                      {PLATFORM_LABELS[p]}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                    Channel / Page Name
                  </label>
                  <input
                    value={chDisplayName}
                    onChange={(e) => setChDisplayName(e.target.value)}
                    placeholder={DEFAULT_TARGETS[chPlatform].displayName}
                    required
                    className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                    Page / Channel / Handle ID
                  </label>
                  <input
                    value={chTargetId}
                    onChange={(e) => setChTargetId(e.target.value)}
                    placeholder={DEFAULT_TARGETS[chPlatform].targetId}
                    required
                    className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
                  />
                </div>
              </div>

              {chPlatform === "x_twitter" ? (
                <div className="space-y-3">
                  <p className="text-xs text-white/60 leading-relaxed">
                    X OAuth 2.0 PKCE (Free Tier · 500 posts/mo). Paste your{" "}
                    <strong className="text-white">OAuth 2.0 Client ID &amp; Client Secret</strong> from{" "}
                    <a
                      href="https://console.x.com"
                      target="_blank"
                      rel="noreferrer"
                      className="text-white underline"
                    >
                      console.x.com
                    </a>{" "}
                    and click Save to authorize ↗
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      required
                      value={xClientId}
                      onChange={(e) => setXClientId(e.target.value)}
                      placeholder="OAuth 2.0 Client ID"
                      className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
                    />
                    <input
                      type="password"
                      required
                      value={xClientSecret}
                      onChange={(e) => setXClientSecret(e.target.value)}
                      placeholder="OAuth 2.0 Client Secret"
                      className="glass-input w-full min-h-[44px] rounded-2xl px-3.5 text-sm"
                    />
                  </div>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                      Video / Reel Catch Hook URL
                    </label>
                    <input
                      type="url"
                      value={chWebhook}
                      onChange={(e) => setChWebhook(e.target.value)}
                      placeholder="https://hooks.zapier.com/hooks/catch/..."
                      className="glass-input w-full min-h-[46px] rounded-2xl px-3.5 text-sm"
                    />
                  </div>

                  <div>
                    <label className="block font-mono-tech text-[11px] uppercase tracking-[0.12em] text-white/55 mb-1.5">
                      Multi-Image Carousel Catch Hook URL (IG / FB / LinkedIn optional)
                    </label>
                    <input
                      type="url"
                      value={chCarouselWebhook}
                      onChange={(e) => setChCarouselWebhook(e.target.value)}
                      placeholder="https://hooks.zapier.com/hooks/catch/..."
                      className="glass-input w-full min-h-[46px] rounded-2xl px-3.5 text-sm"
                    />
                  </div>

                  {chPlatform === "instagram_reels" && (
                    <div className="glass-tile rounded-2xl p-4 space-y-3 border border-white/15">
                      <div>
                        <div className="font-mono-tech text-[10px] uppercase tracking-[0.14em] text-emerald-400">
                          Meta Instagram Direct DM &amp; Follow-Gate (Optional)
                        </div>
                        <p className="text-[11px] text-white/55 mt-1">
                          Webhook Callback URL:{" "}
                          <code className="text-white/90">{`${window.location.origin}/api/webhooks/meta`}</code>
                        </p>
                      </div>
                      <input
                        type="password"
                        value={metaAccessToken}
                        onChange={(e) => setMetaAccessToken(e.target.value)}
                        placeholder="Instagram Access Token (IGAA... or EAA...)"
                        className="glass-input w-full min-h-[44px] rounded-xl px-3.5 text-xs"
                      />
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                        <input
                          type="password"
                          value={metaIgAppSecret}
                          onChange={(e) => setMetaIgAppSecret(e.target.value)}
                          placeholder="Instagram App Secret (for X-Hub-Signature)"
                          className="glass-input w-full min-h-[44px] rounded-xl px-3.5 text-xs"
                        />
                        <input
                          type="text"
                          value={metaVerifyToken}
                          onChange={(e) => setMetaVerifyToken(e.target.value)}
                          placeholder="Webhook Verify Token"
                          className="glass-input w-full min-h-[44px] rounded-xl px-3.5 text-xs"
                        />
                      </div>
                    </div>
                  )}
                </>
              )}

              <button type="submit" className="btn-primary min-h-[44px] px-6 rounded-full text-sm cursor-pointer">
                Save Encrypted Channel
              </button>

              <div className="pt-4 border-t border-white/10 space-y-2.5">
                <h3 className="font-mono-tech text-[10px] uppercase tracking-[0.16em] text-white/50">
                  Connected Channels ({channels.length})
                </h3>
                {channels.length === 0 ? (
                  <p className="text-xs text-white/45">No channels configured yet.</p>
                ) : (
                  channels.map((ch) => (
                    <div
                      key={ch.platform}
                      className="glass-tile rounded-xl px-4 py-3 flex items-center justify-between text-xs"
                    >
                      <span className="font-medium text-white">{ch.display_name}</span>
                      <span className="flex items-center gap-1.5 font-mono-tech text-[11px] text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" /> ACTIVE
                      </span>
                    </div>
                  ))
                )}
              </div>
            </form>

            <div className="glass-panel rounded-3xl p-6 space-y-4">
              <div className="flex items-center gap-2.5">
                <div className="h-9 w-9 rounded-2xl glass-pill flex items-center justify-center text-white">
                  <Cpu className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-base font-semibold tracking-tight text-white">Remote MCP Server</h2>
                  <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50">
                    Connect Antigravity / AI Agents
                  </p>
                </div>
              </div>
              <p className="text-xs text-white/60 leading-relaxed">
                Connect any MCP-compatible AI agent to schedule Reels &amp; Carousels, manage auto-reply rules, and
                inspect live dispatch logs directly on Cloudflare Edge.
              </p>
              <pre className="glass-tile rounded-2xl p-4 text-xs text-white/85 overflow-x-auto">
{`{
  "mcpServers": {
    "stibe-social-studio": {
      "url": "${typeof window !== "undefined" ? window.location.origin : "https://your-worker.workers.dev"}/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_MCP_API_KEY>"
      }
    }
  }
}`}
              </pre>
              <div className="text-xs text-white/60 space-y-1.5">
                <p className="font-mono-tech text-[10px] uppercase tracking-[0.14em] text-white/80">
                  Exposed MCP Tools (12+)
                </p>
                <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 font-mono-tech text-[11px] text-white/70">
                  <li>· list_campaigns</li>
                  <li>· schedule_plan_a_campaign</li>
                  <li>· schedule_carousel_campaign</li>
                  <li>· reschedule_or_cancel_job</li>
                  <li>· configure_channel_webhook</li>
                  <li>· upsert_auto_reply_rule</li>
                  <li>· list_leads</li>
                  <li>· create_ad_campaign</li>
                </ul>
              </div>
            </div>
          </section>
        )}

        {tab === "logs" && (
          <section className="glass-panel rounded-3xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold tracking-tight text-white">Cloudflare Cron &amp; Dispatch Logs</h2>
              <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50">
                Real-Time Execution Audit Trail
              </p>
            </div>
            {logs.length === 0 ? (
              <p className="text-sm text-white/50">No publish logs recorded yet.</p>
            ) : (
              <div className="space-y-2.5">
                {logs.map((l) => (
                  <div key={l.id} className="glass-tile rounded-2xl p-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={`font-mono-tech uppercase ${
                          l.level === "error" ? "text-red-400" : "text-emerald-400"
                        }`}
                      >
                        [{l.level}] {l.message}
                      </span>
                      <span className="font-mono-tech text-white/45">{formatLocalDateTime(l.created_at)}</span>
                    </div>
                    {l.response_snippet && (
                      <pre className="mt-2 text-[11px] text-white/60 overflow-x-auto">{l.response_snippet}</pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Whisper-quiet stibe.in footer */}
      <footer className="border-t border-white/10 py-4 px-4 sm:px-6">
        <div className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-between gap-2 font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/45">
          <span>STIBE SOCIAL STUDIO · BUILT BY STIBE LABS</span>
          <a
            href="https://stibe.in"
            target="_blank"
            rel="noreferrer"
            className="text-white/70 hover:text-white transition-colors"
          >
            WWW.STIBE.IN ↗
          </a>
        </div>
      </footer>
    </div>
  );
};
