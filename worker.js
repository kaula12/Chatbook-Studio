// Cloudflare Worker entrypoint for ChatBook Studio
// Serves static assets from ./public, manages private client sessions & print orders,
// and handles R2 media uploads, streaming, and QR playback.

const MIME_BY_EXT = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
  wav: "audio/wav",
  aac: "audio/aac",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif"
};

function inferContentType(filename, reportedType, mediaHint) {
  if (reportedType && reportedType !== "application/octet-stream") {
    return reportedType;
  }
  const ext = (filename.split(".").pop() || "").toLowerCase();
  if (ext === "mp4" && mediaHint === "audio") {
    return "audio/mp4";
  }
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function escapeHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store"
    }
  });
}

function constantTimeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

function checkAdminAuth(request, env) {
  const secret = env && env.ADMIN_SECRET;
  if (!secret) {
    return {
      ok: false,
      status: 503,
      error:
        "ADMIN_SECRET is not configured. Run `npx wrangler secret put ADMIN_SECRET` in your Worker directory."
    };
  }
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (!constantTimeEqual(token, secret)) {
    return { ok: false, status: 401, error: "Invalid admin passcode." };
  }
  return { ok: true };
}

function sanitizeId(raw) {
  return String(raw || "").replace(/[^a-zA-Z0-9_-]/g, "");
}

function isBlockedPrivateMediaKey(key) {
  const lower = String(key || "").toLowerCase().replace(/^\/+/, "");
  return (
    !lower ||
    lower.includes("..") ||
    lower.startsWith("sessions/") ||
    lower.startsWith("orders/") ||
    lower === "sessions" ||
    lower === "orders"
  );
}

function generateSessionId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
  return `cb_${hex}`;
}

function generateOrderCode() {
  const num = 1000 + Math.floor(Math.random() * 9000);
  return `CB-${num}`;
}

async function readJsonKey(bucket, key) {
  const obj = await bucket.get(key);
  if (!obj) return null;
  try {
    return await obj.json();
  } catch (e) {
    return null;
  }
}

async function writeJsonKey(bucket, key, data) {
  await bucket.put(key, JSON.stringify(data, null, 2), {
    httpMetadata: {
      contentType: "application/json; charset=utf-8",
      cacheControl: "no-store"
    }
  });
}

