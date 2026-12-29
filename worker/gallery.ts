import { z } from "zod";
import type { ImageItem } from "../types/gallery";
import {
  allowedImageKey,
  countLimit,
  directR2,
  fail,
  fileLimit,
  folderSchema,
  groupNames,
  groupSchema,
  json,
  keyList,
  parse,
  publicURL,
  tagSchema,
  type Env,
  type GroupOrder,
} from "./core";

interface Row extends Omit<
  ImageItem,
  "url" | "tags" | "uploadedAt" | "deletedAt" | "favorite"
> {
  tags: string;
  uploaded_at: number;
  deleted_at: number | null;
  favorite: number;
  sort_at: string;
}
const filters = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(24),
  cursor: z.string().max(4096).optional(),
  search: z.string().trim().max(180).optional(),
  tag: z.string().max(100).optional(),
  folder: z.string().max(1024).optional(),
  view: z.enum(["all", "favorites", "trash"]).default("all"),
});

export async function list(req: Request, env: Env) {
  const parsed = filters.safeParse(
    Object.fromEntries(new URL(req.url).searchParams),
  );
  if (!parsed.success) fail(400, "Invalid query");
  const { view, cursor, limit, search, tag, folder } = parsed.data;
  const conditions = [
    view === "trash" ? "deleted_at IS NOT NULL" : "deleted_at IS NULL",
  ];
  const args: string[] = [];
  if (view === "favorites") conditions.push("favorite=1");
  if (tag) {
    conditions.push("key IN (SELECT image_key FROM image_tags WHERE tag=?)");
    args.push(tag);
  }
  if (folder) {
    conditions.push("folder=?");
    args.push(folder);
  }
  if (search) {
    conditions.push(`(instr(lower(filename),lower(?))>0 OR instr(lower(folder),lower(?))>0
     OR EXISTS(SELECT 1 FROM image_tags t WHERE t.image_key=images.key AND instr(lower(t.tag),lower(?))>0))`);
    args.push(search, search, search);
  }
  if (cursor) {
    // Sort keys are unique: a timestamp and the original R2 object key travel together.
    if (!/^\d+:/.test(cursor)) fail(400, "Invalid cursor");
    conditions.push("sort_at < ?");
    args.push(cursor);
  }
  const { results } = await env.DB.prepare(
    `SELECT key,filename,size,mime,width,height,uploaded_at,folder,tags,
     exif,favorite,source,deleted_at,sort_at FROM images WHERE ${conditions.join(" AND ")}
     ORDER BY sort_at DESC,key DESC LIMIT ?`,
  )
    .bind(...args, limit + 1)
    .all<Row>();
  const hasMore = results.length > limit;
  const items = results.slice(0, limit).map((row): ImageItem => ({
    key: row.key,
    filename: row.filename,
    mime: row.mime,
    width: row.width,
    height: row.height,
    folder: row.folder,
    size: row.size,
    favorite: Boolean(row.favorite),
    source: row.source,
    uploadedAt: new Date(row.uploaded_at).toISOString(),
    deletedAt: row.deleted_at ? new Date(row.deleted_at).toISOString() : null,
    exif: row.exif,
    tags: JSON.parse(row.tags),
    url: publicURL(env, req, row.key),
  }));
  return json({
    items,
    hasMore,
    nextCursor: hasMore ? results[limit - 1].sort_at : null,
  });
}
export async function stats(env: Env) {
  const db = env.DB;
  const [counts, folders, tags] = await db.batch<
    Record<string, string | number>
  >([
    db
      .prepare(
        `SELECT count(*) FILTER(WHERE deleted_at IS NULL) total,
      COALESCE(SUM(size),0) bytes, count(*) FILTER(WHERE favorite=1 AND deleted_at IS NULL) favorites,
      count(*) FILTER(WHERE deleted_at IS NOT NULL) trash,
      count(*) FILTER(WHERE uploaded_at>=? AND deleted_at IS NULL) today FROM images`,
      )
      .bind(Date.now() - 86400000),
    db.prepare(`SELECT folder AS name, count(*) AS count FROM images
      WHERE deleted_at IS NULL AND folder IS NOT NULL GROUP BY folder ORDER BY count DESC,name LIMIT 200`),
    db.prepare(`SELECT t.tag AS name,count(*) AS count FROM image_tags t JOIN images i ON i.key=t.image_key
      WHERE i.deleted_at IS NULL GROUP BY t.tag ORDER BY count DESC,t.tag LIMIT 200`),
  ]);
  return json({
    ...counts.results[0],
    folders: folders.results,
    tags: tags.results,
    maxFileSize: fileLimit(env),
    maxFiles: countLimit(env),
    directR2: directR2(env),
    publicDomain: env.R2_PUBLIC_DOMAIN || null,
    transform: env.IMAGE_TRANSFORMS === "true" && !!env.R2_PUBLIC_DOMAIN,
  });
}
export async function modify(req: Request, env: Env) {
  const input = await parse(
    req,
    z.object({
      keys: keyList,
      favorite: z.boolean().optional(),
      folder: folderSchema.optional(),
      tags: tagSchema.optional(),
      trash: z.boolean().optional(),
    }),
  );
  const pairs: string[] = [],
    args: (string | number | null)[] = [];
  if (input.favorite !== undefined) {
    pairs.push("favorite=?");
    args.push(+input.favorite);
  }
  if (input.folder !== undefined) {
    pairs.push("folder=?");
    args.push(input.folder || null);
  }
  if (input.tags) {
    pairs.push("tags=?");
    args.push(JSON.stringify(input.tags));
  }
  if (input.trash !== undefined) {
    pairs.push("deleted_at=?");
    args.push(input.trash ? Date.now() : null);
  }
  if (!pairs.length) fail(400, "没有修改项");
  const result = await env.DB.prepare(
    `UPDATE images SET ${pairs.join(",")} WHERE key IN (SELECT value FROM json_each(?)) RETURNING key`,
  )
    .bind(...args, JSON.stringify(input.keys))
    .all();
  return json({ ok: true, changed: result.results.length });
}
export async function remove(req: Request, env: Env) {
  const { keys } = await parse(req, z.object({ keys: keyList }));
  const ids = JSON.stringify(keys);
  const count = await env.DB.prepare(
    "SELECT count(*) AS n FROM images WHERE key IN (SELECT value FROM json_each(?))",
  )
    .bind(ids)
    .first<number>("n");
  if (count !== keys.length) fail(404, "只允许删除已收录的图片");
  // v1 DELETE-by-key still performs a hard delete. The v2 UI uses trash first.
  // Block still-valid upload authorizations before deleting their objects.
  await env.DB.batch([
    env.DB.prepare("DELETE FROM removed_uploads WHERE expires_at < ?").bind(
      Date.now(),
    ),
    env.DB.prepare(
      "INSERT OR REPLACE INTO removed_uploads SELECT value, ? FROM json_each(?)",
    ).bind(Date.now() + 15 * 60 * 1000, ids),
  ]);
  await env.IMAGES.delete(keys);
  await env.DB.prepare(
    "DELETE FROM images WHERE key IN (SELECT value FROM json_each(?))",
  )
    .bind(ids)
    .run();
  return json({ ok: true });
}

