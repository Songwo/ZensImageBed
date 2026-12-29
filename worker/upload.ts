import { AwsClient } from "aws4fetch";
import { imageSize } from "image-size";
import { z } from "zod";
import type { SignedItem } from "../types/gallery";
import { authenticateKey, quota, signed, throttle, verify } from "./auth";
import {
  allowedImageKey,
  countLimit,
  digest,
  directR2,
  encodeKey,
  fail,
  fileLimit,
  folderSchema,
  json,
  parse,
  publicURL,
  tagSchema,
  type Env,
} from "./core";

const upload = z.object({
  filename: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .regex(/^[^\p{Cc}]+$/u),
  contentType: z.string().max(100).optional(),
  size: z.number().int().positive(),
  tags: tagSchema.default([]),
  folder: folderSchema.default(""),
  exif: z.string().trim().max(180).optional(),
});
type Meta = z.infer<typeof upload>;
const formats: Record<string, string> = {
  png: "png",
  jpg: "jpeg",
  jpeg: "jpeg",
  webp: "webp",
  gif: "gif",
  avif: "avif",
};
const ext = (filename: string) =>
  filename.split(".").pop()?.toLowerCase() || "";
function validate(meta: Meta, env: Env) {
  const suffix = ext(meta.filename);
  const format = Object.hasOwn(formats, suffix) ? formats[suffix] : null;
  const type = meta.contentType
    ?.toLowerCase()
    .replace(/^image\/jpg$/, "image/jpeg");
  if (
    !format ||
    (type && type !== "application/octet-stream" && type !== "image/" + format)
  )
    fail(400, "仅支持 JPG、PNG、WebP、GIF 和 AVIF，请检查文件扩展名");
  if (meta.size > fileLimit(env)) fail(413, "图片超出大小限制");
  if (encodeURIComponent(JSON.stringify(meta)).length > 3600)
    fail(400, "文件名、标签或目录过长");
  return "image/" + format;
}
function makeKey(meta: Meta) {
  const safe = meta.filename.replace(/[^a-zA-Z0-9_.-]/g, "_");
  const parts = [
    new Date().toISOString().slice(0, 10),
    meta.folder,
    crypto.randomUUID() + "-" + safe,
  ];
  const key = parts.filter(Boolean).join("/");
  if (new TextEncoder().encode(key).length > 1024) fail(400, "对象路径太长");
  return key;
}
function inspect(body: ArrayBuffer, mime: string) {
  const b = new Uint8Array(body);
  const match = (pos: number, sig: number[]) =>
    sig.every((n, i) => b[pos + i] === n);
  const text = (pos: number, len: number) =>
    new TextDecoder().decode(b.subarray(pos, pos + len));
  const identified =
    match(0, [137, 80, 78, 71, 13, 10, 26, 10]) &&
    text(12, 4) === "IHDR" &&
    text(b.length - 8, 4) === "IEND"
      ? "png"
      : match(0, [255, 216, 255]) && match(b.length - 2, [255, 217])
        ? "jpeg"
        : /^GIF8[79]a$/.test(text(0, 6)) && b.at(-1) === 59
          ? "gif"
          : text(0, 4) === "RIFF" && text(8, 4) === "WEBP"
            ? "webp"
            : text(4, 4) === "ftyp" && /avif|avis/.test(text(8, 32))
              ? "avif"
              : null;
  if (!identified || "image/" + identified !== mime)
    fail(400, "图片格式与内容不匹配");
  let size;
  try {
    size = imageSize(b);
  } catch {
    fail(400, "无法读取图片尺寸");
  }
  if (!size.width || !size.height || size.width * size.height > 120_000_000)
    fail(400, "图片尺寸无效或过大");
  return { width: size.width, height: size.height };
}

async function readBounded(req: Request, limit: number) {
  const length = Number(req.headers.get("content-length"));
  if (length > limit) fail(413, "上传内容过大");
  if (!req.body) fail(400, "未收到文件");
  if (length > 0) return req.arrayBuffer(); // workerd provides the actual transport length
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      fail(413, "上传内容过大");
    }
    chunks.push(value);
  }
  const buffer = new Uint8Array(size);
  let pos = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, pos);
    pos += chunk.length;
  }
  return buffer.buffer;
}

async function publish(
  env: Env,
  key: string,
  meta: Meta,
  body: ArrayBuffer,
  source: string,
) {
  const mime = validate(meta, env);
  if (body.byteLength !== meta.size || !allowedImageKey(key))
    fail(400, "文件大小或路径不匹配");
  const { width, height } = inspect(body, mime);
  const hash = await digest(body);
  const metadata = {
    originalname: meta.filename,
    tags: meta.tags.join(","),
    folder: meta.folder,
    exif: meta.exif || "",
  };
  const customMetadata = Object.fromEntries(
    Object.entries(metadata).map(([k, v]) => [k, encodeURIComponent(v)]),
  );
  if (JSON.stringify(customMetadata).length > 1900)
    fail(400, "元数据过长，请减少标签");
  // Never overwrite an object, even if a signed PUT is retried. A second call can
  // repair an interrupted D1 write after R2 succeeded.
  let stored = await env.IMAGES.put(key, body, {
    onlyIf: { etagDoesNotMatch: "*" },
    customMetadata: { ...customMetadata, digest: hash },
    httpMetadata: { contentType: mime, cacheControl: "public, max-age=3600" },
  });
  if (!stored) {
    stored = await env.IMAGES.head(key);
    if (!stored || stored.customMetadata?.digest !== hash)
      fail(409, "图片已存在，请重新签名");
  }
  const ts = stored.uploaded.getTime();
  await env.DB.prepare(
    `INSERT INTO images
     (key,filename,mime,size,width,height,uploaded_at,sort_at,folder,tags,exif,source,digest)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(key) DO NOTHING`,
  )
    .bind(
      key,
      meta.filename,
      mime,
      meta.size,
      width,
      height,
      ts,
      ts + ":" + key,
      meta.folder || null,
      JSON.stringify(meta.tags),
      meta.exif || null,
      source,
      hash,
    )
    .run();
}