async function notifyOrderSubmitted(env, session, origin) {
  const webhookUrl = env && env.NOTIFY_WEBHOOK_URL;
  if (!webhookUrl) return { sent: false, reason: "not_configured" };
  try {
    const adminUrl = `${origin}/admin`;
    const printUrl = `${origin}/?adminOrder=${session.sessionId}`;
    const text = [
      "📖 **New ChatBook Order Submitted!**",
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
          "User-Agent": "ChatBookStudio/1.0"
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

async function serveStaticHtml(env, origin, assetPath, request) {
  let res = await env.ASSETS.fetch(new Request(new URL(assetPath, origin), request));
  if (res.status >= 300 && res.status < 400) {
    const loc = res.headers.get("location");
    if (loc) {
      res = await env.ASSETS.fetch(new Request(new URL(loc, origin), request));
    }
  }
  return res;
}

async function putUploadedFile(bucket, key, file, contentType, customMetadata) {
  const putOptions = {
    httpMetadata: {
      contentType,
      cacheControl: "public, max-age=31536000, immutable"
    },
    customMetadata
  };
  if (typeof FixedLengthStream !== "undefined" && file.size > 20 * 1024 * 1024) {
    const fixed = new FixedLengthStream(file.size);
    await Promise.all([
      file.stream().pipeTo(fixed.writable),
      bucket.put(key, fixed.readable, putOptions)
    ]);
  } else {
    const body = await file.arrayBuffer();
    await bucket.put(key, body, putOptions);
  }
}

function renderPlayerHtml({ title, mediaUrl, isAudio }) {
  const safeTitle = escapeHtml(title);
  const safeUrl = escapeHtml(mediaUrl);
  const playerTag = isAudio
    ? `<audio controls autoplay playsinline preload="metadata" src="${safeUrl}" style="width:100%; margin:18px 0;"></audio>`
    : `<video controls playsinline preload="metadata" src="${safeUrl}" style="width:100%; max-height:72vh; border-radius:12px; background:#000; margin:14px 0;"></video>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} — ChatBook Studio</title>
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
      padding: 20px;
      box-shadow: 0 20px 50px rgba(0,0,0,0.45);
      text-align: center;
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
    <div class="badge">${isAudio ? "VOICE NOTE" : "VIDEO MEMORY"}</div>
    <h1>${safeTitle}</h1>
    <p class="sub">Scanned from ChatBook Studio</p>
    ${playerTag}
    <div class="actions">
      <a class="btn" href="${safeUrl}" download="${safeTitle}">Download File</a>
      <a class="btn secondary" href="${safeUrl}" target="_blank" rel="noopener">Open Raw Media</a>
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

export default {
  async fetch(request, env, ctx) {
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
      if (!bucket) {
        return jsonResponse({ error: "R2 bucket (MEDIA_BUCKET) is not bound." }, 500);
      }

      // List or Create Sessions: /api/admin/sessions
      if (url.pathname === "/api/admin/sessions") {
        if (request.method === "GET") {
          const sessions = [];
          let cursor;
          do {
            const list = await bucket.list({ prefix: "sessions/", cursor, limit: 100 });
            for (const obj of list.objects) {
              if (!obj.key.endsWith(".json")) continue;
              const data = await readJsonKey(bucket, obj.key);
              if (data) sessions.push(data);
            }
            cursor = list.truncated ? list.cursor : undefined;
          } while (cursor);

          sessions.sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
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
          const clientName = String(body.clientName || "").trim();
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

          await writeJsonKey(bucket, `sessions/${sessionId}.json`, session);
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
        const key = `sessions/${sid}.json`;
        const session = await readJsonKey(bucket, key);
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
          await writeJsonKey(bucket, key, session);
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
          // Delete session record AND any private order files (keeps public QR /play/* videos intact)
          let cursor;
          do {
            const list = await bucket.list({ prefix: `orders/${sid}/`, cursor, limit: 500 });
            if (list.objects.length) {
              await bucket.delete(list.objects.map(o => o.key));
            }
            cursor = list.truncated ? list.cursor : undefined;
          } while (cursor);
          await bucket.delete(key);
          return jsonResponse({ ok: true, deleted: sid });
        }

        return new Response("Method Not Allowed", { status: 405 });
      }

      // Fetch Submitted Order Manifest: GET /api/admin/orders/<id>
      const orderMatch = url.pathname.match(/^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)$/);
      if (orderMatch && request.method === "GET") {
        const sid = sanitizeId(orderMatch[1]);
        const session = await readJsonKey(bucket, `sessions/${sid}.json`);
        if (!session) return jsonResponse({ error: "Session not found." }, 404);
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
        let assetName;
        try {
          assetName = decodeURIComponent(orderAssetMatch[2]);
        } catch (e) {
          return new Response("Invalid asset name", { status: 400 });
        }
        if (!assetName || assetName.includes("..")) {
          return new Response("Invalid asset name", { status: 400 });
        }
        const obj = await bucket.get(`orders/${sid}/assets/${assetName}`);
        if (!obj) return new Response("Asset not found", { status: 404 });
        const headers = new Headers();
        obj.writeHttpMetadata(headers);
        headers.set("cache-control", "private, max-age=3600");
        return new Response(obj.body, { status: 200, headers });
      }

      // Privacy Purge: DELETE /api/admin/orders/<id>/chat-data
      const purgeMatch = url.pathname.match(/^\/api\/admin\/orders\/([a-zA-Z0-9_-]+)\/chat-data$/);
      if (purgeMatch && request.method === "DELETE") {
        const sid = sanitizeId(purgeMatch[1]);
        const sessionKey = `sessions/${sid}.json`;
        const session = await readJsonKey(bucket, sessionKey);
        if (!session) return jsonResponse({ error: "Session not found." }, 404);

        let deletedCount = 0;
        let cursor;
        do {
          const list = await bucket.list({ prefix: `orders/${sid}/`, cursor, limit: 500 });
          if (list.objects.length) {
            await bucket.delete(list.objects.map(o => o.key));
            deletedCount += list.objects.length;
          }
          cursor = list.truncated ? list.cursor : undefined;
        } while (cursor);

        session.status = "purged";
        session.hasOrderData = false;
        session.purgedAt = Date.now();
        session.updatedAt = Date.now();
        await writeJsonKey(bucket, sessionKey, session);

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
      if (!bucket) {
        return jsonResponse({ error: "R2 bucket (MEDIA_BUCKET) is not bound." }, 500);
      }
      const sid = sanitizeId(clientSessionMatch[1]);
      const action = clientSessionMatch[3] || "";
      const sessionKey = `sessions/${sid}.json`;
      const session = await readJsonKey(bucket, sessionKey);

      if (!session) {
        return jsonResponse({ error: "This book session link is invalid or no longer exists." }, 404);
      }

      // Verify optional PIN if configured on session
      const providedPin = (request.headers.get("x-session-pin") || url.searchParams.get("pin") || "").trim();
      const pinLocked = Boolean(session.pin) && !constantTimeEqual(providedPin, session.pin);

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
          ctx.waitUntil(writeJsonKey(bucket, sessionKey, session));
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

      // POST /api/session/<id>/assets — Upload private inline/cover/memories photo into private orders/<id>/assets/
      if (action === "assets" && request.method === "POST") {
        try {
          const formData = await request.formData();
          const file = formData.get("file");
          const rawAssetId = String(formData.get("assetId") || (file && file.name) || "asset.jpg")
            .replace(/[^a-zA-Z0-9._-]/g, "_")
            .slice(0, 140);

          if (!file || typeof file === "string") {
            return jsonResponse({ error: "No asset file provided." }, 400);
          }

          const key = `orders/${sid}/assets/${rawAssetId}`;
          const contentType = inferContentType(rawAssetId, file.type, "");
          const body = await file.arrayBuffer();
          await bucket.put(key, body, {
            httpMetadata: {
              contentType,
              cacheControl: "private, max-age=3600"
            }
          });

          return jsonResponse({ ok: true, assetId: rawAssetId });
        } catch (err) {
          return jsonResponse({ error: err.message || "Asset upload failed." }, 500);
        }
      }

      // POST /api/session/<id>/submit — Save finalized book manifest & lock session
      if (action === "submit" && request.method === "POST") {
        try {
          const manifest = await request.json();
          if (!manifest || !Array.isArray(manifest.messages)) {
            return jsonResponse({ error: "Invalid book manifest." }, 400);
          }

          manifest.sessionId = sid;
          manifest.orderCode = session.orderCode;
          manifest.clientName = session.clientName;
          manifest.submittedAt = Date.now();

          await writeJsonKey(bucket, `orders/${sid}/manifest.json`, manifest);

          session.status = "submitted";
          session.hasOrderData = true;
          session.submittedAt = manifest.submittedAt;
          session.updatedAt = manifest.submittedAt;
          session.submittedPages = Number(manifest.totalBookPages) || 0;
          session.submittedMessages = manifest.messages.length;
          session.mediaCount = Number(manifest.qrMediaCount) || 0;
          await writeJsonKey(bucket, sessionKey, session);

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
    // 3. HEALTH CHECK & PUBLIC QR MEDIA UPLOAD: /api/upload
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

        try {
          const formData = await request.formData();
          const file = formData.get("file");
          let bookId = sanitizeId(formData.get("bookId") || "default") || "default";
          // Ensure uploaded QR media can never collide with private sessions/ or orders/ namespaces
          if (bookId.toLowerCase() === "sessions" || bookId.toLowerCase() === "orders") {
            bookId = `book_${bookId}`;
          }
          const mediaHint = String(formData.get("mediaType") || "").toLowerCase();

          if (!file || typeof file === "string") {
            return jsonResponse({ error: "No file provided" }, 400);
          }

          const originalName = (file.name || "media.bin").replace(
            /[^a-zA-Z0-9._-]/g,
            "_"
          );
          const key = `${bookId}/${originalName}`;
          const contentType = inferContentType(originalName, file.type, mediaHint);

          await putUploadedFile(bucket, key, file, contentType, {
            mediaType: mediaHint || (contentType.startsWith("audio/") ? "audio" : "video")
          });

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
      const contentType =
        (head.httpMetadata && head.httpMetadata.contentType) ||
        inferContentType(filename, "", "");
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

      return new Response(
        renderPlayerHtml({ title: filename, mediaUrl, isAudio }),
        {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" }
        }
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

      if (request.method === "HEAD") {
        const head = await bucket.head(key);
        if (!head) {
          return new Response(null, { status: 404 });
        }
        const headers = new Headers();
        head.writeHttpMetadata(headers);
        if (!headers.get("content-type") || headers.get("content-type") === "application/octet-stream") {
          headers.set("content-type", inferContentType(filename, "", head.customMetadata?.mediaType));
        }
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

      const headers = new Headers();
      object.writeHttpMetadata(headers);
      if (!headers.get("content-type") || headers.get("content-type") === "application/octet-stream") {
        headers.set("content-type", inferContentType(filename, "", object.customMetadata?.mediaType));
      }
      headers.set("etag", object.httpEtag);
      headers.set("accept-ranges", "bytes");
      if (!headers.has("cache-control")) {
        headers.set("cache-control", "public, max-age=31536000, immutable");
      }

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
    // 6. CLEAN APP ROUTES (/admin, /s/<id>) & STATIC ASSETS FALLBACK
    // ============================================================
    if (url.pathname === "/admin" || url.pathname === "/admin/") {
      return serveStaticHtml(env, url.origin, "/admin.html", request);
    }
    if (/^\/s\/[a-zA-Z0-9_-]+\/?$/.test(url.pathname)) {
      return serveStaticHtml(env, url.origin, "/", request);
    }

    return env.ASSETS.fetch(request);
  }
};
