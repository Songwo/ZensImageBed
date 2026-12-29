import { request } from "./client";
import { animatedPng, stripMetadata } from "./image";
import type { SignedItem } from "@/types/gallery";

export interface Job {
  id: string;
  file: File;
  preview: string;
  status: "waiting" | "running" | "done" | "failed" | "canceled";
  progress: number;
  error?: string;
  result?: { filename: string; url: string; size: number; key: string };
}
export interface UploadSettings {
  folder: string;
  tags: string;
  compress: boolean;
  privateMetadata: boolean;
  direct: boolean;
  maxSize: number;
}

async function shrink(file: File) {
  if (!/^image\/(jpeg|png)$/.test(file.type)) return file;
  if (
    file.type === "image/png" &&
    animatedPng(new Uint8Array(await file.arrayBuffer()))
  )
    return file;
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("当前浏览器不支持压缩");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/webp", 0.86),
    );
    if (blob?.type !== "image/webp")
      throw new Error("无法转换 WebP，请关闭压缩重试");
    return new File([blob], file.name.replace(/\.[^.]+$/, "") + ".webp", {
      type: "image/webp",
    });
  } finally {
    bitmap.close();
  }
}
async function metadata(file: File) {
  if (file.type !== "image/jpeg") return undefined;
  try {
    const exifr = await import("exifr");
    const data = await exifr.parse(file, ["Make", "Model", "DateTimeOriginal"]);
    return data
      ? [data.Make, data.Model, data.DateTimeOriginal]
          .filter(Boolean)
          .join(" ")
          .slice(0, 180)
      : undefined;
  } catch {
    return undefined;
  }
}

function transfer(
  s: SignedItem,
  file: File,
  signal: AbortSignal,
  progress: (p: number) => void,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    xhr.open("PUT", s.signedUrl);
    xhr.timeout = 180000;
    for (const [name, value] of Object.entries(s.signedHeaders))
      xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) progress(Math.round((e.loaded * 95) / e.total));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve();
      let msg = "上传失败 (" + xhr.status + ")";
      try {
        msg = JSON.parse(xhr.responseText).message || msg;
      } catch {}
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error("网络错误，请检查连接和 R2 跨域设置"));
    xhr.ontimeout = () => reject(new Error("传输超时"));
    xhr.onabort = () => reject(new Error("已取消"));
    xhr.onloadend = () => signal.removeEventListener("abort", abort);
    signal.addEventListener("abort", abort, { once: true });
    xhr.send(file);
  });
}
export async function runUpload(
  job: Job,
  settings: UploadSettings,
  signal: AbortSignal,
  progress: (p: number) => void,
) {
  let file = settings.compress ? await shrink(job.file) : job.file;
  if (settings.privateMetadata && file === job.file) {
    const parts = stripMetadata(
      new Uint8Array(await file.arrayBuffer()),
      file.type,
    );
    file = new File(parts, file.name, { type: file.type });
  }
  if (file.size > settings.maxSize) throw new Error("超出单张大小限制");
  const tags = settings.tags
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const exif = settings.privateMetadata ? undefined : await metadata(file);
  const input = {
    filename: file.name,
    contentType: file.type || "application/octet-stream",
    size: file.size,
    tags,
    folder: settings.folder,
    exif,
  };
  const {
    items: [signed],
  } = await request<{ items: SignedItem[] }>(
    "/api/upload/presign",
    { files: [input], preferR2: settings.direct },
    "POST",
    signal,
  );
  await transfer(signed, file, signal, progress);
  if (signed.completion)
    await request(
      "/api/upload/complete",
      { completion: signed.completion },
      "POST",
      signal,
    );
  return {
    filename: file.name,
    size: file.size,
    url: signed.publicUrl,
    key: signed.key,
  };
}
