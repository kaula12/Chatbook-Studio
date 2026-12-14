// Cloudflare Worker entrypoint for ChatBook Studio
// Serves static assets from ./public and handles R2 media uploads, streaming, and QR playback.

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

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const bucket = getR2Bucket(env);

    // 1. Health check & Upload endpoint: /api/upload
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
          const bookId = String(formData.get("bookId") || "default").replace(
            /[^a-zA-Z0-9_-]/g,
            ""
          ) || "default";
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

          // R2.put requires a known-length body; ArrayBuffer is reliable across all Workers runtimes.
          // For larger files (> 20MB), pipe through FixedLengthStream if available to stay within Worker RAM limits.
          const putOptions = {
            httpMetadata: {
              contentType,
              cacheControl: "public, max-age=31536000, immutable"
            },
            customMetadata: {
              mediaType: mediaHint || (contentType.startsWith("audio/") ? "audio" : "video")
            }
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

          const encodedKey = key
            .split("/")
            .map(seg => encodeURIComponent(seg))
            .join("/");

          const mediaUrl = env.PUBLIC_MEDIA_BASE_URL
            ? `${env.PUBLIC_MEDIA_BASE_URL.replace(/\/+$/, "")}/${encodedKey}`
            : `${url.origin}/media/${encodedKey}`;

          // Point QR codes at the mobile-friendly player page when serving from this Worker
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

    // 2. Mobile-friendly QR playback page: /play/<bookId>/<filename>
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
      if (!key) {
        return new Response("Missing media key.", { status: 400 });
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

    // 3. Media streaming endpoint: /media/<bookId>/<filename>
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
      if (!key) {
        return new Response("Missing media key.", { status: 400 });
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

    // 4. Static Assets fallback (serves ./public/index.html)
    return env.ASSETS.fetch(request);
  }
};
