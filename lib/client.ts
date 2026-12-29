import { toast } from "sonner";
export async function request<T>(
  url: string,
  data?: unknown,
  method = data === undefined ? "GET" : "POST",
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch(url, {
    method,
    signal,
    cache: "no-store",
    body: data === undefined ? undefined : JSON.stringify(data),
    headers:
      data === undefined ? undefined : { "Content-Type": "application/json" },
  });
  const payload = await res
    .json()
    .catch(() => ({ message: "服务未返回有效数据" }));
  if (res.status === 401 && location.pathname !== "/login") {
    location.replace("/login?from=" + encodeURIComponent(location.pathname));
    throw new Error("登录已过期");
  }
  if (!res.ok) throw new Error(payload.message || "请求失败");
  return payload;
}
export const formats = ["URL", "Markdown", "HTML", "BBCode"] as const;
export type Format = (typeof formats)[number];
export function link(item: { url: string; filename: string }, fmt: Format) {
  const url = item.url
    .replaceAll("(", "%28")
    .replaceAll(")", "%29")
    .replaceAll(" ", "%20");
  const alt = item.filename;
  const escape = (s: string) =>
    s
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  if (fmt === "HTML")
    return (
      '<img src="' + escape(url) + '" alt="' + escape(alt) + '" width="800" />'
    );
  if (fmt === "Markdown")
    return (
      "![" +
      alt
        .replaceAll("\\", "\\\\")
        .replaceAll("[", "\\[")
        .replaceAll("]", "\\]") +
      "](" +
      url +
      ")"
    );
  if (fmt === "BBCode") return "[img]" + url + "[/img]";
  return url;
}
export async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("已复制到剪贴板");
  } catch {
    window.prompt("当前浏览器不允许自动复制，请手动复制", text);
  }
}
export const message = (e: unknown) =>
  toast.error(e instanceof Error ? e.message : "操作失败");
