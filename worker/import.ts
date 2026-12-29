import { z } from "zod";
import {
  allowedImageKey,
  digest,
  fail,
  groupSchema,
  json,
  parse,
  type Env,
} from "./core";
import { saveOrder } from "./gallery";

function decode(value?: string) {
  try {
    return decodeURIComponent(value || "");
  } catch {
    return value || "";
  }
}
const formats: Record<string, string> = {
  png: "png",
  jpeg: "jpeg",
  jpg: "jpeg",
  gif: "gif",
  webp: "webp",
  avif: "avif",
  bmp: "bmp",
  ico: "x-icon",
  heic: "heic",
  tif: "tiff",
  tiff: "tiff",
};
export async function migrate(req: Request, env: Env) {
  const { kind, cursor } = await parse(
    req,
    z.object({
      kind: z.enum(["images", "order", "keys"]),
      cursor: z.string().max(4096).optional(),
    }),
  );
  if (kind === "images") {
    const page = await env.IMAGES.list({
      cursor,
      limit: 40,
      include: ["customMetadata"],
    });
    const writes = [];
    for (const o of page.objects) {
      const suffix = o.key.split(".").pop()?.toLowerCase() || "";
      if (
        !o.size ||
        !allowedImageKey(o.key) ||
        !Object.hasOwn(formats, suffix) ||
        o.key === env.ORDER_R2_KEY
      )
        continue;
      const info = o.customMetadata || {};
      const parts = o.key.split("/");
      const name = decode(info.originalname) || parts.at(-1)!;
      const folder =
        decode(info.folder) || parts.slice(1, -1).join("/") || null;
      const tags = Array.from(
        new Set(
          decode(info.tags)
            .split(",")
            .map((t) => t.trim())
            .filter(Boolean),
        ),
      ).slice(0, 100);
      const uploaded = o.uploaded.getTime();
      writes.push(
        env.DB.prepare(
          `INSERT OR IGNORE INTO images
       (key,filename,mime,size,uploaded_at,sort_at,folder,tags,exif,source,digest)
       VALUES(?,?,?,?,?,?,?,?,?,'legacy',?) RETURNING key`,
        ).bind(
          o.key,
          name,
          "image/" + formats[suffix],
          o.size,
          uploaded,
          uploaded + ":" + o.key,
          folder,
          JSON.stringify(tags),
          decode(info.exif) || null,
          info.digest || null,
        ),
      );
    }
    const rows = writes.length ? await env.DB.batch(writes) : [];
    // D1's meta.changes also counts tag rows inserted by the trigger.
    return json({
      scanned: page.objects.length,
      imported: rows.reduce((n, row) => n + row.results.length, 0),
      skipped: page.objects.length - writes.length,
      nextCursor: page.truncated ? page.cursor : null,
    });
  }
  if (kind === "order") {
    const obj =
      (await env.ORDER_KV?.get("image-order")) ??
      (await (
        await env.IMAGES.get(env.ORDER_R2_KEY || ".imagebed/meta/order.json")
      )?.text());
    if (!obj) fail(404, "未找到旧排序，请检查 ORDER_KV 或 ORDER_R2_KEY");
    const raw = JSON.parse(obj);
    const groups = groupSchema.safeParse(
      raw?.groups ?? { today: [], week: [], older: raw?.order },
    );
    if (!groups.success) fail(400, "旧版排序格式无效");
    const state = await saveOrder(env, groups.data);
    return json({ imported: Object.values(state.groups).flat().length });
  }
  // This explicit, authenticated action never returns, logs or writes a raw key.
  const legacy = await env.IMAGES.get(".imagebed/meta/apikeys.json");
  if (!legacy) fail(404, "未找到旧密钥文件");
  const rows = z
    .array(
      z.object({
        id: z.string().uuid(),
        name: z.string(),
        key: z.string().regex(/^zib_[a-f0-9]{32}$/),
        createdAt: z.string(),
      }),
    )
    .max(1000)
    .safeParse(await legacy.json());
  if (!rows.success) fail(400, "旧密钥格式不正确");
  let imported = 0;
  for (let offset = 0; offset < rows.data.length; offset += 40) {
    const ops = await Promise.all(
      rows.data
        .slice(offset, offset + 40)
        .map(async (k) =>
          env.DB.prepare(
            "INSERT OR IGNORE INTO api_keys (id,name,preview,digest,created_at) VALUES(?,?,?,?,?)",
          ).bind(
            k.id,
            k.name,
            k.key.slice(0, 12) + "...",
            await digest(k.key),
            k.createdAt,
          ),
        ),
    );
    const results = await env.DB.batch(ops);
    imported += results.reduce((n, r) => n + r.meta.changes, 0);
  }
  return json({ imported, scanned: rows.data.length });
}
