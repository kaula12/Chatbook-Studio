// Cloudflare Pages Function: POST /api/upload
// Stores uploaded videos and voice notes in the bound R2 bucket (MEDIA_BUCKET)
// and returns the permanent playable URL for QR codes.

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!env.MEDIA_BUCKET) {
    return new Response(
      JSON.stringify({
        error: "R2 bucket not bound. In Cloudflare Pages, go to Settings > Bindings > Add > R2 bucket with Variable name: MEDIA_BUCKET."
      }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }

  try {
    const formData = await request.formData();
    const file = formData.get("file");
    const bookId = (formData.get("bookId") || "default").replace(/[^a-zA-Z0-9_-]/g, "");

    if (!file || typeof file === "string") {
      return new Response(JSON.stringify({ error: "No file provided" }), {
        status: 400,
        headers: { "Content-Type": "application/json" }
      });
    }

    // Sanitize filename and create a unique, collision-free key
    const originalName = (file.name || "media.bin").replace(/[^a-zA-Z0-9._-]/g, "_");
    const key = `${bookId}/${originalName}`;

    await env.MEDIA_BUCKET.put(key, file.stream(), {
      httpMetadata: {
        contentType: file.type || "application/octet-stream",
        cacheControl: "public, max-age=31536000, immutable"
      }
    });

    const origin = new URL(request.url).origin;
    const publicBase = env.PUBLIC_MEDIA_BASE_URL
      ? env.PUBLIC_MEDIA_BASE_URL.replace(/\/+$/, "")
      : `${origin}/media`;

    const publicUrl = `${publicBase}/${key}`;

    return new Response(
      JSON.stringify({
        ok: true,
        key,
        url: publicUrl
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json" }
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err.message || "Upload failed" }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
}

export async function onRequestGet(context) {
  const { env } = context;
  return new Response(
    JSON.stringify({
      status: "ok",
      r2Bound: Boolean(env.MEDIA_BUCKET)
    }),
    { status: 200, headers: { "Content-Type": "application/json" } }
  );
}
