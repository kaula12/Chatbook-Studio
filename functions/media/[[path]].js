// Cloudflare Pages Function: GET /media/<bookId>/<filename>
// Streams stored videos and voice notes from R2 with proper Content-Type and Range support.

export async function onRequestGet(context) {
  const { params, env, request } = context;

  if (!env.MEDIA_BUCKET) {
    return new Response("R2 bucket (MEDIA_BUCKET) is not bound.", { status: 500 });
  }

  const pathParts = Array.isArray(params.path) ? params.path : [params.path];
  const key = pathParts.filter(Boolean).join("/");

  if (!key) {
    return new Response("Missing media key.", { status: 400 });
  }

  const rangeHeader = request.headers.get("range");
  let object;

  if (rangeHeader) {
    object = await env.MEDIA_BUCKET.get(key, { range: request.headers });
  } else {
    object = await env.MEDIA_BUCKET.get(key);
  }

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
