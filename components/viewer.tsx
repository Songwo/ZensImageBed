"use client";
import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Copy,
  ExternalLink,
  Heart,
  RotateCcw,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "./ui/dialog";
import { FormatSelector } from "./formats";
import { copy, link, type Format } from "@/lib/client";
import { formatBytes } from "@/lib/utils";
import type { ImageItem } from "@/types/gallery";

interface Props {
  item: ImageItem;
  items: ImageItem[];
  format: Format;
  changeFormat: (f: Format) => void;
  open: (key: string | null) => void;
  save: (data: Record<string, unknown>) => Promise<void>;
  remove: () => void;
}
export default function Viewer({
  item,
  items,
  format,
  changeFormat,
  open,
  save,
  remove,
}: Props) {
  const [zoom, setZoom] = useState(false);
  const [tags, setTags] = useState(item.tags.join(", "));
  const index = items.indexOf(item);
  function step(n: number) {
    open(items[(index + n + items.length) % items.length].key);
  }
  const url = link(item, format);
  const keys = [item.key];
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) open(null);
      }}
    >
      <DialogContent
        className="viewer"
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).closest("input,textarea")) return;
          if (e.key === "ArrowLeft") step(-1);
          if (e.key === "ArrowRight") step(1);
        }}
      >
        <div className="lightbox">
          <div className={"lightbox-image" + (zoom ? " zoom" : "")}>
            <img
              src={
                item.deletedAt
                  ? "/api/preview?key=" + encodeURIComponent(item.key)
                  : item.url
              }
              alt={item.filename}
              onDoubleClick={() => setZoom(!zoom)}
            />
          </div>
          <div className="viewer-controls">
            <button
              aria-label="上一张"
              onClick={() => step(-1)}
              disabled={items.length === 1}
            >
              <ArrowLeft />
            </button>
            <span>
              {index + 1} / {items.length}
            </span>
            <button
              aria-label="下一张"
              onClick={() => step(1)}
              disabled={items.length === 1}
            >
              <ArrowRight />
            </button>
            <button
              aria-label={zoom ? "适应窗口" : "原始尺寸"}
              onClick={() => setZoom(!zoom)}
            >
              {zoom ? <ZoomOut /> : <ZoomIn />}
            </button>
          </div>
        </div>
        <aside>
          <DialogTitle>{item.filename}</DialogTitle>
          <DialogDescription>
            {item.mime}　·　{formatBytes(item.size)}
            {item.width ? "　·　" + item.width + " × " + item.height : ""}
          </DialogDescription>
          <dl>
            <dt>上传时间</dt>
            <dd>
              {new Date(item.uploadedAt).toLocaleString("zh-CN", {
                hour12: false,
              })}
            </dd>
            <dt>目录</dt>
            <dd>{item.folder || "根目录"}</dd>
            {item.exif && (
              <>
                <dt>拍摄信息</dt>
                <dd>{item.exif}</dd>
              </>
            )}
          </dl>
          {item.deletedAt ? (
            <button
              className="primary"
              onClick={() => save({ keys, trash: false })}
            >
              <RotateCcw />
              恢复图片
            </button>
          ) : (
            <>
              <div className="tag-editor">
                <input
                  aria-label="图片标签"
                  value={tags}
                  onChange={(e) => setTags(e.target.value)}
                  placeholder="用逗号分隔标签"
                />
                <button
                  className="secondary"
                  disabled={tags === item.tags.join(", ")}
                  onClick={() =>
                    save({
                      keys,
                      tags: tags
                        .split(/[,，]/)
                        .map((t) => t.trim())
                        .filter(Boolean),
                    })
                  }
                >
                  保存
                </button>
              </div>
              <FormatSelector value={format} change={changeFormat} />
              <input
                className="field"
                readOnly
                onFocus={(e) => e.target.select()}
                value={url}
                aria-label="链接内容"
              />
              <button className="primary" onClick={() => copy(url)}>
                <Copy />
                复制 {format}
              </button>
            </>
          )}
          <div className="viewer-tools">
            {!item.deletedAt && (
              <>
                <a
                  href={item.url}
                  className="icon"
                  aria-label="查看原图"
                  target="_blank"
                  rel="noreferrer"
                >
                  <ExternalLink />
                </a>
                <button
                  aria-label="收藏图片"
                  className="icon"
                  onClick={() => save({ keys, favorite: !item.favorite })}
                >
                  <Heart fill={item.favorite ? "currentColor" : "none"} />
                </button>
              </>
            )}
            <button
              className="icon danger"
              aria-label="删除图片"
              onClick={remove}
            >
              <Trash2 />
            </button>
          </div>
        </aside>
      </DialogContent>
    </Dialog>
  );
}
