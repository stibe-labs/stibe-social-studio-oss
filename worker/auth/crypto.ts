const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  const binary = atob(padded);
  const buf = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export async function timingSafeEqualStr(a: string, b: string): Promise<boolean> {
  const aHash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(a)));
  const bHash = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(b)));
  let diff = 0;
  for (let i = 0; i < aHash.length; i++) diff |= aHash[i] ^ bHash[i];
  return diff === 0;
}

export async function hashPasswordPbkdf2(password: string, saltHex?: string): Promise<string> {
  const salt = saltHex
    ? new Uint8Array(saltHex.match(/.{1,2}/g)!.map((b) => parseInt(b, 16)))
    : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: 100_000 },
    key,
    256
  );
  const saltOut = Array.from(salt).map((b) => b.toString(16).padStart(2, "0")).join("");
  const hashOut = Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `pbkdf2$${saltOut}$${hashOut}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash.startsWith("pbkdf2$")) {
    return timingSafeEqualStr(password, storedHash);
  }
  const parts = storedHash.split("$");
  if (parts.length !== 3) return false;
  const computed = await hashPasswordPbkdf2(password, parts[1]);
  return timingSafeEqualStr(computed, storedHash);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signSessionToken(subject: string, secret: string, ttlSec = 60 * 60 * 24 * 7): Promise<string> {
  const payload = JSON.stringify({ sub: subject, exp: Math.floor(Date.now() / 1000) + ttlSec });
  const encoded = toBase64Url(encoder.encode(payload));
  const key = await importHmacKey(secret);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(encoded)));
  return `${encoded}.${toBase64Url(sig)}`;
}

export async function verifySessionToken(token: string, secret: string): Promise<{ sub: string } | null> {
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const sigStr = token.slice(dot + 1);
  try {
    const key = await importHmacKey(secret);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      fromBase64Url(sigStr),
      encoder.encode(encoded)
    );
    if (!valid) return null;
    const parsed = JSON.parse(decoder.decode(fromBase64Url(encoded))) as { sub?: string; exp?: number };
    if (!parsed.sub || !parsed.exp || parsed.exp < Math.floor(Date.now() / 1000)) return null;
    return { sub: parsed.sub };
  } catch {
    return null;
  }
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptJson(data: unknown, secret: string): Promise<string> {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(JSON.stringify(data)))
  );
  return `${toBase64Url(iv)}.${toBase64Url(ct)}`;
}

export async function decryptJson<T>(cipherText: string, secret: string): Promise<T> {
  const [ivStr, ctStr] = cipherText.split(".");
  if (!ivStr || !ctStr) throw new Error("Invalid encrypted payload");
  const key = await deriveAesKey(secret);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64Url(ivStr) },
    key,
    fromBase64Url(ctStr)
  );
  return JSON.parse(decoder.decode(pt)) as T;
}

export function detectMagicMediaType(header: Uint8Array): "video/mp4" | "image/png" | "image/jpeg" | null {
  if (header.length >= 12) {
    // MP4 / ISO Base Media: bytes 4..7 == "ftyp"
    if (header[4] === 0x66 && header[5] === 0x74 && header[6] === 0x79 && header[7] === 0x70) {
      return "video/mp4";
    }
  }
  if (header.length >= 8) {
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) {
      return "image/png";
    }
  }
  if (header.length >= 3) {
    // JPEG: FF D8 FF
    if (header[0] === 0xff && header[1] === 0xd8 && header[2] === 0xff) {
      return "image/jpeg";
    }
  }
  return null;
}
