import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { build } from "esbuild";

const png = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ZacAAAAASUVORK5CYII=",
  "base64",
);
const host = "https://site.example.org";
const bucketDomain = "https://images.example.org";
const password = randomUUID();
const staticKey = randomUUID();
let mf, db, bucket, cookie;
const api = (path, init = {}) =>
  mf.dispatchFetch(new URL(path, host).href, init);
const admin = (path, data, method = data ? "POST" : "GET") =>
  api(path, {
    method,
    headers: { cookie, "content-type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
  });
async function direct(key, bytes = png, name = "文件 a.png") {
  const body = new FormData();
  body.append("file", new File([bytes], name, { type: "image/png" }));
  body.append("tags", "博客,封面,博客");
  body.append("folder", "/posts/旅行/");
  const req = new Request(host, { method: "POST", body });
  return api("/api/upload/direct", {
    method: "POST",
    body: await req.arrayBuffer(),
    headers: {
      authorization: "Bearer " + key,
      "content-type": req.headers.get("content-type"),
    },
  });
}
before(async () => {
  const { outputFiles } = await build({
    entryPoints: ["worker/index.ts"],
    bundle: true,
    write: false,
    platform: "browser",
    format: "esm",
    target: "es2022",
  });
  mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: outputFiles[0].text,
      compatibilityDate: "2026-06-01",
      d1Databases: ["DB"],
      r2Buckets: ["IMAGES", "STAGING"],
      bindings: {
        ADMIN_PASSWORD: password,
        SESSION_SECRET: randomUUID(),
        API_KEY: staticKey,
        R2_PUBLIC_DOMAIN: bucketDomain,
        API_ALLOWED_ORIGINS: "https://editor.example.org",
        STAGING_BUCKET_NAME: "unpublished",
        R2_ACCOUNT_ID: "example",
        R2_ACCESS_KEY_ID: randomUUID(),
        R2_SECRET_ACCESS_KEY: randomUUID(),
      },
    }),
  );
  db = await mf.getD1Database("DB");
  bucket = await mf.getR2Bucket("IMAGES");
  for (const file of readdirSync("migrations").sort()) {
    const sql = readFileSync("migrations/" + file, "utf8");
    await db.batch(
      sql
        .replace(/^--.*$/gm, "")
        .split(/;\s*(?=CREATE|INSERT INTO preferences|$)/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => db.prepare(s)),
    );
  }
  const auth = await api("/api/auth/login", {
    method: "POST",
    body: JSON.stringify({ password }),
  });
  assert.equal(auth.status, 200);
  cookie = auth.headers.get("set-cookie").split(";")[0];
});
after(async () => {
  await mf?.dispose();
});

