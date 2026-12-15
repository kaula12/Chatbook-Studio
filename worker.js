// Cloudflare Worker entrypoint for Chaptered
// Serves static assets from ./public, manages private client sessions & print orders,
// enforces strict R2 isolation & upload authorization, and handles QR media streaming.

const ALLOWED_MEDIA_MIME_BY_EXT = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  "3gp": "video/3gpp",
  "3gpp": "video/3gpp",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
  wav: "audio/wav",
  aac: "audio/aac",
  amr: "audio/amr",
  caf: "audio/x-caf"
};

const ALLOWED_IMAGE_MIME_BY_EXT = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif"
};

const ALL_SAFE_MIME_BY_EXT = {
  ...ALLOWED_MEDIA_MIME_BY_EXT,
  ...ALLOWED_IMAGE_MIME_BY_EXT
};

const MAX_MEDIA_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB per video/voice note
const MAX_ASSET_UPLOAD_BYTES = 15 * 1024 * 1024;  // 15 MB per cover/chat/memory photo
const MAX_MANIFEST_BYTES = 25 * 1024 * 1024;      // 25 MB max order manifest JSON

const APP_HTML_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' blob: data:",
  "media-src 'self' blob:",
  "connect-src 'self' blob:",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'"
].join("; ");

const PLAYER_HTML_CSP = [
  "default-src 'self'",
  "script-src 'none'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "media-src 'self' https:",
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'"
].join("; ");

const MEDIA_SANDBOX_CSP = "default-src 'none'; media-src 'self'; img-src 'self'; style-src 'unsafe-inline'; script-src 'none'; object-src 'none'";

// Lightweight per-isolate brute-force protection for Admin auth & Session PIN attempts
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000;
const RATE_LIMIT_MAX_FAILS = 10;
const failedAttempts = new Map();

function getClientIp(request) {
  return (
    request.headers.get("cf-connecting-ip") ||
    (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
    "unknown"
  );
}

function isRateLimited(bucketKey) {
  const rec = failedAttempts.get(bucketKey);
  if (!rec) return false;
  if (Date.now() - rec.firstAt > RATE_LIMIT_WINDOW_MS) {
    failedAttempts.delete(bucketKey);
    return false;
  }
  return rec.count >= RATE_LIMIT_MAX_FAILS;
}

function recordFailedAttempt(bucketKey) {
  if (failedAttempts.size > 500) {
    const cutoff = Date.now() - RATE_LIMIT_WINDOW_MS;
    for (const [k, v] of failedAttempts.entries()) {
      if (v.firstAt < cutoff) failedAttempts.delete(k);
    }
  }
  const now = Date.now();
  const rec = failedAttempts.get(bucketKey);
  if (!rec || now - rec.firstAt > RATE_LIMIT_WINDOW_MS) {
    failedAttempts.set(bucketKey, { count: 1, firstAt: now });
  } else {
    rec.count++;
  }
}

function clearFailedAttempts(bucketKey) {
  failedAttempts.delete(bucketKey);
}

function getFileExtension(filename) {
  const base = String(filename || "").split("/").pop() || "";
  const idx = base.lastIndexOf(".");
  if (idx <= 0 || idx === base.length - 1) return "";
  return base.slice(idx + 1).toLowerCase();
}

function resolveAllowedMediaMime(filename, mediaHint) {
  const ext = getFileExtension(filename);
  if (!ext || !ALLOWED_MEDIA_MIME_BY_EXT[ext]) return "";
  if (ext === "mp4" && mediaHint === "audio") return "audio/mp4";
  return ALLOWED_MEDIA_MIME_BY_EXT[ext];
}

function resolveAllowedImageMime(filename) {
  const ext = getFileExtension(filename);
  if (!ext || !ALLOWED_IMAGE_MIME_BY_EXT[ext]) return "";
  return ALLOWED_IMAGE_MIME_BY_EXT[ext];
}

function inferSafeServeContentType(filename, storedType, mediaHint) {
  const ext = getFileExtension(filename);
  if (ext === "mp4" && mediaHint === "audio") return "audio/mp4";
  if (ext && ALL_SAFE_MIME_BY_EXT[ext]) return ALL_SAFE_MIME_BY_EXT[ext];
  if (storedType && /^(video|audio|image)\/(mp4|quicktime|webm|mpeg|ogg|opus|wav|aac|jpeg|png|webp|gif)$/i.test(storedType)) {
    return storedType;
  }
  return "application/octet-stream";
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeFilenameForHeader(name) {
  return String(name || "media.bin")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .slice(0, 140) || "media.bin";
}

function getR2Bucket(env) {
  if (!env) return null;
  if (env.MEDIA_BUCKET) return env.MEDIA_BUCKET;
  for (const [k, v] of Object.entries(env)) {
    if (
      k !== "ASSETS" &&
      v &&
      typeof v.put === "function" &&
      typeof v.get === "function" &&
      typeof v.head === "function"
    ) {
      return v;
    }
  }
  return null;
}

function applyBaseSecurityHeaders(headers) {
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  return headers;
}

function jsonResponse(payload, status = 200) {
  const headers = applyBaseSecurityHeaders(new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  }));
  return new Response(JSON.stringify(payload), { status, headers });
}

function constantTimeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa.length || !sb.length) return false;
  let diff = sa.length ^ sb.length;
  const len = Math.max(sa.length, sb.length);
  for (let i = 0; i < len; i++) {
    const ca = i < sa.length ? sa.charCodeAt(i) : 0;
    const cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

function checkAdminAuth(request, env, { trackRateLimit = true } = {}) {
  const secret = env && env.ADMIN_SECRET;
  if (!secret || String(secret).trim().length < 6) {
    return {
      ok: false,
      status: 503,
      error:
        "ADMIN_SECRET is not configured. Run `npx wrangler secret put ADMIN_SECRET` in your Worker directory."
    };
  }
  const rlKey = `admin:${getClientIp(request)}`;
  if (trackRateLimit && isRateLimited(rlKey)) {
    return {
      ok: false,
      status: 429,
      error: "Too many failed admin login attempts. Please wait 5 minutes and try again."
    };
  }
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!constantTimeEqual(token, secret)) {
    if (trackRateLimit && token) recordFailedAttempt(rlKey);
    return { ok: false, status: 401, error: "Invalid admin passcode." };
  }
  if (trackRateLimit) clearFailedAttempts(rlKey);
  return { ok: true };
}

function sanitizeId(raw) {
  return String(raw || "").replace(/[^a-zA-Z0-9_-]/g, "");
}

function isValidSessionId(id) {
  return /^[a-zA-Z0-9_-]{4,64}$/.test(String(id || ""));
}

function isValidAssetName(name) {
  const s = String(name || "");
  return (
    s.length >= 1 &&
    s.length <= 140 &&
    /^[a-zA-Z0-9._-]+$/.test(s) &&
    !s.includes("..") &&
    !s.startsWith(".")
  );
}

function isBlockedPrivateMediaKey(key) {
  const lower = String(key || "").toLowerCase().replace(/^\/+/, "");
  return (
    !lower ||
    lower.includes("..") ||
    lower.includes("\\") ||
    lower.startsWith("sessions/") ||
    lower.startsWith("orders/") ||
    lower === "sessions" ||
    lower === "orders"
  );
}

function generateSessionId() {
  const bytes = new Uint8Array(12); // 96 bits of CSPRNG entropy
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
  return `cb_${hex}`;
}

function generateOrderCode() {
  const num = 1000 + Math.floor(Math.random() * 9000);
  return `CH-${num}`;
}

async function readJsonKey(bucket, key) {
  try {
    const obj = await bucket.get(key);
    if (!obj) return null;
    return await obj.json();
  } catch (e) {
    return null;
  }
}