// Redistribute only the supplied keys' existing slots. Other pages and hidden images
// keep their ranks. A stale reorder must not overwrite a more recent drag.
function reorder(db: D1Database, keys: string[], expected?: string[]) {
  const order = JSON.stringify(keys);
  return db
    .prepare(
      `WITH selected AS MATERIALIZED (
      SELECT value AS id, CAST(key AS INTEGER) AS pos FROM json_each(?)
    ), ranks AS MATERIALIZED (
      SELECT key AS id,sort_at,row_number() OVER (ORDER BY sort_at DESC)-1 AS pos
        FROM images WHERE key IN (SELECT id FROM selected)
    ), mapping AS MATERIALIZED (
      SELECT s.id,r.sort_at FROM selected s JOIN ranks r USING(pos)
    ) UPDATE images SET sort_at=(SELECT m.sort_at FROM mapping m WHERE m.id=images.key)
        WHERE key IN (SELECT id FROM mapping) AND
        (? IS NULL OR ?=(SELECT json_group_array(id) FROM (SELECT id FROM ranks ORDER BY pos)))`,
    )
    .bind(
      order,
      expected ? JSON.stringify(expected) : null,
      expected ? JSON.stringify(expected) : null,
    );
}
export async function move(req: Request, env: Env) {
  const { from, to } = await parse(
    req,
    z.object({
      from: z.array(z.string()).min(2).max(1000),
      to: z.array(z.string()).min(2).max(1000),
    }),
  );
  const original = new Set(from);
  if (
    original.size !== from.length ||
    new Set(to).size !== to.length ||
    to.length !== from.length ||
    !to.every((k) => original.has(k))
  )
    fail(400, "排序数据不匹配");
  const r = await reorder(env.DB, to, from).run();
  if (r.meta.changes !== to.length) fail(409, "图片顺序已变化，请刷新后重试");
  return json({ ok: true });
}
export async function legacyOrder(env: Env) {
  const last = await env.DB.prepare(
    "SELECT value FROM preferences WHERE id='order'",
  ).first<string>("value");
  return last
    ? (JSON.parse(last) as { groups: GroupOrder; updatedAt: string | null })
    : {
        groups: { today: [], week: [], older: [] } as GroupOrder,
        updatedAt: null,
      };
}
export async function saveOrder(env: Env, groups: GroupOrder) {
  const updates = [];
  for (const name of groupNames) {
    const unique = Array.from(new Set(groups[name].filter(allowedImageKey)));
    // The old interface can send keys that were removed since the last save.
    const { results } = await env.DB.prepare(
      "SELECT key FROM images WHERE key IN (SELECT value FROM json_each(?))",
    )
      .bind(JSON.stringify(unique))
      .all<{ key: string }>();
    const known = new Set(results.map((r) => r.key));
    groups[name] = unique.filter((k) => known.has(k));
    if (groups[name].length) updates.push(reorder(env.DB, groups[name]));
  }
  const state = { groups, updatedAt: new Date().toISOString() };
  updates.push(
    env.DB.prepare(
      "INSERT OR REPLACE INTO preferences(id,value) VALUES('order',?)",
    ).bind(JSON.stringify(state)),
  );
  await env.DB.batch(updates);
  return state;
}
export async function order(req: Request, env: Env) {
  const state =
    req.method === "GET"
      ? await legacyOrder(env)
      : await saveOrder(
          env,
          (await parse(req, z.object({ groups: groupSchema }))).groups,
        );
  return json({ ...state, backend: "d1" });
}

