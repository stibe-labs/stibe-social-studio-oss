import React from "react";
import { Flame, Inbox } from "lucide-react";

export interface LeadRow {
  id: string;
  source_platform: string;
  external_user_handle: string | null;
  full_name: string | null;
  contact_info: string | null;
  message_text: string;
  auto_reply_sent: number;
  dm_sent: number;
  temperature: "hot" | "warm" | "cold";
  status: "new" | "contacted" | "qualified" | "won" | "archived";
  created_at: string;
}

export const LeadsTab: React.FC<{
  leads: LeadRow[];
  onRefresh: () => void;
  onToast: (msg: string) => void;
}> = ({ leads, onRefresh, onToast }) => {
  async function updateStatus(id: string, status: LeadRow["status"]) {
    const res = await fetch(`/api/leads/${id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      onToast(`Lead marked as ${status}`);
      onRefresh();
    }
  }

  return (
    <section className="glass-panel rounded-3xl p-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-2xl glass-pill flex items-center justify-center text-white">
            <Inbox className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-semibold tracking-tight text-white">Unified Lead Inbox ({leads.length})</h2>
            <p className="font-mono-tech text-[11px] uppercase tracking-[0.14em] text-white/50">
              IG · FB · YouTube · LinkedIn · Ad Leads
            </p>
          </div>
        </div>
      </div>

      {leads.length === 0 ? (
        <div className="glass-tile rounded-2xl py-10 px-4 text-center text-sm text-white/55">
          No inbound leads captured yet. Connect comment or lead triggers to{" "}
          <code className="text-white/85">/api/webhooks/inbound</code>.
        </div>
      ) : (
        <div className="space-y-3">
          {leads.map((l) => (
            <div
              key={l.id}
              className="glass-tile rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
            >
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-white">
                    {l.full_name || l.external_user_handle || "Inbound Prospect"}
                  </span>
                  <span className="glass-pill px-2.5 py-0.5 rounded-full font-mono-tech text-[10px] uppercase tracking-[0.12em] text-white/80">
                    {l.source_platform}
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-mono-tech text-[10px] uppercase tracking-[0.12em] flex items-center gap-1 ${
                      l.temperature === "hot"
                        ? "bg-white text-black font-semibold"
                        : "bg-white/10 text-white/75 border border-white/15"
                    }`}
                  >
                    {l.temperature === "hot" && <Flame className="w-3 h-3" />}
                    {l.temperature}
                  </span>
                  {l.auto_reply_sent === 1 && (
                    <span className="font-mono-tech text-[10px] uppercase tracking-[0.12em] text-emerald-400">
                      · Auto-Replied
                    </span>
                  )}
                </div>
                <p className="text-sm text-white/75">{l.message_text}</p>
                {l.contact_info && <p className="font-mono-tech text-xs text-white/65">Contact: {l.contact_info}</p>}
              </div>

              <select
                value={l.status}
                onChange={(e) => void updateStatus(l.id, e.target.value as LeadRow["status"])}
                className="glass-input min-h-[42px] rounded-xl px-3 text-xs font-medium bg-[#090909] shrink-0"
              >
                <option value="new">New</option>
                <option value="contacted">Contacted</option>
                <option value="qualified">Qualified</option>
                <option value="won">Won</option>
                <option value="archived">Archived</option>
              </select>
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
