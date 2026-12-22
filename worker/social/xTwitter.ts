// Direct X (Twitter) API v2 client supporting OAuth 2.0 PKCE (apps created >= Dec 1, 2026) & OAuth 1.0a fallback

export interface XTwitterOAuth2Credentials {
  clientId: string;
  clientSecret: string;
  accessToken?: string;
  refreshToken?: string;
  expiresAt?: number;
}

export interface XTwitterOAuth1Credentials {
  apiKey: string;
  apiSecret: string;
  accessToken: string;
  accessTokenSecret: string;
}

function pctEncode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

async function hmacSha1Base64(key: string, data: string): Promise<string> {
  const enc = new TextEncoder();
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", cryptoKey, enc.encode(data));
  const bytes = new Uint8Array(sig);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

export async function buildOAuth1Header(
  method: string,
  url: string,
  creds: XTwitterOAuth1Credentials,
  extraParams: Record<string, string> = {}
): Promise<string> {
  const nonceBytes = crypto.getRandomValues(new Uint8Array(16));
  const nonce = Array.from(nonceBytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const timestamp = Math.floor(Date.now() / 1000).toString();

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: creds.apiKey,
    oauth_nonce: nonce,
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: timestamp,
    oauth_token: creds.accessToken,
    oauth_version: "1.0",
  };

  const allParams: Record<string, string> = { ...oauthParams, ...extraParams };
  const paramStr = Object.keys(allParams)
    .sort()
    .map((k) => `${pctEncode(k)}=${pctEncode(allParams[k])}`)
    .join("&");

  const baseUrl = url.split("?")[0];
  const baseString = `${method.toUpperCase()}&${pctEncode(baseUrl)}&${pctEncode(paramStr)}`;
  const signingKey = `${pctEncode(creds.apiSecret)}&${pctEncode(creds.accessTokenSecret)}`;
  const signature = await hmacSha1Base64(signingKey, baseString);

  const headerParams: Record<string, string> = { ...oauthParams, oauth_signature: signature };
  const headerStr = Object.keys(headerParams)
    .sort()
    .map((k) => `${pctEncode(k)}="${pctEncode(headerParams[k])}"`)
    .join(", ");
  return `OAuth ${headerStr}`;
}

export async function refreshXOAuth2Token(
  creds: XTwitterOAuth2Credentials
): Promise<XTwitterOAuth2Credentials> {
  if (creds.accessToken && creds.expiresAt && creds.expiresAt > Date.now() + 60_000) {
    return creds;
  }
  if (!creds.refreshToken) {
    throw new Error("X OAuth 2.0 not authorized yet. Click 'Connect X Account' in MCP & Hooks.");
  }
  const basicAuth = btoa(`${creds.clientId}:${creds.clientSecret}`);
  const body = new URLSearchParams({
    refresh_token: creds.refreshToken,
    grant_type: "refresh_token",
    client_id: creds.clientId,
  });
  const resp = await fetch("https://api.x.com/2/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await resp.text();
  if (!resp.ok) {
    throw new Error(`X OAuth 2.0 refresh HTTP ${resp.status}: ${text.slice(0, 250)}`);
  }
  const data = JSON.parse(text) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };
  return {
    ...creds,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? creds.refreshToken,
    expiresAt: Date.now() + (data.expires_in ?? 7200) * 1000,
  };
}

async function uploadImageOAuth2(imageUrl: string, accessToken: string): Promise<string | null> {
  try {
    const imgResp = await fetch(imageUrl, { signal: AbortSignal.timeout(15_000) });
    if (!imgResp.ok) return null;
    const blob = await imgResp.blob();
    if (blob.size === 0 || blob.size > 5 * 1024 * 1024) return null;

    const form = new FormData();
    form.append("media", blob, "image.png");
    form.append("media_category", "tweet_image");

    const resp = await fetch("https://api.x.com/2/media/upload", {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
      body: form,
      signal: AbortSignal.timeout(20_000),
    });
    if (!resp.ok) return null;
    const parsed = (await resp.json()) as { data?: { id?: string } };
    return parsed.data?.id ?? null;
  } catch {
    return null;
  }
}

export async function publishToXTwitterOAuth2(
  rawCreds: XTwitterOAuth2Credentials,
  text: string,
  imageUrls: string[] = []
): Promise<{ id: string; url: string; updatedCreds: XTwitterOAuth2Credentials }> {
  const creds = await refreshXOAuth2Token(rawCreds);
  const accessToken = creds.accessToken!;

  const mediaIds: string[] = [];
  for (const imgUrl of imageUrls.slice(0, 4)) {
    const id = await uploadImageOAuth2(imgUrl, accessToken);
    if (id) mediaIds.push(id);
  }

  const payload: { text: string; media?: { media_ids: string[] } } = {
    text: text.slice(0, 280),
  };
  if (mediaIds.length > 0) {
    payload.media = { media_ids: mediaIds };
  }

  const resp = await fetch("https://api.x.com/2/tweets", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(15_000),
  });
  const bodyText = await resp.text();
  if (!resp.ok) {
    throw new Error(`X API HTTP ${resp.status}: ${bodyText.slice(0, 300)}`);
  }
  const parsed = JSON.parse(bodyText) as { data?: { id?: string } };
  const id = parsed.data?.id ?? "";
  return {
    id,
    url: id ? `https://x.com/i/web/status/${id}` : "https://x.com",
    updatedCreds: creds,
  };
}

export async function publishToXTwitter(
  creds: XTwitterOAuth1Credentials,
  text: string
): Promise<{ id: string; url: string }> {
  const tweetUrl = "https://api.x.com/2/tweets";
  const auth = await buildOAuth1Header("POST", tweetUrl, creds);
  const resp = await fetch(tweetUrl, {
    method: "POST",
    headers: {
      Authorization: auth,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ text: text.slice(0, 280) }),
    signal: AbortSignal.timeout(15_000),
  });
  const bodyText = await resp.text();
  if (!resp.ok) {
    throw new Error(`X API HTTP ${resp.status}: ${bodyText.slice(0, 300)}`);
  }
  const parsed = JSON.parse(bodyText) as { data?: { id?: string } };
  const id = parsed.data?.id ?? "";
  return {
    id,
    url: id ? `https://x.com/i/web/status/${id}` : "https://x.com",
  };
}