test("v1 Bearer multipart contract, original filename and domain are preserved", async () => {
  assert.equal((await direct("invalid")).status, 401);
  const res = await direct(staticKey);
  assert.equal(res.status, 200, res.ok ? "" : await res.clone().text());
  const item = await res.json();
  assert.match(item.key, /^\d{4}-\d{2}-\d{2}\/posts\/旅行\//);
  assert.equal(decodeURI(item.url), bucketDomain + "/" + item.key);
  assert.equal(item.filename, "文件 a.png");
  assert.equal(item.size, png.length);
  assert.equal(typeof item.remaining, "number");
  assert.equal((await bucket.get(item.key)).size, png.length);
});
test("legacy presign and PUT client needs no extra request", async () => {
  const signed = await admin("/api/upload/presign", {
    files: [
      { filename: "test.png", contentType: "image/png", size: png.length },
    ],
  });
  assert.equal(signed.status, 200);
  const {
    items: [s],
  } = await signed.json();
  assert.equal(s.publicUrl, bucketDomain + "/" + s.key);
  const put = () =>
    api(s.signedUrl, { method: "PUT", headers: s.signedHeaders, body: png });
  assert.equal((await put()).ok, true);
  assert.equal((await put()).ok, true);
  const gallery = await (await admin("/api/images?search=test.png")).json();
  assert.deepEqual(
    gallery.items.map((i) => i.key),
    [s.key],
  );
  assert.equal(
    (await admin("/api/images/delete", { keys: [s.key] })).status,
    200,
  );
  assert.equal((await put()).status, 410);
  assert.equal(await bucket.head(s.key), null);
});
test("private endpoints require login; non-image payloads cannot be published", async () => {
  for (const route of [
    "/api/images",
    "/api/apikeys",
    "/api/images/order",
    "/api/stats",
  ])
    assert.equal((await api(route)).status, 401);
  assert.equal(
    (await direct(staticKey, Buffer.from("not an image"))).status,
    400,
  );
  assert.equal(
    (await admin("/api/images/delete", { keys: [".imagebed/meta/order.json"] }))
      .ok,
    false,
  );
});

test("legacy metadata import is idempotent, tags and folder edits never move the R2 object", async () => {
  const key = "2024-05-26/旧博客/abc-hero.png";
  await bucket.put(key, png, {
    customMetadata: {
      tags: encodeURIComponent("花,旧站"),
      originalname: encodeURIComponent("封面_墨.png"),
      exif: "Camera%20A",
    },
  });
  await bucket.put(".imagebed/secret.png", png);
  await bucket.put("notes.txt", "do not import");
  const result = await (await admin("/api/migrate", { kind: "images" })).json();
  assert.equal(result.imported, 1);
  const getItems = async (query) =>
    (await (await admin("/api/images?" + new URLSearchParams(query))).json())
      .items;
  const [item] = await getItems({
    search: "封面_墨",
    folder: "旧博客",
    tag: "旧站",
  });
  assert.equal(item.key, key);
  assert.equal(item.exif, "Camera A");
  assert.equal(decodeURI(item.url), bucketDomain + "/" + key);
  assert.deepEqual(item.tags, ["花", "旧站"]);
  assert.equal(
    (
      await admin(
        "/api/images",
        { keys: [key], favorite: true, folder: "新目录", tags: ["海", "海"] },
        "PATCH",
      )
    ).status,
    200,
  );
  assert.equal(
    (await (await admin("/api/migrate", { kind: "images" })).json()).imported,
    0,
  );
  const [edited] = await getItems({
    view: "favorites",
    folder: "新目录",
    tag: "海",
  });
  assert.equal(edited.url, item.url);
  assert.deepEqual(edited.tags, ["海"]);
  assert.equal((await getItems({ tag: "旧站" })).length, 0);
  assert.equal((await api("/file/.imagebed/secret.png")).status, 404);
  assert.deepEqual(
    Buffer.from(await (await bucket.get(key)).arrayBuffer()),
    png,
  );
});

test("Worker link supports conditional GET, HEAD, private trash preview, recovery and v1 hard delete", async () => {
  const { key } = await (await direct(staticKey, png, "lifecycle.png")).json();
  const url = "/file/" + encodeURI(key);
  const raw = await api(url);
  assert.equal(raw.status, 200);
  assert.equal(raw.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await raw.arrayBuffer()), png);
  assert.equal(
    (await api(url, { headers: { "if-none-match": raw.headers.get("etag") } }))
      .status,
    304,
  );
  const head = await api(url, { method: "HEAD" });
  assert.equal(head.headers.get("content-length"), String(png.length));
  assert.equal(await head.text(), "");
  assert.equal(
    (await admin("/api/images", { keys: [key], trash: true }, "PATCH")).status,
    200,
  );
  assert.equal((await api(url)).status, 404);
  const preview = "/api/preview?key=" + encodeURIComponent(key);
  assert.equal((await api(preview)).status, 401);
  const hidden = await admin(preview);
  assert.equal(hidden.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await hidden.arrayBuffer()), png);
  assert.equal((await (await admin("/api/stats")).json()).trash, 1);
  assert.equal(
    (await admin("/api/images", { keys: [key], trash: false }, "PATCH")).status,
    200,
  );
  assert.equal((await api(url)).status, 200);
  assert.deepEqual(
    await (await admin("/api/images/delete", { keys: [key] })).json(),
    { ok: true },
  );
  assert.equal(await bucket.head(key), null);
  assert.equal(
    await db
      .prepare("SELECT image_key FROM image_tags WHERE image_key=?")
      .bind(key)
      .first(),
    null,
  );
});

