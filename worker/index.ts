import { Failure, fail, json, type Env } from "./core";
import { login, loggedIn, keys, setSession } from "./auth";
import { direct, presign, put } from "./upload";
import { list, modify, move, order, remove, serve, stats } from "./gallery";
import { migrate } from "./import";

function cors(req: Request, env: Env, path: string) {
  const origin = req.headers.get("Origin");
  const valid = env.API_ALLOWED_ORIGINS?.split(",")
    .map((v) => v.trim())
    .includes(origin || "");
  if (!origin || origin === new URL(req.url).origin) return;
  if (path !== "/api/upload/direct" || !valid) fail(403, "不允许此来源");
  return origin;
}
async function api(req: Request, env: Env, path: string) {
  const method = req.method;
  if (method === "OPTIONS") return new Response(null, { status: 204 });
  if (path === "/api/auth/login" && method === "POST") return login(req, env);
  if (path === "/api/auth/logout" && method === "POST") return setSession(req);
  if (path === "/api/upload/direct" && method === "POST")
    return direct(req, env);
  if (path === "/api/upload/put" && method === "PUT") return put(req, env);
  if (!(await loggedIn(req, env))) fail(401, "Unauthorized");
  switch (method + " " + path) {
    case "GET /api/stats":
      return stats(env);
    case "GET /api/preview":
      return serve(req, env, path, true);
    case "GET /api/images":
      return list(req, env);
    case "PATCH /api/images":
      return modify(req, env);
    case "GET /api/images/order":
    case "POST /api/images/order":
      return order(req, env);
    case "PATCH /api/images/order":
      return move(req, env);
    case "POST /api/images/delete":
      return remove(req, env);
    case "POST /api/upload/presign":
      return presign(req, env);
    case "POST /api/upload/complete":
      return put(req, env, true);
    case "POST /api/migrate":
      return migrate(req, env);
    case "GET /api/apikeys":
    case "POST /api/apikeys":
      return keys(req, env);
  }
  const id = path.match(/^\/api\/apikeys\/([a-f0-9-]{36})$/i)?.[1];
  if (id && method === "DELETE") return keys(req, env, id);
  fail(404, "Not found");
}
async function route(req: Request, env: Env, path: string) {
  if (path.startsWith("/file/") && ["GET", "HEAD"].includes(req.method))
    return serve(req, env, path);
  if (path.startsWith("/api/")) return api(req, env, path);
  if (
    ["/", "/login", "/upload", "/gallery", "/settings/apikeys"].includes(path)
  ) {
    const authed = await loggedIn(req, env);
    const dest = authed
      ? path === "/" || path === "/login"
        ? "/gallery"
        : null
      : path === "/login"
        ? null
        : path === "/"
          ? "/login"
          : "/login?from=" + encodeURIComponent(path);
    if (dest)
      return new Response(null, {
        status: 302,
        headers: {
          Location: new URL(dest, req.url).href,
          "cache-control": "private,no-store",
        },
      });
  }
  return env.ASSETS.fetch(req);
}
export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const path = new URL(req.url).pathname;
    let origin: string | undefined;
    let response: Response;
    try {
      if (path.startsWith("/api/")) origin = cors(req, env, path);
      response = await route(req, env, path);
    } catch (error) {
      if (error instanceof Failure)
        response = json({ message: error.message }, error.status);
      else if (error instanceof URIError || error instanceof SyntaxError)
        response = json({ message: "无效的数据格式" }, 400);
      else {
        // Never log tokens, request bodies, signed URLs or raw database errors.
        console.error(
          "ZensImage request failed",
          req.method,
          path.startsWith("/api/")
            ? path.split("/").slice(0, 3).join("/")
            : "resource",
          error instanceof Error ? error.name : "Error",
        );
        response = json(
          { message: "处理失败，请检查存储绑定和数据库迁移" },
          500,
        );
      }
    }
    if (origin) {
      response.headers.set("Access-Control-Allow-Origin", origin);
      response.headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
      response.headers.set(
        "Access-Control-Allow-Headers",
        "Authorization, Content-Type",
      );
      response.headers.set("Vary", "Origin");
    }
    if (response.status === 429)
      response.headers.set(
        "Retry-After",
        String(60 - (Math.floor(Date.now() / 1000) % 60)),
      );
    return response;
  },
} satisfies ExportedHandler<Env>;