export async function direct(req: Request, env: Env) {
  const id = await authenticateKey(req, env);
  const remaining = await quota(env, "api:" + id);
  const type = req.headers.get("content-type") || "";
  if (!type.toLowerCase().startsWith("multipart/form-data"))
    fail(400, "请使用 multipart/form-data");
  const bytes = await readBounded(req, fileLimit(env) + 65536);
  const form = await new Response(bytes, { headers: { "content-type": type } })
    .formData()
    .catch(() => fail(400, "Invalid multipart form data"));
  const file = form.get("file");
  if (!file || typeof file === "string")
    fail(400, "Missing required field: file");
  const parsed = upload.safeParse({
    filename: file.name,
    contentType: file.type,
    size: file.size,
    tags: String(form.get("tags") || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    folder: String(form.get("folder") || ""),
  });
  if (!parsed.success) fail(400, "图片、标签或目录不正确");
  const key = makeKey(parsed.data);
  const url = publicURL(env, req, key);
  await publish(env, key, parsed.data, await file.arrayBuffer(), "api");
  if (id !== "static")
    await env.DB.prepare(
      "UPDATE api_keys SET uses=uses+1,last_used_at=? WHERE id=?",
    )
      .bind(new Date().toISOString(), id)
      .run();
  return json({ key, url, filename: file.name, size: file.size, remaining });
}

export async function presign(req: Request, env: Env) {
  const input = await parse(
    req,
    z.object({
      files: z.array(upload).min(1).max(countLimit(env)),
      preferR2: z.boolean().optional(),
    }),
  );
  const remaining = await quota(env, await throttle(env, req, "sign"), 60);
  const staging = input.preferR2 && directR2(env);
  const client = staging
    ? new AwsClient({
        service: "s3",
        region: "auto",
        accessKeyId: env.R2_ACCESS_KEY_ID!,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY!,
      })
    : null;
  const items = await Promise.all(
    input.files.map(async (meta): Promise<SignedItem> => {
      const mime = validate(meta, env);
      const key = makeKey(meta);
      const publicUrl = publicURL(env, req, key);
      const headers = { "content-type": mime };
      if (client) {
        const url =
          "https://" +
          env.R2_ACCOUNT_ID +
          ".r2.cloudflarestorage.com/" +
          env.STAGING_BUCKET_NAME +
          "/" +
          encodeKey(key) +
          "?X-Amz-Expires=900";
        const put = await client.sign(url, {
          method: "PUT",
          headers,
          aws: { signQuery: true, allHeaders: true },
        });
        return {
          key,
          publicUrl,
          signedUrl: put.url,
          signedHeaders: headers,
          completion: await signed(env, { key, meta }, "complete"),
        };
      }
      const token = await signed(env, { key, meta }, "put");
      return {
        key,
        publicUrl,
        signedUrl: new URL("/api/upload/put", req.url).href,
        signedHeaders: { ...headers, "x-zens-upload": token },
      };
    }),
  );
  return json({ items, remaining });
}
export async function put(req: Request, env: Env, stage = false) {
  const token = stage
    ? (await parse(req, z.object({ completion: z.string().max(8192) })))
        .completion
    : req.headers.get("x-zens-upload");
  const claims = token
    ? await verify(env, token, stage ? "complete" : "put")
    : null;
  if (!claims || typeof claims.key !== "string")
    fail(403, "上传授权无效或已过期，请重新上传");
  const key = claims.key;
  if (
    await env.DB.prepare(
      "SELECT 1 FROM removed_uploads WHERE key=? AND expires_at>=?",
    )
      .bind(key, Date.now())
      .first()
  )
    fail(410, "图片已永久删除，请重新上传");
  const meta = upload.parse(claims.meta);
  const mime = validate(meta, env);
  if (stage) {
    if (!env.STAGING) fail(503, "未配置暂存桶");
    const obj = await env.STAGING.get(key);
    if (!obj) {
      if (
        await env.DB.prepare("SELECT 1 FROM images WHERE key=?")
          .bind(key)
          .first()
      )
        return json({ ok: true });
      fail(404, "暂存文件不存在");
    }
    if (obj.size !== meta.size) {
      await env.STAGING.delete(key);
      fail(400, "文件大小不符");
    }
    await publish(env, key, meta, await obj.arrayBuffer(), "web");
    await env.STAGING.delete(key);
  } else {
    if (req.headers.get("content-type") !== mime) fail(400, "文件类型不匹配");
    await publish(env, key, meta, await readBounded(req, meta.size), "web");
  }
  return json({ ok: true, key, url: publicURL(env, req, key) });
}