export async function serve(
  req: Request,
  env: Env,
  path: string,
  preview = false,
) {
  const key = preview
    ? new URL(req.url).searchParams.get("key") || ""
    : decodeURIComponent(path.slice("/file/".length));
  if (!allowedImageKey(key)) fail(404, "Not found");
  const record = await env.DB.prepare(
    "SELECT mime FROM images WHERE key=?" +
      (preview ? "" : " AND deleted_at IS NULL"),
  )
    .bind(key)
    .first<{ mime: string }>();
  if (!record) fail(404, "Not found");
  const object =
    req.method === "HEAD"
      ? await env.IMAGES.head(key)
      : await env.IMAGES.get(key);
  if (!object) fail(404, "Not found");
  const headers = new Headers({
    "Content-Type": record.mime,
    "x-content-type-options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": "public, max-age=0, must-revalidate",
    ETag: object.httpEtag,
    "Access-Control-Allow-Origin": "*",
  });
  if (preview) {
    headers.set("cache-control", "private, no-store");
    headers.delete("access-control-allow-origin");
  }
  if (req.headers.get("If-None-Match") === object.httpEtag)
    return new Response(null, { status: 304, headers });
  headers.set("Content-Length", String(object.size));
  return new Response("body" in object ? (object as R2ObjectBody).body : null, {
    headers,
  });
}
