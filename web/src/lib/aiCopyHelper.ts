export interface AiCopyFields {
  title: string;
  youtubeTitle: string;
  youtubeDescription: string;
  instagramCaption: string;
  facebookTitle: string;
  facebookDescription: string;
  linkedinComment: string;
}

/**
 * Builds a copy-paste prompt that works in Free ChatGPT, Gemini, Claude, or any chatbot
 * so non-technical users can generate platform-ready copy without paid APIs or MCP.
 */
export function buildChatGptPrompt(topic: string, websiteUrl: string, mode: "reel" | "image" | "carousel"): string {
  const cleanTopic = topic.trim() || "How our team automates manual operations in weeks";
  const linkLine = websiteUrl.trim() ? `Website / CTA URL: ${websiteUrl.trim()}` : "No external link required.";
  const formatHint =
    mode === "reel"
      ? "short-form vertical video reel"
      : mode === "carousel"
      ? "multi-slide image carousel (include a natural 'swipe through' CTA on IG/FB/LinkedIn)"
      : "single high-impact social poster image";

  return [
    `Write high-SEO social media copy for a ${formatHint}.`,
    `Topic: ${cleanTopic}`,
    linkLine,
    "",
    "Rules:",
    "- Use clear, engaging English.",
    "- Include 3 to 5 specific hashtags max per platform (never > 5).",
    "- Keep youtubeTitle under 55 characters (no #Shorts in the title).",
    "- Include a Save or DM/Share CTA in instagramCaption.",
    "- Return ONLY valid JSON matching this exact schema (no extra commentary needed):",
    "",
    JSON.stringify(
      {
        title: "Internal campaign title",
        youtubeTitle: "Curiosity hook under 55 chars",
        youtubeDescription: "2-3 sentence summary + CTA + #Shorts and 3-4 tags",
        instagramCaption: "Hook + value + Save/DM CTA + 3-5 hashtags",
        facebookTitle: "Clear headline",
        facebookDescription: "Engaging summary + CTA + 3-5 hashtags",
        linkedinComment: "B2B insight + takeaway + 3-5 hashtags",
      },
      null,
      2
    ),
  ].join("\n");
}

/**
 * Extracts and validates AI-generated JSON copy from ChatGPT / Gemini / Claude responses,
 * tolerating markdown code fences or surrounding conversational prose.
 */
export function parseAiCopyResponse(rawText: string): Partial<AiCopyFields> {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Paste the JSON reply from ChatGPT or any AI chatbot first.");
  }

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace <= firstBrace) {
    throw new Error("Could not find a JSON object in the pasted AI reply. Ask ChatGPT to reply with JSON.");
  }

  const parsed = JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<string, unknown>;
  const pick = (key: keyof AiCopyFields): string | undefined =>
    typeof parsed[key] === "string" && parsed[key].trim().length > 0 ? parsed[key].trim() : undefined;

  const result: Partial<AiCopyFields> = {
    title: pick("title"),
    youtubeTitle: pick("youtubeTitle"),
    youtubeDescription: pick("youtubeDescription"),
    instagramCaption: pick("instagramCaption"),
    facebookTitle: pick("facebookTitle"),
    facebookDescription: pick("facebookDescription"),
    linkedinComment: pick("linkedinComment"),
  };

  if (!Object.values(result).some(Boolean)) {
    throw new Error("The JSON did not contain any recognized copy fields.");
  }
  return result;
}

/**
 * Converts a browser-local YYYY-MM-DD date and HH:MM time to an ISO-8601 UTC timestamp.
 */
export function localDateTimeToUtcIso(dateStr: string, timeStr: string): string {
  const local = new Date(`${dateStr}T${timeStr}:00`);
  if (Number.isNaN(local.getTime())) {
    throw new Error("Invalid date or time");
  }
  return local.toISOString();
}

/**
 * Formats a UTC ISO timestamp in the user's local browser timezone.
 */
export function formatLocalDateTime(utcIso: string): string {
  try {
    return new Date(utcIso).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
      timeZoneName: "short",
    });
  } catch {
    return utcIso;
  }
}
