import { SignJWT, jwtVerify } from "jose";
import { z } from "zod";
import { digest, fail, json, parse, type Env } from "./core";

const COOKIE = "imagebed_session";
function secret(env: Env) {
  if (
    !env.SESSION_SECRET ||
    env.SESSION_SECRET.length < 32 ||
    !env.ADMIN_PASSWORD
  ) {
    fail(503, "请设置 ADMIN_PASSWORD 和至少 32 位的 SESSION_SECRET");
  }
  return new TextEncoder().encode(env.SESSION_SECRET);
}
export async function signed(
  env: Env,
  payload: Record<string, unknown>,
  purpose: "session" | "put" | "complete",
) {
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setAudience("zens:" + purpose)
    .setExpirationTime(purpose === "session" ? "7d" : "15m")
    .sign(secret(env));
}
export async function verify(
  env: Env,
  token: string,
  purpose: "session" | "put" | "complete",
) {
  const key = secret(env);
  try {
    return (
      await jwtVerify(token, key, {
        algorithms: ["HS256"],
        audience: "zens:" + purpose,
        requiredClaims: ["exp"],
      })
    ).payload;
  } catch {
    return null;
  }
}
export async function loggedIn(req: Request, env: Env) {
  const token = req.headers
    .get("cookie")
    ?.match(/(?:^|;\s*)imagebed_session=([^;]+)/)?.[1];
  if (!token) return false;
  return (await verify(env, token, "session"))?.role === "admin";
}
export function setSession(req: Request, token = "") {
  const res = json({ ok: true });
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  res.headers.set(
    "Set-Cookie",
    COOKIE +
      "=" +
      token +
      "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
      (token ? 604800 : 0) +
      secure,
  );
  return res;
}

// Location-based edge throttles protect hot paths. D1 supplies exact, shared counters
// where v1 clients expect the remaining number of requests.
export async function quota(env: Env, key: string, max = 10) {
  const minute = Math.floor(Date.now() / 60000);
  const result = await env.DB.prepare(
    `INSERT INTO request_limits(id,window,hits) VALUES(?,?,1)
    ON CONFLICT(id) DO UPDATE SET window=excluded.window,
    hits=CASE WHEN window=excluded.window THEN hits+1 ELSE 1 END
    WHERE window!=excluded.window OR hits < ? RETURNING hits`,
  )
    .bind(key, minute, max)
    .first<number>("hits");
  if (result === null) fail(429, "操作过于频繁，请稍后再试");
  if (Math.random() < 0.025)
    await env.DB.prepare("DELETE FROM request_limits WHERE window<?")
      .bind(minute - 60)
      .run();
  return max - result;
}
export async function throttle(env: Env, req: Request, scope: string) {
  const ip = req.headers.get("cf-connecting-ip") || "local";
  const limiter = scope === "login" ? env.LOGIN_LIMIT : env.UPLOAD_LIMIT;
  if (limiter && !(await limiter.limit({ key: scope + ":" + ip })).success)
    fail(429, "操作过于频繁，请稍后再试");
  return digest(scope + ":" + ip);
}
export async function login(req: Request, env: Env) {
  secret(env);
  const id = await throttle(env, req, "login");
  await quota(env, id, 10);
  const { password } = await parse(
    req,
    z.object({ password: z.string().max(1024) }),
  );
  if ((await digest(password)) !== (await digest(env.ADMIN_PASSWORD)))
    fail(401, "密码错误");
  return setSession(req, await signed(env, { role: "admin" }, "session"));
}
export async function authenticateKey(req: Request, env: Env) {
  await throttle(env, req, "api");
  const token = req.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token || token.length > 512) fail(401, "Unauthorized");
  const hash = await digest(token);
  if (env.API_KEY && hash === (await digest(env.API_KEY))) return "static";
  const id = await env.DB.prepare(
    "SELECT id FROM api_keys WHERE digest=? AND revoked_at IS NULL",
  )
    .bind(hash)
    .first<string>("id");
  if (!id) fail(401, "Unauthorized");
  return id;
}
export async function keys(req: Request, env: Env, id?: string) {
  const db = env.DB;
  if (req.method === "GET" && !id) {
    const rows = await db
      .prepare(
        `SELECT id,name,preview AS keyPreview,created_at AS createdAt,uses,last_used_at AS lastUsedAt
      FROM api_keys WHERE revoked_at IS NULL ORDER BY created_at DESC`,
      )
      .all();
    return json({ keys: rows.results });
  }
  if (req.method === "DELETE" && id) {
    // Keep a tombstone so retrying a v1 import cannot resurrect a revoked key.
    const r = await db
      .prepare(
        "UPDATE api_keys SET revoked_at=? WHERE id=? AND revoked_at IS NULL",
      )
      .bind(new Date().toISOString(), id)
      .run();
    if (!r.meta.changes) fail(404, "Not found");
    return json({ success: true });
  }
  if (req.method !== "POST" || id) fail(405, "Method not allowed");
  const { name } = await parse(
    req,
    z.object({ name: z.string().trim().min(1).max(64) }),
  );
  const entry = {
    id: crypto.randomUUID(),
    name,
    key: "zib_" + crypto.randomUUID().replaceAll("-", ""),
    createdAt: new Date().toISOString(),
  };
  await db
    .prepare(
      "INSERT INTO api_keys (id,name,preview,digest,created_at) VALUES(?,?,?,?,?)",
    )
    .bind(
      entry.id,
      name,
      entry.key.slice(0, 12) + "...",
      await digest(entry.key),
      entry.createdAt,
    )
    .run();
  return json({ key: entry });
}