async function putViaR2RestApi(env, key, body, contentType, cacheControl) {
  const accountId = env && env.CF_ACCOUNT_ID;
  const token = env && env.CF_R2_API_TOKEN;
  if (!accountId || !token) return false;
  const bucketName = (env && env.R2_BUCKET_NAME) || "chatbook-media";
  const encodedKey = key.split("/").map(seg => encodeURIComponent(seg)).join("/");
  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/r2/buckets/${encodeURIComponent(bucketName)}/objects/${encodedKey}`;
  const headers = {
    "Authorization": `Bearer ${token}`,
    "Content-Type": contentType || "application/octet-stream"
  };
  if (cacheControl) headers["Cache-Control"] = cacheControl;
  const res = await fetch(endpoint, { method: "PUT", headers, body });
  if (!res.ok) {
    const errTxt = await res.text().catch(() => "");
    throw new Error(`R2 REST upload failed (HTTP ${res.status}): ${errTxt.slice(0, 140)}`);
  }
  return true;
}

async function writeJsonKey(bucket, key, data, env) {
  const bytes = new TextEncoder().encode(JSON.stringify(data, null, 2));
  if (env && env.CF_ACCOUNT_ID && env.CF_R2_API_TOKEN) {
    await putViaR2RestApi(env, key, bytes, "application/json; charset=utf-8", "no-store");
    return;
  }
  const opts = {
    httpMetadata: {
      contentType: "application/json; charset=utf-8",
      cacheControl: "no-store"
    }
  };
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await bucket.put(key, bytes, opts);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt === 0) {
        await new Promise(r => setTimeout(r, 250));
      }
    }
  }
  throw lastErr;
}

async function notifyOrderSubmitted(env, session, origin) {
  const webhookUrl = env && env.NOTIFY_WEBHOOK_URL;
  if (!webhookUrl) return { sent: false, reason: "not_configured" };
  try {
    const parsedWebhook = new URL(webhookUrl);
    if (parsedWebhook.protocol !== "https:") {
      return { sent: false, reason: "insecure_webhook_url" };
    }
    const adminUrl = `${origin}/admin`;
    const printUrl = `${origin}/?adminOrder=${session.sessionId}`;
    const text = [
      "📖 **New Chaptered Order Submitted!**",
      `• **Order:** ${session.orderCode}`,
      `• **Client:** ${session.clientName}`,
      `• **Tier:** ${session.tierName} (${session.submittedPages || "?"} / ${session.maxPages} pages)`,
      `• **Messages:** ${(session.submittedMessages || 0).toLocaleString()}`,
      `• **Admin Dashboard:** ${adminUrl}`,
      `• **Open Print Studio:** ${printUrl}`
    ].join("\n");

    const isDiscord = /discord(?:app)?\.com\/api\/webhooks\//i.test(webhookUrl);
    const payload = isDiscord ? { content: text } : { content: text, text };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Chaptered/1.0"
        },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      return { sent: resp.ok, status: resp.status };
    } finally {
      clearTimeout(timer);
    }
  } catch (e) {
    return { sent: false, reason: e.message || "error" };
  }
}

async function serveStaticHtml(env, origin, assetPath, request, { noStore = false } = {}) {
  let res = await env.ASSETS.fetch(new Request(new URL(assetPath, origin), request));
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get("location");
    if (loc) {
      res = await env.ASSETS.fetch(new Request(new URL(loc, origin), request));
    }
  }
  const headers = applyBaseSecurityHeaders(new Headers(res.headers));
  const ct = (headers.get("content-type") || "").toLowerCase();
  if (ct.includes("text/html") || assetPath === "/" || assetPath.endsWith(".html")) {
    headers.set("Content-Security-Policy", APP_HTML_CSP);
    headers.set("X-Frame-Options", "DENY");
    headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (noStore) headers.set("Cache-Control", "no-store");
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

async function putUploadedFile(bucket, key, file, contentType, customMetadata, env) {
  const cacheControl = "public, max-age=31536000, immutable";
  if (env && env.CF_ACCOUNT_ID && env.CF_R2_API_TOKEN) {
    const body = await file.arrayBuffer();
    await putViaR2RestApi(env, key, body, contentType, cacheControl);
    return;
  }
  const putOptions = {
    httpMetadata: {
      contentType,
      cacheControl
    },
    customMetadata
  };
  if (typeof FixedLengthStream !== "undefined" && file.size > 20 * 1024 * 1024) {
    const fixed = new FixedLengthStream(file.size);
    await Promise.all([
      file.stream().pipeTo(fixed.writable),
      bucket.put(key, fixed.readable, putOptions)
    ]);
    return;
  }
  const body = await file.arrayBuffer();
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await bucket.put(key, body, putOptions);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt === 0) await new Promise(r => setTimeout(r, 300));
    }
  }
  throw lastErr;
}

function renderPlayerHtml({ title, mediaUrl, isAudio }) {
  const safeTitle = escapeHtml(title);
  const safeDownload = escapeHtml(sanitizeFilenameForHeader(title));
  const safeUrl = escapeHtml(mediaUrl);
  const playerTag = isAudio
    ? `<audio controls autoplay playsinline preload="metadata" src="${safeUrl}" style="width:100%; margin:18px 0;"></audio>`
    : `<video controls playsinline preload="metadata" src="${safeUrl}" style="width:100%; max-height:72vh; border-radius:12px; background:#000; margin:14px 0;"></video>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta name="theme-color" content="#6d1b7b" />
  <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
  <title>${safeTitle} — Chaptered</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0; min-height: 100vh;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #141118; color: #f6f3f8;
      display: flex; align-items: center; justify-content: center;
      padding: 20px;
    }
    .card {
      width: min(560px, 100%);
      background: #1f1a24;
      border: 1px solid rgba(255,255,255,0.1);
      border-radius: 18px;
      padding: 22px 20px;
      box-shadow: 0 20px 50px rgba(0,0,0,0.45);
      text-align: center;
    }
    .logo-mark {
      width: 40px; height: 40px; margin: 0 auto 10px; display: block;
    }
    .badge {
      display: inline-block;
      background: #6d1b7b; color: #fff;
      font-size: 11px; font-weight: 700; letter-spacing: 0.04em;
      padding: 4px 10px; border-radius: 999px; margin-bottom: 10px;
    }
    h1 {
      font-size: 16px; margin: 0 0 6px; word-break: break-word; font-weight: 600;
    }
    .sub { font-size: 12.5px; color: #b7adc2; margin: 0; }
    .actions {
      display: flex; gap: 10px; justify-content: center; margin-top: 12px; flex-wrap: wrap;
    }
    a.btn {
      display: inline-block; text-decoration: none;
      background: #6d1b7b; color: #fff;
      padding: 9px 16px; border-radius: 999px;
      font-size: 13px; font-weight: 600;
    }
    a.btn.secondary {
      background: rgba(255,255,255,0.08); color: #f6f3f8;
    }
  </style>
</head>
<body>
  <div class="card">
    <img class="logo-mark" src="/favicon.svg" alt="Chaptered" />
    <div class="badge">${isAudio ? "VOICE NOTE" : "VIDEO MEMORY"}</div>
    <h1>${safeTitle}</h1>
    <p class="sub">Scanned from Chaptered</p>
    ${playerTag}
    <div class="actions">
      <a class="btn" href="${safeUrl}" download="${safeDownload}">Download File</a>
      <a class="btn secondary" href="${safeUrl}" target="_blank" rel="noopener noreferrer">Open Raw Media</a>
    </div>
  </div>
</body>
</html>`;
}

function publicSessionSummary(s) {
  return {
    sessionId: s.sessionId,
    orderCode: s.orderCode,
    clientName: s.clientName,
    tierName: s.tierName,
    maxPages: s.maxPages,
    status: s.status,
    pinRequired: Boolean(s.pin),
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    submittedAt: s.submittedAt || null,
    submittedPages: s.submittedPages || 0,
    submittedMessages: s.submittedMessages || 0,
    bookId: s.bookId || s.sessionId,
    notesForClient: s.notesForClient || ""
  };
}

function isSessionExpired(s) {
  return Boolean(s.expiresAt && Date.now() > Number(s.expiresAt));
}

async function readSession(env, bucket, sid) {
  if (env && env.SESSIONS_KV) {
    try {
      const kvVal = await env.SESSIONS_KV.get(`session:${sid}`, "json");
      if (kvVal) return kvVal;
    } catch (e) {}
  }
  if (bucket) {
    return await readJsonKey(bucket, `sessions/${sid}.json`);
  }
  return null;
}

async function writeSession(env, bucket, session) {
  if (env && env.SESSIONS_KV) {
    await env.SESSIONS_KV.put(`session:${session.sessionId}`, JSON.stringify(session));
    return;
  }
  if (bucket) {
    await writeJsonKey(bucket, `sessions/${session.sessionId}.json`, session);
    return;
  }
  throw new Error("Neither SESSIONS_KV nor MEDIA_BUCKET is bound.");
}

async function deleteSessionRecord(env, bucket, sid) {
  if (env && env.SESSIONS_KV) {
    try { await env.SESSIONS_KV.delete(`session:${sid}`); } catch (e) {}
  }
  if (bucket) {
    try { await bucket.delete(`sessions/${sid}.json`); } catch (e) {}
  }
}

async function listAllSessions(env, bucket) {
  const byId = new Map();

  // 1. Legacy R2 sessions first (so newer KV records overwrite them if migrated/updated)
  if (bucket) {
    try {
      const keys = [];
      let cursor;
      do {
        const list = await bucket.list({ prefix: "sessions/", cursor, limit: 100 });
        for (const obj of list.objects) {
          if (obj.key.endsWith(".json")) keys.push(obj.key);
        }
        cursor = list.truncated && keys.length < 200 ? list.cursor : undefined;
      } while (cursor);

      for (let i = 0; i < keys.length; i += 10) {
        const batch = await Promise.all(keys.slice(i, i + 10).map(k => readJsonKey(bucket, k)));
        for (const data of batch) {
          if (data && data.sessionId) byId.set(data.sessionId, data);
        }
      }
    } catch (e) {}
  }

  // 2. Primary KV sessions
  if (env && env.SESSIONS_KV) {
    const kvKeys = [];
    let cursor;
    do {
      const list = await env.SESSIONS_KV.list({ prefix: "session:", cursor, limit: 200 });
      for (const k of (list.keys || [])) {
        kvKeys.push(k.name);
      }
      cursor = !list.list_complete && kvKeys.length < 400 ? list.cursor : undefined;
    } while (cursor);

    for (let i = 0; i < kvKeys.length; i += 15) {
      const batch = await Promise.all(
        kvKeys.slice(i, i + 15).map(k => env.SESSIONS_KV.get(k, "json").catch(() => null))
      );
      for (const data of batch) {
        if (data && data.sessionId) byId.set(data.sessionId, data);
      }
    }
  }

  const sessions = [...byId.values()];
  sessions.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  return sessions;
}

async function authorizeMediaUpload(request, env, bucket) {
  // 1. Allow authenticated Admin (e.g. Standalone Studio or Admin Print Studio)
  const adminCheck = checkAdminAuth(request, env, { trackRateLimit: false });
  if (adminCheck.ok) {
    return { ok: true, role: "admin", forcedBookId: "" };
  }

  // 2. Allow active, unlocked Client Session (pins upload strictly to session.bookId)
  const sidHeader = sanitizeId(request.headers.get("x-session-id") || "");
  if (isValidSessionId(sidHeader)) {
    const session = await readSession(env, bucket, sidHeader);
    if (!session) {
      return { ok: false, status: 403, error: "Invalid session for media upload." };
    }
    if (isSessionExpired(session)) {
      return { ok: false, status: 410, error: "This session link has expired." };
    }
    if (session.status === "submitted" || session.status === "printed" || session.status === "purged") {
      return { ok: false, status: 409, error: "This session is locked for printing." };
    }
    if (session.pin) {
      const providedPin = (request.headers.get("x-session-pin") || "").trim();
      if (!constantTimeEqual(providedPin, session.pin)) {
        return { ok: false, status: 403, error: "Session PIN required to upload media." };
      }
    }
    return {
      ok: true,
      role: "client",
      forcedBookId: sanitizeId(session.bookId || `book_${session.sessionId}`)
    };
  }

  return {
    ok: false,
    status: 401,
    error: "Authorization required to upload media. Sign in with your Admin Passcode or open an active client session link."
  };
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handleRequest(request, env, ctx);
    } catch (err) {
      return jsonResponse(
        { error: `Worker error: ${(err && err.message) ? err.message : String(err)}` },
        500
      );
    }
  }
};

async function handleRequest(request, env, ctx) {
    const url = new URL(request.url);
    const bucket = getR2Bucket(env);

    // ============================================================
    // 1. ADMIN API ENDPOINTS (/api/admin/*)
    // ============================================================
    if (url.pathname.startsWith("/api/admin/")) {
      const auth = checkAdminAuth(request, env);
      if (!auth.ok) {
        return jsonResponse({ error: auth.error }, auth.status);
      }
      if (!bucket && !(env && env.SESSIONS_KV)) {
        return jsonResponse({ error: "Neither SESSIONS_KV nor R2 bucket (MEDIA_BUCKET) is bound." }, 500);
      }

      // List or Create Sessions: /api/admin/sessions
      if (url.pathname === "/api/admin/sessions") {
        if (request.method === "GET") {
          const sessions = await listAllSessions(env, bucket);
          return jsonResponse({
            ok: true,
            sessions: sessions.map(s => ({
              ...publicSessionSummary(s),
              pin: s.pin || "",
              updatedAt: s.updatedAt || s.createdAt,
              purgedAt: s.purgedAt || null,
              hasOrderData: Boolean(s.hasOrderData),
              mediaCount: s.mediaCount || 0,
              shareUrl: `${url.origin}/s/${s.sessionId}`
            }))
          });
        }

        if (request.method === "POST") {
          const body = await request.json().catch(() => ({}));
          const clientName = String(body.clientName || "").trim().slice(0, 80);
          if (!clientName) {
            return jsonResponse({ error: "Client name is required." }, 400);
          }
          const sessionId = generateSessionId();
          const orderCode = String(body.orderCode || generateOrderCode()).trim().slice(0, 32);
          const tierName = String(body.tierName || "Keepsake").trim().slice(0, 48);
          const maxPages = Math.max(20, Math.min(2000, Number(body.maxPages) || 350));
          const expiresInDays = Math.max(1, Math.min(365, Number(body.expiresInDays) || 30));
          const pin = String(body.pin || "").replace(/[^0-9a-zA-Z]/g, "").slice(0, 8);
          const notesForClient = String(body.notesForClient || "").trim().slice(0, 300);
          const now = Date.now();

          const session = {
            sessionId,
            bookId: `book_${sessionId}`,
            orderCode,
            clientName,
            tierName,
            maxPages,
            pin,
            notesForClient,
            status: "created",
            hasOrderData: false,
            createdAt: now,
            updatedAt: now,
            expiresAt: now + expiresInDays * 24 * 60 * 60 * 1000
          };

          await writeSession(env, bucket, session);
          return jsonResponse({
            ok: true,
            session: {
              ...publicSessionSummary(session),
              pin: session.pin,
              shareUrl: `${url.origin}/s/${sessionId}`
            }
          });
        }

        return new Response("Method Not Allowed", { status: 405 });
      }

      // Single Session Update / Delete: /api/admin/sessions/<id>
      const sessionMatch = url.pathname.match(/^\/api\/admin\/sessions\/([a-zA-Z0-9_-]+)$/);
      if (sessionMatch) {
        const sid = sanitizeId(sessionMatch[1]);
        if (!isValidSessionId(sid)) return jsonResponse({ error: "Invalid session ID." }, 400);
        const session = await readSession(env, bucket, sid);
        if (!session) return jsonResponse({ error: "Session not found." }, 404);

        if (request.method === "PATCH") {
          const body = await request.json().catch(() => ({}));
          if (body.status && ["created", "in_progress", "submitted", "printed", "purged"].includes(body.status)) {
            session.status = body.status;
          }
          if (body.maxPages !== undefined) {
            session.maxPages = Math.max(20, Math.min(2000, Number(body.maxPages) || session.maxPages));
          }
          if (body.tierName !== undefined) {
            session.tierName = String(body.tierName || session.tierName).trim().slice(0, 48);
          }
          if (body.clientName !== undefined && String(body.clientName).trim()) {
            session.clientName = String(body.clientName).trim().slice(0, 80);
          }
          if (body.pin !== undefined) {
            session.pin = String(body.pin || "").replace(/[^0-9a-zA-Z]/g, "").slice(0, 8);
          }
          if (body.extendDays) {
            const days = Math.max(1, Math.min(365, Number(body.extendDays)));
            session.expiresAt = Date.now() + days * 24 * 60 * 60 * 1000;
          }
          session.updatedAt = Date.now();
          await writeSession(env, bucket, session);
          return jsonResponse({
            ok: true,
            session: {
              ...publicSessionSummary(session),
              pin: session.pin || "",
              updatedAt: session.updatedAt,
              hasOrderData: Boolean(session.hasOrderData),
              shareUrl: `${url.origin}/s/${session.sessionId}`
            }
          });
        }

        if (request.method === "DELETE") {
          if (bucket) {
            let cursor;
            do {
              const list = await bucket.list({ prefix: `orders/${sid}/`, cursor, limit: 500 });
              if (list.objects.length) {
                await bucket.delete(list.objects.map(o => o.key));
              }
              cursor = list.truncated ? list.cursor : undefined;
            } while (cursor);
          }
          await deleteSessionRecord(env, bucket, sid);
          return jsonResponse({ ok: true, deleted: sid });
        }

        return new Response("Method Not Allowed", { status: 405 });
      }

      // Fetch Submitted Order Manifest: GET /api/admin/orders/<id>
      const orderMatch = url.pathname.match(/^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)$/);
      if (orderMatch && request.method === "GET") {
        const sid = sanitizeId(orderMatch[1]);
        if (!isValidSessionId(sid)) return jsonResponse({ error: "Invalid session ID." }, 400);
        const session = await readSession(env, bucket, sid);
        if (!session) return jsonResponse({ error: "Session not found." }, 404);
        if (!bucket) return jsonResponse({ error: "R2 bucket (MEDIA_BUCKET) is not bound." }, 500);
        const manifest = await readJsonKey(bucket, `orders/${sid}/manifest.json`);
        if (!manifest) {
          return jsonResponse({ error: "No submitted order data found (may not be submitted yet or already purged)." }, 404);
        }
        return jsonResponse({
          ok: true,
          session: publicSessionSummary(session),
          manifest
        });
      }

      // Fetch Private Order Asset (photos/covers/memories): GET /api/admin/orders/<id>/asset/<name>
      const orderAssetMatch = url.pathname.match(/^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)\/asset\/(.+)$/);
      if (orderAssetMatch && request.method === "GET") {
        const sid = sanitizeId(orderAssetMatch[1]);
        if (!isValidSessionId(sid)) return new Response("Invalid session ID", { status: 400 });
        let assetName;
        try {
          assetName = decodeURIComponent(orderAssetMatch[2]);
        } catch (e) {
          return new Response("Invalid asset name", { status: 400 });
        }
        if (!isValidAssetName(assetName)) {
          return new Response("Invalid asset name", { status: 400 });
        }
        const obj = await bucket.get(`orders/${sid}/assets/${assetName}`);
        if (!obj) return new Response("Asset not found", { status: 404 });
        const headers = applyBaseSecurityHeaders(new Headers());
        headers.set("content-type", resolveAllowedImageMime(assetName) || "application/octet-stream");
        headers.set("content-security-policy", MEDIA_SANDBOX_CSP);
        headers.set("content-disposition", `inline; filename="${sanitizeFilenameForHeader(assetName)}"`);
        headers.set("cache-control", "private, max-age=3600");
        return new Response(obj.body, { status: 200, headers });
      }

      // Privacy Purge: DELETE /api/admin/orders/<id>/chat-data
      const purgeMatch = url.pathname.match(/^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)\/chat-data$/);
      if (purgeMatch && request.method === "DELETE") {
        const sid = sanitizeId(purgeMatch[1]);
        if (!isValidSessionId(sid)) return jsonResponse({ error: "Invalid session ID." }, 400);
        const session = await readSession(env, bucket, sid);
        if (!session) return jsonResponse({ error: "Session not found." }, 404);

        let deletedCount = 0;
        if (bucket) {
          let cursor;
          do {
            const list = await bucket.list({ prefix: `orders/${sid}/`, cursor, limit: 500 });
            if (list.objects.length) {
              await bucket.delete(list.objects.map(o => o.key));
              deletedCount += list.objects.length;
            }
            cursor = list.truncated ? list.cursor : undefined;
          } while (cursor);
        }

        session.status = "purged";
        session.hasOrderData = false;
        session.purgedAt = Date.now();
        session.updatedAt = Date.now();
        await writeSession(env, bucket, session);

        return jsonResponse({
          ok: true,
          purgedFiles: deletedCount,
          message: "Private chat text and photos deleted. Scannable video & voice-note QR links remain live."
        });
      }

      return jsonResponse({ error: "Unknown admin endpoint." }, 404);
    }

    // ============================================================
    // 2. CLIENT SESSION API ENDPOINTS (/api/session/*)
    // ============================================================
    const clientSessionMatch = url.pathname.match(/^\/api\/session\/([a-zA-Z0-9_-]+)(\/(assets|submit))?$/);
    if (clientSessionMatch) {
      if (!bucket && !(env && env.SESSIONS_KV)) {
        return jsonResponse({ error: "Session storage is not bound." }, 500);
      }
      const sid = sanitizeId(clientSessionMatch[1]);
      if (!isValidSessionId(sid)) {
        return jsonResponse({ error: "Invalid session link." }, 400);
      }
      const action = clientSessionMatch[3] || "";
      const session = await readSession(env, bucket, sid);

      if (!session) {
        return jsonResponse({ error: "This book session link is invalid or no longer exists." }, 404);
      }

      // Verify optional PIN strictly via HTTP header (never query string!) with brute-force protection
      const pinRlKey = `pin:${getClientIp(request)}:${sid}`;
      const providedPin = (request.headers.get("x-session-pin") || "").trim();
      let pinLocked = false;
      if (session.pin) {
        if (providedPin && isRateLimited(pinRlKey)) {
          return jsonResponse({ error: "Too many incorrect PIN attempts. Please wait 5 minutes and try again." }, 429);
        }
        if (constantTimeEqual(providedPin, session.pin)) {
          clearFailedAttempts(pinRlKey);
        } else {
          pinLocked = true;
          if (providedPin) recordFailedAttempt(pinRlKey);
        }
      }

      // GET /api/session/<id> — Fetch public session state
      if (!action && request.method === "GET") {
        if (isSessionExpired(session) && session.status !== "submitted" && session.status !== "printed") {
          return jsonResponse({ error: "This session link has expired. Contact us for a fresh link.", expired: true }, 410);
        }
        if (pinLocked) {
          return jsonResponse({
            ok: true,
            lockedByPin: true,
            session: {
              sessionId: session.sessionId,
              orderCode: session.orderCode,
              clientName: session.clientName,
              pinRequired: true
            }
          });
        }
        if (session.status === "created") {
          session.status = "in_progress";
          session.updatedAt = Date.now();
          ctx.waitUntil(writeSession(env, bucket, session));
        }
        return jsonResponse({
          ok: true,
          lockedByPin: false,
          session: publicSessionSummary(session)
        });
      }

      // All write actions require unlocked PIN and non-submitted/non-expired session
      if (pinLocked) {
        return jsonResponse({ error: "Session PIN required." }, 403);
      }
      if (isSessionExpired(session)) {
        return jsonResponse({ error: "This session link has expired." }, 410);
      }
      if (session.status === "submitted" || session.status === "printed" || session.status === "purged") {
        return jsonResponse({ error: "This order has already been submitted and locked for printing." }, 409);
      }

      // POST /api/session/<id>/assets — Upload private raster image into private orders/<id>/assets/
      if (action === "assets" && request.method === "POST") {
        try {
          const formData = await request.formData();
          const file = formData.get("file");
          const rawAssetId = String(formData.get("assetId") || (file && file.name) || "asset.jpg")
            .replace(/[^a-zA-Z0-9._-]/g, "_")
            .replace(/^\.+/, "")
            .slice(0, 140);

          if (!file || typeof file === "string") {
            return jsonResponse({ error: "No asset file provided." }, 400);
          }
          if (!isValidAssetName(rawAssetId)) {
            return jsonResponse({ error: "Invalid asset filename." }, 400);
          }
          if (file.size > MAX_ASSET_UPLOAD_BYTES) {
            return jsonResponse({ error: "Image file exceeds the 15 MB limit." }, 413);
          }
          const safeImageMime = resolveAllowedImageMime(rawAssetId);
          if (!safeImageMime) {
            return jsonResponse({ error: "Only JPG, PNG, WebP, and GIF images are allowed for book assets." }, 415);
          }

          const key = `orders/${sid}/assets/${rawAssetId}`;
          const body = await file.arrayBuffer();
          if (env && env.CF_ACCOUNT_ID && env.CF_R2_API_TOKEN) {
            await putViaR2RestApi(env, key, body, safeImageMime, "private, max-age=3600");
          } else {
            let assetErr;
            for (let attempt = 0; attempt < 2; attempt++) {
              try {
                await bucket.put(key, body, {
                  httpMetadata: {
                    contentType: safeImageMime,
                    cacheControl: "private, max-age=3600"
                  }
                });
                assetErr = null;
                break;
              } catch (err) {
                assetErr = err;
                if (attempt === 0) await new Promise(r => setTimeout(r, 250));
              }
            }
            if (assetErr) throw assetErr;
          }

          return jsonResponse({ ok: true, assetId: rawAssetId });
        } catch (err) {
          return jsonResponse({ error: err.message || "Asset upload failed." }, 500);
        }
      }

      // POST /api/session/<id>/submit — Save finalized book manifest & lock session
      if (action === "submit" && request.method === "POST") {
        try {
          const contentLen = Number(request.headers.get("content-length") || 0);
          if (contentLen > MAX_MANIFEST_BYTES) {
            return jsonResponse({ error: "Submitted order exceeds maximum size limit (25 MB)." }, 413);
          }
          const rawText = await request.text();
          if (rawText.length > MAX_MANIFEST_BYTES) {
            return jsonResponse({ error: "Submitted order exceeds maximum size limit (25 MB)." }, 413);
          }
          const manifest = JSON.parse(rawText);
          if (!manifest || !Array.isArray(manifest.messages)) {
            return jsonResponse({ error: "Invalid book manifest." }, 400);
          }

          manifest.sessionId = sid;
          manifest.orderCode = session.orderCode;
          manifest.clientName = session.clientName;
          manifest.submittedAt = Date.now();

          await writeJsonKey(bucket, `orders/${sid}/manifest.json`, manifest, env);

          session.status = "submitted";
          session.hasOrderData = true;
          session.submittedAt = manifest.submittedAt;
          session.updatedAt = manifest.submittedAt;
          session.submittedPages = Number(manifest.totalBookPages) || 0;
          session.submittedMessages = manifest.messages.length;
          session.mediaCount = Number(manifest.qrMediaCount) || 0;
          await writeSession(env, bucket, session);

          const webhookResult = await notifyOrderSubmitted(env, session, url.origin);

          return jsonResponse({
            ok: true,
            webhookSent: Boolean(webhookResult && webhookResult.sent),
            session: publicSessionSummary(session)
          });
        } catch (err) {
          return jsonResponse({ error: err.message || "Failed to submit order." }, 500);
        }
      }

      return new Response("Method Not Allowed", { status: 405 });
    }

    // ============================================================
    // 3. HEALTH CHECK & AUTHORIZED QR MEDIA UPLOAD: /api/upload
    // ============================================================
    if (url.pathname === "/api/upload") {
      if (request.method === "GET") {
        return jsonResponse({
          status: "ok",
          r2Bound: Boolean(bucket)
        });
      }

      if (request.method === "POST") {
        if (!bucket) {
          return jsonResponse(
            {
              error:
                "R2 bucket not bound. Add r2_buckets to wrangler.jsonc (with binding: MEDIA_BUCKET and your bucket_name) before running wrangler deploy, or bind MEDIA_BUCKET in Cloudflare Dashboard."
            },
            500
          );
        }

        const uploadAuth = await authorizeMediaUpload(request, env, bucket);
        if (!uploadAuth.ok) {
          return jsonResponse({ error: uploadAuth.error }, uploadAuth.status);
        }

        try {
          const formData = await request.formData();
          const file = formData.get("file");
          let bookId = uploadAuth.forcedBookId || sanitizeId(formData.get("bookId") || "default") || "default";
          // Ensure uploaded QR media can never collide with private sessions/ or orders/ namespaces
          if (bookId.toLowerCase() === "sessions" || bookId.toLowerCase() === "orders") {
            bookId = `book_${bookId}`;
          }
          const mediaHint = String(formData.get("mediaType") || "").toLowerCase();

          if (!file || typeof file === "string") {
            return jsonResponse({ error: "No file provided" }, 400);
          }
          if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
            return jsonResponse({ error: "Media file exceeds the 100 MB limit." }, 413);
          }

          const originalName = sanitizeFilenameForHeader(file.name || "media.mp4");
          const safeMediaMime = resolveAllowedMediaMime(originalName, mediaHint);
          if (!safeMediaMime) {
            return jsonResponse(
              { error: "Only audio and video files (MP4, MOV, WebM, MP3, M4A, OGG, OPUS, WAV, AAC) can be uploaded for QR playback." },
              415
            );
          }

          const key = `${bookId}/${originalName}`;

          await putUploadedFile(bucket, key, file, safeMediaMime, {
            mediaType: mediaHint === "audio" || safeMediaMime.startsWith("audio/") ? "audio" : "video"
          }, env);

          const encodedKey = key
            .split("/")
            .map(seg => encodeURIComponent(seg))
            .join("/");

          const mediaUrl = env.PUBLIC_MEDIA_BASE_URL
            ? `${env.PUBLIC_MEDIA_BASE_URL.replace(/\/+$/, "")}/${encodedKey}`
            : `${url.origin}/media/${encodedKey}`;

          const playerUrl = `${url.origin}/play/${encodedKey}`;

          return jsonResponse({
            ok: true,
            key,
            url: env.PUBLIC_MEDIA_BASE_URL ? mediaUrl : playerUrl,
            mediaUrl,
            playerUrl
          });
        } catch (err) {
          return jsonResponse({ error: err.message || "Upload failed" }, 500);
        }
      }

      return new Response("Method Not Allowed", { status: 405 });
    }

    // ============================================================
    // 4. MOBILE-FRIENDLY QR PLAYBACK PAGE: /play/<bookId>/<filename>
    // ============================================================
    if (url.pathname.startsWith("/play/")) {
      if (!bucket) {
        return new Response("R2 bucket (MEDIA_BUCKET) is not bound.", { status: 500 });
      }

      const rawKey = url.pathname.slice("/play/".length);
      let key;
      try {
        key = decodeURIComponent(rawKey);
      } catch (e) {
        return new Response("Invalid media key.", { status: 400 });
      }
      if (isBlockedPrivateMediaKey(key)) {
        return new Response("Forbidden.", { status: 403 });
      }

      const head = await bucket.head(key);
      if (!head) {
        return new Response("Media not found.", { status: 404 });
      }

      const filename = key.split("/").pop() || "memory";
      const contentType = inferSafeServeContentType(
        filename,
        head.httpMetadata && head.httpMetadata.contentType,
        head.customMetadata && head.customMetadata.mediaType
      );
      const metaType = head.customMetadata && head.customMetadata.mediaType;
      const isAudio =
        metaType === "audio" ||
        contentType.startsWith("audio/") ||
        /audioclip/i.test(filename);

      const encodedKey = key
        .split("/")
        .map(seg => encodeURIComponent(seg))
        .join("/");
      const mediaUrl = env.PUBLIC_MEDIA_BASE_URL
        ? `${env.PUBLIC_MEDIA_BASE_URL.replace(/\/+$/, "")}/${encodedKey}`
        : `${url.origin}/media/${encodedKey}`;

      const headers = applyBaseSecurityHeaders(new Headers({
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": PLAYER_HTML_CSP,
        "X-Frame-Options": "DENY",
        "Permissions-Policy": "camera=(), microphone=(), geolocation=()"
      }));
      return new Response(
        renderPlayerHtml({ title: filename, mediaUrl, isAudio }),
        { status: 200, headers }
      );
    }

    // ============================================================
    // 5. MEDIA STREAMING ENDPOINT: /media/<bookId>/<filename>
    // ============================================================
    if (url.pathname.startsWith("/media/")) {
      if (!bucket) {
        return new Response("R2 bucket (MEDIA_BUCKET) is not bound.", {
          status: 500
        });
      }

      let key;
      try {
        key = decodeURIComponent(url.pathname.slice("/media/".length));
      } catch (e) {
        return new Response("Invalid media key.", { status: 400 });
      }
      if (isBlockedPrivateMediaKey(key)) {
        return new Response("Forbidden.", { status: 403 });
      }

      const filename = key.split("/").pop() || "media.bin";
      const safeHeaderFile = sanitizeFilenameForHeader(filename);

      if (request.method === "HEAD") {
        const head = await bucket.head(key);
        if (!head) {
          return new Response(null, { status: 404 });
        }
        const headers = applyBaseSecurityHeaders(new Headers());
        headers.set(
          "content-type",
          inferSafeServeContentType(
            filename,
            head.httpMetadata && head.httpMetadata.contentType,
            head.customMetadata && head.customMetadata.mediaType
          )
        );
        headers.set("content-security-policy", MEDIA_SANDBOX_CSP);
        headers.set("content-disposition", `inline; filename="${safeHeaderFile}"`);
        headers.set("etag", head.httpEtag);
        headers.set("accept-ranges", "bytes");
        headers.set("content-length", String(head.size));
        headers.set("cache-control", "public, max-age=31536000, immutable");
        return new Response(null, { status: 200, headers });
      }

      const rangeHeader = request.headers.get("range");
      const object = rangeHeader
        ? await bucket.get(key, { range: request.headers })
        : await bucket.get(key);

      if (!object) {
        return new Response("Media not found.", { status: 404 });
      }

      const headers = applyBaseSecurityHeaders(new Headers());
      headers.set(
        "content-type",
        inferSafeServeContentType(
          filename,
          object.httpMetadata && object.httpMetadata.contentType,
          object.customMetadata && object.customMetadata.mediaType
        )
      );
      headers.set("content-security-policy", MEDIA_SANDBOX_CSP);
      headers.set("content-disposition", `inline; filename="${safeHeaderFile}"`);
      headers.set("etag", object.httpEtag);
      headers.set("accept-ranges", "bytes");
      headers.set("cache-control", "public, max-age=31536000, immutable");

      if (rangeHeader && object.range && object.size > 0) {
        let offset = 0;
        let length = object.size;
        if (typeof object.range.suffix === "number") {
          length = Math.min(object.range.suffix, object.size);
          offset = Math.max(0, object.size - length);
        } else {
          offset = object.range.offset || 0;
          length =
            typeof object.range.length === "number"
              ? object.range.length
              : Math.max(0, object.size - offset);
        }
        if (length > 0) {
          const end = offset + length - 1;
          headers.set("content-range", `bytes ${offset}-${end}/${object.size}`);
          headers.set("content-length", String(length));
          return new Response(object.body, { status: 206, headers });
        }
      }

      headers.set("content-length", String(object.size));
      return new Response(object.body, { status: 200, headers });
    }

    // ============================================================
    // 6. CLEAN APP ROUTES (/admin, /s/<id>, /favicon.ico) & STATIC ASSETS
    // ============================================================
    if (url.pathname === "/favicon.ico") {
      return env.ASSETS.fetch(new Request(new URL("/favicon.svg", url.origin), request));
    }
    if (url.pathname === "/admin" || url.pathname === "/admin/") {
      return serveStaticHtml(env, url.origin, "/admin.html", request, { noStore: true });
    }
    if (/^\/s\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) {
      return serveStaticHtml(env, url.origin, "/", request, { noStore: true });
    }
    if (url.pathname === "/" || url.pathname === "/index.html") {
      return serveStaticHtml(env, url.origin, "/", request);
    }

    const assetRes = await env.ASSETS.fetch(request);
    const headers = applyBaseSecurityHeaders(new Headers(assetRes.headers));
    return new Response(assetRes.body, {
      status: assetRes.status,
      statusText: assetRes.statusText,
      headers
    });
}
