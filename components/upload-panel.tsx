"use client";
import { useEffect, useRef, useState, type RefObject } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Folder,
  LoaderCircle,
  RotateCw,
  Settings2,
  UploadCloud,
  X,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { formatBytes } from "@/lib/utils";
import { copy, link, type Format } from "@/lib/client";
import { runUpload, type Job } from "@/lib/upload";
import { suggestTags } from "@/lib/image";
import type { GalleryStats } from "@/types/gallery";
import { FormatSelector } from "./formats";

interface Props {
  stats?: GalleryStats;
  format: Format;
  changeFormat: (v: Format) => void;
  initialOpen: boolean;
  activeFolder: string;
  fileInput: RefObject<HTMLInputElement | null>;
  onFilesAdded: () => void;
}
export default function UploadPanel({
  stats,
  format,
  changeFormat,
  initialOpen,
  activeFolder,
  fileInput,
  onFilesAdded,
}: Props) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [options, setOptions] = useState(initialOpen);
  const [folder, setFolder] = useState<string | null>(null);
  const [tags, setTags] = useState("");
  const [compress, setCompress] = useState(false);
  const [privateMetadata, setPrivacy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const previews = useRef(new Set<string>());
  const controllers = useRef(new Map<string, AbortController>());
  const qc = useQueryClient();
  const maxCount = stats?.maxFiles ?? 20;
  const maxSize = stats?.maxFileSize ?? 10485760;
  const pending = jobs.filter(
    (j) =>
      j.status === "waiting" ||
      j.status === "failed" ||
      j.status === "canceled",
  );
  const done = jobs.flatMap((j) => (j.result ? [j.result] : []));
  const dest = folder ?? activeFolder;
  const suggestions = suggestTags(pending.map((j) => j.file.name));
  const manualTags = tags
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  useEffect(() => {
    const urls = previews.current,
      requests = controllers.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      requests.forEach((c) => c.abort());
    };
  }, []);
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  function add(files: File[]) {
    if (!files.length) return;
    if (busy) {
      toast.info("请等待本批上传完成后再添加");
      return;
    }
    const room = maxCount - jobs.length;
    if (files.length > room) {
      toast.error("本批最多 " + maxCount + " 张，请先清空已完成项目或分批上传");
      return;
    }
    const next = files.map((file): Job => {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      return {
        id: crypto.randomUUID(),
        file,
        preview,
        status: "waiting",
        progress: 0,
      };
    });
    setJobs((prev) => [...prev, ...next]);
    setCollapsed(false);
    onFilesAdded();
  }
  useEffect(() => {
    function paste(e: ClipboardEvent) {
      if (
        (e.target as HTMLElement)?.closest(
          "input,textarea,[contenteditable], [role=dialog]",
        )
      )
        return;
      const files = Array.from(e.clipboardData?.files || []).filter((f) =>
        f.type.startsWith("image/"),
      );
      if (files.length) {
        e.preventDefault();
        add(files);
      }
    }
    function over(e: DragEvent) {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        setDrag(true);
      }
    }
    function leave(e: DragEvent) {
      if (!e.relatedTarget) setDrag(false);
    }
    function drop(e: DragEvent) {
      if (e.dataTransfer?.types.includes("Files")) {
        e.preventDefault();
        setDrag(false);
        add(Array.from(e.dataTransfer.files));
      }
    }
    window.addEventListener("paste", paste);
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("paste", paste);
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  });
  function discard(items: Job[]) {
    const ids = new Set(items.map((j) => j.id));
    items.forEach((j) => {
      previews.current.delete(j.preview);
      URL.revokeObjectURL(j.preview);
    });
    setJobs((prev) => prev.filter((j) => !ids.has(j.id)));
  }
  const update = (id: string, patch: Partial<Job>) =>
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  async function start(batch: Job[]) {
    if (busy || !batch.length) return;
    setBusy(true);
    const config = {
      tags,
      folder: dest,
      compress,
      privateMetadata,
      maxSize,
      direct: Boolean(stats?.directR2),
    };
    const queue = [...batch];
    for (const j of queue) controllers.current.set(j.id, new AbortController());
    let errors = 0;
    async function worker() {
      while (queue.length) {
        const j = queue.shift()!;
        const controller = controllers.current.get(j.id)!;
        if (controller.signal.aborted) {
          controllers.current.delete(j.id);
          continue;
        }
        update(j.id, { progress: 0, status: "running", error: undefined });
        try {
          const result = await runUpload(j, config, controller.signal, (p) =>
            update(j.id, { progress: p }),
          );
          update(j.id, { result, progress: 100, status: "done" });
        } catch (e) {
          if (controller.signal.aborted) update(j.id, { status: "canceled" });
          else {
            errors++;
            update(j.id, { status: "failed", error: (e as Error).message });
          }
        } finally {
          controllers.current.delete(j.id);
        }
      }
    }
    try {
      await Promise.all(
        Array.from({ length: Math.min(3, batch.length) }, worker),
      );
    } finally {
      setBusy(false);
      void qc.invalidateQueries({ queryKey: ["gallery"] });
      if (errors) toast.error(errors + " 张上传失败，可单独重试");
    }
  }
  return (
    <section className="uploader" aria-label="上传工作区">
      {drag && (
        <div className="drop-overlay">
          <UploadCloud />
          松开以添加图片
        </div>
      )}
      <input
        type="file"
        hidden
        aria-label="选择图片文件"
        ref={fileInput}
        accept="image/jpeg,image/png,image/gif,image/webp,image/avif"
        multiple
        onChange={(e) => {
          add(Array.from(e.target.files || []));
          e.target.value = "";
        }}
      />
      <div className={"dropbox " + (jobs.length ? "compact" : "")}>
        <button
          type="button"
          className="drop-main"
          onClick={() => fileInput.current?.click()}
          disabled={busy}
        >
          <span className="upload-symbol">
            <UploadCloud />
          </span>
          <span>
            <strong>
              {jobs.length ? "继续添加，或" : "把图片拖到这里，或"}{" "}
              <em>选择文件</em>
            </strong>
            <small>
              支持粘贴 · 单张 {formatBytes(maxSize)} 内 · 每批 {maxCount} 张
            </small>
          </span>
        </button>
        <button
          className="drop-setting"
          title="上传选项"
          aria-label="上传选项"
          aria-expanded={options}
          onClick={() => setOptions(!options)}
        >
          <Settings2 /> <span>上传选项</span>
        </button>
      </div>
      {options && (
        <fieldset className="upload-settings" disabled={busy}>
          <label>
            保存目录
            <input
              value={dest}
              onChange={(e) => setFolder(e.target.value)}
              placeholder="根目录"
              list="known-folders"
            />
          </label>
          <label>
            标签
            <input
              value={tags}
              onChange={(e) => setTags(e.target.value)}
              placeholder="旅行，封面"
            />
          </label>
          <label className="switch">
            <input
              type="checkbox"
              checked={compress}
              onChange={(e) => setCompress(e.target.checked)}
            />{" "}
            转 WebP
          </label>
          <label className="switch">
            <input
              type="checkbox"
              checked={privateMetadata}
              onChange={(e) => setPrivacy(e.target.checked)}
            />{" "}
            清除拍摄信息
          </label>
          {(compress || privateMetadata) && (
            <small className="settings-help">
              仅处理 JPEG 和 PNG。
              {compress
                ? "静态图最长边缩至 2400 像素以内，动图保留原格式。"
                : ""}
              {privateMetadata
                ? "移除 EXIF、定位和文本信息，JPEG 的方向标记也会移除。其他格式请关闭此选项后单独上传。"
                : ""}
            </small>
          )}
          {!!suggestions.length && (
            <div className="suggestions">
              <span>文件名标签建议</span>
              {suggestions.map((name) => {
                const active = manualTags.includes(name);
                return (
                  <button
                    type="button"
                    key={name}
                    aria-pressed={active}
                    onClick={() =>
                      setTags(
                        (active
                          ? manualTags.filter((t) => t !== name)
                          : [...manualTags, name]
                        ).join(", "),
                      )
                    }
                  >
                    {active ? "✓ " : "+ "}
                    {name}
                  </button>
                );
              })}
            </div>
          )}
        </fieldset>
      )}
      <datalist id="known-folders">
        {stats?.folders.map((f) => (
          <option key={f.name} value={f.name} />
        ))}
      </datalist>
      {!!jobs.length && (
        <div className="queue">
          <div className="queue-head">
            <button
              className="inline"
              onClick={() => setCollapsed(!collapsed)}
              aria-expanded={!collapsed}
            >
              <ChevronDown className={collapsed ? "fold" : ""} />
              <b>本次上传</b> {done.length} / {jobs.length}
            </button>
            <FormatSelector value={format} change={changeFormat} />
            <button
              className="quiet"
              disabled={busy}
              onClick={() => discard(jobs)}
            >
              清空列表
            </button>
          </div>
          {!collapsed && (
            <div className="queue-list">
              {jobs.map((j) => (
                <div key={j.id} className="queue-row">
                  <img src={j.preview} alt="" />
                  <div className="queue-name">
                    <b>{j.result?.filename || j.file.name}</b>
                    <small className={j.error ? "error" : ""}>
                      {j.status === "failed"
                        ? j.error
                        : j.status === "canceled"
                          ? "已取消"
                          : j.status === "running"
                            ? j.progress + "%"
                            : formatBytes(j.file.size) +
                              (j.result && j.result.size !== j.file.size
                                ? " → " + formatBytes(j.result.size)
                                : "")}
                    </small>
                    {j.status === "running" && (
                      <progress value={j.progress} max={100} />
                    )}
                  </div>
                  {j.result ? (
                    <>
                      <input
                        className="queue-url"
                        readOnly
                        value={link(j.result, format)}
                        onFocus={(e) => e.target.select()}
                        aria-label="图片链接"
                      />
                      <button
                        className="quiet success"
                        onClick={() => copy(link(j.result!, format))}
                      >
                        <Copy />
                        复制
                      </button>
                    </>
                  ) : (
                    <span className="queue-state">
                      {j.status === "running" ? (
                        <LoaderCircle className="spin" />
                      ) : j.status === "waiting" ? (
                        "待上传"
                      ) : (
                        <button
                          className="quiet"
                          disabled={busy}
                          onClick={() => start([j])}
                        >
                          <RotateCw />
                          重试
                        </button>
                      )}
                    </span>
                  )}
                  <button
                    className="icon"
                    aria-label={busy ? "取消上传" : "移除项目"}
                    disabled={busy && !!j.result}
                    onClick={() => {
                      if (!busy) discard([j]);
                      else {
                        controllers.current.get(j.id)?.abort();
                        update(j.id, { status: "canceled" });
                      }
                    }}
                  >
                    <X />
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="queue-actions">
            <span className="muted inline">
              {done.length === jobs.length ? (
                <>
                  <Check />
                  已全部上传
                </>
              ) : (
                <>
                  <Folder />
                  {dest || "根目录"}
                </>
              )}
            </span>
            {done.length > 0 && (
              <button
                className="secondary"
                onClick={() =>
                  copy(done.map((j) => link(j, format)).join("\n"))
                }
              >
                <Copy />
                复制全部 {format}
              </button>
            )}
            {(pending.length > 0 || busy) && (
              <button
                disabled={busy}
                className="primary"
                onClick={() => start(pending)}
              >
                {busy
                  ? "正在上传…"
                  : pending.every((j) => j.status !== "waiting")
                    ? "重试未完成项"
                    : "开始上传"}
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