test("legacy group and v2 drag ordering preserve unselected slots and reject stale clients", async () => {
  const keys = [];
  for (let i = 0; i < 4; i++) {
    const key = "2024-01-02/rank/" + i + ".png";
    await bucket.put(key, png);
    keys.push(key);
  }
  await admin("/api/migrate", { kind: "images" });
  const orderURL = "/api/images/order";
  const listing = async () => {
    const all = [];
    let cursor;
    do {
      const query = new URLSearchParams({ folder: "rank", limit: "2" });
      if (cursor) query.set("cursor", cursor);
      const page = await (await admin("/api/images?" + query)).json();
      all.push(...page.items.map((r) => r.key));
      cursor = page.nextCursor;
    } while (cursor && all.length < 6);
    return all;
  };
  const groups = { today: [], week: [], older: keys };
  const saved = await admin(orderURL, { groups });
  assert.equal(saved.status, 200);
  assert.deepEqual((await (await admin(orderURL)).json()).groups, groups);
  assert.deepEqual(await listing(), keys);
  const drag = { from: [keys[0], keys[2]], to: [keys[2], keys[0]] };
  assert.equal((await admin(orderURL, drag, "PATCH")).status, 200);
  assert.equal((await admin(orderURL, drag, "PATCH")).status, 409);
  assert.deepEqual(await listing(), [keys[2], keys[1], keys[0], keys[3]]);
  await bucket.put(
    ".imagebed/meta/order.json",
    JSON.stringify({ order: keys.toReversed() }),
  );
  assert.equal(
    (await (await admin("/api/migrate", { kind: "order" })).json()).imported,
    4,
  );
  assert.deepEqual(await listing(), keys.toReversed());
});

test("v1 keys are opt-in, never returned in full, and cannot be revived after revocation", async () => {
  const raw = "zib_" + randomUUID().replaceAll("-", "");
  const id = randomUUID();
  await bucket.put(
    ".imagebed/meta/apikeys.json",
    JSON.stringify([
      { id, key: raw, name: "博客", createdAt: new Date().toISOString() },
    ]),
  );
  assert.equal((await direct(raw)).status, 401);
  assert.equal((await api("/api/migrate", { method: "POST" })).status, 401);
  assert.equal(
    (await (await admin("/api/migrate", { kind: "keys" })).json()).imported,
    1,
  );
  const result = await direct(raw);
  assert.equal(result.status, 200);
  const list = await (await admin("/api/apikeys")).json();
  assert.equal(list.keys.find((k) => k.id === id).uses, 1);
  assert.ok(!JSON.stringify(list).includes(raw));
  assert.ok(
    !JSON.stringify(await db.prepare("SELECT * FROM api_keys").all()).includes(
      raw,
    ),
  );
  assert.equal(
    (await admin("/api/apikeys/" + id, undefined, "DELETE")).status,
    200,
  );
  assert.equal(
    (await (await admin("/api/migrate", { kind: "keys" })).json()).imported,
    0,
  );
  assert.equal((await direct(raw)).status, 401);
  const created = await (
    await admin("/api/apikeys", { name: "client" })
  ).json();
  assert.equal((await direct(created.key.key)).status, 200);
  assert.ok(
    !(await (await admin("/api/apikeys")).text()).includes(created.key.key),
  );
});

