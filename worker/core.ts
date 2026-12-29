import { z } from "zod";

interface Limit {
  limit(input: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  IMAGES: R2Bucket;
  ASSETS: Fetcher;
  LOGIN_LIMIT?: Limit;
  UPLOAD_LIMIT?: Limit;
  ADMIN_PASSWORD: string;
  SESSION_SECRET: string;
  API_KEY?: string;
  R2_PUBLIC_DOMAIN?: string;
  PUBLIC_BASE_URL?: string;
  MAX_FILE_SIZE?: string;
  MAX_FILES_PER_UPLOAD?: string;
  API_ALLOWED_ORIGINS?: string;
  IMAGE_TRANSFORMS?: string;
  // Optional bindings for the upload accelerator and one-time migration.
  STAGING?: R2Bucket;
  STAGING_BUCKET_NAME?: string;
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  ORDER_KV?: KVNamespace;
  ORDER_R2_KEY?: string;
}

export class Failure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export function fail(status: number, message: string): never {
  throw new Failure(status, message);
}
export function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
export async function parse<T>(req: Request, schema: z.ZodType<T>): Promise<T> {
  const raw = await req.json().catch(() => null);
  const parsed = schema.safeParse(raw);
  if (!parsed.success) fail(400, "请求参数不正确，请检查文件、目录和标签");
  return parsed.data;
}
export async function digest(data: string | ArrayBuffer) {
  const bytes =
    typeof data === "string" ? new TextEncoder().encode(data) : data;
  const result = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(result), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
export const fileLimit = (env: Env) =>
  Math.min(
    25 * 1024 * 1024,
    Math.max(1, Number(env.MAX_FILE_SIZE) || 10485760),
  );
export const countLimit = (env: Env) =>
  Math.min(50, Math.max(1, Number(env.MAX_FILES_PER_UPLOAD) || 20));
export function directR2(e: Env) {
  return Boolean(
    e.STAGING &&
    e.STAGING_BUCKET_NAME &&
    e.R2_ACCOUNT_ID &&
    e.R2_ACCESS_KEY_ID &&
    e.R2_SECRET_ACCESS_KEY,
  );
}
export const encodeKey = (key: string) =>
  key.split("/").map(encodeURIComponent).join("/");
export function publicURL(env: Env, req: Request, key: string) {
  const base =
    env.R2_PUBLIC_DOMAIN || env.PUBLIC_BASE_URL || new URL(req.url).origin;
  const address = URL.parse(base);
  if (
    !address ||
    !["http:", "https:"].includes(address.protocol) ||
    address.search ||
    address.hash ||
    address.username ||
    address.password
  )
    fail(503, "请检查图片域名，需包含 https:// 且不含查询参数");
  return (
    base.replace(/\/+$/, "") +
    (env.R2_PUBLIC_DOMAIN ? "/" : "/file/") +
    encodeKey(key)
  );
}
export function allowedImageKey(key: string) {
  return (
    key.length > 0 &&
    key.length <= 1024 &&
    !/[\\\u0000-\u001f]/u.test(key) &&
    key
      .split("/")
      .every(
        (p) => p && !p.startsWith(".") && !p.toLowerCase().startsWith("%2e"),
      )
  );
}
export const keyList = z
  .array(z.string().refine(allowedImageKey))
  .min(1)
  .max(100)
  .transform((v) => Array.from(new Set(v)));
export const tagSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1)
      .max(48)
      .regex(/^[^,\p{Cc}]+$/u),
  )
  .max(24)
  .transform((tags) => Array.from(new Set(tags)));
export const folderSchema = z
  .string()
  .trim()
  .max(180)
  .transform((v) => v.replace(/^\/+|\/+$/g, ""))
  .refine((v) => !v || (allowedImageKey(v) && !/[?#%<>"']/.test(v)));
export const groupNames = ["today", "week", "older"] as const;
export const groupSchema = z.object({
  today: z.array(z.string()).max(10000),
  week: z.array(z.string()).max(10000),
  older: z.array(z.string()).max(10000),
});
export type GroupOrder = z.infer<typeof groupSchema>;
