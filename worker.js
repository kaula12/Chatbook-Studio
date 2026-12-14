// Cloudflare Worker entrypoint for ChatBook Studio
// Serves static assets from ./public and handles R2 media uploads & playback.

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // 1. Health check & Upload endpoint: /api/upload
    if (url.pathname === "/api/upload") {
      if (request.method === "GET") {
        return new Response(
          JSON.stringify({
            status: "ok",
            r2Bound: Boolean(env.MEDIA_BUCKET)
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }

      if (request.method === "POST") {
        if (!env.MEDIA_BUCKET) {
          return new Response(
            JSON.stringify({
              error:
                "R2 bucket not bound. In Cloudflare Workers, go to Settings > Bindings > Add > R2 bucket with Variable name: MEDIA_BUCKET."
            }),
            { status: 500, headers: { "Content-Type": "application/json" } }
          );
        }

        try {
          const formData = await request.formData();
          const file = formData.get("file");
          const bookId = (formData.get("bookId") || "default").replace(
            /[^a-zA-Z0-9_-]/g,
            ""
          );

          if (!file || typeof file === "string") {
            return new Response(JSON.stringify({ error: "No file provided" }), {
              status: 400,
              headers: { "Content-Type": "application/json" }
            });
          }

          const originalName = (file.name || "media.bin").replace(
            /[^a-zA-Z0-9._-]/g,
            "_"
          );
          const key = `${bookId}/${originalName}`;

          await env.MEDIA_BUCKET.put(key, file.stream(), {
            httpMetadata: {
              contentType: file.type || "application/octet-stream",
              cacheControl: "public, max-age=31536000, immutable"
            }
          });

          const publicBase = env.PUBLIC_MEDIA_BASE_URL
            ? env.PUBLIC_MEDIA_BASE_URL.replace(/\/+$/, "")
            : `${url.origin}/media`;

          return new Response(
            JSON.stringify({
              ok: true,
              key,
              url: `${publicBase}/${key}`
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        } catch (err) {
          return new Response(
            JSON.stringify({ error: err.message || "Upload failed" }),
            { status: 500, headers: { "Content-Type": "application/json" } }
          );
        }
      }

      return new Response("Method Not Allowed", { status: 405 });
    }

    // 2. Media streaming endpoint: /media/<bookId>/<filename>
    if (url.pathname.startsWith("/media/")) {
      if (!env.MEDIA_BUCKET) {
        return new Response("R2 bucket (MEDIA_BUCKET) is not bound.", {
          status: 500
        });
      }

      const key = decodeURIComponent(url.pathname.slice("/media/".length));
      if (!key) {
        return new Response("Missing media key.", { status: 400 });
      }

      const rangeHeader = request.headers.get("range");
      const object = rangeHeader
        ? await env.MEDIA_BUCKET.get(key, { range: request.headers })
        : await env.MEDIA_BUCKET.get(key);

      if (!object) {
        return new Response("Media not found.", { status: 404 });
      }

      const headers = new Headers();
      object.writeHttpMetadata(headers);
      headers.set("etag", object.httpEtag);
      headers.set("accept-ranges", "bytes");
      if (!headers.has("cache-control")) {
        headers.set("cache-control", "public, max-age=31536000, immutable");
      }

      if (rangeHeader && object.range) {
        const { offset = 0, length = object.size } = object.range;
        const end = offset + length - 1;
        headers.set("content-range", `bytes ${offset}-${end}/${object.size}`);
        headers.set("content-length", String(length));
        return new Response(object.body, { status: 206, headers });
      }

      headers.set("content-length", String(object.size));
      return new Response(object.body, { status: 200, headers });
    }

    // 3. Static Assets fallback (serves ./public/index.html)
    return env.ASSETS.fetch(request);
  }
};