test("optional direct R2 uses a private staging object and requires a validated finalization", async () => {
  const sign = async () =>
    (
      await (
        await admin("/api/upload/presign", {
          preferR2: true,
          files: [
            {
              filename: "stage.png",
              contentType: "image/png",
              size: png.length,
            },
          ],
        })
      ).json()
    ).items[0];
  const staged = await mf.getR2Bucket("STAGING");
  const { key, signedUrl, completion } = await sign();
  assert.equal(new URL(signedUrl).pathname, "/unpublished/" + key);
  assert.ok(new URL(signedUrl).searchParams.has("X-Amz-Signature"));
  await staged.put(key, png);
  assert.equal(await bucket.head(key), null);
  assert.equal(
    (await admin("/api/upload/complete", { completion })).status,
    200,
  );
  assert.equal(await staged.head(key), null);
  assert.equal((await bucket.head(key)).size, png.length);
  assert.equal(
    (await admin("/api/upload/complete", { completion })).status,
    200,
  );
  const bad = await sign();
  await staged.put(bad.key, Buffer.alloc(png.length));
  assert.equal(
    (await admin("/api/upload/complete", { completion: bad.completion }))
      .status,
    400,
  );
  assert.equal(await bucket.head(bad.key), null);
});

test("login, session, CORS and upload limits", async () => {
  assert.equal(
    (await api("/gallery", { redirect: "manual" })).headers.get("location"),
    host + "/login?from=%2Fgallery",
  );
  assert.match(
    (await admin("/api/auth/logout", {})).headers.get("set-cookie"),
    /Max-Age=0; Secure/,
  );
  assert.equal(
    (
      await api("/api/images", {
        headers: { cookie, origin: "https://other.example.org" },
      })
    ).status,
    403,
  );
  const origin = "https://editor.example.org";
  const preflight = await api("/api/upload/direct", {
    method: "OPTIONS",
    headers: { origin },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("access-control-allow-origin"), origin);
  assert.equal(
    (
      await admin("/api/upload/presign", {
        files: [{ filename: "large.png", size: 11000000 }],
      })
    ).status,
    413,
  );
  assert.equal(
    (
      await admin("/api/upload/presign", {
        files: [{ filename: "a.png", size: 20, folder: "../bad" }],
      })
    ).status,
    400,
  );
  const key = (await (await admin("/api/apikeys", { name: "limited" })).json())
    .key.key;
  const hit = () =>
    api("/api/upload/direct", {
      method: "POST",
      headers: { authorization: "Bearer " + key },
    });
  const start = Math.floor(Date.now() / 60000);
  for (let i = 0; i < 10; i++) assert.equal((await hit()).status, 400);
  const limited = await hit();
  if (Math.floor(Date.now() / 60000) === start) {
    assert.equal(limited.status, 429);
    assert.ok(limited.headers.has("retry-after"));
  }
});

test("multi-page R2 import and global filtering find a result outside the first 24 records", async () => {
  const expected = [];
  for (let i = 0; i < 45; i++) {
    const key = "2024-06-01/multipage/" + i + ".png";
    expected.push(key);
    await bucket.put(key, png, {
      customMetadata: {
        originalname: i === 0 ? "needle.png" : "entry-" + i + ".png",
      },
    });
  }
  let cursor,
    imported = 0,
    batches = 0;
  do {
    const page = await admin("/api/migrate", { kind: "images", cursor });
    assert.equal(page.status, 200);
    const body = await page.json();
    imported += body.imported;
    cursor = body.nextCursor;
    batches++;
  } while (cursor && batches < 5);
  assert.equal(imported, 45);
  assert.ok(batches > 1);
  const first = await (await admin("/api/images?folder=multipage")).json();
  assert.equal(first.items.length, 24);
  assert.ok(!first.items.some((i) => i.key === expected[0]));
  const second = await (
    await admin(
      "/api/images?folder=multipage&cursor=" +
        encodeURIComponent(first.nextCursor),
    )
  ).json();
  assert.deepEqual(
    new Set([...first.items, ...second.items].map((i) => i.key)),
    new Set(expected),
  );
  const global = await (await admin("/api/images?search=NEEDLE")).json();
  assert.deepEqual(
    global.items.map((i) => i.key),
    [expected[0]],
  );
});
